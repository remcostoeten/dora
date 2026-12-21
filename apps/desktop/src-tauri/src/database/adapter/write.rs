//! Per-driver write trait.
//!
//! Phase 5b: Real implementations ported from `database/services/mutation.rs`
//! and `database/maintenance.rs`. Each driver's impl lives in its own submodule
//! (`write_postgres.rs`, `write_sqlite.rs`, `write_mysql.rs`, `write_libsql.rs`).

use async_trait::async_trait;

use super::result_write::ResultWrite;
use crate::{
    database::{
        maintenance::{DumpResult, SoftDeleteResult, TruncateResult},
        services::mutation::{CellUpdate, MutationResult},
    },
    Error,
};

/// Write-half of a driver adapter. Every method maps 1:1 to a Tauri command
/// in `database/commands/mutation.rs` minus the `connection_id` parameter —
/// the adapter already owns the driver handle.
#[async_trait]
pub trait WriteAdapter: Send + Sync {
    /// Edits one cell or deletes one row that a SQL result shows. The database
    /// decides whether exactly that row is still there; otherwise nothing changes.
    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error>;

    /// Whether a failed batch leaves nothing behind. Adapters that override the
    /// batch methods below with a transaction return true.
    fn batches_are_atomic(&self) -> bool {
        false
    }

    async fn insert_row(
        &self,
        table: String,
        schema: Option<String>,
        row_data: serde_json::Map<String, serde_json::Value>,
    ) -> Result<MutationResult, Error>;

    async fn update_cell(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
        column: String,
        new_value: serde_json::Value,
    ) -> Result<MutationResult, Error>;

    /// Applies many cell writes in one call, each addressed by the key its row
    /// has before the batch. The default has no rollback, so a failure can leave
    /// part of the batch applied and says so in its error; adapters that can
    /// write a batch atomically override it.
    async fn update_cells(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        cells: Vec<CellUpdate>,
    ) -> Result<MutationResult, Error> {
        update_cells_without_transaction(self, &table, schema.as_deref(), &pk_column, cells).await
    }

    /// Inserts many rows in one call, with the same contract as
    /// [`WriteAdapter::update_cells`]. The default writes in order and stops at
    /// the first failure. The error is [`Error::NotSaved`] only when the engine
    /// proved that no row was saved.
    async fn insert_rows(
        &self,
        table: String,
        schema: Option<String>,
        rows: Vec<serde_json::Map<String, serde_json::Value>>,
    ) -> Result<MutationResult, Error> {
        insert_rows_without_transaction(self, &table, schema.as_deref(), rows).await
    }

    async fn delete_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error>;

    async fn duplicate_row(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error>;

    /// Copies many rows in one call, each inside the database. The default
    /// stops at the first failure, with the same contract as
    /// [`WriteAdapter::update_cells`].
    async fn duplicate_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        duplicate_rows_without_transaction(self, &table, schema.as_deref(), &pk_column, pk_values)
            .await
    }

    async fn truncate_table(
        &self,
        table: String,
        schema: Option<String>,
        cascade: Option<bool>,
    ) -> Result<TruncateResult, Error>;

    async fn truncate_database(
        &self,
        schema: Option<String>,
        confirm: bool,
    ) -> Result<TruncateResult, Error>;

    async fn soft_delete_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
        soft_delete_column: Option<String>,
    ) -> Result<SoftDeleteResult, Error>;

    async fn undo_soft_delete(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
        soft_delete_column: String,
    ) -> Result<MutationResult, Error>;

    async fn dump_database(&self, output_path: String) -> Result<DumpResult, Error>;

    async fn execute_batch(&self, statements: Vec<String>) -> Result<MutationResult, Error>;

    /// Re-select a single binary cell and return its raw bytes.
    ///
    /// The data grid renders blobs as a display string (`describe_blob`), which
    /// discards the original bytes; "Copy as base64" / "Save to file" need them
    /// back. The cell is addressed by primary key, reusing the same parameter
    /// binding as the other write methods so the lookup is injection-safe.
    ///
    /// Drivers without a meaningful binary type (or not yet wired) return
    /// [`Error::NotImplemented`].
    async fn get_blob_bytes(
        &self,
        _table: String,
        _schema: Option<String>,
        _pk_column: String,
        _pk_value: serde_json::Value,
        _column: String,
    ) -> Result<Vec<u8>, Error> {
        Err(Error::NotImplemented("WriteAdapter::get_blob_bytes"))
    }
}

pub(super) fn update_outcome(affected_rows: usize) -> MutationResult {
    MutationResult {
        success: affected_rows == 1,
        affected_rows,
        message: Some(match affected_rows {
            0 => "The row was not updated. It may have been deleted or its key changed.".into(),
            1 => "Updated 1 row(s)".into(),
            rows => format!("The primary key matched {rows} rows instead of one."),
        }),
    }
}

/// A row that was already gone needs no delete, so only `affected_rows` tells
/// how many rows this delete removed.
pub(super) fn delete_outcome(affected_rows: usize) -> MutationResult {
    MutationResult {
        success: true,
        affected_rows,
        message: Some(format!("Deleted {affected_rows} row(s)")),
    }
}

/// A batch succeeds when every requested write happened, so an empty one does.
pub(super) fn batch_outcome(verb: &str, written: usize, requested: usize) -> MutationResult {
    MutationResult {
        success: written == requested,
        affected_rows: written,
        message: Some(if written == requested {
            format!("{verb} {written} row(s)")
        } else {
            format!("{verb} {written} of {requested} row(s)")
        }),
    }
}

/// Fails unless a write inside a batch touched exactly one row.
pub(super) fn require_one_row(result: MutationResult) -> Result<usize, Error> {
    if result.success && result.affected_rows == 1 {
        return Ok(1);
    }
    let message = result
        .message
        .unwrap_or_else(|| format!("Changed {} rows instead of one.", result.affected_rows));
    Err(Error::Any(anyhow::anyhow!(message)))
}

/// Moves key changes to the end, because the other edits of those rows still
/// use the old key.
pub(super) fn keys_last(mut cells: Vec<CellUpdate>, pk_column: &str) -> Vec<CellUpdate> {
    cells.sort_by_key(|cell| cell.column_name == pk_column);
    cells
}

fn partly_saved(error: Error, written: usize, requested: usize) -> Error {
    if written == 0 {
        return error;
    }
    let reason = error.to_string();
    Error::Any(anyhow::anyhow!(
        "{}. Part of the change may have been saved: {written} of {requested} writes went through.",
        reason.trim_end_matches('.')
    ))
}

/// Every write that was sent has finished by now, so a caller that reads the
/// rows back sees what was saved.
fn settle_batch(
    verb: &str,
    requested: usize,
    results: Vec<Result<usize, Error>>,
) -> Result<MutationResult, Error> {
    let written = results.iter().filter(|result| result.is_ok()).count();
    match results.into_iter().find_map(Result::err) {
        Some(error) => Err(partly_saved(error, written, requested)),
        None => Ok(batch_outcome(verb, written, requested)),
    }
}

pub(super) async fn write_cell<A: WriteAdapter + ?Sized>(
    adapter: &A,
    table: &str,
    schema: Option<&str>,
    pk_column: &str,
    cell: CellUpdate,
) -> Result<usize, Error> {
    let result = adapter
        .update_cell(
            table.to_string(),
            schema.map(str::to_string),
            pk_column.to_string(),
            cell.primary_key_value,
            cell.column_name,
            cell.new_value,
        )
        .await?;
    require_one_row(result)
}

pub(super) async fn write_row<A: WriteAdapter + ?Sized>(
    adapter: &A,
    table: &str,
    schema: Option<&str>,
    row: serde_json::Map<String, serde_json::Value>,
) -> Result<usize, Error> {
    let result = adapter
        .insert_row(table.to_string(), schema.map(str::to_string), row)
        .await?;
    let saved_nothing = result.affected_rows == 0;
    require_one_row(result).map_err(|error| Error::not_saved_if(saved_nothing, error))
}

async fn update_cells_without_transaction<A: WriteAdapter + ?Sized>(
    adapter: &A,
    table: &str,
    schema: Option<&str>,
    pk_column: &str,
    cells: Vec<CellUpdate>,
) -> Result<MutationResult, Error> {
    let requested = cells.len();
    let (key_cells, cells): (Vec<_>, Vec<_>) = cells
        .into_iter()
        .partition(|cell| cell.column_name == pk_column);
    let mut results = futures_util::future::join_all(
        cells
            .into_iter()
            .map(|cell| write_cell(adapter, table, schema, pk_column, cell)),
    )
    .await;
    for cell in key_cells {
        if results.iter().any(Result::is_err) {
            break;
        }
        results.push(write_cell(adapter, table, schema, pk_column, cell).await);
    }
    settle_batch("Updated", requested, results)
}

async fn insert_rows_without_transaction<A: WriteAdapter + ?Sized>(
    adapter: &A,
    table: &str,
    schema: Option<&str>,
    rows: Vec<serde_json::Map<String, serde_json::Value>>,
) -> Result<MutationResult, Error> {
    let requested = rows.len();
    let mut results = Vec::with_capacity(requested);
    for row in rows {
        let inserted = write_row(adapter, table, schema, row).await;
        let failed = inserted.is_err();
        results.push(inserted);
        if failed {
            break;
        }
    }
    settle_batch("Inserted", requested, results)
}

async fn duplicate_rows_without_transaction<A: WriteAdapter + ?Sized>(
    adapter: &A,
    table: &str,
    schema: Option<&str>,
    pk_column: &str,
    pk_values: Vec<serde_json::Value>,
) -> Result<MutationResult, Error> {
    let requested = pk_values.len();
    let mut results = Vec::with_capacity(requested);
    for pk_value in pk_values {
        let copied = adapter
            .duplicate_row(
                table.to_string(),
                schema.map(str::to_string),
                pk_column.to_string(),
                pk_value,
            )
            .await
            .and_then(require_one_row);
        let failed = copied.is_err();
        results.push(copied);
        if failed {
            break;
        }
    }
    settle_batch("Inserted", requested, results)
}

/// Turns the row count of an in-database row copy into the command result.
pub(super) fn duplicate_outcome(
    rows: usize,
    table: &str,
    pk_column: &str,
) -> Result<MutationResult, Error> {
    if rows == 0 {
        return Err(Error::Any(anyhow::anyhow!(
            "No row found in \"{}\" where {} matches the provided primary key",
            table,
            pk_column
        )));
    }
    Ok(MutationResult {
        success: true,
        affected_rows: rows,
        message: Some(format!("Inserted {} row(s)", rows)),
    })
}

pub(super) fn require_copyable_columns(columns: &[String]) -> Result<(), Error> {
    if columns.is_empty() {
        return Err(Error::Any(anyhow::anyhow!(
            "Cannot duplicate row because only the primary key column is available"
        )));
    }
    Ok(())
}

// -----------------------------------------------------------------------------
// Factory — mirrors `adapter_from_client` in read.rs
// -----------------------------------------------------------------------------

pub type BoxedWriteAdapter = Box<dyn WriteAdapter>;

pub fn write_adapter_from_client(
    client: &crate::database::types::DatabaseClient,
) -> BoxedWriteAdapter {
    use super::read::{
        D1Adapter, LibSqlAdapter, MssqlAdapter, MySqlAdapter, PostgresAdapter, PosthogAdapter,
        SqliteAdapter,
    };

    match client {
        crate::database::types::DatabaseClient::Postgres {
            client,
            use_simple_query,
            dialect,
            ..
        } => Box::new(PostgresAdapter::new(
            client.clone(),
            *use_simple_query,
            *dialect,
        )),
        crate::database::types::DatabaseClient::MySQL { pool, dialect } => {
            Box::new(MySqlAdapter::new(pool.clone(), *dialect))
        }
        crate::database::types::DatabaseClient::SQLite { connection } => {
            Box::new(SqliteAdapter::new(connection.clone()))
        }
        crate::database::types::DatabaseClient::DuckDB { connection, .. } => Box::new(
            crate::database::adapter::DuckDbConnAdapter::new(connection.clone()),
        ),
        crate::database::types::DatabaseClient::LibSQL { connection } => {
            Box::new(LibSqlAdapter::new(connection.clone()))
        }
        crate::database::types::DatabaseClient::D1 { http } => {
            Box::new(D1Adapter::new(http.clone()))
        }
        crate::database::types::DatabaseClient::Posthog { http } => {
            Box::new(PosthogAdapter::new(http.clone()))
        }
        crate::database::types::DatabaseClient::Mssql { client } => {
            Box::new(MssqlAdapter::new(client.clone()))
        }
    }
}
