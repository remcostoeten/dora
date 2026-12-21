//! Cloudflare D1 write adapter.
//!
//! D1 is the SQLite dialect over an HTTP transport. The SQL this builds mirrors
//! `write_libsql.rs` (identifier quoting, `?` placeholders), but every statement
//! is executed via `D1Http::query`, which autocommits each call — D1 has no
//! interactive transactions, so `execute_batch` runs statements sequentially
//! rather than wrapping them in `BEGIN/COMMIT`.

use async_trait::async_trait;
use serde_json::Value;

use super::grid_sql;
use super::read::D1Adapter;
use super::result_write::{result_outcome, ResultSyntax, ResultWrite};
use super::write::{duplicate_outcome, require_copyable_columns, WriteAdapter};
use crate::database::ident::quote_ansi;
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::MutationResult;
use crate::Error;

/// Runs a single statement over HTTP and returns the rows it produced (empty for
/// writes) plus the `changes` counter from `meta`.
async fn run(
    adapter: &D1Adapter,
    sql: &str,
    params: Vec<Value>,
) -> Result<(Vec<crate::database::d1::D1Row>, usize), Error> {
    let result_sets = adapter.http().query(sql, params).await?;
    match result_sets.into_iter().next() {
        Some(set) => {
            let changes = set.meta.changes as usize;
            Ok((set.results, changes))
        }
        None => Ok((Vec::new(), 0)),
    }
}

#[async_trait]
impl WriteAdapter for D1Adapter {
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
        let params: Vec<Value> = row_data.values().cloned().collect();

        let (_rows, changes) = run(self, &query, params).await?;
        Ok(MutationResult {
            success: changes == 1,
            affected_rows: changes,
            message: Some(format!("Inserted {changes} row(s)")),
        })
    }

    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        let write = ResultWrite {
            schema: None,
            ..write
        };
        let (sql, params) = write.statement(ResultSyntax::Sqlite)?;
        let (_, changes) = run(self, &sql, params).await?;
        // D1 also counts rows changed by triggers and cascades; the statement itself reaches one row.
        Ok(result_outcome(changes.min(1)))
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
        let (_rows, changes) = run(self, &query, vec![new_value, pk_value]).await?;
        Ok(MutationResult {
            success: changes > 0,
            affected_rows: changes,
            message: if changes > 0 {
                Some(format!("Updated {} row(s)", changes))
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

        let query =
            grid_sql::delete_rows_sql(&table, schema.as_deref(), &pk_column, pk_values.len());
        let (_rows, changes) = run(self, &query, pk_values).await?;
        Ok(MutationResult {
            success: changes > 0,
            affected_rows: changes,
            message: Some(format!("Deleted {} row(s)", changes)),
        })
    }

    async fn duplicate_row(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let (rows, _changes) = run(
            self,
            grid_sql::COPYABLE_COLUMNS_SQL,
            vec![
                Value::String(table.clone()),
                Value::String(pk_column.clone()),
            ],
        )
        .await?;
        let columns: Vec<String> = rows
            .iter()
            .filter_map(|row| row.get("name").and_then(Value::as_str).map(str::to_string))
            .collect();
        require_copyable_columns(&columns)?;

        let query = grid_sql::duplicate_row_sql(&quote_ansi(&table), &columns, &pk_column);
        let (_rows, changes) = run(self, &query, vec![pk_value]).await?;
        duplicate_outcome(changes, &table, &pk_column)
    }

    async fn truncate_table(
        &self,
        table: String,
        _schema: Option<String>,
        _cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        // SQLite/D1 has no TRUNCATE; an unfiltered DELETE is the equivalent.
        let query = grid_sql::delete_all_sql(&table);
        let (_rows, changes) = run(self, &query, Vec::new()).await?;
        Ok(TruncateResult {
            success: true,
            affected_rows: changes,
            tables_truncated: vec![table],
            message: Some(format!("Deleted {} row(s)", changes)),
        })
    }

    async fn truncate_database(
        &self,
        _schema: Option<String>,
        _confirm: bool,
    ) -> Result<TruncateResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::truncate_database for Cloudflare D1",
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
        Err(Error::NotImplemented(
            "WriteAdapter::soft_delete_rows for Cloudflare D1",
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
        Err(Error::NotImplemented(
            "WriteAdapter::undo_soft_delete for Cloudflare D1",
        ))
    }

    async fn dump_database(&self, _output_path: String) -> Result<DumpResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::dump_database for Cloudflare D1",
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

        // D1 autocommits each /query call, so there is no interactive
        // transaction to wrap the batch in — run each statement in order.
        let mut affected_rows = 0usize;
        for stmt in &statements {
            let (_rows, changes) = run(self, stmt, Vec::new()).await?;
            affected_rows += changes;
        }

        Ok(MutationResult {
            success: true,
            affected_rows,
            message: Some(format!("Executed {} statements", statements.len())),
        })
    }
}
