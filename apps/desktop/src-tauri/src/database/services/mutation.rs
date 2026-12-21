use anyhow::anyhow;
use base64::Engine;
use dashmap::DashMap;
use mysql_async::prelude::Queryable;
use mysql_async::{Row as MySqlRow, Value as MySqlValue};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tracing::instrument;
use uuid::Uuid;

use crate::{
    database::{
        adapter::result_write::ResultWrite,
        connection_repository::ConnectionRepository,
        maintenance::{self, DumpResult, SoftDeleteResult, TruncateResult},
        types::{DatabaseClient, DatabaseSchema},
    },
    error::Error,
};

/// Export format options
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    Json,
    SqlInsert,
    Csv,
}

/// Result of a mutation operation
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct MutationResult {
    pub success: bool,
    pub affected_rows: usize,
    pub message: Option<String>,
}

/// One cell write inside a batched update. Rows are addressed by primary key,
/// so a batch can touch many rows and several columns of one table.
#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct CellUpdate {
    pub primary_key_value: serde_json::Value,
    pub column_name: String,
    pub new_value: serde_json::Value,
}

pub struct MutationService<'a> {
    pub connection_repo: &'a dyn ConnectionRepository,
    pub schemas: &'a DashMap<Uuid, Arc<DatabaseSchema>>,
}

impl<'a> MutationService<'a> {
    /// Build a [`WriteAdapter`] for the given connection.
    fn write_adapter(
        &self,
        connection_id: Uuid,
    ) -> Result<(crate::database::adapter::BoxedWriteAdapter, Uuid), Error> {
        Ok((
            self.connection_repo.get_write_adapter(connection_id)?,
            connection_id,
        ))
    }

    #[instrument(skip(self, primary_key_value, new_value), fields(connection_id = %connection_id, table = %table_name))]
    pub async fn update_cell(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        primary_key_value: serde_json::Value,
        column_name: String,
        new_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let (adapter, _) = self.write_adapter(connection_id)?;
        let result = adapter
            .update_cell(
                table_name,
                schema_name,
                primary_key_column,
                primary_key_value,
                column_name,
                new_value,
            )
            .await?;
        Ok(result)
    }

    /// Applies many cell writes to one table in a single call. On Postgres,
    /// SQLite and libSQL all of them happen or none; elsewhere an error says when
    /// part of the batch was saved.
    #[instrument(skip(self, cells), fields(connection_id = %connection_id, table = %table_name, count = cells.len()))]
    pub async fn update_cells(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        cells: Vec<CellUpdate>,
    ) -> Result<MutationResult, Error> {
        let (adapter, _) = self.write_adapter(connection_id)?;
        adapter
            .update_cells(table_name, schema_name, primary_key_column, cells)
            .await
    }

    /// Inserts many rows into one table in a single call, with the same
    /// transaction behaviour as [`Self::update_cells`].
    #[instrument(skip(self, rows), fields(connection_id = %connection_id, table = %table_name, count = rows.len()))]
    pub async fn insert_rows(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        rows: Vec<serde_json::Map<String, serde_json::Value>>,
    ) -> Result<MutationResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter
            .insert_rows(table_name.clone(), schema_name.clone(), rows)
            .await;
        // A non-transactional engine may have inserted some rows before
        // failing, so the cached count is only patched on a known outcome.
        if let Ok(result) = &result {
            crate::database::schema_cache::patch_row_count(
                self.schemas,
                cid,
                &table_name,
                schema_name.as_deref(),
                crate::database::schema_cache::RowCountDelta::Add(result.affected_rows as i64),
            );
        }
        result
    }

    /// Copies many rows of one table inside the database, addressed by key.
    #[instrument(skip(self, primary_key_values), fields(connection_id = %connection_id, table = %table_name, count = primary_key_values.len()))]
    pub async fn duplicate_rows(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        primary_key_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter
            .duplicate_rows(
                table_name.clone(),
                schema_name.clone(),
                primary_key_column,
                primary_key_values,
            )
            .await;
        if let Ok(result) = &result {
            crate::database::schema_cache::patch_row_count(
                self.schemas,
                cid,
                &table_name,
                schema_name.as_deref(),
                crate::database::schema_cache::RowCountDelta::Add(result.affected_rows as i64),
            );
        }
        result
    }

    /// Re-select a single binary cell and return its raw bytes (for
    /// "Copy as base64" / "Save to file", which need the original bytes the
    /// rendered display string no longer carries).
    #[instrument(skip(self, primary_key_value), fields(connection_id = %connection_id, table = %table_name))]
    pub async fn get_blob_bytes(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        primary_key_value: serde_json::Value,
        column_name: String,
    ) -> Result<Vec<u8>, Error> {
        let (adapter, _cid) = self.write_adapter(connection_id)?;
        adapter
            .get_blob_bytes(
                table_name,
                schema_name,
                primary_key_column,
                primary_key_value,
                column_name,
            )
            .await
    }

    #[instrument(skip(self, primary_key_values), fields(connection_id = %connection_id, table = %table_name))]
    pub async fn delete_rows(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        primary_key_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter
            .delete_rows(
                table_name.clone(),
                schema_name.clone(),
                primary_key_column,
                primary_key_values,
            )
            .await?;
        crate::database::schema_cache::patch_row_count(
            self.schemas,
            cid,
            &table_name,
            schema_name.as_deref(),
            crate::database::schema_cache::RowCountDelta::Add(-(result.affected_rows as i64)),
        );
        Ok(result)
    }

    /// Edits one cell or deletes one row that a SQL result shows.
    #[instrument(skip(self, write), fields(connection_id = %connection_id, table = %write.table))]
    pub async fn write_result_row(
        &self,
        connection_id: Uuid,
        write: ResultWrite,
    ) -> Result<MutationResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let deleted_from = write
            .edit
            .is_none()
            .then(|| (write.table.clone(), write.schema.clone()));
        let result = adapter.write_result(write).await?;
        if let Some((table, schema)) = deleted_from {
            crate::database::schema_cache::patch_row_count(
                self.schemas,
                cid,
                &table,
                schema.as_deref(),
                crate::database::schema_cache::RowCountDelta::Add(-(result.affected_rows as i64)),
            );
        }
        Ok(result)
    }

    #[instrument(skip(self, row_data), fields(connection_id = %connection_id, table = %table_name))]
    pub async fn insert_row(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        row_data: serde_json::Map<String, serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter
            .insert_row(table_name.clone(), schema_name.clone(), row_data)
            .await?;
        crate::database::schema_cache::patch_row_count(
            self.schemas,
            cid,
            &table_name,
            schema_name.as_deref(),
            crate::database::schema_cache::RowCountDelta::Add(result.affected_rows as i64),
        );
        Ok(result)
    }

    pub async fn duplicate_row(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        primary_key_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter
            .duplicate_row(
                table_name.clone(),
                schema_name.clone(),
                primary_key_column,
                primary_key_value,
            )
            .await?;
        crate::database::schema_cache::patch_row_count(
            self.schemas,
            cid,
            &table_name,
            schema_name.as_deref(),
            crate::database::schema_cache::RowCountDelta::Add(result.affected_rows as i64),
        );
        Ok(result)
    }

    /// Exports a table's rows in the requested format.
    ///
    /// `where_clause` and `order_by` are optional SQL fragments (WITHOUT the
    /// leading `WHERE` / `ORDER BY` keywords) produced by the same trusted
    /// frontend filter/sort builder used for the normal data fetch
    /// (`filter-sql.ts`). They are appended verbatim so export honors active
    /// filters and sort (#99); when omitted the full table is exported as
    /// before. No new escaping path is introduced here — value escaping happens
    /// in the shared frontend builder.
    pub async fn export_table(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        format: ExportFormat,
        limit: Option<u32>,
        where_clause: Option<String>,
        order_by: Option<String>,
    ) -> Result<String, Error> {
        let client = self.connection_repo.get_client(connection_id)?;

        // Shared optional clause fragments. Empty/blank inputs are ignored so a
        // caller passing `Some("")` behaves like `None`.
        let where_sql = where_clause
            .as_ref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| format!(" WHERE {}", s))
            .unwrap_or_default();
        let order_sql = order_by
            .as_ref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| format!(" ORDER BY {}", s))
            .unwrap_or_default();

        let (query, db_type) = match &client {
            DatabaseClient::Postgres { .. } => {
                let limit_clause = limit.map(|l| format!(" LIMIT {}", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT * FROM {}{}{}{}",
                        crate::database::ident::qualified_ansi(schema_name.as_deref(), &table_name),
                        where_sql,
                        order_sql,
                        limit_clause
                    ),
                    "postgres",
                )
            }
            DatabaseClient::SQLite { .. } => {
                let limit_clause = limit.map(|l| format!(" LIMIT {}", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT * FROM {}{}{}{}",
                        crate::database::ident::quote_ansi(&table_name),
                        where_sql,
                        order_sql,
                        limit_clause
                    ),
                    "sqlite",
                )
            }
            DatabaseClient::DuckDB { .. } => {
                let limit_clause = limit.map(|l| format!(" LIMIT {}", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT * FROM {}{}{}{}",
                        crate::database::ident::qualified_ansi(schema_name.as_deref(), &table_name),
                        where_sql,
                        order_sql,
                        limit_clause
                    ),
                    "duckdb",
                )
            }
            DatabaseClient::LibSQL { .. } => {
                let limit_clause = limit.map(|l| format!(" LIMIT {}", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT * FROM {}{}{}{}",
                        crate::database::ident::quote_ansi(&table_name),
                        where_sql,
                        order_sql,
                        limit_clause
                    ),
                    "libsql",
                )
            }
            DatabaseClient::MySQL { .. } => {
                let limit_clause = limit.map(|l| format!(" LIMIT {}", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT * FROM {}{}{}{}",
                        crate::database::ident::quote_mysql(&table_name),
                        where_sql,
                        order_sql,
                        limit_clause
                    ),
                    "mysql",
                )
            }
            DatabaseClient::D1 { .. } => {
                // D1 is the SQLite dialect.
                let limit_clause = limit.map(|l| format!(" LIMIT {}", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT * FROM {}{}{}{}",
                        crate::database::ident::quote_ansi(&table_name),
                        where_sql,
                        order_sql,
                        limit_clause
                    ),
                    "d1",
                )
            }
            DatabaseClient::Posthog { .. } => {
                // PostHog is HogQL; identifiers use ANSI double quotes.
                let limit_clause = limit.map(|l| format!(" LIMIT {}", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT * FROM {}{}{}{}",
                        crate::database::ident::quote_ansi(&table_name),
                        where_sql,
                        order_sql,
                        limit_clause
                    ),
                    "posthog",
                )
            }
            DatabaseClient::Mssql { .. } => {
                let top_clause = limit.map(|l| format!("TOP ({}) ", l)).unwrap_or_default();
                (
                    format!(
                        "SELECT {}* FROM {}{}{}",
                        top_clause,
                        crate::database::ident::qualified_mssql(
                            schema_name.as_deref(),
                            &table_name
                        ),
                        where_sql,
                        order_sql
                    ),
                    "mssql",
                )
            }
        };

        let (columns, rows) = match db_type {
            "postgres" => fetch_postgres_data(&client, &query).await?,
            "sqlite" => fetch_sqlite_data(&client, &query)?,
            "duckdb" => fetch_duckdb_data(&client, &query).await?,
            "libsql" => fetch_libsql_data(&client, &query).await?,
            "mysql" => fetch_mysql_data(&client, &query).await?,
            "d1" => fetch_d1_data(&client, &query).await?,
            "posthog" => fetch_posthog_data(&client, &query).await?,
            "mssql" => fetch_mssql_data(&client, &query).await?,
            _ => unreachable!(),
        };

        let output = match format {
            ExportFormat::Json => {
                let data: Vec<serde_json::Map<String, serde_json::Value>> = rows
                    .iter()
                    .map(|row| {
                        columns
                            .iter()
                            .zip(row.iter())
                            .map(|(col, val)| (col.clone(), val.clone()))
                            .collect()
                    })
                    .collect();
                serde_json::to_string_pretty(&data)?
            }
            ExportFormat::SqlInsert => {
                let is_mysql = db_type == "mysql";
                let is_mssql = db_type == "mssql";
                let table_name_sql = if is_mysql {
                    crate::database::ident::qualified_mysql(schema_name.as_deref(), &table_name)
                } else if is_mssql {
                    crate::database::ident::qualified_mssql(schema_name.as_deref(), &table_name)
                } else {
                    crate::database::ident::qualified_ansi(schema_name.as_deref(), &table_name)
                };
                let column_list = if is_mysql {
                    columns
                        .iter()
                        .map(|c| mysql_quote_identifier(c))
                        .collect::<Vec<_>>()
                        .join(", ")
                } else if is_mssql {
                    columns
                        .iter()
                        .map(|c| crate::database::ident::quote_mssql(c))
                        .collect::<Vec<_>>()
                        .join(", ")
                } else {
                    columns
                        .iter()
                        .map(|c| crate::database::ident::quote_ansi(c))
                        .collect::<Vec<_>>()
                        .join(", ")
                };
                let literal: fn(&serde_json::Value) -> String = if is_mssql {
                    mssql_sql_literal
                } else {
                    json_to_sql_literal
                };

                rows.iter()
                    .map(|row| {
                        let values: Vec<String> = row.iter().map(literal).collect();
                        format!(
                            "INSERT INTO {} ({}) VALUES ({});",
                            table_name_sql,
                            column_list,
                            values.join(", ")
                        )
                    })
                    .collect::<Vec<_>>()
                    .join("\n")
            }
            ExportFormat::Csv => {
                let mut output = columns.join(",") + "\n";
                for row in rows {
                    let values: Vec<String> = row
                        .iter()
                        .map(|v| match v {
                            serde_json::Value::String(s) => {
                                format!("\"{}\"", s.replace("\"", "\"\""))
                            }
                            serde_json::Value::Null => String::new(),
                            other => other.to_string(),
                        })
                        .collect();
                    output.push_str(&values.join(","));
                    output.push('\n');
                }
                output
            }
        };

        Ok(output)
    }

    pub async fn soft_delete_rows(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        primary_key_values: Vec<serde_json::Value>,
        soft_delete_column: Option<String>,
    ) -> Result<SoftDeleteResult, Error> {
        // Resolve the soft-delete column before adapter dispatch
        let resolved_col = if let Some(col) = soft_delete_column {
            Some(col)
        } else {
            let schema = if let Some(schema) = self.schemas.get(&connection_id) {
                schema.clone()
            } else {
                let schema = Arc::new(
                    self.connection_repo
                        .get_read_adapter(connection_id)?
                        .get_schema()
                        .await?,
                );
                self.schemas.insert(connection_id, schema.clone());
                schema
            };
            let table = schema
                .tables
                .iter()
                .find(|t| t.name == table_name)
                .ok_or_else(|| Error::Any(anyhow!("Table not found: {}", table_name)))?;

            let columns: Vec<String> = table.columns.iter().map(|c| c.name.clone()).collect();
            Some(
                maintenance::find_soft_delete_column(&columns).ok_or_else(|| {
                    Error::Any(anyhow!(
                        "No soft delete column found. Expected: deleted_at, is_deleted, or similar"
                    ))
                })?,
            )
        };

        let (adapter, _) = self.write_adapter(connection_id)?;
        adapter
            .soft_delete_rows(
                table_name,
                schema_name,
                primary_key_column,
                primary_key_values,
                resolved_col,
            )
            .await
    }

    pub async fn undo_soft_delete(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        primary_key_column: String,
        primary_key_values: Vec<serde_json::Value>,
        soft_delete_column: String,
    ) -> Result<MutationResult, Error> {
        let (adapter, _) = self.write_adapter(connection_id)?;
        adapter
            .undo_soft_delete(
                table_name,
                schema_name,
                primary_key_column,
                primary_key_values,
                soft_delete_column,
            )
            .await
    }

    pub async fn truncate_table(
        &self,
        connection_id: Uuid,
        table_name: String,
        schema_name: Option<String>,
        cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter
            .truncate_table(table_name.clone(), schema_name.clone(), cascade)
            .await?;
        crate::database::schema_cache::patch_row_count(
            self.schemas,
            cid,
            &table_name,
            schema_name.as_deref(),
            crate::database::schema_cache::RowCountDelta::Zero,
        );
        Ok(result)
    }

    pub async fn truncate_database(
        &self,
        connection_id: Uuid,
        schema_name: Option<String>,
        confirm: bool,
    ) -> Result<TruncateResult, Error> {
        if !confirm {
            return Err(Error::Any(anyhow!(
                "Truncate database requires explicit confirmation (confirm: true)"
            )));
        }
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter.truncate_database(schema_name, confirm).await?;
        crate::database::schema_cache::zero_all_row_counts(self.schemas, cid);
        Ok(result)
    }

    pub async fn dump_database(
        &self,
        connection_id: Uuid,
        output_path: String,
    ) -> Result<DumpResult, Error> {
        let (adapter, _) = self.write_adapter(connection_id)?;
        adapter.dump_database(output_path).await
    }

    #[instrument(skip(self, statements), fields(connection_id = %connection_id, count = statements.len()))]
    pub async fn execute_batch(
        &self,
        connection_id: Uuid,
        statements: Vec<String>,
    ) -> Result<MutationResult, Error> {
        let (adapter, cid) = self.write_adapter(connection_id)?;
        let result = adapter.execute_batch(statements).await?;
        self.schemas.remove(&cid);
        Ok(result)
    }
}

// Helpers
pub(crate) fn qualified_table_name(table_name: &str, schema_name: Option<&str>) -> String {
    crate::database::ident::qualified_ansi(schema_name, table_name)
}

/// Renders a JSON value as the text Postgres parses for `col_type`. Every
/// grid write binds its parameters as text and casts them (`$n::text::<type>`),
/// because the UI sends strings and numbers that tokio-postgres will not
/// serialize into an int4, uuid or timestamp parameter directly.
pub(crate) fn json_to_pg_text(value: &serde_json::Value, col_type: &str) -> Option<String> {
    match value {
        serde_json::Value::Null => None,
        serde_json::Value::String(s) => Some(s.clone()),
        serde_json::Value::Array(items) if col_type.trim_end().ends_with("[]") => {
            Some(pg_array_literal(items))
        }
        other => Some(other.to_string()),
    }
}

fn pg_array_literal(items: &[serde_json::Value]) -> String {
    let elements: Vec<String> = items
        .iter()
        .map(|item| match item {
            serde_json::Value::Null => "NULL".to_string(),
            serde_json::Value::Array(nested) => pg_array_literal(nested),
            serde_json::Value::Bool(_) | serde_json::Value::Number(_) => item.to_string(),
            serde_json::Value::String(s) => pg_array_quote(s),
            serde_json::Value::Object(_) => pg_array_quote(&item.to_string()),
        })
        .collect();
    format!("{{{}}}", elements.join(","))
}

fn pg_array_quote(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// Maps every domain to the first type below it that is not a domain itself.
pub(crate) const PG_DOMAIN_BASES: &str = "WITH RECURSIVE chain(domain_oid, base_oid) AS (
                 SELECT oid, typbasetype FROM pg_catalog.pg_type WHERE typtype = 'd'
                 UNION ALL
                 SELECT chain.domain_oid, t.typbasetype
                 FROM chain JOIN pg_catalog.pg_type t ON t.oid = chain.base_oid
                 WHERE t.typtype = 'd'
             ), domain_base AS (
                 SELECT chain.domain_oid, chain.base_oid
                 FROM chain JOIN pg_catalog.pg_type t ON t.oid = chain.base_oid
                 WHERE t.typtype <> 'd'
             )";

/// @name pg_write_type
/// @description Turns the type name of a column into one that keeps the whole
/// value in a cast, so the assignment to the column raises the length error.
/// CockroachDB names an unlimited `BIT` just `bit`, which means one bit.
///
/// @example
/// assert_eq!(pg_write_type("bit[]".into()), "bit varying[]");
pub(crate) fn pg_write_type(name: String) -> String {
    match name.strip_prefix("bit") {
        Some(rest @ ("" | "[]")) => format!("bit varying{rest}"),
        _ => name,
    }
}

/// Looks up the type name (`integer`, `numeric`, `text[]`) for the
/// `$n::text::<type>` cast, without the column's length or precision, because
/// a cast to `varchar(3)` cuts a longer value off without an error. Unknown
/// columns fall back to `text`.
pub(crate) async fn pg_column_type(
    client: &tokio_postgres::Client,
    table: &str,
    schema: Option<&str>,
    column: &str,
) -> Result<String, Error> {
    let schema = schema.unwrap_or("public");
    let query = format!(
        "{PG_DOMAIN_BASES}
            SELECT format_type(COALESCE(d.base_oid, a.atttypid), -1)
            FROM pg_attribute a
            JOIN pg_class c ON c.oid = a.attrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            LEFT JOIN domain_base d ON d.domain_oid = a.atttypid
            WHERE n.nspname = $1
              AND c.relname = $2
              AND a.attname = $3
              AND a.attnum > 0
              AND NOT a.attisdropped"
    );
    let row = client
        .query_opt(query.as_str(), &[&schema, &table, &column])
        .await?;

    let Some(row) = row else {
        return Ok("text".to_string());
    };

    Ok(pg_write_type(row.get(0)))
}

pub fn json_to_sqlite_value(value: &serde_json::Value) -> rusqlite::types::Value {
    match value {
        serde_json::Value::Null => rusqlite::types::Value::Null,
        serde_json::Value::Bool(b) => rusqlite::types::Value::Integer(if *b { 1 } else { 0 }),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                rusqlite::types::Value::Integer(i)
            } else if let Some(f) = n.as_f64() {
                rusqlite::types::Value::Real(f)
            } else {
                rusqlite::types::Value::Text(n.to_string())
            }
        }
        serde_json::Value::String(s) => rusqlite::types::Value::Text(s.clone()),
        _ => rusqlite::types::Value::Text(value.to_string()),
    }
}

pub(crate) fn json_to_libsql_value(value: &serde_json::Value) -> libsql::Value {
    match value {
        serde_json::Value::Null => libsql::Value::Null,
        serde_json::Value::Bool(b) => libsql::Value::Integer(if *b { 1 } else { 0 }),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                libsql::Value::Integer(i)
            } else if let Some(f) = n.as_f64() {
                libsql::Value::Real(f)
            } else {
                libsql::Value::Text(n.to_string())
            }
        }
        serde_json::Value::String(s) => libsql::Value::Text(s.clone()),
        _ => libsql::Value::Text(value.to_string()),
    }
}

pub(crate) fn json_to_mysql_value(value: &serde_json::Value) -> MySqlValue {
    match value {
        serde_json::Value::Null => MySqlValue::NULL,
        serde_json::Value::Bool(value) => MySqlValue::Int(if *value { 1 } else { 0 }),
        serde_json::Value::Number(value) => {
            if let Some(int) = value.as_i64() {
                MySqlValue::Int(int)
            } else if let Some(uint) = value.as_u64() {
                MySqlValue::UInt(uint)
            } else if let Some(float) = value.as_f64() {
                MySqlValue::Double(float)
            } else {
                MySqlValue::Bytes(value.to_string().into_bytes())
            }
        }
        serde_json::Value::String(value) => MySqlValue::Bytes(value.as_bytes().to_vec()),
        _ => MySqlValue::Bytes(value.to_string().into_bytes()),
    }
}

pub(crate) fn json_to_sql_literal(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Null => "NULL".to_string(),
        serde_json::Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.to_string(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::String(s) => format!("'{}'", s.replace('\'', "''")),
        _ => format!("'{}'", value.to_string().replace('\'', "''")),
    }
}

async fn fetch_postgres_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::Postgres { client, .. } = client {
        let rows = client.query(query, &[]).await?;
        if rows.is_empty() {
            return Ok((vec![], vec![]));
        }

        let columns: Vec<String> = rows[0]
            .columns()
            .iter()
            .map(|c| c.name().to_string())
            .collect();

        let data: Vec<Vec<serde_json::Value>> = rows
            .iter()
            .map(|row| {
                row.columns()
                    .iter()
                    .enumerate()
                    .map(|(i, _col)| pg_value_to_json(row, i))
                    .collect()
            })
            .collect();

        Ok((columns, data))
    } else {
        Err(Error::Any(anyhow!("Expected Postgres client")))
    }
}

fn fetch_sqlite_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::SQLite { connection } = client {
        let conn = connection
            .lock()
            .map_err(|_| crate::Error::Internal("Mutex poisoned".into()))?;
        let mut stmt = conn.prepare(query)?;
        let columns: Vec<String> = stmt
            .column_names()
            .into_iter()
            .map(|s| s.to_string())
            .collect();

        let rows: Result<Vec<Vec<serde_json::Value>>, rusqlite::Error> = stmt
            .query_map([], |row| {
                let values: Vec<serde_json::Value> = (0..columns.len())
                    .map(|i| sqlite_value_to_json(row, i))
                    .collect();
                Ok(values)
            })?
            .collect();

        Ok((columns, rows?))
    } else {
        Err(Error::Any(anyhow!("Expected SQLite client")))
    }
}

async fn fetch_duckdb_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::DuckDB { connection, .. } = client {
        connection.query_raw(query.to_string()).await
    } else {
        Err(Error::Any(anyhow!("Expected DuckDB client")))
    }
}

async fn fetch_libsql_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::LibSQL { connection } = client {
        let mut rows = connection
            .query(query, ())
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL query failed: {}", e)))?;

        let columns: Vec<String> = (0..rows.column_count())
            .filter_map(|i| rows.column_name(i as i32).map(|s| s.to_string()))
            .collect();

        let mut data = Vec::new();
        while let Some(row) = rows
            .next()
            .await
            .map_err(|e| Error::Any(anyhow!("LibSQL fetch failed: {}", e)))?
        {
            let values: Vec<serde_json::Value> = (0..columns.len())
                .map(|i| libsql_value_to_json(&row, i as i32))
                .collect();
            data.push(values);
        }

        Ok((columns, data))
    } else {
        Err(Error::Any(anyhow!("Expected LibSQL client")))
    }
}

fn mssql_sql_literal(value: &serde_json::Value) -> String {
    match value {
        serde_json::Value::Bool(b) => if *b { "1" } else { "0" }.to_string(),
        serde_json::Value::String(s) => format!("N'{}'", s.replace('\'', "''")),
        other => json_to_sql_literal(other),
    }
}

async fn fetch_mssql_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::Mssql { client } = client {
        crate::database::mssql::execute::query_all(client, query).await
    } else {
        Err(Error::Any(anyhow!("Expected SQL Server client")))
    }
}

async fn fetch_d1_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::D1 { http } = client {
        let result_sets = http.query(query, Vec::new()).await?;
        let set = match result_sets.into_iter().next() {
            Some(set) => set,
            None => return Ok((Vec::new(), Vec::new())),
        };

        let columns = set.columns();
        let data: Vec<Vec<serde_json::Value>> = set
            .results
            .iter()
            .map(|row| {
                columns
                    .iter()
                    .map(|column| row.get(column).cloned().unwrap_or(serde_json::Value::Null))
                    .collect()
            })
            .collect();

        Ok((columns, data))
    } else {
        Err(Error::Any(anyhow!("Expected Cloudflare D1 client")))
    }
}

async fn fetch_posthog_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::Posthog { http } = client {
        let set = http.query(query).await?;
        Ok((set.columns, set.rows))
    } else {
        Err(Error::Any(anyhow!("Expected PostHog client")))
    }
}

async fn fetch_mysql_data(
    client: &DatabaseClient,
    query: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    if let DatabaseClient::MySQL { pool, .. } = client {
        let mut conn = pool
            .get_conn()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL connect failed: {}", e)))?;
        let mut result = conn
            .query_iter(query)
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL query failed: {}", e)))?;

        let columns: Vec<String> = result
            .columns_ref()
            .iter()
            .map(|column| column.name_str().to_string())
            .collect();

        let rows = result
            .collect::<MySqlRow>()
            .await
            .map_err(|e| Error::Any(anyhow!("MySQL row collection failed: {}", e)))?;

        let data = rows
            .into_iter()
            .map(|row| {
                row.unwrap()
                    .into_iter()
                    .map(mysql_value_to_json)
                    .collect::<Vec<_>>()
            })
            .collect();

        Ok((columns, data))
    } else {
        Err(Error::Any(anyhow!("Expected MySQL client")))
    }
}

pub(crate) fn pg_value_to_json(row: &tokio_postgres::Row, idx: usize) -> serde_json::Value {
    use tokio_postgres::types::Type;

    let col = &row.columns()[idx];
    let col_type = col.type_();

    match *col_type {
        Type::BOOL => row
            .get::<_, Option<bool>>(idx)
            .map_or(serde_json::Value::Null, |v| serde_json::Value::Bool(v)),
        Type::INT2 => row
            .get::<_, Option<i16>>(idx)
            .map_or(serde_json::Value::Null, |v| serde_json::json!(v)),
        Type::INT4 => row
            .get::<_, Option<i32>>(idx)
            .map_or(serde_json::Value::Null, |v| serde_json::json!(v)),
        Type::INT8 => row
            .get::<_, Option<i64>>(idx)
            .map_or(serde_json::Value::Null, |v| serde_json::json!(v)),
        Type::FLOAT4 => row
            .get::<_, Option<f32>>(idx)
            .map_or(serde_json::Value::Null, |v| serde_json::json!(v)),
        Type::FLOAT8 => row
            .get::<_, Option<f64>>(idx)
            .map_or(serde_json::Value::Null, |v| serde_json::json!(v)),
        Type::TEXT | Type::VARCHAR | Type::CHAR | Type::NAME => row
            .get::<_, Option<String>>(idx)
            .map_or(serde_json::Value::Null, serde_json::Value::String),
        Type::BYTEA => row
            .get::<_, Option<Vec<u8>>>(idx)
            .map_or(serde_json::Value::Null, |v| {
                serde_json::Value::String(base64::engine::general_purpose::STANDARD.encode(&v))
            }),
        Type::JSON | Type::JSONB => row
            .get::<_, Option<serde_json::Value>>(idx)
            .unwrap_or(serde_json::Value::Null),
        _ => crate::database::postgres::row_writer::RowWriter::cell_to_json(row, idx)
            .unwrap_or(serde_json::Value::Null),
    }
}

pub(crate) fn sqlite_value_to_json(row: &rusqlite::Row, idx: usize) -> serde_json::Value {
    use rusqlite::types::ValueRef;

    match row.get_ref(idx) {
        Ok(ValueRef::Null) => serde_json::Value::Null,
        Ok(ValueRef::Integer(i)) => serde_json::json!(i),
        Ok(ValueRef::Real(f)) => serde_json::json!(f),
        Ok(ValueRef::Text(t)) => serde_json::Value::String(String::from_utf8_lossy(t).to_string()),
        Ok(ValueRef::Blob(b)) => {
            serde_json::Value::String(base64::engine::general_purpose::STANDARD.encode(b))
        }
        Err(_) => serde_json::Value::Null,
    }
}

pub(crate) fn libsql_value_to_json(row: &libsql::Row, idx: i32) -> serde_json::Value {
    match row.get_value(idx) {
        Ok(libsql::Value::Null) => serde_json::Value::Null,
        Ok(libsql::Value::Integer(i)) => serde_json::json!(i),
        Ok(libsql::Value::Real(f)) => serde_json::json!(f),
        Ok(libsql::Value::Text(t)) => serde_json::Value::String(t),
        Ok(libsql::Value::Blob(b)) => {
            serde_json::Value::String(base64::engine::general_purpose::STANDARD.encode(&b))
        }
        Err(_) => serde_json::Value::Null,
    }
}

pub(crate) fn mysql_value_to_json(value: MySqlValue) -> serde_json::Value {
    match value {
        MySqlValue::NULL => serde_json::Value::Null,
        MySqlValue::Bytes(bytes) => match String::from_utf8(bytes) {
            Ok(text) => serde_json::Value::String(text),
            Err(err) => serde_json::Value::String(
                base64::engine::general_purpose::STANDARD.encode(err.into_bytes()),
            ),
        },
        MySqlValue::Int(value) => serde_json::Value::from(value),
        MySqlValue::UInt(value) => serde_json::Value::from(value),
        MySqlValue::Float(value) => serde_json::Value::from(value),
        MySqlValue::Double(value) => serde_json::Value::from(value),
        MySqlValue::Date(year, month, day, hour, minute, second, micros) => {
            serde_json::Value::from(format!(
                "{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:06}",
                year, month, day, hour, minute, second, micros
            ))
        }
        MySqlValue::Time(neg, days, hours, minutes, seconds, micros) => {
            serde_json::Value::from(format!(
                "{}{} {:02}:{:02}:{:02}.{:06}",
                if neg { "-" } else { "" },
                days,
                hours,
                minutes,
                seconds,
                micros
            ))
        }
    }
}

pub(crate) use crate::database::ident::quote_mysql as mysql_quote_identifier;

pub(crate) fn mysql_qualified_table_name(table_name: &str, schema_name: Option<&str>) -> String {
    match schema_name {
        Some(schema_name) => format!(
            "{}.{}",
            mysql_quote_identifier(schema_name),
            mysql_quote_identifier(table_name)
        ),
        None => mysql_quote_identifier(table_name),
    }
}

#[cfg(test)]
mod tests {
    use super::qualified_table_name;

    #[test]
    fn qualified_table_name_without_schema_quotes_table() {
        assert_eq!(qualified_table_name("users", None), "\"users\"");
    }

    #[test]
    fn qualified_table_name_with_schema_quotes_schema_and_table() {
        assert_eq!(
            qualified_table_name("users", Some("public")),
            "\"public\".\"users\""
        );
    }

    #[test]
    fn qualified_table_name_escapes_embedded_quotes() {
        assert_eq!(
            qualified_table_name("ta\"ble", Some("we\"ird")),
            "\"we\"\"ird\".\"ta\"\"ble\""
        );
    }
}
