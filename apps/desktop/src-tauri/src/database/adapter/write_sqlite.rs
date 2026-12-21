use anyhow::anyhow;
use async_trait::async_trait;

use super::grid_sql;
use super::read::SqliteAdapter;
use super::result_write::{result_outcome, ResultSyntax, ResultWrite};
use super::write::{
    batch_outcome, delete_outcome, duplicate_outcome, keys_last, require_copyable_columns,
    require_one_row, update_outcome, WriteAdapter,
};
use crate::database::ident::quote_ansi;
use crate::database::maintenance;
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::{json_to_sqlite_value, CellUpdate, MutationResult};
use crate::Error;
use rusqlite::ErrorCode;
use serde_json::{Map, Value};

impl SqliteAdapter {
    fn write_batch<T>(
        &self,
        verb: &str,
        items: Vec<T>,
        write: impl Fn(&rusqlite::Connection, T) -> Result<MutationResult, Error>,
    ) -> Result<MutationResult, Error> {
        let mut conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let tx = conn.transaction().map_err(Error::not_saved)?;
        let requested = items.len();
        let written = items
            .into_iter()
            .try_fold(0, |rows, item| -> Result<usize, Error> {
                Ok(rows + require_one_row(write(&tx, item)?)?)
            });
        let (error, was_not_committed) = match written {
            Ok(rows) => match tx.commit() {
                Ok(()) => return Ok(batch_outcome(verb, rows, requested)),
                Err(error) => {
                    let is_refused = refused_commit(&error);
                    (Error::from(error), is_refused)
                }
            },
            Err(error) => {
                drop(tx);
                (error, true)
            }
        };
        let is_rolled_back = conn.is_autocommit();
        Err(Error::not_saved_if(
            was_not_committed && is_rolled_back,
            error,
        ))
    }
}

/// SQLite answers a COMMIT with these before it writes anything.
fn refused_commit(error: &rusqlite::Error) -> bool {
    matches!(
        error.sqlite_error_code(),
        Some(ErrorCode::ConstraintViolation | ErrorCode::DatabaseBusy)
    )
}

fn update_cell(
    conn: &rusqlite::Connection,
    table: &str,
    schema: Option<&str>,
    pk_column: &str,
    pk_value: Value,
    column: &str,
    new_value: Value,
) -> Result<MutationResult, Error> {
    let query = grid_sql::update_cell_sql(table, schema, column, pk_column);
    let new_val = json_to_sqlite_value(&new_value);
    let pk_val = json_to_sqlite_value(&pk_value);
    let result = conn.execute(
        &query,
        [
            &new_val as &dyn rusqlite::ToSql,
            &pk_val as &dyn rusqlite::ToSql,
        ],
    )?;

    Ok(update_outcome(result))
}

fn insert_row(
    conn: &rusqlite::Connection,
    table: &str,
    row_data: Map<String, Value>,
) -> Result<MutationResult, Error> {
    if row_data.is_empty() {
        return Ok(MutationResult {
            success: false,
            affected_rows: 0,
            message: Some("No data to insert".to_string()),
        });
    }

    let query = grid_sql::insert_row_sql(table, row_data.keys().map(String::as_str));
    let params: Vec<rusqlite::types::Value> = row_data.values().map(json_to_sqlite_value).collect();
    let params_ref: Vec<&dyn rusqlite::ToSql> =
        params.iter().map(|p| p as &dyn rusqlite::ToSql).collect();
    let changes = conn.execute(&query, params_ref.as_slice())?;

    Ok(MutationResult {
        success: changes == 1,
        affected_rows: changes,
        message: Some(format!("Inserted {changes} row(s)")),
    })
}

fn duplicate_row(
    conn: &rusqlite::Connection,
    table: &str,
    pk_column: &str,
    pk_value: Value,
) -> Result<MutationResult, Error> {
    let columns: Vec<String> = conn
        .prepare(grid_sql::COPYABLE_COLUMNS_SQL)?
        .query_map([table, pk_column], |row| row.get::<_, String>(0))?
        .collect::<Result<_, _>>()?;
    require_copyable_columns(&columns)?;

    let query = grid_sql::duplicate_row_sql(&quote_ansi(table), &columns, pk_column);
    let pk_val = json_to_sqlite_value(&pk_value);
    let rows = conn.execute(&query, [&pk_val as &dyn rusqlite::ToSql])?;
    duplicate_outcome(rows, table, pk_column)
}

#[async_trait]
impl WriteAdapter for SqliteAdapter {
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
        self.write_batch("Updated", keys_last(cells, &pk_column), |conn, cell| {
            update_cell(
                conn,
                &table,
                schema.as_deref(),
                &pk_column,
                cell.primary_key_value,
                &cell.column_name,
                cell.new_value,
            )
        })
    }

    async fn insert_rows(
        &self,
        table: String,
        _schema: Option<String>,
        rows: Vec<serde_json::Map<String, serde_json::Value>>,
    ) -> Result<MutationResult, Error> {
        self.write_batch("Inserted", rows, |conn, row| insert_row(conn, &table, row))
    }

    async fn duplicate_rows(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        self.write_batch("Inserted", pk_values, |conn, key| {
            duplicate_row(conn, &table, &pk_column, key)
        })
    }

    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        let write = ResultWrite {
            schema: Some("main".into()),
            ..write
        };
        let (sql, params) = write.statement(ResultSyntax::Sqlite)?;
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("SQLite connection mutex poisoned".into()))?;
        let values = params.iter().map(json_to_sqlite_value);
        let changed = conn.execute(&sql, rusqlite::params_from_iter(values))?;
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
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        update_cell(
            &conn,
            &table,
            schema.as_deref(),
            &pk_column,
            pk_value,
            &column,
            new_value,
        )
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

        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let query =
            grid_sql::delete_rows_sql(&table, schema.as_deref(), &pk_column, pk_values.len());
        let params: Vec<rusqlite::types::Value> =
            pk_values.iter().map(json_to_sqlite_value).collect();
        let params_ref: Vec<&dyn rusqlite::ToSql> =
            params.iter().map(|p| p as &dyn rusqlite::ToSql).collect();
        let total_deleted = conn.execute(&query, params_ref.as_slice())? as usize;

        Ok(delete_outcome(total_deleted))
    }

    async fn insert_row(
        &self,
        table: String,
        _schema: Option<String>,
        row_data: serde_json::Map<String, serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        insert_row(&conn, &table, row_data)
    }

    async fn duplicate_row(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        duplicate_row(&conn, &table, &pk_column, pk_value)
    }

    async fn get_blob_bytes(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
        column: String,
    ) -> Result<Vec<u8>, Error> {
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        let query = grid_sql::select_blob_sql(&table, &column, &pk_column);
        let pk_val = json_to_sqlite_value(&pk_value);
        let bytes = conn.query_row(&query, [&pk_val as &dyn rusqlite::ToSql], |row| {
            row.get::<_, Option<Vec<u8>>>(0)
        });
        match bytes {
            Ok(Some(b)) => Ok(b),
            Ok(None) => Ok(Vec::new()),
            Err(rusqlite::Error::QueryReturnedNoRows) => Err(Error::Any(anyhow!(
                "No row found in \"{}\" where {} matches the provided primary key",
                table,
                pk_column
            ))),
            Err(error) => Err(error.into()),
        }
    }

    async fn truncate_table(
        &self,
        table: String,
        _schema: Option<String>,
        _cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        maintenance::truncate_table_sqlite(&conn, &table)
    }

    async fn truncate_database(
        &self,
        _schema: Option<String>,
        _confirm: bool,
    ) -> Result<TruncateResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::truncate_database for SQLite",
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
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        maintenance::soft_delete_sqlite(&conn, &table, &pk_column, &pk_values, &col)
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
            "WriteAdapter::undo_soft_delete for SQLite",
        ))
    }

    async fn dump_database(&self, output_path: String) -> Result<DumpResult, Error> {
        let conn = self
            .connection()
            .lock()
            .map_err(|_| Error::Internal("Mutex poisoned".into()))?;
        maintenance::dump_database_sqlite(&conn, &output_path)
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    fn setup() -> (SqliteAdapter, Arc<Mutex<rusqlite::Connection>>) {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE t (
                id INTEGER PRIMARY KEY,
                n INTEGER,
                price REAL,
                name TEXT,
                ts TIMESTAMP
            );
            INSERT INTO t (id, n, price, name, ts) VALUES (1, 0, 0, '', NULL);",
        )
        .unwrap();
        let shared = Arc::new(Mutex::new(conn));
        (SqliteAdapter::new(shared.clone()), shared)
    }

    #[tokio::test]
    async fn update_cells_applies_the_whole_batch() {
        let (adapter, shared) = setup();
        let cells = vec![
            CellUpdate {
                primary_key_value: json!(1),
                column_name: "n".into(),
                new_value: json!(7),
            },
            CellUpdate {
                primary_key_value: json!(1),
                column_name: "name".into(),
                new_value: json!("batched"),
            },
        ];

        let result = adapter
            .update_cells("t".into(), None, "id".into(), cells)
            .await
            .unwrap();
        assert_eq!(result.affected_rows, 2);

        let conn = shared.lock().unwrap();
        let (n, name): (i64, String) = conn
            .query_row("SELECT n, name FROM t WHERE id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!((n, name.as_str()), (7, "batched"));
    }

    #[tokio::test]
    async fn update_cells_rolls_back_when_one_write_fails() {
        let (adapter, shared) = setup();
        let cells = vec![
            CellUpdate {
                primary_key_value: json!(1),
                column_name: "n".into(),
                new_value: json!(7),
            },
            CellUpdate {
                primary_key_value: json!(1),
                column_name: "missing_column".into(),
                new_value: json!(1),
            },
        ];

        let result = adapter
            .update_cells("t".into(), None, "id".into(), cells)
            .await;
        assert!(result.is_err());

        let conn = shared.lock().unwrap();
        let n: i64 = conn
            .query_row("SELECT n FROM t WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
        assert!(conn.is_autocommit());
    }

    #[tokio::test]
    async fn update_cells_saves_nothing_when_a_row_is_gone() {
        let (adapter, shared) = setup();
        let cells = [1, 9]
            .map(|id| CellUpdate {
                primary_key_value: json!(id),
                column_name: "n".into(),
                new_value: json!(7),
            })
            .to_vec();
        assert!(adapter
            .update_cells("t".into(), None, "id".into(), cells)
            .await
            .is_err());
        let empty = adapter
            .update_cells("t".into(), None, "id".into(), Vec::new())
            .await
            .unwrap();
        assert!(empty.success);

        let conn = shared.lock().unwrap();
        let n: i64 = conn
            .query_row("SELECT n FROM t WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    #[tokio::test]
    async fn update_cells_changes_the_key_after_the_other_cells_of_the_row() {
        let (adapter, shared) = setup();
        let cells = [("id", json!(2)), ("name", json!("moved"))]
            .map(|(column, new_value)| CellUpdate {
                primary_key_value: json!(1),
                column_name: column.into(),
                new_value,
            })
            .to_vec();
        let result = adapter
            .update_cells("t".into(), None, "id".into(), cells)
            .await
            .unwrap();
        assert_eq!(result.affected_rows, 2);

        let conn = shared.lock().unwrap();
        let name: String = conn
            .query_row("SELECT name FROM t WHERE id = 2", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "moved");
    }

    #[tokio::test]
    async fn insert_rows_rolls_back_when_one_row_fails() {
        let (adapter, shared) = setup();
        let good = json!({ "id": 2, "name": "two" });
        let duplicate_key = json!({ "id": 1, "name": "clash" });
        let rows = vec![
            good.as_object().unwrap().clone(),
            duplicate_key.as_object().unwrap().clone(),
        ];

        let result = adapter.insert_rows("t".into(), None, rows).await;
        assert!(matches!(result, Err(Error::NotSaved(_))));

        let conn = shared.lock().unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM t", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn insert_rows_refused_at_commit_saves_nothing() {
        let (adapter, shared) = setup();
        shared
            .lock()
            .unwrap()
            .execute_batch(
                "PRAGMA foreign_keys = ON;
                 CREATE TABLE child (
                    t_id INTEGER REFERENCES t(id) DEFERRABLE INITIALLY DEFERRED
                 );",
            )
            .unwrap();
        let rows = [1, 9]
            .map(|id| json!({ "t_id": id }).as_object().unwrap().clone())
            .to_vec();

        let result = adapter.insert_rows("child".into(), None, rows).await;
        assert!(matches!(result, Err(Error::NotSaved(_))));

        let conn = shared.lock().unwrap();
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM child", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 0);
    }

    #[tokio::test]
    async fn missing_source_rolls_back_earlier_copies_and_releases_the_connection() {
        let (adapter, shared) = setup();
        let result = adapter
            .duplicate_rows("t".into(), None, "id".into(), vec![json!(1), json!(9)])
            .await;
        assert!(result.is_err());
        let conn = shared.try_lock().unwrap();
        assert!(conn.is_autocommit());
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM t", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    // SQLite (and libSQL, which shares its type-affinity model) must persist
    // edits from the string-shaped values the UI sends, coercing them into the
    // column's type via affinity rather than erroring like a strict engine.
    #[tokio::test]
    async fn update_cell_coerces_string_values_into_column_types() {
        let (adapter, shared) = setup();
        // integer column fed a string -> stored as an integer (affinity)
        adapter
            .update_cell(
                "t".into(),
                None,
                "id".into(),
                json!(1),
                "n".into(),
                json!("123"),
            )
            .await
            .unwrap();
        // text column
        adapter
            .update_cell(
                "t".into(),
                None,
                "id".into(),
                json!(1),
                "name".into(),
                json!("hello"),
            )
            .await
            .unwrap();
        // timestamp column keeps the string form (SQLite has no datetime type)
        adapter
            .update_cell(
                "t".into(),
                None,
                "id".into(),
                json!(1),
                "ts".into(),
                json!("2024-01-01 10:00:00"),
            )
            .await
            .unwrap();

        let conn = shared.lock().unwrap();
        let (n, n_type): (i64, String) = conn
            .query_row("SELECT n, typeof(n) FROM t WHERE id = 1", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(n, 123);
        assert_eq!(n_type, "integer");

        let name: String = conn
            .query_row("SELECT name FROM t WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, "hello");

        let ts: String = conn
            .query_row("SELECT ts FROM t WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ts, "2024-01-01 10:00:00");
    }

    #[tokio::test]
    async fn update_cell_sets_null() {
        let (adapter, shared) = setup();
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
        let name: Option<String> = conn
            .query_row("SELECT name FROM t WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(name, None);
    }

    #[tokio::test]
    async fn writes_respect_the_selected_schema_when_a_temporary_table_shadows_main() {
        let (adapter, shared) = setup();
        shared.lock().unwrap().execute_batch("CREATE TEMP TABLE t (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO temp.t VALUES (1, 'temp');").unwrap();
        adapter
            .update_cell(
                "t".into(),
                Some("main".into()),
                "id".into(),
                json!(1),
                "name".into(),
                json!("main"),
            )
            .await
            .unwrap();
        adapter
            .delete_rows("t".into(), Some("main".into()), "id".into(), vec![json!(1)])
            .await
            .unwrap();
        let conn = shared.lock().unwrap();
        let name: String = conn
            .query_row("SELECT name FROM temp.t", [], |row| row.get(0))
            .unwrap();
        assert_eq!(name, "temp");
        assert_eq!(
            conn.query_row("SELECT COUNT(*) FROM main.t", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            0
        );
    }

    #[tokio::test]
    async fn insert_row_coerces_typed_values() {
        let (adapter, shared) = setup();
        let mut row = serde_json::Map::new();
        row.insert("id".into(), json!(2));
        row.insert("n".into(), json!("456"));
        row.insert("name".into(), json!("world"));
        adapter.insert_row("t".into(), None, row).await.unwrap();

        let conn = shared.lock().unwrap();
        let (n, name): (i64, String) = conn
            .query_row("SELECT n, name FROM t WHERE id = 2", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .unwrap();
        assert_eq!(n, 456);
        assert_eq!(name, "world");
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
