use anyhow::anyhow;
use async_trait::async_trait;

use super::grid_sql;
use super::read::LibSqlAdapter;
use super::result_write::{result_outcome, ResultSyntax, ResultWrite};
use super::write::{
    batch_outcome, delete_outcome, duplicate_outcome, keys_last, require_copyable_columns,
    require_one_row, update_outcome, write_cell, write_row, WriteAdapter,
};
use crate::database::adapter::DatabaseAdapter;
use crate::database::ident::quote_ansi;
use crate::database::libsql::LibSqlConnection;
use crate::database::maintenance;
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::{json_to_libsql_value, CellUpdate, MutationResult};
use crate::Error;

impl LibSqlAdapter {
    async fn transaction<F>(
        &self,
        write: impl FnOnce(Self) -> F + Send,
    ) -> Result<MutationResult, Error>
    where
        F: std::future::Future<Output = Result<MutationResult, Error>> + Send,
    {
        let tx = self
            .connection()
            .transaction()
            .await
            .map_err(|e| Error::not_saved(anyhow!("LibSQL BEGIN failed: {e}")))?;
        let adapter = Self::new(std::sync::Arc::new(LibSqlConnection::new((*tx).clone())));
        match write(adapter).await {
            Ok(result) => {
                tx.commit()
                    .await
                    .map_err(|e| Error::Any(anyhow!("LibSQL COMMIT failed: {e}")))?;
                Ok(result)
            }
            Err(error) => {
                tx.rollback().await.map_err(|rollback| {
                    Error::Any(anyhow!("{error}. Rollback failed: {rollback}"))
                })?;
                Err(Error::not_saved(error))
            }
        }
    }
}

#[async_trait]
impl WriteAdapter for LibSqlAdapter {
    fn batches_are_atomic(&self) -> bool {
        true
    }

    async fn update_cells(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        cells: Vec<CellUpdate>,
    ) -> Result<MutationResult, Error> {
        self.transaction(|adapter| async move {
            let requested = cells.len();
            for cell in keys_last(cells, &pk_column) {
                write_cell(&adapter, &table, schema.as_deref(), &pk_column, cell).await?;
            }
            Ok(batch_outcome("Updated", requested, requested))
        })
        .await
    }

    async fn insert_rows(
        &self,
        table: String,
        schema: Option<String>,
        rows: Vec<serde_json::Map<String, serde_json::Value>>,
    ) -> Result<MutationResult, Error> {
        self.transaction(|adapter| async move {
            let requested = rows.len();
            for row in rows {
                write_row(&adapter, &table, schema.as_deref(), row).await?;
            }
            Ok(batch_outcome("Inserted", requested, requested))
        })
        .await
    }

    async fn duplicate_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        self.transaction(|adapter| async move {
            let requested = pk_values.len();
            for pk_value in pk_values {
                let copied = adapter
                    .duplicate_row(table.clone(), schema.clone(), pk_column.clone(), pk_value)
                    .await?;
                require_one_row(copied)?;
            }
            Ok(batch_outcome("Inserted", requested, requested))
        })
        .await
    }

    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        let write = ResultWrite {
            schema: Some("main".into()),
            ..write
        };
        let (sql, params) = write.statement(ResultSyntax::Sqlite)?;
        let values: Vec<libsql::Value> = params.iter().map(json_to_libsql_value).collect();
        let changed = self
            .connection()
            .execute(&sql, values)
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL write failed: {e}")))?;
        Ok(result_outcome(changed as usize))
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
        let query = grid_sql::update_cell_sql(&table, schema.as_deref(), &column, &pk_column);
        let new_val = json_to_libsql_value(&new_value);
        let pk_val = json_to_libsql_value(&pk_value);
        let result = self
            .connection()
            .execute(&query, vec![new_val, pk_val])
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL update failed: {}", e)))?
            as usize;

        Ok(update_outcome(result))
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

        let query =
            grid_sql::delete_rows_sql(&table, schema.as_deref(), &pk_column, pk_values.len());
        let params: Vec<libsql::Value> = pk_values.iter().map(json_to_libsql_value).collect();
        let total_deleted = self
            .connection()
            .execute(&query, params)
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL delete failed: {}", e)))?
            as usize;

        Ok(delete_outcome(total_deleted))
    }

    async fn insert_row(
        &self,
        table: String,
        _schema: Option<String>,
        row_data: serde_json::Map<String, serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if row_data.is_empty() {
            return Ok(MutationResult {
                success: false,
                affected_rows: 0,
                message: Some("No data to insert".to_string()),
            });
        }

        let query = grid_sql::insert_row_sql(&table, row_data.keys().map(String::as_str));
        let params: Vec<libsql::Value> = row_data.values().map(json_to_libsql_value).collect();

        let changes = self
            .connection()
            .execute(&query, params)
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL insert failed: {}", e)))?;

        Ok(MutationResult {
            success: changes == 1,
            affected_rows: changes as usize,
            message: Some(format!("Inserted {changes} row(s)")),
        })
    }

    async fn duplicate_row(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let mut rows = self
            .connection()
            .query(
                grid_sql::COPYABLE_COLUMNS_SQL,
                vec![
                    libsql::Value::Text(table.clone()),
                    libsql::Value::Text(pk_column.clone()),
                ],
            )
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL duplicate lookup failed: {}", e)))?;
        let mut columns: Vec<String> = Vec::new();
        while let Some(row) = rows
            .next()
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL duplicate lookup failed: {}", e)))?
        {
            if let Ok(libsql::Value::Text(name)) = row.get_value(0) {
                columns.push(name);
            }
        }
        require_copyable_columns(&columns)?;

        let query = grid_sql::duplicate_row_sql(&quote_ansi(&table), &columns, &pk_column);
        let copied = self
            .connection()
            .execute(&query, vec![json_to_libsql_value(&pk_value)])
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL duplicate failed: {}", e)))?
            as usize;
        duplicate_outcome(copied, &table, &pk_column)
    }

    async fn get_blob_bytes(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
        column: String,
    ) -> Result<Vec<u8>, Error> {
        let query = grid_sql::select_blob_sql(&table, &column, &pk_column);
        let params = vec![json_to_libsql_value(&pk_value)];
        let mut rows = self
            .connection()
            .query(&query, params)
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL blob lookup failed: {}", e)))?;
        let row = rows
            .next()
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL blob fetch failed: {}", e)))?
            .ok_or_else(|| {
                Error::Any(anyhow!(
                    "No row found in \"{}\" where {} matches the provided primary key",
                    table,
                    pk_column
                ))
            })?;
        match row.get_value(0) {
            Ok(libsql::Value::Blob(b)) => Ok(b),
            Ok(libsql::Value::Null) => Ok(Vec::new()),
            Ok(libsql::Value::Text(s)) => Ok(s.into_bytes()),
            Ok(_) => Err(Error::Any(anyhow!(
                "Column \"{}\" is not a binary value",
                column
            ))),
            Err(e) => Err(Error::Any(anyhow!("LibSQL blob read failed: {}", e))),
        }
    }

    async fn truncate_table(
        &self,
        table: String,
        _schema: Option<String>,
        _cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        maintenance::truncate_table_libsql(self.connection(), &table).await
    }

    async fn truncate_database(
        &self,
        _schema: Option<String>,
        _confirm: bool,
    ) -> Result<TruncateResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::truncate_database for LibSQL",
        ))
    }

    async fn soft_delete_rows(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
        soft_delete_column: Option<String>,
    ) -> Result<SoftDeleteResult, Error> {
        let col = soft_delete_column.ok_or_else(|| {
            Error::InvalidInput("soft_delete_column is required for adapter dispatch".into())
        })?;
        maintenance::soft_delete_libsql(self.connection(), &table, &pk_column, &pk_values, &col)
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
            "WriteAdapter::undo_soft_delete for LibSQL",
        ))
    }

    async fn dump_database(&self, output_path: String) -> Result<DumpResult, Error> {
        let schema = self.get_schema().await?;
        maintenance::dump_database_libsql(self.connection(), &schema, &output_path).await
    }

    async fn execute_batch(&self, statements: Vec<String>) -> Result<MutationResult, Error> {
        if statements.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No statements to execute".to_string()),
            });
        }

        for statement in &statements {
            self.connection().note_statement(statement);
        }
        self.transaction(|adapter| async move {
            let mut affected_rows = 0usize;
            for stmt in &statements {
                affected_rows += adapter
                    .connection()
                    .execute(stmt, ())
                    .await
                    .map_err(|e| Error::Any(anyhow!("LibSQL execution failed: {e}")))?
                    as usize;
            }
            Ok(MutationResult {
                success: true,
                affected_rows,
                message: Some(format!("Executed {} statements", statements.len())),
            })
        })
        .await
    }
}
