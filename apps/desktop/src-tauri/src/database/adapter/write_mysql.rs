use anyhow::anyhow;
use async_trait::async_trait;
use mysql_async::prelude::Queryable;
use mysql_async::{Params, Row as MySqlRow, Value as MySqlValue};

use super::read::MySqlAdapter;
use super::result_write::{result_outcome, ResultSyntax, ResultWrite};
use super::write::{
    batch_outcome, delete_outcome, duplicate_outcome, require_copyable_columns, update_outcome,
    WriteAdapter,
};
use crate::database::adapter::DatabaseAdapter;
use crate::database::maintenance;
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::{
    json_to_mysql_value, mysql_qualified_table_name, mysql_quote_identifier, MutationResult,
};
use crate::Error;

/// Reads the matched count of an UPDATE from the server's `Rows matched: 1  Changed: 0` text.
/// The affected count leaves out a row that already held the new value.
fn matched_rows(info: &str) -> Option<u64> {
    let (count, _) = info.strip_prefix("Rows matched: ")?.split_once(' ')?;
    count.parse().ok()
}

fn updated_rows(conn: &mysql_async::Conn) -> usize {
    matched_rows(&conn.info()).unwrap_or(conn.affected_rows()) as usize
}

const ER_SERVER_SHUTDOWN: u16 = 1053;
const ER_ERROR_DURING_COMMIT: u16 = 1180;

/// The server answered with an error and did not save the row. After the two
/// errors above it cannot say whether the row was saved.
fn refused_insert(error: &mysql_async::Error) -> bool {
    matches!(
        error,
        mysql_async::Error::Server(server)
            if ![ER_SERVER_SHUTDOWN, ER_ERROR_DURING_COMMIT].contains(&server.code)
    )
}

#[async_trait]
impl WriteAdapter for MySqlAdapter {
    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        let (sql, params) = write.statement(ResultSyntax::MySql)?;
        let values = params.iter().map(json_to_mysql_value).collect();
        let mut conn = self
            .pool()
            .get_conn()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL connect failed: {e}")))?;
        conn.exec_drop(sql, Params::Positional(values))
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL write failed: {e}")))?;
        Ok(result_outcome(updated_rows(&conn)))
    }

    async fn update_cell(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
        column: String,
        new_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let query = format!(
            "UPDATE {} SET {} = ? WHERE {} = ?",
            mysql_qualified_table_name(&table, schema.as_deref()),
            mysql_quote_identifier(&column),
            mysql_quote_identifier(&pk_column)
        );
        let mut conn = self
            .pool()
            .get_conn()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL connect failed: {}", e)))?;
        conn.exec_drop(
            query,
            Params::Positional(vec![
                json_to_mysql_value(&new_value),
                json_to_mysql_value(&pk_value),
            ]),
        )
        .await
        .map_err(|e| Error::Any(anyhow!("MySQL update failed: {}", e)))?;
        Ok(update_outcome(updated_rows(&conn)))
    }

    async fn delete_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if pk_values.is_empty() {
            return Ok(delete_outcome(0));
        }

        let qualified_table = mysql_qualified_table_name(&table, schema.as_deref());
        let placeholders: Vec<&str> = pk_values.iter().map(|_| "?").collect();
        let query = format!(
            "DELETE FROM {} WHERE {} IN ({})",
            qualified_table,
            mysql_quote_identifier(&pk_column),
            placeholders.join(", ")
        );
        let params: Vec<MySqlValue> = pk_values.iter().map(json_to_mysql_value).collect();
        let mut conn = self
            .pool()
            .get_conn()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL connect failed: {}", e)))?;
        conn.exec_drop(query, Params::Positional(params))
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL delete failed: {}", e)))?;
        let total_deleted = conn.affected_rows() as usize;

        Ok(delete_outcome(total_deleted))
    }

    async fn insert_row(
        &self,
        table: String,
        schema: Option<String>,
        row_data: serde_json::Map<String, serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if row_data.is_empty() {
            return Ok(MutationResult {
                success: false,
                affected_rows: 0,
                message: Some("No data to insert".to_string()),
            });
        }

        let qualified_table = mysql_qualified_table_name(&table, schema.as_deref());
        let columns: Vec<&String> = row_data.keys().collect();
        let col_names: String = columns
            .iter()
            .map(|c| mysql_quote_identifier(c))
            .collect::<Vec<_>>()
            .join(", ");
        let placeholders: String = std::iter::repeat_n("?", row_data.len())
            .collect::<Vec<_>>()
            .join(", ");
        let query = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            qualified_table, col_names, placeholders
        );

        let params: Vec<MySqlValue> = columns
            .iter()
            .filter_map(|col| row_data.get(*col))
            .map(json_to_mysql_value)
            .collect();

        let mut conn = self
            .pool()
            .get_conn()
            .await
            .map_err(|e| Error::not_saved(anyhow!("MySQL connect failed: {}", e)))?;
        conn.exec_drop(query, Params::Positional(params))
            .await
            .map_err(|e| {
                Error::not_saved_if(refused_insert(&e), anyhow!("MySQL insert failed: {}", e))
            })?;
        let rows = conn.affected_rows() as usize;

        Ok(batch_outcome("Inserted", rows, 1))
    }

    async fn duplicate_row(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let qualified_table = mysql_qualified_table_name(&table, schema.as_deref());
        let mut conn = self
            .pool()
            .get_conn()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL connect failed: {}", e)))?;
        // Generated columns are skipped; MySQL reports '' and MariaDB NULL for ordinary ones.
        let columns: Vec<String> = conn
            .exec(
                "SELECT COLUMN_NAME FROM information_schema.COLUMNS \
                 WHERE TABLE_SCHEMA = COALESCE(?, DATABASE()) AND TABLE_NAME = ? AND COLUMN_NAME <> ? \
                 AND (GENERATION_EXPRESSION IS NULL OR GENERATION_EXPRESSION = '') \
                 ORDER BY ORDINAL_POSITION",
                (schema.clone(), table.clone(), pk_column.clone()),
            )
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL duplicate lookup failed: {}", e)))?;
        require_copyable_columns(&columns)?;

        let column_list = columns
            .iter()
            .map(|column| mysql_quote_identifier(column))
            .collect::<Vec<_>>()
            .join(", ");
        let query = format!(
            "INSERT INTO {qualified_table} ({column_list}) SELECT {column_list} FROM {qualified_table} WHERE {} = ?",
            mysql_quote_identifier(&pk_column)
        );
        conn.exec_drop(
            query,
            Params::Positional(vec![json_to_mysql_value(&pk_value)]),
        )
        .await
        .map_err(|e| Error::Any(anyhow!("MySQL duplicate failed: {}", e)))?;
        duplicate_outcome(conn.affected_rows() as usize, &table, &pk_column)
    }

    async fn get_blob_bytes(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
        column: String,
    ) -> Result<Vec<u8>, Error> {
        let qualified_table = mysql_qualified_table_name(&table, schema.as_deref());
        let query = format!(
            "SELECT {} FROM {} WHERE {} = ? LIMIT 1",
            mysql_quote_identifier(&column),
            qualified_table,
            mysql_quote_identifier(&pk_column)
        );
        let mut conn = self
            .pool()
            .get_conn()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL connect failed: {}", e)))?;
        let row: MySqlRow = conn
            .exec_first(
                query,
                Params::Positional(vec![json_to_mysql_value(&pk_value)]),
            )
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL blob lookup failed: {}", e)))?
            .ok_or_else(|| {
                Error::Any(anyhow!(
                    "No row found in {} where {} matches the provided primary key",
                    qualified_table,
                    pk_column
                ))
            })?;
        match row.as_ref(0) {
            Some(MySqlValue::Bytes(bytes)) => Ok(bytes.clone()),
            _ => Ok(Vec::new()),
        }
    }

    async fn truncate_table(
        &self,
        table: String,
        schema: Option<String>,
        _cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        maintenance::truncate_table_mysql(self.pool(), &table, schema.as_deref()).await
    }

    async fn truncate_database(
        &self,
        _schema: Option<String>,
        _confirm: bool,
    ) -> Result<TruncateResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::truncate_database for MySQL",
        ))
    }

    async fn soft_delete_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
        soft_delete_column: Option<String>,
    ) -> Result<SoftDeleteResult, Error> {
        let col = soft_delete_column.ok_or_else(|| {
            Error::InvalidInput("soft_delete_column is required for adapter dispatch".into())
        })?;
        maintenance::soft_delete_mysql(
            self.pool(),
            &table,
            schema.as_deref(),
            &pk_column,
            &pk_values,
            &col,
        )
        .await
    }

    async fn undo_soft_delete(
        &self,
        _table: String,
        _schema: Option<String>,
        _pk_column: String,
        _pk_values: Vec<serde_json::Value>,
        _soft_delete_column: String,
    ) -> Result<MutationResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::undo_soft_delete for MySQL",
        ))
    }

    async fn dump_database(&self, output_path: String) -> Result<DumpResult, Error> {
        let schema = self.get_schema().await?;
        maintenance::dump_database_mysql(self.pool(), &schema, &output_path).await
    }

    async fn execute_batch(&self, statements: Vec<String>) -> Result<MutationResult, Error> {
        if statements.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No statements to execute".to_string()),
            });
        }

        let mut conn = self
            .pool()
            .get_conn()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL connect failed: {}", e)))?;
        conn.query_drop("START TRANSACTION")
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL transaction start failed: {}", e)))?;

        let mut affected_rows = 0usize;
        let result: Result<(), Error> = async {
            for stmt in &statements {
                conn.query_drop(stmt.as_str())
                    .await
                    .map_err(|e| Error::Any(anyhow!("MySQL execution failed: {}", e)))?;
                affected_rows += conn.affected_rows() as usize;
            }
            Ok(())
        }
        .await;

        if result.is_ok() {
            conn.query_drop("COMMIT")
                .await
                .map_err(|e| Error::Any(anyhow!("MySQL commit failed: {}", e)))?;
        } else {
            let _ = conn.query_drop("ROLLBACK").await;
            result?;
        }

        Ok(MutationResult {
            success: true,
            affected_rows,
            message: Some(format!("Executed {} statements", statements.len())),
        })
    }
}
