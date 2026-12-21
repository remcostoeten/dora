use async_trait::async_trait;
use tiberius::Query;

use super::read::MssqlAdapter;
use super::result_write::{result_outcome, ResultSyntax, ResultWrite};
use super::write::{duplicate_outcome, require_copyable_columns, WriteAdapter};
use crate::database::ident::{qualified_mssql, quote_mssql};
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::mssql::{execute::run_counted, mssql_error, MssqlClient};
use crate::database::services::mutation::MutationResult;
use crate::Error;

fn bind_json(query: &mut Query<'_>, value: &serde_json::Value) {
    match value {
        serde_json::Value::Null => query.bind(None::<&str>),
        serde_json::Value::Bool(b) => query.bind(*b),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                query.bind(i)
            } else if let Some(f) = n.as_f64() {
                query.bind(f)
            } else {
                query.bind(n.to_string())
            }
        }
        serde_json::Value::String(s) => query.bind(s.clone()),
        other => query.bind(other.to_string()),
    }
}

fn placeholders(start: usize, count: usize) -> String {
    (start..start + count)
        .map(|i| format!("@P{}", i))
        .collect::<Vec<_>>()
        .join(", ")
}

async fn execute(
    client: &mut MssqlClient,
    sql: String,
    values: &[&serde_json::Value],
    context: &str,
) -> Result<usize, Error> {
    let mut query = Query::new(sql);
    for value in values {
        bind_json(&mut query, value);
    }
    let result = query
        .execute(client)
        .await
        .map_err(|e| mssql_error(context, e))?;
    Ok(result.total() as usize)
}

fn not_implemented(operation: &'static str) -> Error {
    Error::NotImplemented(operation)
}

#[async_trait]
impl WriteAdapter for MssqlAdapter {
    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        let (sql, params) = write.statement(ResultSyntax::SqlServer)?;
        // @@ROWCOUNT ignores rows touched by triggers and still works under SET NOCOUNT ON.
        let mut query = Query::new(format!("{sql}; SELECT CAST(@@ROWCOUNT AS BIGINT)"));
        for value in &params {
            bind_json(&mut query, value);
        }
        let mut client = self.client().lock().await;
        let results = query
            .query(&mut *client)
            .await
            .map_err(|e| mssql_error("write failed", e))?
            .into_results()
            .await
            .map_err(|e| mssql_error("write failed", e))?;
        let changed: i64 = results
            .last()
            .and_then(|rows| rows.first())
            .and_then(|row| row.get(0))
            .ok_or_else(|| Error::Internal("SQL Server did not report the write count".into()))?;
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
        let sql = format!(
            "UPDATE {} SET {} = @P1 WHERE {} = @P2",
            qualified_mssql(schema.as_deref(), &table),
            quote_mssql(&column),
            quote_mssql(&pk_column)
        );
        let mut client = self.client().lock().await;
        let updated = execute(&mut *client, sql, &[&new_value, &pk_value], "update failed").await?;

        Ok(MutationResult {
            success: updated > 0,
            affected_rows: updated,
            message: if updated > 0 {
                Some(format!("Updated {} row(s)", updated))
            } else {
                Some("No rows were updated".to_string())
            },
        })
    }

    async fn delete_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if pk_values.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No rows to delete".to_string()),
            });
        }

        let sql = format!(
            "DELETE FROM {} WHERE {} IN ({})",
            qualified_mssql(schema.as_deref(), &table),
            quote_mssql(&pk_column),
            placeholders(1, pk_values.len())
        );
        let values: Vec<&serde_json::Value> = pk_values.iter().collect();
        let mut client = self.client().lock().await;
        let deleted = execute(&mut *client, sql, &values, "delete failed").await?;

        Ok(MutationResult {
            success: deleted > 0,
            affected_rows: deleted,
            message: Some(format!("Deleted {} row(s)", deleted)),
        })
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

        let columns = row_data
            .keys()
            .map(|column| quote_mssql(column))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            qualified_mssql(schema.as_deref(), &table),
            columns,
            placeholders(1, row_data.len())
        );
        let values: Vec<&serde_json::Value> = row_data.values().collect();
        let mut client = self.client().lock().await;
        let rows = execute(&mut *client, sql, &values, "insert failed").await?;

        Ok(MutationResult {
            success: true,
            affected_rows: rows,
            message: if rows == 1 {
                Some("Inserted 1 row".to_string())
            } else {
                Some(format!("Inserted {} row(s)", rows))
            },
        })
    }

    async fn duplicate_row(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let qualified_table = qualified_mssql(schema.as_deref(), &table);
        let mut client = self.client().lock().await;

        let mut lookup = Query::new(
            "SELECT c.name FROM sys.columns c \
             WHERE c.object_id = OBJECT_ID(@P1) AND c.name <> @P2 \
             AND c.is_identity = 0 AND c.is_computed = 0 \
             AND TYPE_NAME(c.system_type_id) NOT IN ('timestamp', 'rowversion') \
             ORDER BY c.column_id",
        );
        lookup.bind(qualified_table.clone());
        lookup.bind(pk_column.clone());
        let columns: Vec<String> = lookup
            .query(&mut *client)
            .await
            .map_err(|e| mssql_error("duplicate lookup failed", e))?
            .into_first_result()
            .await
            .map_err(|e| mssql_error("duplicate lookup failed", e))?
            .iter()
            .filter_map(|row| row.try_get::<&str, _>(0).ok().flatten().map(str::to_string))
            .collect();
        require_copyable_columns(&columns)?;

        let column_list = columns
            .iter()
            .map(|column| quote_mssql(column))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!(
            "INSERT INTO {qualified_table} ({column_list}) SELECT {column_list} FROM {qualified_table} WHERE {} = @P1",
            quote_mssql(&pk_column)
        );
        let copied = execute(&mut *client, sql, &[&pk_value], "duplicate failed").await?;
        duplicate_outcome(copied, &table, &pk_column)
    }

    async fn get_blob_bytes(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
        column: String,
    ) -> Result<Vec<u8>, Error> {
        let qualified_table = qualified_mssql(schema.as_deref(), &table);
        let mut query = Query::new(format!(
            "SELECT TOP (1) {} FROM {} WHERE {} = @P1",
            quote_mssql(&column),
            qualified_table,
            quote_mssql(&pk_column)
        ));
        bind_json(&mut query, &pk_value);

        let mut client = self.client().lock().await;
        let row = query
            .query(&mut *client)
            .await
            .map_err(|e| mssql_error("blob lookup failed", e))?
            .into_row()
            .await
            .map_err(|e| mssql_error("blob lookup failed", e))?
            .ok_or_else(|| {
                Error::Any(anyhow::anyhow!(
                    "No row found in {} where {} matches the provided primary key",
                    qualified_table,
                    pk_column
                ))
            })?;
        Ok(row
            .try_get::<&[u8], _>(0)
            .ok()
            .flatten()
            .map(<[u8]>::to_vec)
            .unwrap_or_default())
    }

    async fn truncate_table(
        &self,
        table: String,
        schema: Option<String>,
        _cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        let qualified_table = qualified_mssql(schema.as_deref(), &table);
        let mut client = self.client().lock().await;

        let row_count = client
            .simple_query(format!("SELECT COUNT_BIG(*) FROM {}", qualified_table))
            .await
            .map_err(|e| mssql_error("row count failed", e))?
            .into_row()
            .await
            .map_err(|e| mssql_error("row count failed", e))?
            .and_then(|row| row.try_get::<i64, _>(0).ok().flatten())
            .unwrap_or(0)
            .max(0) as usize;

        client
            .simple_query(format!("TRUNCATE TABLE {}", qualified_table))
            .await
            .map_err(|e| mssql_error("truncate failed", e))?
            .into_results()
            .await
            .map_err(|e| mssql_error("truncate failed", e))?;

        Ok(TruncateResult {
            success: true,
            affected_rows: row_count,
            tables_truncated: vec![table.clone()],
            message: Some(format!(
                "Truncated table '{}', removed {} rows",
                table, row_count
            )),
        })
    }

    async fn truncate_database(
        &self,
        _schema: Option<String>,
        _confirm: bool,
    ) -> Result<TruncateResult, Error> {
        Err(not_implemented(
            "WriteAdapter::truncate_database for SQL Server",
        ))
    }

    async fn soft_delete_rows(
        &self,
        _table: String,
        _schema: Option<String>,
        _pk_column: String,
        _pk_values: Vec<serde_json::Value>,
        _soft_delete_column: Option<String>,
    ) -> Result<SoftDeleteResult, Error> {
        Err(not_implemented(
            "WriteAdapter::soft_delete_rows for SQL Server",
        ))
    }

    async fn undo_soft_delete(
        &self,
        _table: String,
        _schema: Option<String>,
        _pk_column: String,
        _pk_values: Vec<serde_json::Value>,
        _soft_delete_column: String,
    ) -> Result<MutationResult, Error> {
        Err(not_implemented(
            "WriteAdapter::undo_soft_delete for SQL Server",
        ))
    }

    async fn dump_database(&self, _output_path: String) -> Result<DumpResult, Error> {
        Err(not_implemented(
            "WriteAdapter::dump_database for SQL Server",
        ))
    }

    async fn execute_batch(&self, statements: Vec<String>) -> Result<MutationResult, Error> {
        if statements.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No statements to execute".to_string()),
            });
        }

        let mut client = self.client().lock().await;
        client
            .simple_query("BEGIN TRANSACTION")
            .await
            .map_err(|e| mssql_error("transaction start failed", e))?
            .into_results()
            .await
            .map_err(|e| mssql_error("transaction start failed", e))?;

        let mut affected_rows = 0usize;
        let mut failure = None;
        for statement in &statements {
            match run_counted(&mut *client, statement).await {
                Ok(rows) => affected_rows += rows,
                Err(e) => {
                    failure = Some(e);
                    break;
                }
            }
        }

        let finish = if failure.is_some() {
            "IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION"
        } else {
            "COMMIT TRANSACTION"
        };
        let finished = match client.simple_query(finish).await {
            Ok(stream) => stream.into_results().await.map(|_| ()),
            Err(e) => Err(e),
        };

        if let Some(e) = failure {
            return Err(e);
        }
        finished.map_err(|e| mssql_error("commit failed", e))?;

        Ok(MutationResult {
            success: true,
            affected_rows,
            message: Some(format!("Executed {} statements", statements.len())),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_placeholders_from_start() {
        assert_eq!(placeholders(1, 3), "@P1, @P2, @P3");
        assert_eq!(placeholders(2, 1), "@P2");
    }
}
