use anyhow::anyhow;
use async_trait::async_trait;

use super::grid_sql;
use super::read::DuckDbAdapter;
use super::result_write::{result_outcome, ResultSyntax, ResultWrite};
use super::write::{
    delete_outcome, duplicate_outcome, require_copyable_columns, update_outcome, WriteAdapter,
};
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::MutationResult;
use crate::Error;

use crate::database::ident::quote_ansi as quote_ident;

/// Error returned when a mutation is attempted against a read-only data-file
/// source (a CSV/Parquet/JSON view).
fn read_only_error() -> Error {
    Error::Any(anyhow!(
        "This is a read-only data file source (CSV/Parquet/JSON). Open it in a writable database to make changes."
    ))
}

fn qualified_table(schema: Option<&str>, table: &str) -> String {
    match schema.filter(|s| !s.is_empty()) {
        Some(schema) => format!("{}.{}", quote_ident(schema), quote_ident(table)),
        None => quote_ident(table),
    }
}

pub(crate) fn json_to_duckdb_value(value: &serde_json::Value) -> duckdb::types::Value {
    use duckdb::types::Value;

    match value {
        serde_json::Value::Null => Value::Null,
        serde_json::Value::Bool(b) => Value::Boolean(*b),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Value::BigInt(i)
            } else {
                Value::Double(n.as_f64().unwrap_or(0.0))
            }
        }
        serde_json::Value::String(s) => Value::Text(s.clone()),
        other => Value::Text(other.to_string()),
    }
}

#[async_trait]
impl WriteAdapter for DuckDbAdapter {
    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        let (sql, params) = write.statement(ResultSyntax::DuckDb)?;
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("DuckDB connection mutex poisoned".into()))?;
        let values = params.iter().map(|value| match value.as_u64() {
            Some(number) if i64::try_from(number).is_err() => duckdb::types::Value::UBigInt(number),
            _ => json_to_duckdb_value(value),
        });
        let changed = conn.execute(&sql, duckdb::params_from_iter(values))?;
        Ok(result_outcome(changed))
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
        if self.is_read_only() {
            return Err(read_only_error());
        }
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let query = format!(
            "UPDATE {} SET {} = ? WHERE {} = ?",
            qualified_table(schema.as_deref(), &table),
            quote_ident(&column),
            quote_ident(&pk_column)
        );
        let params = [
            json_to_duckdb_value(&new_value),
            json_to_duckdb_value(&pk_value),
        ];
        let result = conn.execute(&query, duckdb::params_from_iter(params.iter()))?;

        Ok(update_outcome(result))
    }

    async fn delete_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        if pk_values.is_empty() {
            return Ok(delete_outcome(0));
        }

        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let placeholders: Vec<&str> = pk_values.iter().map(|_| "?").collect();
        let query = format!(
            "DELETE FROM {} WHERE {} IN ({})",
            qualified_table(schema.as_deref(), &table),
            quote_ident(&pk_column),
            placeholders.join(", ")
        );
        let params: Vec<duckdb::types::Value> =
            pk_values.iter().map(json_to_duckdb_value).collect();
        let total_deleted = conn.execute(&query, duckdb::params_from_iter(params.iter()))?;

        Ok(delete_outcome(total_deleted))
    }

    async fn insert_row(
        &self,
        table: String,
        schema: Option<String>,
        row_data: serde_json::Map<String, serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        if row_data.is_empty() {
            return Ok(MutationResult {
                success: false,
                affected_rows: 0,
                message: Some("No data to insert".to_string()),
            });
        }

        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let col_names: String = row_data
            .keys()
            .map(|c| quote_ident(c))
            .collect::<Vec<_>>()
            .join(", ");
        let placeholders: String = std::iter::repeat("?")
            .take(row_data.len())
            .collect::<Vec<_>>()
            .join(", ");
        let query = format!(
            "INSERT INTO {} ({}) VALUES ({})",
            qualified_table(schema.as_deref(), &table),
            col_names,
            placeholders
        );
        let params: Vec<duckdb::types::Value> =
            row_data.values().map(json_to_duckdb_value).collect();
        let changes = conn
            .execute(&query, duckdb::params_from_iter(params.iter()))
            .map_err(Error::not_saved)?;

        Ok(MutationResult {
            success: changes == 1,
            affected_rows: changes as usize,
            message: Some(format!("Inserted {changes} row(s)")),
        })
    }

    async fn duplicate_row(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let schema_name = schema.as_deref().filter(|s| !s.is_empty());
        let columns: Vec<String> = conn
            .prepare(
                "SELECT column_name FROM duckdb_columns() \
                 WHERE table_name = ? AND column_name <> ? AND schema_name = COALESCE(?, current_schema()) \
                 ORDER BY column_index",
            )?
            .query_map(
                duckdb::params![table, pk_column, schema_name],
                |row| row.get::<_, String>(0),
            )?
            .collect::<Result<_, _>>()?;
        require_copyable_columns(&columns)?;

        let query = grid_sql::duplicate_row_sql(
            &qualified_table(schema.as_deref(), &table),
            &columns,
            &pk_column,
        );
        let pk_val = json_to_duckdb_value(&pk_value);
        let rows = conn.execute(&query, duckdb::params_from_iter([pk_val].iter()))?;
        duplicate_outcome(rows, &table, &pk_column)
    }

    async fn truncate_table(
        &self,
        table: String,
        schema: Option<String>,
        _cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let qualified = qualified_table(schema.as_deref(), &table);

        let row_count: i64 = conn
            .query_row(&format!("SELECT COUNT(*) FROM {}", qualified), [], |row| {
                row.get(0)
            })
            .unwrap_or(0);

        conn.execute(&format!("DELETE FROM {}", qualified), [])
            .map_err(|e| Error::Any(anyhow!("Truncate failed: {}", e)))?;

        Ok(TruncateResult {
            success: true,
            affected_rows: row_count as usize,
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
        Err(Error::NotImplemented(
            "WriteAdapter::truncate_database for DuckDB",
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
        if self.is_read_only() {
            return Err(read_only_error());
        }
        let column = soft_delete_column.ok_or_else(|| {
            Error::InvalidInput("soft_delete_column is required for adapter dispatch".into())
        })?;
        if pk_values.is_empty() {
            return Ok(SoftDeleteResult {
                success: true,
                affected_rows: 0,
                message: Some("No rows to soft delete".to_string()),
                deleted_at: chrono::Utc::now().timestamp(),
                undo_window_seconds: 30,
            });
        }

        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let placeholders: Vec<&str> = pk_values.iter().map(|_| "?").collect();
        let query = format!(
            "UPDATE {} SET {col} = CURRENT_TIMESTAMP WHERE {} IN ({}) AND {col} IS NULL",
            qualified_table(schema.as_deref(), &table),
            quote_ident(&pk_column),
            placeholders.join(", "),
            col = quote_ident(&column)
        );
        let params: Vec<duckdb::types::Value> =
            pk_values.iter().map(json_to_duckdb_value).collect();
        let affected = conn.execute(&query, duckdb::params_from_iter(params.iter()))?;
        let deleted_at = chrono::Utc::now().timestamp();

        Ok(SoftDeleteResult {
            success: affected > 0,
            affected_rows: affected,
            message: Some(format!("Soft deleted {} row(s)", affected)),
            deleted_at,
            undo_window_seconds: 30,
        })
    }

    async fn undo_soft_delete(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
        soft_delete_column: String,
    ) -> Result<MutationResult, Error> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        if pk_values.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No rows to restore".to_string()),
            });
        }

        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let placeholders: Vec<&str> = pk_values.iter().map(|_| "?").collect();
        let query = format!(
            "UPDATE {} SET {} = NULL WHERE {} IN ({})",
            qualified_table(schema.as_deref(), &table),
            quote_ident(&soft_delete_column),
            quote_ident(&pk_column),
            placeholders.join(", ")
        );
        let params: Vec<duckdb::types::Value> =
            pk_values.iter().map(json_to_duckdb_value).collect();
        let affected = conn.execute(&query, duckdb::params_from_iter(params.iter()))?;

        Ok(MutationResult {
            success: affected > 0,
            affected_rows: affected,
            message: Some(format!("Restored {} row(s)", affected)),
        })
    }

    async fn dump_database(&self, output_path: String) -> Result<DumpResult, Error> {
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;

        // EXPORT DATABASE writes schema + data (CSV) into a directory
        conn.execute_batch(&format!(
            "EXPORT DATABASE '{}'",
            output_path.replace('\'', "''")
        ))
        .map_err(|e| Error::Any(anyhow!("Failed to dump database: {}", e)))?;

        let table_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM duckdb_tables() WHERE NOT internal",
                [],
                |row| row.get(0),
            )
            .unwrap_or(0);

        Ok(DumpResult {
            success: true,
            file_path: output_path.clone(),
            size_bytes: dir_size(&output_path),
            tables_dumped: table_count as u32,
            rows_dumped: 0,
            message: Some(format!("Database exported to {}", output_path)),
        })
    }

    async fn execute_batch(&self, statements: Vec<String>) -> Result<MutationResult, Error> {
        if self.is_read_only() {
            return Err(read_only_error());
        }
        if statements.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No statements to execute".to_string()),
            });
        }

        let mut conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let tx = conn.transaction()?;
        let mut affected_rows = 0usize;
        for stmt in &statements {
            let rows = tx.execute(stmt.as_str(), [])?;
            affected_rows += rows;
        }
        tx.commit()?;

        Ok(MutationResult {
            success: true,
            affected_rows,
            message: Some(format!("Executed {} statements", statements.len())),
        })
    }
}

fn dir_size(path: &str) -> u64 {
    std::fs::read_dir(path)
        .map(|entries| {
            entries
                .flatten()
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum()
        })
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    fn setup() -> (DuckDbAdapter, Arc<Mutex<duckdb::Connection>>) {
        let conn = duckdb::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE t (
                id INTEGER PRIMARY KEY,
                n INTEGER,
                price DOUBLE,
                name TEXT
            );
            INSERT INTO t VALUES (1, 0, 0, '');",
        )
        .unwrap();
        let shared = Arc::new(Mutex::new(conn));
        (DuckDbAdapter::new(shared.clone()), shared)
    }

    #[tokio::test]
    async fn a_batch_without_a_transaction_reports_what_was_saved() {
        use crate::database::services::mutation::CellUpdate;

        let (adapter, shared) = setup();
        let cells = [1, 9]
            .map(|id| CellUpdate {
                primary_key_value: json!(id),
                column_name: "n".into(),
                new_value: json!(7),
            })
            .to_vec();
        let error = adapter
            .update_cells("t".into(), None, "id".into(), cells)
            .await
            .err()
            .expect("a missing row must fail the batch");
        assert!(error.to_string().contains("1 of 2 writes went through"));

        let conn = shared.lock().unwrap();
        let n: i64 = conn
            .query_row("SELECT n FROM t WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 7);
    }

    #[tokio::test]
    async fn insert_rows_writes_in_order_and_stops_at_the_row_that_fails() {
        let (adapter, shared) = setup();
        let to_rows = |ids: &[i64]| -> Vec<_> {
            ids.iter()
                .map(|id| json!({ "id": id }).as_object().unwrap().clone())
                .collect()
        };

        let error = adapter
            .insert_rows("t".into(), None, to_rows(&[2, 1, 3]))
            .await
            .expect_err("a duplicate key must fail the batch");
        assert!(!matches!(error, Error::NotSaved(_)));
        assert!(error.to_string().contains("1 of 3 writes went through"));

        let error = adapter
            .insert_rows("t".into(), None, to_rows(&[1]))
            .await
            .expect_err("a duplicate key must fail the row");
        assert!(matches!(error, Error::NotSaved(_)));

        let conn = shared.lock().unwrap();
        let total: i64 = conn
            .query_row("SELECT count(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(total, 2);
    }

    #[tokio::test]
    async fn update_cell_and_set_null() {
        let (adapter, shared) = setup();

        adapter
            .update_cell(
                "t".into(),
                None,
                "id".into(),
                json!(1),
                "n".into(),
                json!(123),
            )
            .await
            .unwrap();
        adapter
            .update_cell(
                "t".into(),
                None,
                "id".into(),
                json!(1),
                "name".into(),
                json!(null),
            )
            .await
            .unwrap();

        let conn = shared.lock().unwrap();
        let (n, name): (i64, Option<String>) = conn
            .query_row("SELECT n, name FROM t WHERE id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(n, 123);
        assert_eq!(name, None);
    }

    #[tokio::test]
    async fn insert_delete_and_duplicate() {
        let (adapter, shared) = setup();

        let mut row = serde_json::Map::new();
        row.insert("id".into(), json!(2));
        row.insert("n".into(), json!(456));
        row.insert("name".into(), json!("world"));
        adapter.insert_row("t".into(), None, row).await.unwrap();

        // DuckDB has no autoincrement, so duplicating a PK-only-different row
        // fails on the NOT NULL pk — verify duplicate_row reads the row first
        let err = adapter
            .duplicate_row("t".into(), None, "id".into(), json!(99))
            .await
            .unwrap_err();
        assert!(err.to_string().contains("No row found"));

        let result = adapter
            .delete_rows("t".into(), None, "id".into(), vec![json!(2)])
            .await
            .unwrap();
        assert_eq!(result.affected_rows, 1);

        let conn = shared.lock().unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn truncate_table_reports_removed_rows() {
        let (adapter, shared) = setup();

        let result = adapter
            .truncate_table("t".into(), None, None)
            .await
            .unwrap();
        assert!(result.success);
        assert_eq!(result.affected_rows, 1);

        let conn = shared.lock().unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[tokio::test]
    async fn read_only_adapter_refuses_mutations() {
        let conn = duckdb::Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE t (id INTEGER, name TEXT); INSERT INTO t VALUES (1,'a');")
            .unwrap();
        let shared = Arc::new(Mutex::new(conn));
        let adapter = DuckDbAdapter::new_with_read_only(shared.clone(), true);

        let mut row = serde_json::Map::new();
        row.insert("id".into(), json!(2));
        let insert = adapter.insert_row("t".into(), None, row).await;
        assert!(insert.is_err());
        assert!(insert.unwrap_err().to_string().contains("read-only"));

        let update = adapter
            .update_cell(
                "t".into(),
                None,
                "id".into(),
                json!(1),
                "name".into(),
                json!("x"),
            )
            .await;
        assert!(update.is_err());

        let delete = adapter
            .delete_rows("t".into(), None, "id".into(), vec![json!(1)])
            .await;
        assert!(delete.is_err());

        // Table contents are untouched.
        let conn = shared.lock().unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn execute_batch_runs_in_transaction() {
        let (adapter, shared) = setup();

        adapter
            .execute_batch(vec![
                "INSERT INTO t VALUES (10, 1, 1.0, 'a')".into(),
                "INSERT INTO t VALUES (11, 2, 2.0, 'b')".into(),
            ])
            .await
            .unwrap();

        let conn = shared.lock().unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 3);
    }

    // The full grid mutation sequence the studio issues, end to end through
    // the real adapter: insert → update → delete → truncate, asserting
    // affected_rows at each step and reading the data back.
    #[tokio::test]
    async fn full_mutation_lifecycle() {
        let (adapter, shared) = setup();

        let mut row = serde_json::Map::new();
        row.insert("id".into(), json!(10));
        row.insert("n".into(), json!(1));
        row.insert("name".into(), json!("alpha"));
        let inserted = adapter.insert_row("t".into(), None, row).await.unwrap();
        assert!(inserted.success);
        assert_eq!(inserted.affected_rows, 1);

        let updated = adapter
            .update_cell(
                "t".into(),
                None,
                "id".into(),
                json!(10),
                "name".into(),
                json!("beta"),
            )
            .await
            .unwrap();
        assert_eq!(updated.affected_rows, 1);
        {
            let conn = shared.lock().unwrap();
            let name: String = conn
                .query_row("SELECT name FROM t WHERE id = 10", [], |r| r.get(0))
                .unwrap();
            assert_eq!(name, "beta");
        }

        let deleted = adapter
            .delete_rows("t".into(), None, "id".into(), vec![json!(10)])
            .await
            .unwrap();
        assert_eq!(deleted.affected_rows, 1);
        {
            let conn = shared.lock().unwrap();
            let remaining: i64 = conn
                .query_row("SELECT COUNT(*) FROM t WHERE id = 10", [], |r| r.get(0))
                .unwrap();
            assert_eq!(remaining, 0);
        }

        let truncated = adapter
            .truncate_table("t".into(), None, None)
            .await
            .unwrap();
        assert!(truncated.success);
        let conn = shared.lock().unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }
}
