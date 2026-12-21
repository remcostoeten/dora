//! Background exact row counts.
//!
//! Schema introspection returns immediately with whatever estimates the engine
//! keeps (`pg_class.reltuples`, `information_schema.TABLES.TABLE_ROWS`,
//! `duckdb_tables().estimated_size`) and leaves unknown or zero estimates as
//! they are. This module owns the follow-up: a per-connection background task
//! that runs batched exact `COUNT(*)` queries for those tables, patches the
//! cached `Arc<DatabaseSchema>` in place and emits
//! [`SCHEMA_ROW_COUNTS_EVENT`] so the frontend refetches the (now patched)
//! cache. Keeping counts off the introspection critical path is what lets a
//! cloud connection paint its sidebar in one round trip instead of counting
//! every table first.
//!
//! Cancellation is a generation counter: every full schema invalidation or
//! teardown calls [`RowCountRefresher::cancel`], which bumps the connection's
//! generation and aborts the running task. A task compares its spawn-time
//! generation before patching, so a stale result is discarded rather than
//! resurrecting a dropped schema entry.
//!
//! [`RowCountRefresher::recount`] counts single tables again after a write whose
//! effect on the row count is unknown.
//!
//! Counted tables are remembered per generation. An empty table counts to
//! exactly zero, which still matches [`pending_counts`], so without that memory
//! the emit → frontend refetch → `schedule` cycle would recount forever.

use std::collections::HashSet;
use std::sync::Arc;

use dashmap::{mapref::entry::Entry, DashMap};
use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager};
use uuid::Uuid;

use crate::database::ident::{qualified_ansi, qualified_mysql};
use crate::database::types::{Database, DatabaseSchema, TableInfo};
use crate::AppState;

pub const SCHEMA_ROW_COUNTS_EVENT: &str = "schema-row-counts-updated";

/// Tables per UNION ALL count statement for the server engines.
const COUNT_BATCH_SIZE: usize = 50;
/// Smaller batches for SQLite so the connection mutex is released between
/// batches and interactive queries can interleave.
const SQLITE_COUNT_BATCH_SIZE: usize = 25;
/// Upper bound on one whole count run; a hung remote must not zombie the task.
const COUNT_RUN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(180);

/// Quiet time on a connection before queued recounts start.
const RECOUNT_DELAY: std::time::Duration = std::time::Duration::from_millis(250);

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct PendingCount {
    pub schema: String,
    pub table: String,
}

/// Tables whose estimate is unknown or zero. Zero is included because a stale
/// stats source (Neon resets `pg_stat`; MySQL samples lazily) reports exactly
/// zero, and counting a genuinely empty table is cheap.
pub fn pending_counts(schema: &DatabaseSchema) -> Vec<PendingCount> {
    schema
        .tables
        .iter()
        .filter(|table| table.row_count_estimate.unwrap_or(0) == 0)
        .map(|table| PendingCount {
            schema: table.schema.clone(),
            table: table.name.clone(),
        })
        .collect()
}

pub struct AppliedCounts {
    pub schema: DatabaseSchema,
    pub changed: bool,
    /// Tables a write changed after the count started, so it is unclear
    /// whether the count includes that write.
    pub outdated: Vec<PendingCount>,
}

/// Applies positional counts onto a schema. `counted_from` is the schema as it
/// was when the count started. `None` counts (unreadable tables) leave the
/// existing estimate untouched.
pub fn apply_counts(
    schema: &DatabaseSchema,
    counted_from: &DatabaseSchema,
    pending: &[PendingCount],
    counts: &[Option<u64>],
) -> AppliedCounts {
    let mut applied = AppliedCounts {
        schema: schema.clone(),
        changed: false,
        outdated: Vec::new(),
    };
    for (entry, count) in pending.iter().zip(counts) {
        let Some(count) = count else { continue };
        let is_entry =
            |table: &TableInfo| table.name == entry.table && table.schema == entry.schema;
        let Some(table) = applied
            .schema
            .tables
            .iter_mut()
            .find(|table| is_entry(table))
        else {
            continue;
        };
        let estimate_at_start = counted_from
            .tables
            .iter()
            .find(|table| is_entry(table))
            .and_then(|table| table.row_count_estimate);
        if table.row_count_estimate != estimate_at_start {
            applied.outdated.push(entry.clone());
        } else if table.row_count_estimate != Some(*count) {
            table.row_count_estimate = Some(*count);
            applied.changed = true;
        }
    }
    applied
}

#[derive(Clone, Serialize)]
struct RowCountsUpdatedPayload {
    #[serde(rename = "connectionId")]
    connection_id: Uuid,
}

struct RunningTask {
    generation: u64,
    handle: tauri::async_runtime::JoinHandle<()>,
}

struct CountedTables {
    generation: u64,
    done: HashSet<(String, String)>,
}

/// Tables waiting for a recount. At most one worker per connection counts, and
/// it takes along whatever was queued in the meantime.
struct RecountQueue {
    generation: u64,
    tables: HashSet<PendingCount>,
    handle: tauri::async_runtime::JoinHandle<()>,
}

pub struct RowCountRefresher {
    app: AppHandle,
    generations: DashMap<Uuid, u64>,
    tasks: DashMap<Uuid, RunningTask>,
    counted: DashMap<Uuid, CountedTables>,
    recounts: DashMap<Uuid, RecountQueue>,
}

impl RowCountRefresher {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            generations: DashMap::new(),
            tasks: DashMap::new(),
            counted: DashMap::new(),
            recounts: DashMap::new(),
        }
    }

    fn generation(&self, connection_id: Uuid) -> u64 {
        *self.generations.entry(connection_id).or_insert(0)
    }

    /// Bumps the generation and aborts any running count task. Call on every
    /// full schema invalidation, disconnect, removal or config change so a
    /// stale count run can neither patch the cache nor hold engine handles
    /// alive past teardown.
    pub fn cancel(&self, connection_id: Uuid) {
        *self.generations.entry(connection_id).or_insert(0) += 1;
        self.counted.remove(&connection_id);
        if let Some((_, task)) = self.tasks.remove(&connection_id) {
            task.handle.abort();
        }
        if let Some((_, queue)) = self.recounts.remove(&connection_id) {
            queue.handle.abort();
        }
    }

    /// Counts the given tables again, also when their estimate is known. Use it
    /// after a write that cannot tell how many rows it added or removed.
    pub fn recount(&self, connection_id: Uuid, tables: Vec<PendingCount>) {
        let generation = self.generation(connection_id);
        match self.recounts.entry(connection_id) {
            Entry::Occupied(mut queue) if queue.get().generation == generation => {
                queue.get_mut().tables.extend(tables);
            }
            entry => {
                if let Entry::Occupied(stale) = &entry {
                    stale.get().handle.abort();
                }
                let handle = tauri::async_runtime::spawn(run_recounts(
                    self.app.clone(),
                    connection_id,
                    generation,
                ));
                entry.insert(RecountQueue {
                    generation,
                    tables: tables.into_iter().collect(),
                    handle,
                });
            }
        }
    }

    /// Hands the queued tables to the worker, or removes the empty queue so the
    /// next recount starts a new worker.
    fn take_recounts(&self, connection_id: Uuid, generation: u64) -> Option<Vec<PendingCount>> {
        let Entry::Occupied(mut queue) = self.recounts.entry(connection_id) else {
            return None;
        };
        if queue.get().generation != generation {
            return None;
        }
        if queue.get().tables.is_empty() {
            queue.remove();
            return None;
        }
        Some(queue.get_mut().tables.drain().collect())
    }

    /// Spawns a count run for the given pending tables unless one is already
    /// running at the current generation. Tables already counted at this
    /// generation are dropped, so repeated schema reads do not recount.
    /// Safe to call on every schema read.
    pub fn schedule(&self, connection_id: Uuid, pending: Vec<PendingCount>) {
        let generation = self.generation(connection_id);
        let pending = self.uncounted(connection_id, generation, pending);
        if pending.is_empty() {
            return;
        }
        if let Some(task) = self.tasks.get(&connection_id) {
            if task.generation == generation {
                return;
            }
        }
        if let Some((_, stale)) = self.tasks.remove(&connection_id) {
            stale.handle.abort();
        }

        let app = self.app.clone();
        let handle = tauri::async_runtime::spawn(async move {
            run_count_task(app, connection_id, generation, pending).await;
        });
        self.tasks
            .insert(connection_id, RunningTask { generation, handle });
    }

    fn uncounted(
        &self,
        connection_id: Uuid,
        generation: u64,
        pending: Vec<PendingCount>,
    ) -> Vec<PendingCount> {
        let Some(counted) = self.counted.get(&connection_id) else {
            return pending;
        };
        if counted.generation != generation {
            return pending;
        }
        pending
            .into_iter()
            .filter(|entry| {
                !counted
                    .done
                    .contains(&(entry.schema.clone(), entry.table.clone()))
            })
            .collect()
    }

    /// Marks the tables a successful run covered so the next schema read does
    /// not schedule them again. Tables whose count failed stay unmarked and are
    /// retried on the next read.
    fn mark_counted(&self, connection_id: Uuid, generation: u64, done: Vec<(String, String)>) {
        let mut entry = self
            .counted
            .entry(connection_id)
            .or_insert_with(|| CountedTables {
                generation,
                done: HashSet::new(),
            });
        if entry.generation != generation {
            entry.generation = generation;
            entry.done.clear();
        }
        entry.done.extend(done);
    }

    fn finish(&self, connection_id: Uuid, generation: u64) {
        self.tasks
            .remove_if(&connection_id, |_, task| task.generation == generation);
    }
}

async fn run_count_task(
    app: AppHandle,
    connection_id: Uuid,
    generation: u64,
    pending: Vec<PendingCount>,
) {
    count_tables(&app, connection_id, generation, pending).await;
    if let Some(refresher) = try_refresher(&app) {
        refresher.finish(connection_id, generation);
    }
}

async fn run_recounts(app: AppHandle, connection_id: Uuid, generation: u64) {
    loop {
        wait_until_idle(&app, connection_id).await;
        let queued = try_refresher(&app)
            .and_then(|refresher| refresher.take_recounts(connection_id, generation));
        let Some(tables) = queued else { return };
        count_tables(&app, connection_id, generation, tables).await;
    }
}

/// A script can write to the same table hundreds of times, and most engines
/// count on the connection the script runs on, so count once after it ended.
async fn wait_until_idle(app: &AppHandle, connection_id: Uuid) {
    loop {
        tokio::time::sleep(RECOUNT_DELAY).await;
        let is_busy = app
            .try_state::<AppState>()
            .is_some_and(|state| state.stmt_manager.has_active_queries(connection_id));
        if !is_busy {
            return;
        }
    }
}

/// Counts the tables, patches the cached schema and announces the result. A
/// table whose estimate changed during the count is counted again.
async fn count_tables(
    app: &AppHandle,
    connection_id: Uuid,
    generation: u64,
    pending: Vec<PendingCount>,
) {
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let cached_schema = || {
        state
            .schemas
            .get(&connection_id)
            .map(|entry| Arc::clone(entry.value()))
    };
    let Some(counted_from) = cached_schema() else {
        return;
    };

    let counts =
        match tokio::time::timeout(COUNT_RUN_TIMEOUT, run_counts(app, connection_id, &pending))
            .await
        {
            Ok(Some(counts)) => counts,
            Ok(None) => return,
            Err(_) => {
                log::warn!("Row count refresh timed out for connection {connection_id}");
                return;
            }
        };

    let Some(refresher) = try_refresher(app) else {
        return;
    };
    if refresher.generation(connection_id) != generation {
        return;
    }

    refresher.mark_counted(
        connection_id,
        generation,
        pending
            .iter()
            .zip(&counts)
            .filter(|(_, count)| count.is_some())
            .map(|(entry, _)| (entry.schema.clone(), entry.table.clone()))
            .collect(),
    );

    let mut patched_any = false;
    let mut outdated = Vec::new();
    state.schemas.alter(&connection_id, |_, old| {
        let applied = apply_counts(&old, &counted_from, &pending, &counts);
        patched_any = applied.changed;
        outdated = applied.outdated;
        Arc::new(applied.schema)
    });

    if patched_any {
        // Clone the Arc out so the DashMap shard is not held across the
        // blocking SQLite write.
        if let Some(schema) = cached_schema() {
            crate::database::schema_persistence::persist_schema(
                &state.storage,
                connection_id,
                &schema,
            );
        }
        match app.emit_to(
            EventTarget::App,
            SCHEMA_ROW_COUNTS_EVENT,
            RowCountsUpdatedPayload { connection_id },
        ) {
            Ok(()) => log::debug!("Row counts updated for connection {connection_id}"),
            Err(e) => log::error!("Error emitting {SCHEMA_ROW_COUNTS_EVENT}: {e}"),
        }
    }

    if !outdated.is_empty() {
        refresher.recount(connection_id, outdated);
    }
}

fn try_refresher(app: &AppHandle) -> Option<tauri::State<'_, RowCountRefresher>> {
    app.try_state::<RowCountRefresher>()
}

/// A cloned engine handle: everything a count run needs, detached from the
/// connections map so no `Ref` guard outlives this function's stack frame.
enum CountTarget {
    Postgres(Arc<tokio_postgres::Client>),
    MySql(Arc<mysql_async::Pool>),
    Sqlite(Arc<std::sync::Mutex<rusqlite::Connection>>),
    LibSql(Arc<crate::database::libsql::LibSqlConnection>),
    D1(Arc<crate::database::d1::D1Http>),
}

fn count_target(app: &AppHandle, connection_id: Uuid) -> Option<CountTarget> {
    let state = app.try_state::<AppState>()?;
    let entry = state.connections.get(&connection_id)?;
    if !entry.connected {
        return None;
    }
    match &entry.database {
        Database::Postgres {
            client: Some(client),
            ..
        } => Some(CountTarget::Postgres(Arc::clone(client))),
        Database::MySQL {
            pool: Some(pool), ..
        } => Some(CountTarget::MySql(Arc::clone(pool))),
        Database::SQLite {
            connection: Some(conn),
            ..
        } => Some(CountTarget::Sqlite(Arc::clone(conn))),
        Database::LibSQL {
            connection: Some(conn),
            ..
        } => Some(CountTarget::LibSql(Arc::clone(conn))),
        Database::D1 {
            connection: Some(http),
            ..
        } => Some(CountTarget::D1(Arc::clone(http))),
        _ => None,
    }
}

async fn run_counts(
    app: &AppHandle,
    connection_id: Uuid,
    pending: &[PendingCount],
) -> Option<Vec<Option<u64>>> {
    let target = count_target(app, connection_id)?;
    let result = match target {
        CountTarget::Postgres(client) => {
            let pairs: Vec<(String, String)> = pending
                .iter()
                .map(|p| (p.schema.clone(), p.table.clone()))
                .collect();
            crate::database::postgres::row_counts::exact_row_counts(&client, &pairs).await
        }
        CountTarget::MySql(pool) => mysql_counts(&pool, pending).await,
        CountTarget::Sqlite(conn) => sqlite_counts(conn, pending).await,
        CountTarget::LibSql(conn) => libsql_counts(&conn, pending).await,
        CountTarget::D1(http) => d1_counts(&http, pending).await,
    };
    match result {
        Ok(counts) => Some(counts),
        Err(err) => {
            log::debug!("Row count refresh failed for connection {connection_id}: {err}");
            None
        }
    }
}

fn union_all_counts(batch: &[PendingCount], quote: impl Fn(&PendingCount) -> String) -> String {
    batch
        .iter()
        .enumerate()
        .map(|(index, entry)| {
            format!(
                "SELECT {} AS idx, COUNT(*) AS cnt FROM {}",
                index,
                quote(entry)
            )
        })
        .collect::<Vec<_>>()
        .join(" UNION ALL ")
}

fn ansi_target(entry: &PendingCount) -> String {
    let schema = if entry.schema.is_empty() {
        None
    } else {
        Some(entry.schema.as_str())
    };
    qualified_ansi(schema, &entry.table)
}

async fn mysql_counts(
    pool: &mysql_async::Pool,
    pending: &[PendingCount],
) -> Result<Vec<Option<u64>>, crate::Error> {
    use mysql_async::prelude::Queryable;

    let mut conn = pool
        .get_conn()
        .await
        .map_err(|e| crate::Error::Any(anyhow::anyhow!("MySQL count connection failed: {e}")))?;

    fn target(entry: &PendingCount) -> String {
        let schema = if entry.schema.is_empty() {
            None
        } else {
            Some(entry.schema.as_str())
        };
        qualified_mysql(schema, &entry.table)
    }

    let mut counts: Vec<Option<u64>> = Vec::with_capacity(pending.len());
    for batch in pending.chunks(COUNT_BATCH_SIZE) {
        let sql = union_all_counts(batch, target);
        let mut batch_counts: Vec<Option<u64>> = vec![None; batch.len()];
        match conn.query::<(u64, u64), _>(sql).await {
            Ok(rows) => {
                for (index, count) in rows {
                    if let Some(slot) = batch_counts.get_mut(index as usize) {
                        *slot = Some(count);
                    }
                }
            }
            // One unreadable table fails the whole batch, so count it table by table.
            Err(err) => {
                log::warn!("MySQL batched count failed, falling back per table: {err}");
                for (slot, entry) in batch_counts.iter_mut().zip(batch) {
                    let sql = format!("SELECT COUNT(*) FROM {}", target(entry));
                    *slot = conn.query_first::<u64, _>(sql).await.ok().flatten();
                }
            }
        }
        counts.extend(batch_counts);
    }
    Ok(counts)
}

async fn sqlite_counts(
    conn: Arc<std::sync::Mutex<rusqlite::Connection>>,
    pending: &[PendingCount],
) -> Result<Vec<Option<u64>>, crate::Error> {
    let mut counts: Vec<Option<u64>> = Vec::with_capacity(pending.len());
    for batch in pending.chunks(SQLITE_COUNT_BATCH_SIZE) {
        let sql = union_all_counts(batch, ansi_target);
        let batch_len = batch.len();
        let conn = Arc::clone(&conn);
        let batch_counts = tokio::task::spawn_blocking(move || {
            let mut batch_counts: Vec<Option<u64>> = vec![None; batch_len];
            let guard = match conn.lock() {
                Ok(guard) => guard,
                Err(_) => return batch_counts,
            };
            let mut stmt = match guard.prepare(&sql) {
                Ok(stmt) => stmt,
                Err(err) => {
                    log::debug!("SQLite batched count failed: {err}");
                    return batch_counts;
                }
            };
            let rows = stmt.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?)));
            if let Ok(rows) = rows {
                for row in rows.flatten() {
                    let (index, count) = row;
                    if count >= 0 {
                        if let Some(slot) = batch_counts.get_mut(index as usize) {
                            *slot = Some(count as u64);
                        }
                    }
                }
            }
            batch_counts
        })
        .await
        .map_err(|e| crate::Error::Any(anyhow::anyhow!("SQLite count task failed: {e}")))?;
        counts.extend(batch_counts);
    }
    Ok(counts)
}

async fn libsql_counts(
    conn: &libsql::Connection,
    pending: &[PendingCount],
) -> Result<Vec<Option<u64>>, crate::Error> {
    let mut counts: Vec<Option<u64>> = Vec::with_capacity(pending.len());
    for batch in pending.chunks(COUNT_BATCH_SIZE) {
        let sql = union_all_counts(batch, ansi_target);
        let mut batch_counts: Vec<Option<u64>> = vec![None; batch.len()];
        match conn.query(&sql, ()).await {
            Ok(mut rows) => {
                while let Ok(Some(row)) = rows.next().await {
                    let index = row.get::<i64>(0).unwrap_or(-1);
                    let count = row.get::<i64>(1).unwrap_or(-1);
                    if index >= 0 && count >= 0 {
                        if let Some(slot) = batch_counts.get_mut(index as usize) {
                            *slot = Some(count as u64);
                        }
                    }
                }
            }
            // One unreadable table fails the whole batch, so count it table by table.
            Err(err) => {
                log::warn!("libSQL batched count failed, falling back per table: {err}");
                for (slot, entry) in batch_counts.iter_mut().zip(batch) {
                    *slot = libsql_single_count(conn, entry).await;
                }
            }
        }
        counts.extend(batch_counts);
    }
    Ok(counts)
}

async fn libsql_single_count(conn: &libsql::Connection, entry: &PendingCount) -> Option<u64> {
    let sql = format!("SELECT COUNT(*) FROM {}", ansi_target(entry));
    let mut rows = conn.query(&sql, ()).await.ok()?;
    let row = rows.next().await.ok()??;
    u64::try_from(row.get::<i64>(0).ok()?).ok()
}

async fn d1_counts(
    http: &crate::database::d1::D1Http,
    pending: &[PendingCount],
) -> Result<Vec<Option<u64>>, crate::Error> {
    let mut counts: Vec<Option<u64>> = Vec::with_capacity(pending.len());
    for batch in pending.chunks(COUNT_BATCH_SIZE) {
        let sql = d1_count_script(batch);
        let mut batch_counts: Vec<Option<u64>> = vec![None; batch.len()];
        match http.query(&sql, Vec::new()).await {
            Ok(result_sets) if result_sets.len() == batch.len() => {
                for (slot, set) in batch_counts.iter_mut().zip(&result_sets) {
                    *slot = set
                        .results
                        .first()
                        .and_then(|row| row.get("cnt"))
                        .and_then(|v| v.as_u64());
                }
            }
            Ok(result_sets) => {
                log::warn!(
                    "D1 count returned {} result sets for {} tables",
                    result_sets.len(),
                    batch.len()
                );
            }
            // One unreadable table fails the whole script, so count it table by table.
            Err(err) => {
                log::warn!("D1 batched count failed, falling back per table: {err}");
                for (slot, entry) in batch_counts.iter_mut().zip(batch) {
                    let sql = format!("SELECT COUNT(*) AS cnt FROM {}", ansi_target(entry));
                    *slot = http
                        .query(&sql, Vec::new())
                        .await
                        .ok()
                        .and_then(|sets| sets.first()?.results.first()?.get("cnt")?.as_u64());
                }
            }
        }
        counts.extend(batch_counts);
    }
    Ok(counts)
}

/// D1 caps compound SELECTs at 5 terms, so counts go out as one statement per
/// table in a single script and come back as one result set each.
fn d1_count_script(batch: &[PendingCount]) -> String {
    batch
        .iter()
        .map(|entry| format!("SELECT COUNT(*) AS cnt FROM {}", ansi_target(entry)))
        .collect::<Vec<_>>()
        .join("; ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn d1_count_script_uses_one_statement_per_table() {
        let batch: Vec<PendingCount> = ["users", "sessions"]
            .iter()
            .map(|name| PendingCount {
                schema: String::new(),
                table: name.to_string(),
            })
            .collect();
        let script = d1_count_script(&batch);
        assert_eq!(
            script,
            "SELECT COUNT(*) AS cnt FROM \"users\"; SELECT COUNT(*) AS cnt FROM \"sessions\""
        );
        assert!(!script.contains("UNION"));
    }

    fn table(name: &str, schema: &str, estimate: Option<u64>) -> TableInfo {
        TableInfo {
            name: name.to_string(),
            schema: schema.to_string(),
            columns: Vec::new(),
            primary_key_columns: Vec::new(),
            row_count_estimate: estimate,
            indexes: Vec::new(),
        }
    }

    fn schema_of(tables: Vec<TableInfo>) -> DatabaseSchema {
        DatabaseSchema {
            tables,
            schemas: Vec::new(),
            unique_columns: Vec::new(),
        }
    }

    #[test]
    fn pending_includes_none_and_zero_estimates_only() {
        let schema = schema_of(vec![
            table("a", "public", None),
            table("b", "public", Some(0)),
            table("c", "public", Some(42)),
        ]);
        let pending = pending_counts(&schema);
        assert_eq!(
            pending.iter().map(|p| p.table.as_str()).collect::<Vec<_>>(),
            vec!["a", "b"]
        );
    }

    #[test]
    fn apply_counts_patches_matching_tables_positionally() {
        let schema = schema_of(vec![
            table("a", "public", None),
            table("b", "other", Some(0)),
        ]);
        let pending = vec![
            PendingCount {
                schema: "public".into(),
                table: "a".into(),
            },
            PendingCount {
                schema: "other".into(),
                table: "b".into(),
            },
        ];
        let applied = apply_counts(&schema, &schema, &pending, &[Some(7), None]);
        assert!(applied.changed);
        assert!(applied.outdated.is_empty());
        assert_eq!(applied.schema.tables[0].row_count_estimate, Some(7));
        assert_eq!(applied.schema.tables[1].row_count_estimate, Some(0));
    }

    #[test]
    fn apply_counts_leaves_a_table_that_changed_during_the_count() {
        let counted_from = schema_of(vec![table("a", "public", Some(0))]);
        let schema = schema_of(vec![table("a", "public", Some(1))]);
        let pending = vec![PendingCount {
            schema: "public".into(),
            table: "a".into(),
        }];
        let applied = apply_counts(&schema, &counted_from, &pending, &[Some(0)]);
        assert!(!applied.changed);
        assert_eq!(applied.outdated, pending);
        assert_eq!(applied.schema.tables[0].row_count_estimate, Some(1));
    }

    #[test]
    fn apply_counts_ignores_missing_tables() {
        let schema = schema_of(vec![table("a", "public", None)]);
        let pending = vec![PendingCount {
            schema: "public".into(),
            table: "dropped".into(),
        }];
        let applied = apply_counts(&schema, &schema, &pending, &[Some(9)]);
        assert!(!applied.changed);
        assert!(applied.outdated.is_empty());
        assert_eq!(applied.schema.tables[0].row_count_estimate, None);
    }

    #[test]
    fn apply_counts_reports_no_change_when_estimate_already_matches() {
        let schema = schema_of(vec![table("a", "public", Some(0))]);
        let pending = vec![PendingCount {
            schema: "public".into(),
            table: "a".into(),
        }];
        let applied = apply_counts(&schema, &schema, &pending, &[Some(0)]);
        assert!(!applied.changed);
    }

    #[test]
    fn union_all_counts_quotes_and_indexes() {
        let batch = vec![
            PendingCount {
                schema: String::new(),
                table: "users".into(),
            },
            PendingCount {
                schema: String::new(),
                table: "we\"ird".into(),
            },
        ];
        let sql = union_all_counts(&batch, ansi_target);
        assert_eq!(
            sql,
            "SELECT 0 AS idx, COUNT(*) AS cnt FROM \"users\" UNION ALL SELECT 1 AS idx, COUNT(*) AS cnt FROM \"we\"\"ird\""
        );
    }
}
