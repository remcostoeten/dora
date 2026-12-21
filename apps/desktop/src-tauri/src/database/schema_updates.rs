//! Keeps the cached schema in step with what SQL statements change.
//!
//! Rows that a statement added or removed are applied to the cached counts. Only
//! a statement that can change the structure drops the cached schema. The
//! frontend learns which of the two happened through [`DATABASE_CHANGED_EVENT`],
//! so it never has to guess from the SQL text.

use serde::Serialize;
use tauri::{AppHandle, Emitter, EventTarget, Manager};
use uuid::Uuid;

use crate::database::{
    row_count_refresher::{PendingCount, RowCountRefresher},
    schema_cache::{patch_row_count, RowCountDelta},
    schema_persistence::forget_schema,
    statement_effect::{RowCountEffect, StatementEffect, TableEffect},
    stmt_manager::StatementOutcome,
    types::{Database, DatabaseSchema, TableInfo},
};
use crate::AppState;

pub const DATABASE_CHANGED_EVENT: &str = "database-changed";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum DatabaseChange {
    Rows,
    RowCounts,
    Schema,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DatabaseChangedPayload {
    connection_id: Uuid,
    change: DatabaseChange,
}

/// The largest table that is counted again on an engine that keeps estimates.
/// Postgres counts on the connection the user works on, so the next query waits
/// for the scan. Above this an estimate that is a little off costs less.
const RECOUNT_LIMIT: u64 = 100_000;

/// Where the row counts on screen come from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CountSource {
    /// The engine keeps no estimates, so every count is exact.
    Counted,
    /// The engine keeps estimates that are cheap to read.
    Estimated,
    /// Counts are only read together with the schema.
    Introspected,
}

impl CountSource {
    fn of(database: &Database) -> Self {
        match database {
            Database::SQLite { .. } | Database::LibSQL { .. } | Database::D1 { .. } => {
                Self::Counted
            }
            Database::Postgres { .. } | Database::MySQL { .. } => Self::Estimated,
            _ => Self::Introspected,
        }
    }

    /// Cascading deletes change counts that are otherwise right.
    fn follows_cascades(self) -> bool {
        self != Self::Estimated
    }

    fn should_recount(self, table: &TableInfo) -> bool {
        self != Self::Estimated || table.row_count_estimate.unwrap_or(0) <= RECOUNT_LIMIT
    }
}

#[derive(Debug, Default, PartialEq, Eq)]
struct RowCountPlan {
    patches: Vec<(PendingCount, RowCountDelta)>,
    recounts: Vec<PendingCount>,
}

/// @name apply_settled_statement
/// @description Updates the cached schema after a statement ended and tells the
/// frontend what changed. A cancelled write can still have finished on the
/// server, so its tables are counted again.
///
/// @example
/// apply_settled_statement(&app, connection_id, &effect, outcome);
pub fn apply_settled_statement(
    app: &AppHandle,
    connection_id: Uuid,
    effect: &StatementEffect,
    outcome: StatementOutcome,
) {
    match (effect, outcome) {
        (StatementEffect::Unchanged, _) => {}
        (StatementEffect::Rows(tables), StatementOutcome::Completed { changed_rows }) => {
            apply_row_changes(app, connection_id, tables, changed_rows);
        }
        (StatementEffect::Rows(_), StatementOutcome::Failed) => {}
        (StatementEffect::Rows(tables), StatementOutcome::Cancelled) => {
            let tables: Vec<_> = tables.iter().map(TableEffect::with_unknown_count).collect();
            apply_row_changes(app, connection_id, &tables, 0);
        }
        (StatementEffect::Schema, StatementOutcome::Cancelled) => {
            drop_cached_schema(app, connection_id);
        }
        (StatementEffect::Schema, _) => refresh_schema(app, connection_id),
    }
}

/// @name recount_table
/// @description Counts one table again after a write that may have been saved
/// in part.
///
/// @example
/// recount_table(&app, connection_id, "users".into(), Some("public".into()));
pub fn recount_table(app: &AppHandle, connection_id: Uuid, table: String, schema: Option<String>) {
    let effect = TableEffect {
        schema,
        table,
        rows: RowCountEffect::Unknown,
    };
    apply_row_changes(app, connection_id, &[effect], 0);
}

fn apply_row_changes(
    app: &AppHandle,
    connection_id: Uuid,
    tables: &[TableEffect],
    changed_rows: usize,
) {
    if tables.is_empty() {
        announce(app, connection_id, DatabaseChange::Rows);
        return;
    }
    let (Some(state), Some(refresher)) = (
        app.try_state::<AppState>(),
        app.try_state::<RowCountRefresher>(),
    ) else {
        return;
    };
    let Some((source, has_partitions)) = state.connections.get(&connection_id).map(|entry| {
        (
            CountSource::of(&entry.database),
            matches!(entry.database, Database::Postgres { .. }),
        )
    }) else {
        return;
    };
    // Truncating a partitioned table also empties its partitions, which are listed as tables.
    if has_partitions
        && tables
            .iter()
            .any(|table| table.rows == RowCountEffect::Emptied)
    {
        refresh_schema(app, connection_id);
        return;
    }
    let plan = state
        .schemas
        .get(&connection_id)
        .and_then(|schema| plan_row_counts(&schema, tables, changed_rows, source));

    match plan {
        Some(plan) if source != CountSource::Introspected || plan.recounts.is_empty() => {
            for (table, delta) in &plan.patches {
                patch_row_count(
                    &state.schemas,
                    connection_id,
                    &table.table,
                    Some(&table.schema),
                    *delta,
                );
            }
            let change = if plan.patches.is_empty() {
                DatabaseChange::Rows
            } else {
                DatabaseChange::RowCounts
            };
            announce(app, connection_id, change);
            if !plan.recounts.is_empty() {
                refresher.recount(connection_id, plan.recounts);
            }
        }
        _ => refresh_schema(app, connection_id),
    }
}

/// Decides per table whether the count can be calculated or has to be read.
/// Returns `None` when a table is not in the cached schema.
fn plan_row_counts(
    schema: &DatabaseSchema,
    effects: &[TableEffect],
    changed_rows: usize,
    source: CountSource,
) -> Option<RowCountPlan> {
    let mut plan = RowCountPlan::default();
    for effect in effects {
        let delta = match effect.rows {
            RowCountEffect::Added | RowCountEffect::Removed if changed_rows == 0 => continue,
            RowCountEffect::Added => Some(RowCountDelta::Add(changed_rows as i64)),
            RowCountEffect::Removed => Some(RowCountDelta::Add(-(changed_rows as i64))),
            RowCountEffect::Emptied => Some(RowCountDelta::Zero),
            RowCountEffect::Unknown => None,
        };
        let tables = matching_tables(schema, effect);
        match (tables.as_slice(), delta) {
            ([], _) => return None,
            ([table], Some(delta))
                if table.row_count_estimate.is_some() || delta == RowCountDelta::Zero =>
            {
                plan.patches.push((count_of(table), delta));
            }
            _ => plan.recounts.extend(
                tables
                    .iter()
                    .filter(|table| source.should_recount(table))
                    .map(|table| count_of(table)),
            ),
        }
        if source.follows_cascades()
            && matches!(
                effect.rows,
                RowCountEffect::Removed | RowCountEffect::Unknown
            )
        {
            plan.recounts.extend(referencing_tables(schema, tables));
        }
    }
    Some(plan)
}

fn count_of(table: &TableInfo) -> PendingCount {
    PendingCount {
        schema: table.schema.clone(),
        table: table.name.clone(),
    }
}

/// More than one table can match: a name without a schema, or two names that
/// differ only in case.
fn matching_tables<'a>(schema: &'a DatabaseSchema, effect: &TableEffect) -> Vec<&'a TableInfo> {
    let in_schema = |table: &TableInfo| match effect.schema.as_deref() {
        None => true,
        Some(name) if table.schema.is_empty() => name.eq_ignore_ascii_case("main"),
        Some(name) => table.schema.eq_ignore_ascii_case(name),
    };
    schema
        .tables
        .iter()
        .filter(|table| table.name.eq_ignore_ascii_case(&effect.table) && in_schema(table))
        .collect()
}

/// Every table a delete can reach through foreign keys.
fn referencing_tables(schema: &DatabaseSchema, deleted_from: Vec<&TableInfo>) -> Vec<PendingCount> {
    let mut found: Vec<&TableInfo> = Vec::new();
    let mut parents = deleted_from;
    while let Some(parent) = parents.pop() {
        for table in &schema.tables {
            let references_parent = table
                .columns
                .iter()
                .filter_map(|column| column.foreign_key.as_ref())
                .any(|key| key.referenced_table.eq_ignore_ascii_case(&parent.name));
            if references_parent && !found.iter().any(|known| std::ptr::eq(*known, table)) {
                found.push(table);
                parents.push(table);
            }
        }
    }
    found.into_iter().map(count_of).collect()
}

fn drop_cached_schema(app: &AppHandle, connection_id: Uuid) {
    if let Some(refresher) = app.try_state::<RowCountRefresher>() {
        refresher.cancel(connection_id);
    }
    if let Some(state) = app.try_state::<AppState>() {
        state.schemas.remove(&connection_id);
        forget_schema(&state.storage, connection_id);
    }
}

fn refresh_schema(app: &AppHandle, connection_id: Uuid) {
    drop_cached_schema(app, connection_id);
    announce(app, connection_id, DatabaseChange::Schema);
}

fn announce(app: &AppHandle, connection_id: Uuid, change: DatabaseChange) {
    let payload = DatabaseChangedPayload {
        connection_id,
        change,
    };
    if let Err(error) = app.emit_to(EventTarget::App, DATABASE_CHANGED_EVENT, payload) {
        log::error!("Error emitting {DATABASE_CHANGED_EVENT}: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::types::{ColumnInfo, ForeignKeyInfo};

    fn table(schema: &str, name: &str, count: Option<u64>) -> TableInfo {
        TableInfo {
            name: name.to_string(),
            schema: schema.to_string(),
            columns: Vec::new(),
            primary_key_columns: Vec::new(),
            indexes: Vec::new(),
            row_count_estimate: count,
        }
    }

    fn referencing(mut table: TableInfo, referenced_table: &str) -> TableInfo {
        table.columns.push(ColumnInfo {
            name: format!("{referenced_table}_id"),
            data_type: "integer".to_string(),
            is_nullable: true,
            default_value: None,
            is_primary_key: false,
            is_auto_increment: false,
            foreign_key: Some(ForeignKeyInfo {
                referenced_table: referenced_table.to_string(),
                referenced_column: "id".to_string(),
                referenced_schema: String::new(),
            }),
            allowed_values: None,
        });
        table
    }

    fn schema_of(tables: Vec<TableInfo>) -> DatabaseSchema {
        DatabaseSchema {
            tables,
            schemas: Vec::new(),
            unique_columns: Vec::new(),
        }
    }

    fn effect(schema: Option<&str>, table: &str, rows: RowCountEffect) -> TableEffect {
        TableEffect {
            schema: schema.map(str::to_string),
            table: table.to_string(),
            rows,
        }
    }

    fn count(schema: &str, table: &str) -> PendingCount {
        PendingCount {
            schema: schema.to_string(),
            table: table.to_string(),
        }
    }

    #[test]
    fn known_changes_are_calculated_for_the_named_table() {
        let schema = schema_of(vec![
            table("public", "users", Some(10)),
            table("audit", "users", Some(5)),
        ]);
        for (rows, delta) in [
            (RowCountEffect::Added, RowCountDelta::Add(3)),
            (RowCountEffect::Removed, RowCountDelta::Add(-3)),
            (RowCountEffect::Emptied, RowCountDelta::Zero),
        ] {
            let plan = plan_row_counts(
                &schema,
                &[effect(Some("Audit"), "Users", rows)],
                3,
                CountSource::Estimated,
            );
            assert_eq!(
                plan,
                Some(RowCountPlan {
                    patches: vec![(count("audit", "users"), delta)],
                    recounts: Vec::new(),
                })
            );
        }
    }

    #[test]
    fn a_write_that_changed_no_rows_changes_no_count() {
        let schema = schema_of(vec![table("public", "users", Some(10))]);
        for rows in [RowCountEffect::Added, RowCountEffect::Removed] {
            assert_eq!(
                plan_row_counts(
                    &schema,
                    &[effect(None, "users", rows)],
                    0,
                    CountSource::Counted
                ),
                Some(RowCountPlan::default())
            );
        }
    }

    #[test]
    fn unclear_changes_are_counted_again() {
        let schema = schema_of(vec![
            table("public", "users", Some(10)),
            table("audit", "users", Some(5)),
            table("public", "posts", None),
        ]);
        let recounts = |effect: TableEffect| {
            let plan = plan_row_counts(&schema, &[effect], 2, CountSource::Estimated).unwrap();
            assert!(plan.patches.is_empty());
            plan.recounts
        };
        assert_eq!(
            recounts(effect(Some("public"), "users", RowCountEffect::Unknown)),
            [count("public", "users")]
        );
        assert_eq!(
            recounts(effect(None, "users", RowCountEffect::Added)),
            [count("public", "users"), count("audit", "users")]
        );
        assert_eq!(
            recounts(effect(None, "posts", RowCountEffect::Added)),
            [count("public", "posts")]
        );
    }

    #[test]
    fn an_unknown_table_needs_a_new_schema() {
        let schema = schema_of(vec![table("public", "users", Some(10))]);
        assert_eq!(
            plan_row_counts(
                &schema,
                &[effect(None, "active_users", RowCountEffect::Added)],
                1,
                CountSource::Estimated
            ),
            None
        );
    }

    #[test]
    fn a_large_estimated_table_keeps_its_estimate_instead_of_blocking_the_connection() {
        let schema = schema_of(vec![
            table("public", "events", Some(RECOUNT_LIMIT + 1)),
            table("audit", "events", Some(5)),
        ]);
        let upsert = [effect(None, "events", RowCountEffect::Unknown)];
        let recounts = |source| {
            plan_row_counts(&schema, &upsert, 1, source)
                .unwrap()
                .recounts
        };
        assert_eq!(recounts(CountSource::Estimated), [count("audit", "events")]);
        assert_eq!(recounts(CountSource::Counted).len(), 2);
    }

    #[test]
    fn a_delete_recounts_the_tables_it_can_cascade_to() {
        let schema = schema_of(vec![
            table("", "users", Some(10)),
            referencing(table("", "posts", Some(20)), "users"),
            referencing(table("", "comments", Some(30)), "posts"),
            table("", "settings", Some(1)),
        ]);
        let deleted = [effect(Some("main"), "users", RowCountEffect::Removed)];
        for source in [CountSource::Counted, CountSource::Introspected] {
            let plan = plan_row_counts(&schema, &deleted, 1, source).unwrap();
            assert_eq!(plan.patches, [(count("", "users"), RowCountDelta::Add(-1))]);
            assert_eq!(plan.recounts, [count("", "posts"), count("", "comments")]);
        }
    }
}
