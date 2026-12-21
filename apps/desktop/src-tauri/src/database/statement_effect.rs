//! What a SQL statement changes once it has run: nothing, rows or the schema.
//!
//! The parsers attach the effect to every statement. `schema_updates` acts on
//! it when the statement finishes, so plain DML keeps the cached schema.

use sqlparser::ast::{
    CopySource, Delete, FromTable, Insert, ObjectName, OnConflictAction, OnInsert, Query, SetExpr,
    SqliteOnConflict, Statement, TableFactor, TableWithJoins, TruncateCascadeOption,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RowCountEffect {
    Added,
    Removed,
    Emptied,
    /// The statement does not report how many rows it added or removed.
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TableEffect {
    pub schema: Option<String>,
    pub table: String,
    pub rows: RowCountEffect,
}

impl TableEffect {
    pub fn with_unknown_count(&self) -> Self {
        Self {
            rows: RowCountEffect::Unknown,
            ..self.clone()
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub enum StatementEffect {
    #[default]
    Unchanged,
    /// Rows changed. Lists only the tables whose row count can differ.
    Rows(Vec<TableEffect>),
    /// The schema changed, or it cannot be told what changed.
    Schema,
}

impl StatementEffect {
    /// @name StatementEffect::of
    /// @description Reads the effect from a parsed statement. A statement it
    /// does not know counts as a schema change.
    ///
    /// @example
    /// let effect = StatementEffect::of(&statement);
    pub fn of(statement: &Statement) -> Self {
        match statement {
            Statement::Query(query) => query_effect(query),
            Statement::Insert(insert) => insert_effect(insert),
            Statement::Update { .. } => Self::Rows(Vec::new()),
            Statement::Delete(delete) => delete_effect(delete),
            Statement::Truncate {
                cascade: Some(TruncateCascadeOption::Cascade),
                ..
            } => Self::Schema,
            Statement::Truncate {
                table_names,
                partitions,
                only,
                ..
            } => {
                let rows = if partitions.is_some() || *only {
                    RowCountEffect::Unknown
                } else {
                    RowCountEffect::Emptied
                };
                Self::Rows(
                    table_names
                        .iter()
                        .map(|target| table_effect(&target.name, rows))
                        .collect(),
                )
            }
            Statement::Merge {
                table: TableFactor::Table { name, .. },
                ..
            } => Self::Rows(vec![table_effect(name, RowCountEffect::Unknown)]),
            Statement::Copy { to: true, .. } => Self::Unchanged,
            Statement::Copy {
                source: CopySource::Table { table_name, .. },
                ..
            } => Self::Rows(vec![table_effect(table_name, RowCountEffect::Unknown)]),
            Statement::Explain {
                analyze,
                options,
                statement,
                ..
            } => {
                let runs_statement = *analyze
                    || options
                        .iter()
                        .flatten()
                        .any(|option| option.name.value.eq_ignore_ascii_case("analyze"));
                if runs_statement {
                    Self::of(statement).with_unknown_counts()
                } else {
                    Self::Unchanged
                }
            }
            Statement::ExplainTable { .. }
            | Statement::ShowFunctions { .. }
            | Statement::ShowVariable { .. }
            | Statement::ShowStatus { .. }
            | Statement::ShowVariables { .. }
            | Statement::ShowCreate { .. }
            | Statement::ShowColumns { .. }
            | Statement::ShowDatabases { .. }
            | Statement::ShowSchemas { .. }
            | Statement::ShowTables { .. }
            | Statement::ShowViews { .. }
            | Statement::ShowCollation { .. }
            | Statement::StartTransaction { .. }
            | Statement::Commit { .. }
            | Statement::Savepoint { .. }
            | Statement::ReleaseSavepoint { .. }
            | Statement::Declare { .. }
            | Statement::Fetch { .. }
            | Statement::Close { .. }
            | Statement::Prepare { .. }
            | Statement::Deallocate { .. }
            | Statement::SetVariable { .. }
            | Statement::SetTimeZone { .. }
            | Statement::SetNames { .. }
            | Statement::SetNamesDefault { .. }
            | Statement::SetTransaction { .. }
            | Statement::Pragma { .. }
            | Statement::Analyze { .. }
            | Statement::Kill { .. }
            | Statement::LISTEN { .. }
            | Statement::NOTIFY { .. } => Self::Unchanged,
            _ => Self::Schema,
        }
    }

    fn merge(self, other: Self) -> Self {
        match (self, other) {
            (Self::Schema, _) | (_, Self::Schema) => Self::Schema,
            (Self::Unchanged, effect) | (effect, Self::Unchanged) => effect,
            (Self::Rows(mut tables), Self::Rows(more)) => {
                tables.extend(more);
                Self::Rows(tables)
            }
        }
    }

    fn with_unknown_counts(self) -> Self {
        match self {
            Self::Rows(tables) => {
                Self::Rows(tables.iter().map(TableEffect::with_unknown_count).collect())
            }
            effect => effect,
        }
    }
}

fn query_effect(query: &Query) -> StatementEffect {
    query
        .with
        .iter()
        .flat_map(|with| with.cte_tables.iter())
        .map(|cte| query_effect(&cte.query))
        .fold(body_effect(&query.body), StatementEffect::merge)
}

fn body_effect(body: &SetExpr) -> StatementEffect {
    match body {
        SetExpr::Select(select) if select.into.is_some() => StatementEffect::Schema,
        SetExpr::Query(query) => query_effect(query),
        SetExpr::SetOperation { left, right, .. } => body_effect(left).merge(body_effect(right)),
        SetExpr::Insert(statement) | SetExpr::Update(statement) => {
            StatementEffect::of(statement).with_unknown_counts()
        }
        SetExpr::Select(_) | SetExpr::Values(_) | SetExpr::Table(_) => StatementEffect::Unchanged,
    }
}

fn insert_effect(insert: &Insert) -> StatementEffect {
    let replaces_rows = insert.replace_into
        || insert.overwrite
        || matches!(insert.or, Some(SqliteOnConflict::Replace));
    let only_adds_rows = !replaces_rows
        && match &insert.on {
            None => true,
            Some(OnInsert::OnConflict(conflict)) => {
                matches!(conflict.action, OnConflictAction::DoNothing)
            }
            Some(_) => false,
        };
    let rows = if only_adds_rows {
        RowCountEffect::Added
    } else {
        RowCountEffect::Unknown
    };
    StatementEffect::Rows(vec![table_effect(&insert.table_name, rows)])
}

fn delete_effect(delete: &Delete) -> StatementEffect {
    let (FromTable::WithFromKeyword(from) | FromTable::WithoutKeyword(from)) = &delete.from;
    let mut names = Vec::new();
    for tables in from {
        collect_table_names(tables, &mut names);
    }
    if names.is_empty() {
        return StatementEffect::Schema;
    }
    let rows = if names.len() == 1 && delete.tables.is_empty() {
        RowCountEffect::Removed
    } else {
        RowCountEffect::Unknown
    };
    StatementEffect::Rows(
        names
            .into_iter()
            .map(|name| table_effect(name, rows))
            .collect(),
    )
}

fn collect_table_names<'a>(tables: &'a TableWithJoins, names: &mut Vec<&'a ObjectName>) {
    let joined = tables.joins.iter().map(|join| &join.relation);
    for factor in std::iter::once(&tables.relation).chain(joined) {
        match factor {
            TableFactor::Table { name, .. } => names.push(name),
            TableFactor::NestedJoin {
                table_with_joins, ..
            } => collect_table_names(table_with_joins, names),
            _ => {}
        }
    }
}

/// A name with a database in front can point outside the open database, so its
/// rows are counted instead of calculated.
fn table_effect(name: &ObjectName, rows: RowCountEffect) -> TableEffect {
    let mut parts = name.0.iter().rev().map(|ident| ident.value.clone());
    let table = parts.next().unwrap_or_default();
    let schema = parts.next().filter(|schema| !schema.is_empty());
    let rows = if parts.next().is_some() {
        RowCountEffect::Unknown
    } else {
        rows
    };
    TableEffect {
        schema,
        table,
        rows,
    }
}

#[cfg(test)]
mod tests {
    use super::{RowCountEffect, StatementEffect, TableEffect};
    use crate::database::{mssql, mysql, postgres, sqlite};

    fn on(table: &str, rows: RowCountEffect) -> StatementEffect {
        StatementEffect::Rows(vec![TableEffect {
            schema: None,
            table: table.to_string(),
            rows,
        }])
    }

    fn postgres_effect(sql: &str) -> StatementEffect {
        let mut statements = postgres::parser::parse_statements(sql).unwrap();
        assert_eq!(statements.len(), 1, "{sql}");
        statements.remove(0).effect
    }

    fn mysql_effect(sql: &str) -> StatementEffect {
        mysql::parser::parse_statements(sql)
            .unwrap()
            .remove(0)
            .effect
    }

    fn sqlite_effect(sql: &str) -> StatementEffect {
        sqlite::parser::parse_statements(sql)
            .unwrap()
            .remove(0)
            .effect
    }

    fn mssql_effect(sql: &str) -> StatementEffect {
        mssql::parser::parse_statements(sql)
            .unwrap()
            .remove(0)
            .effect
    }

    #[test]
    fn select_into_changes_the_schema() {
        for sql in [
            "SELECT * INTO copy FROM users",
            "WITH recent AS (SELECT * FROM users) SELECT * INTO copy FROM recent",
            "SELECT id INTO copy FROM users UNION SELECT id FROM admins",
        ] {
            assert_eq!(postgres_effect(sql), StatementEffect::Schema, "{sql}");
        }
        assert_eq!(
            mssql_effect("SELECT * INTO [dbo].[copy] FROM [users]"),
            StatementEffect::Schema
        );
    }

    #[test]
    fn reads_and_session_statements_change_nothing() {
        for sql in [
            "SELECT * FROM users",
            "SELECT 'drop table users; select * into copy' AS note",
            "-- CREATE TABLE a (id int)\n/* DROP TABLE b */ SELECT created_at FROM users",
            "EXPLAIN DELETE FROM users",
            "BEGIN",
            "COMMIT",
            "SHOW search_path",
            "SET search_path TO analytics",
        ] {
            assert_eq!(postgres_effect(sql), StatementEffect::Unchanged, "{sql}");
        }
    }

    #[test]
    fn plain_dml_reports_its_table_and_direction() {
        assert_eq!(
            postgres_effect("INSERT INTO users (note) VALUES ('create table later')"),
            on("users", RowCountEffect::Added)
        );
        assert_eq!(
            postgres_effect("/* TRUNCATE users */ DELETE FROM users WHERE id = 1"),
            on("users", RowCountEffect::Removed)
        );
        assert_eq!(
            postgres_effect("UPDATE users SET name = 'drop'"),
            StatementEffect::Rows(Vec::new())
        );
        assert_eq!(
            postgres_effect("INSERT INTO analytics.\"Events\" (id) VALUES (1)"),
            StatementEffect::Rows(vec![TableEffect {
                schema: Some("analytics".to_string()),
                table: "Events".to_string(),
                rows: RowCountEffect::Added,
            }])
        );
    }

    #[test]
    fn truncate_empties_every_listed_table() {
        assert_eq!(
            postgres_effect("TRUNCATE TABLE users, posts RESTART IDENTITY"),
            on("users", RowCountEffect::Emptied).merge(on("posts", RowCountEffect::Emptied))
        );
        assert_eq!(
            postgres_effect("TRUNCATE users CASCADE"),
            StatementEffect::Schema
        );
    }

    #[test]
    fn writes_with_an_unclear_row_count_are_unknown() {
        for sql in [
            "INSERT INTO users (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET id = 2",
            "WITH added AS (INSERT INTO users (id) VALUES (1) RETURNING id) SELECT * FROM added",
            "WITH source AS (SELECT 1) INSERT INTO users SELECT * FROM source",
            "EXPLAIN ANALYZE DELETE FROM users",
            "EXPLAIN (ANALYZE) DELETE FROM users",
        ] {
            assert_eq!(
                postgres_effect(sql),
                on("users", RowCountEffect::Unknown),
                "{sql}"
            );
        }
        assert_eq!(
            postgres_effect("INSERT INTO users (id) VALUES (1) ON CONFLICT DO NOTHING"),
            on("users", RowCountEffect::Added)
        );
        for sql in [
            "REPLACE INTO users (id) VALUES (1)",
            "INSERT INTO users (id) VALUES (1) ON DUPLICATE KEY UPDATE id = 2",
        ] {
            assert_eq!(
                mysql_effect(sql),
                on("users", RowCountEffect::Unknown),
                "{sql}"
            );
        }
        for sql in [
            "REPLACE INTO users (id) VALUES (1)",
            "INSERT OR REPLACE INTO users (id) VALUES (1)",
        ] {
            assert_eq!(
                sqlite_effect(sql),
                on("users", RowCountEffect::Unknown),
                "{sql}"
            );
        }
    }

    #[test]
    fn a_joined_delete_leaves_every_count_unknown() {
        assert_eq!(
            mysql_effect("DELETE u FROM users u JOIN posts p ON p.user_id = u.id"),
            on("users", RowCountEffect::Unknown).merge(on("posts", RowCountEffect::Unknown))
        );
    }

    #[test]
    fn ddl_rollback_and_unknown_calls_change_the_schema() {
        for sql in [
            "CREATE TABLE orders (id int)",
            "ALTER TABLE users ADD COLUMN bio text",
            "DROP TABLE users",
            "ROLLBACK",
        ] {
            assert_eq!(postgres_effect(sql), StatementEffect::Schema, "{sql}");
        }
        assert_eq!(
            mysql_effect("CALL archive_users()"),
            StatementEffect::Schema
        );
        assert_eq!(
            mssql_effect("EXEC sp_rename 'users', 'accounts'"),
            StatementEffect::Schema
        );
    }

    #[test]
    fn statements_the_parser_cannot_read_are_judged_by_their_words() {
        for sql in [
            "PRAGMA foreign_keys = ON",
            "VACUUM",
            "/* delete */ PRAGMA cache_size = 'insert'; VACUUM",
        ] {
            assert_eq!(sqlite_effect(sql), StatementEffect::Unchanged, "{sql}");
        }
        for sql in [
            "WITH old AS (SELECT id FROM users) DELETE FROM users WHERE id IN (SELECT id FROM old)",
            "DETACH DATABASE aux",
        ] {
            assert_eq!(sqlite_effect(sql), StatementEffect::Schema, "{sql}");
        }
        assert_eq!(
            mssql_effect("DECLARE @x INT = 1; SELECT @x AS x"),
            StatementEffect::Unchanged
        );
        assert_eq!(
            mssql_effect("DECLARE @id INT = 1; DELETE FROM users WHERE id = @id"),
            StatementEffect::Schema
        );
    }
}
