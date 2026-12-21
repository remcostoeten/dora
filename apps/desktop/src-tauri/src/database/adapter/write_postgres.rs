use anyhow::anyhow;
use async_trait::async_trait;
use bytes::BytesMut;
use futures_util::TryStreamExt;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use tokio_postgres::error::{Severity, SqlState};
use tokio_postgres::types::{Format, IsNull, Kind, ToSql, Type};

use super::read::PostgresAdapter;
use super::result_write::{result_outcome, PostgresRelation, ResultSyntax, ResultWrite};
use super::write::{batch_outcome, delete_outcome, update_outcome, WriteAdapter};
use crate::database::adapter::DatabaseAdapter;
use crate::database::dialect::PgDialect;
use crate::database::ident::quote_ansi;
use crate::database::maintenance;
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::{
    json_to_pg_text, pg_column_type, pg_write_type, qualified_table_name, CellUpdate,
    MutationResult, PG_DOMAIN_BASES,
};
use crate::Error;

/// A parameter sent as text and typed by the statement around it, the way psql
/// sends a quoted literal. The server parses it as the column's own type, so an
/// over-long value raises an error where a cast would cut it off.
#[derive(Debug)]
struct Untyped(Option<String>);

impl Untyped {
    fn parameter(value: &Value) -> (Self, Type) {
        let unspecified = Type::new(String::new(), 0, Kind::Simple, String::new());
        (Self(json_to_pg_text(value, "")), unspecified)
    }
}

impl ToSql for Untyped {
    fn to_sql(
        &self,
        ty: &Type,
        out: &mut BytesMut,
    ) -> Result<IsNull, Box<dyn std::error::Error + Sync + Send>> {
        self.0.to_sql(ty, out)
    }

    fn accepts(_ty: &Type) -> bool {
        true
    }

    fn encode_format(&self, _ty: &Type) -> Format {
        Format::Text
    }

    fn to_sql_checked(
        &self,
        ty: &Type,
        out: &mut BytesMut,
    ) -> Result<IsNull, Box<dyn std::error::Error + Sync + Send>> {
        self.to_sql(ty, out)
    }
}

impl PostgresAdapter {
    /// Identifies the table a SQL result came from, by the OID the server sent
    /// with the result or, when it sent none, by the name in the query.
    pub async fn result_relation(
        &self,
        table_oid: Option<u32>,
        identifier: &str,
        key: &str,
    ) -> Result<PostgresRelation, Error> {
        let rows = self
            .client()
            .query_typed(
                "SELECT n.nspname::text, c.relname::text, c.relkind::text,
                    EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent = c.oid),
                    c.oid, a.attnum
                 FROM pg_catalog.pg_class c
                 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                 JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
                 WHERE c.oid = COALESCE($1, pg_catalog.to_regclass($2)::oid)
                   AND a.attname = $3 AND a.attnum > 0 AND NOT a.attisdropped",
                &[
                    (&table_oid, Type::OID),
                    (&identifier, Type::TEXT),
                    (&key, Type::TEXT),
                ],
            )
            .await?;
        let row = rows
            .first()
            .ok_or_else(|| Error::InvalidInput("The table or its key column is gone.".into()))?;
        Ok(PostgresRelation {
            schema: row.try_get(0)?,
            name: row.try_get(1)?,
            kind: row.try_get(2)?,
            has_children: row.try_get(3)?,
            table_oid: row.try_get(4)?,
            key_number: row.try_get(5)?,
        })
    }
}

#[async_trait]
impl WriteAdapter for PostgresAdapter {
    fn batches_are_atomic(&self) -> bool {
        true
    }

    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        let partitioned = write.postgres.as_ref().is_some_and(|t| t.partitioned);
        let only = !partitioned && self.dialect() != PgDialect::CockroachDb;
        let (sql, params) = write.statement(ResultSyntax::Postgres { only })?;
        let params: Vec<_> = params.iter().map(Untyped::parameter).collect();
        let stream = self.client().query_typed_raw(&sql, params).await?;
        Ok(result_outcome(count_written(stream).await?))
    }

    async fn update_cells(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        cells: Vec<CellUpdate>,
    ) -> Result<MutationResult, Error> {
        if cells.is_empty() {
            return Ok(batch_outcome("Updated", 0, 0));
        }
        let columns = Columns::load(self.client(), &table, schema.as_deref()).await?;
        let pk_type = columns.ty(&pk_column);
        let cell_count = cells.len();
        let mut edits = BTreeMap::<Option<String>, RowEdits>::new();
        let mut frequencies = BTreeMap::<String, usize>::new();
        for cell in cells {
            let key = json_to_pg_text(&cell.primary_key_value, pk_type);
            let row = edits.entry(key).or_default();
            row.count += 1;
            if row
                .values
                .insert(cell.column_name.clone(), cell.new_value)
                .is_none()
            {
                *frequencies.entry(cell.column_name).or_default() += 1;
            }
        }

        let row_count = edits.len();
        let mut params = Parameters::default();
        let query = build_update(&columns, &pk_column, &edits, &frequencies, &mut params);
        let mut affected = 0;
        if cell_count == row_count {
            affected = params.execute(self.client(), &query).await?;
        } else {
            let query = format!("{query} RETURNING edits.n::bigint");
            let stream = self.client().query_typed_raw(&query, params.0).await?;
            futures_util::pin_mut!(stream);
            while let Some(row) = stream.try_next().await? {
                affected += row.try_get::<_, i64>(0)? as usize;
            }
        }
        if affected == 0 {
            return Ok(update_outcome(0));
        }
        Ok(batch_outcome("Updated", affected, cell_count))
    }

    async fn insert_rows(
        &self,
        table: String,
        schema: Option<String>,
        rows: Vec<serde_json::Map<String, serde_json::Value>>,
    ) -> Result<MutationResult, Error> {
        if rows.iter().any(serde_json::Map::is_empty) {
            return Err(Error::not_saved(Error::InvalidInput(
                "No data to insert".into(),
            )));
        }
        if rows.is_empty() {
            return Ok(batch_outcome("Inserted", 0, 0));
        }
        let columns = Columns::load(self.client(), &table, schema.as_deref())
            .await
            .map_err(Error::not_saved)?;
        let mut params = Parameters::default();
        let query = build_insert(&columns, &rows, &mut params);
        let inserted = params
            .execute(self.client(), &query)
            .await
            .map_err(|error| Error::not_saved_if(undid_statement(&error), error))?;
        Ok(batch_outcome("Inserted", inserted, rows.len()))
    }

    async fn duplicate_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if pk_values.is_empty() {
            return Ok(batch_outcome("Inserted", 0, 0));
        }
        let columns = Columns::load(self.client(), &table, schema.as_deref()).await?;
        let qualified = &columns.table;
        let names = columns
            .copyable
            .iter()
            .filter(|name| *name != &pk_column)
            .map(|name| quote_ansi(name))
            .collect::<Vec<_>>();
        if names.is_empty() {
            return Err(Error::Any(anyhow!(
                "Cannot duplicate row in {} because only the primary key column is available",
                qualified
            )));
        }
        let mut params = Parameters::default();
        let ty = columns.ty(&pk_column);
        let keys = params.bind(pk_values.iter().map(|value| json_to_pg_text(value, ty)));
        let source = names
            .iter()
            .map(|name| format!("src.{name}"))
            .collect::<Vec<_>>()
            .join(", ");
        let aliases = (0..names.len())
            .map(|i| format!("c{i}"))
            .collect::<Vec<_>>()
            .join(", ");
        let query = format!(
            "INSERT INTO {qualified} ({})
             SELECT {aliases} FROM (
                 SELECT {source}, requested.idx, count(*) OVER () - count(src.{pk}) OVER ()
                 FROM unnest({keys}) WITH ORDINALITY AS requested(pk, idx)
                 LEFT JOIN {qualified} AS src ON src.{pk} = requested.pk::{ty}
             ) AS copies({aliases}, idx, missing)
             WHERE missing = 0 ORDER BY idx",
            names.join(", "),
            pk = quote_ansi(&pk_column)
        );
        let rows = params.execute(self.client(), &query).await?;
        if rows == 0 {
            return Err(Error::Any(anyhow!(
                "No row found in {} where {} matches the provided primary key",
                qualified,
                pk_column
            )));
        }
        Ok(batch_outcome("Inserted", rows, pk_values.len()))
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
        let cell = CellUpdate {
            primary_key_value: pk_value,
            column_name: column,
            new_value,
        };
        self.update_cells(table, schema, pk_column, vec![cell])
            .await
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

        check_parameter_count(pk_values.len())?;
        let pk_type = pg_column_type(self.client(), &table, schema.as_deref(), &pk_column).await?;
        let query = build_delete_rows_sql(
            &table,
            schema.as_deref(),
            &pk_column,
            &pk_type,
            pk_values.len(),
        );

        let params: Vec<Option<String>> = pk_values
            .iter()
            .map(|value| json_to_pg_text(value, &pk_type))
            .collect();
        let params_ref: Vec<&(dyn tokio_postgres::types::ToSql + Sync)> = params
            .iter()
            .map(|p| p as &(dyn tokio_postgres::types::ToSql + Sync))
            .collect();

        let total_deleted = self.client().execute(&query, &params_ref[..]).await? as usize;

        Ok(delete_outcome(total_deleted))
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
        self.insert_rows(table, schema, vec![row_data]).await
    }

    async fn duplicate_row(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        self.duplicate_rows(table, schema, pk_column, vec![pk_value])
            .await
    }

    async fn get_blob_bytes(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
        column: String,
    ) -> Result<Vec<u8>, Error> {
        let pk_type = pg_column_type(self.client(), &table, schema.as_deref(), &pk_column).await?;
        let query = format!(
            "SELECT {} FROM {} WHERE {} = $1::text::{} LIMIT 1",
            quote_ansi(&column),
            qualified_table_name(&table, schema.as_deref()),
            quote_ansi(&pk_column),
            pk_type
        );
        let pk_text = json_to_pg_text(&pk_value, &pk_type);
        let row = self
            .client()
            .query_opt(&query, &[&pk_text])
            .await?
            .ok_or_else(|| {
                Error::Any(anyhow!(
                    "No row found in {} where {} matches the provided primary key",
                    qualified_table_name(&table, schema.as_deref()),
                    pk_column
                ))
            })?;
        let bytes: Option<Vec<u8>> = row.try_get(0)?;
        Ok(bytes.unwrap_or_default())
    }

    async fn truncate_table(
        &self,
        table: String,
        schema: Option<String>,
        cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        maintenance::truncate_table_postgres(
            self.client(),
            &table,
            schema.as_deref(),
            cascade.unwrap_or(false),
        )
        .await
    }

    async fn truncate_database(
        &self,
        schema: Option<String>,
        confirm: bool,
    ) -> Result<TruncateResult, Error> {
        maintenance::truncate_database_postgres(self.client(), schema.as_deref(), confirm).await
    }

    async fn soft_delete_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
        soft_delete_column: Option<String>,
    ) -> Result<SoftDeleteResult, Error> {
        let col = soft_delete_column.ok_or_else(|| {
            Error::InvalidInput("soft_delete_column is required for adapter dispatch".into())
        })?;
        let pk_type = pg_column_type(self.client(), &table, schema.as_deref(), &pk_column).await?;
        maintenance::soft_delete_postgres(
            self.client(),
            &table,
            schema.as_deref(),
            &pk_column,
            &pk_type,
            &pk_values,
            &col,
        )
        .await
    }

    async fn undo_soft_delete(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
        soft_delete_column: String,
    ) -> Result<MutationResult, Error> {
        let pk_type = pg_column_type(self.client(), &table, schema.as_deref(), &pk_column).await?;
        let affected = maintenance::undo_soft_delete_postgres(
            self.client(),
            &table,
            schema.as_deref(),
            &pk_column,
            &pk_type,
            &pk_values,
            &soft_delete_column,
        )
        .await?;

        Ok(MutationResult {
            success: affected > 0,
            affected_rows: affected,
            message: Some(format!("Restored {} row(s)", affected)),
        })
    }

    async fn dump_database(&self, output_path: String) -> Result<DumpResult, Error> {
        let schema = self.get_schema().await?;
        maintenance::dump_database_postgres(self.client(), &schema, &output_path).await
    }

    async fn execute_batch(&self, statements: Vec<String>) -> Result<MutationResult, Error> {
        if statements.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No statements to execute".to_string()),
            });
        }

        let mut affected_rows = 0usize;
        self.client().execute("BEGIN", &[]).await?;
        let result: Result<(), Error> = async {
            for stmt in &statements {
                let rows = self.client().execute(stmt.as_str(), &[]).await?;
                affected_rows += rows as usize;
            }
            Ok(())
        }
        .await;

        if result.is_ok() {
            self.client().execute("COMMIT", &[]).await?;
        } else {
            let _ = self.client().execute("ROLLBACK", &[]).await;
            result?;
        }

        Ok(MutationResult {
            success: true,
            affected_rows,
            message: Some(format!("Executed {} statements", statements.len())),
        })
    }
}

#[derive(Default)]
struct RowEdits {
    count: usize,
    values: HashMap<String, Value>,
}

fn check_parameter_count(count: usize) -> Result<(), Error> {
    if count > u16::MAX as usize {
        return Err(Error::InvalidInput(
            "Postgres batches support at most 65535 parameters".into(),
        ));
    }
    Ok(())
}

fn build_update(
    columns: &Columns,
    pk_column: &str,
    edits: &BTreeMap<Option<String>, RowEdits>,
    frequencies: &BTreeMap<String, usize>,
    params: &mut Parameters,
) -> String {
    let keys = params.bind(edits.keys().cloned());
    let mut arrays = vec![
        keys.clone(),
        params.bind(edits.values().map(|row| Some(row.count.to_string()))),
    ];
    let mut aliases = vec!["pk".to_string(), "n".to_string()];
    let mut assignments = Vec::new();
    for (i, (column, count)) in frequencies.iter().enumerate() {
        let name = quote_ansi(column);
        let ty = columns.ty(column);
        arrays.push(params.bind(edits.values().map(|row| {
            row.values
                .get(column)
                .and_then(|value| json_to_pg_text(value, ty))
        })));
        aliases.push(format!("v{i}"));
        let value = format!("edits.v{i}::{ty}");
        if *count == edits.len() {
            assignments.push(format!("{name} = {value}"));
        } else {
            arrays.push(
                params.bind(
                    edits
                        .values()
                        .map(|row| Some(row.values.contains_key(column).to_string())),
                ),
            );
            aliases.push(format!("has{i}"));
            assignments.push(format!(
                "{name} = CASE WHEN edits.has{i}::boolean THEN {value} ELSE target.{name} END"
            ));
        }
    }
    let table = &columns.table;
    let pk = quote_ansi(pk_column);
    let pk_type = columns.ty(pk_column);
    let every_row_exists = if edits.len() > 1 {
        format!(
            " AND (SELECT count(*) FROM {table} AS found
              JOIN unnest({keys}) AS wanted(pk) ON found.{pk} = wanted.pk::{pk_type}) = {}",
            edits.len()
        )
    } else {
        String::new()
    };
    format!(
        "UPDATE {table} AS target SET {} FROM unnest({}) AS edits({})
         WHERE target.{pk} = edits.pk::{pk_type}{every_row_exists}",
        assignments.join(", "),
        arrays.join(", "),
        aliases.join(", ")
    )
}

fn build_insert(
    columns: &Columns,
    rows: &[serde_json::Map<String, Value>],
    params: &mut Parameters,
) -> String {
    let names = rows
        .iter()
        .flat_map(|row| row.keys())
        .collect::<BTreeSet<_>>();
    let mut arrays = Vec::new();
    let mut aliases = Vec::new();
    let mut fields = Vec::new();
    for (i, &name) in names.iter().enumerate() {
        let ty = columns.ty(name);
        arrays.push(
            params.bind(
                rows.iter()
                    .map(|row| row.get(name).and_then(|value| json_to_pg_text(value, ty))),
            ),
        );
        aliases.push(format!("v{i}"));
        fields.push(format!("input.v{i}::{ty}"));
    }
    let target = names
        .iter()
        .map(|name| quote_ansi(name))
        .collect::<Vec<_>>()
        .join(", ");
    let source = if rows.iter().all(|row| row.len() == names.len()) {
        format!(
            "SELECT {} FROM unnest({}) WITH ORDINALITY AS input({}, idx) ORDER BY input.idx",
            fields.join(", "),
            arrays.join(", "),
            aliases.join(", ")
        )
    } else {
        // DEFAULT requires VALUES, and regrouping rows would reorder generated keys.
        let tuples = rows
            .iter()
            .enumerate()
            .map(|(index, row)| {
                let values = names
                    .iter()
                    .zip(&arrays)
                    .map(|(&name, array)| {
                        if row.contains_key(name) {
                            format!("({array})[{}]::{}", index + 1, columns.ty(name))
                        } else {
                            "DEFAULT".into()
                        }
                    })
                    .collect::<Vec<_>>();
                format!("({})", values.join(", "))
            })
            .collect::<Vec<_>>();
        format!("VALUES {}", tuples.join(", "))
    };
    format!("INSERT INTO {} ({target}) {source}", columns.table)
}

#[derive(Default)]
struct Parameters(Vec<(Vec<Option<String>>, Type)>);

impl Parameters {
    fn bind(&mut self, values: impl Iterator<Item = Option<String>>) -> String {
        self.0.push((values.collect(), Type::TEXT_ARRAY));
        format!("${}::text[]", self.0.len())
    }

    async fn execute(self, client: &tokio_postgres::Client, query: &str) -> Result<usize, Error> {
        count_written(client.query_typed_raw(query, self.0).await?).await
    }
}

/// The server undoes a statement it answers with an error. The exceptions are a
/// commit whose outcome it does not know, and an error that ends the connection.
fn undid_statement(error: &Error) -> bool {
    let Error::Postgres(error) = error else {
        return false;
    };
    error.as_db_error().is_some_and(|error| {
        let ends_connection = matches!(
            error.parsed_severity(),
            Some(Severity::Fatal | Severity::Panic)
        ) || matches!(error.severity(), "FATAL" | "PANIC");
        !ends_connection && *error.code() != SqlState::T_R_STATEMENT_COMPLETION_UNKNOWN
    })
}

async fn count_written(stream: tokio_postgres::RowStream) -> Result<usize, Error> {
    futures_util::pin_mut!(stream);
    while stream.try_next().await?.is_some() {}
    stream
        .rows_affected()
        .map(|n| n as usize)
        .ok_or_else(|| Error::Internal("Missing Postgres write count".into()))
}

struct Columns {
    table: String,
    types: HashMap<String, String>,
    copyable: Vec<String>,
}

impl Columns {
    fn ty(&self, name: &str) -> &str {
        self.types.get(name).map(String::as_str).unwrap_or("text")
    }

    async fn load(
        client: &tokio_postgres::Client,
        table: &str,
        schema: Option<&str>,
    ) -> Result<Self, Error> {
        let qualified = qualified_table_name(table, schema);
        let rows = client
            .query_typed(
                &format!(
                    "{PG_DOMAIN_BASES}
             SELECT a.attname::text, format_type(COALESCE(d.base_oid, a.atttypid), -1),
                    a.attgenerated = '' AND a.attidentity <> 'a', n.nspname::text
             FROM pg_catalog.pg_attribute a
             JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
             JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
             LEFT JOIN domain_base d ON d.domain_oid = a.atttypid
             WHERE c.oid = $1::text::regclass
               AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum"
                ),
                &[(&qualified, Type::TEXT)],
            )
            .await?;
        let namespace: String = rows
            .first()
            .ok_or_else(|| Error::InvalidInput(format!("No columns found for {qualified}")))?
            .try_get(3)?;
        let mut types = HashMap::new();
        let mut copyable = Vec::new();
        for row in rows {
            let name: String = row.try_get(0)?;
            if row.try_get::<_, bool>(2)? {
                copyable.push(name.clone());
            }
            types.insert(name, pg_write_type(row.try_get(1)?));
        }
        Ok(Self {
            table: qualified_table_name(table, Some(&namespace)),
            types,
            copyable,
        })
    }
}

fn build_delete_rows_sql(
    table: &str,
    schema: Option<&str>,
    pk_column: &str,
    pk_type: &str,
    pk_count: usize,
) -> String {
    let placeholders: Vec<String> = (1..=pk_count)
        .map(|i| format!("${}::text::{}", i, pk_type))
        .collect();
    format!(
        "DELETE FROM {} WHERE {} IN ({})",
        qualified_table_name(table, schema),
        quote_ansi(pk_column),
        placeholders.join(", ")
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_rows_sql_numbers_placeholders_and_quotes_identifiers() {
        assert_eq!(
            build_delete_rows_sql("users", None, "id", "int4", 3),
            "DELETE FROM \"users\" WHERE \"id\" IN ($1::text::int4, $2::text::int4, $3::text::int4)"
        );
        assert_eq!(
            build_delete_rows_sql("t", Some("we\"ird"), "id", "uuid", 1),
            "DELETE FROM \"we\"\"ird\".\"t\" WHERE \"id\" IN ($1::text::uuid)"
        );
    }

    #[cfg(not(windows))]
    mod postgres {
        use super::*;
        use crate::database::{dialect::PgDialect, postgres::test_db::start_temp_postgres};
        use serde_json::json;
        use std::sync::Arc;

        #[tokio::test]
        async fn insert_more_values_than_the_wire_parameter_limit() {
            let (_db, client) = start_temp_postgres().await;
            client
                .batch_execute("CREATE TEMP TABLE t (id int PRIMARY KEY, a int, b text, c int[])")
                .await
                .unwrap();
            let adapter = PostgresAdapter::new(Arc::new(client), false, PgDialect::Postgres);
            let rows = (1..=16384)
                .map(|id| {
                    json!({"id": id, "a": 1, "b": null, "c": [id, null]})
                        .as_object()
                        .unwrap()
                        .clone()
                })
                .collect();
            let result = adapter.insert_rows("t".into(), None, rows).await.unwrap();
            assert_eq!(result.affected_rows, 16384);
            let row = adapter
                .client()
                .query_one(
                    "SELECT count(*) FROM t WHERE a = 1 AND b IS NULL AND c = ARRAY[id, NULL]",
                    &[],
                )
                .await
                .unwrap();
            assert_eq!(row.get::<_, i64>(0), 16384);
        }

        #[tokio::test]
        async fn failed_insert_leaves_the_concurrent_edit_committed() {
            let (_db, client) = start_temp_postgres().await;
            client
                .batch_execute(
                    "CREATE TABLE t (id int PRIMARY KEY, qty int);
                                  INSERT INTO t VALUES (1, 0)",
                )
                .await
                .unwrap();
            let adapter = PostgresAdapter::new(Arc::new(client), false, PgDialect::Postgres);
            let rows = [json!({"id": 2, "qty": 7}), json!({"id": 3, "qty": "bad"})]
                .map(|row| row.as_object().unwrap().clone())
                .to_vec();
            let (batch, edit) = tokio::join!(
                biased;
                adapter.insert_rows("t".into(), None, rows),
                adapter.client().batch_execute("UPDATE t SET qty = 4 WHERE id = 1")
            );
            edit.unwrap();
            assert!(matches!(batch, Err(Error::NotSaved(_))));
            let row = adapter
                .client()
                .query_one("SELECT id, qty FROM t", &[])
                .await
                .unwrap();
            assert_eq!((row.get::<_, i32>(0), row.get::<_, i32>(1)), (1, 4));
        }

        #[tokio::test]
        async fn mixed_inserts_keep_defaults_and_cell_edits_follow_the_original_key() {
            let (_db, client) = start_temp_postgres().await;
            client.batch_execute("CREATE TABLE t (id int PRIMARY KEY, qty int DEFAULT 8, label text DEFAULT 'new')").await.unwrap();
            let adapter = PostgresAdapter::new(Arc::new(client), false, PgDialect::Postgres);
            let rows = [json!({"id": 1, "label": null}), json!({"id": 2, "qty": 5})]
                .map(|row| row.as_object().unwrap().clone())
                .to_vec();
            let inserted = adapter.insert_rows("t".into(), None, rows).await.unwrap();
            assert_eq!(inserted.affected_rows, 2);
            let cells = [
                ("id", json!(3)),
                ("label", json!("old")),
                ("label", json!("last")),
            ]
            .into_iter()
            .map(|(name, new_value)| CellUpdate {
                primary_key_value: json!(1),
                column_name: name.into(),
                new_value,
            })
            .collect();
            let updated = adapter
                .update_cells("t".into(), None, "id".into(), cells)
                .await
                .unwrap();
            assert_eq!(updated.affected_rows, 3);
            let rows = adapter
                .client()
                .query("SELECT id, qty, label FROM t ORDER BY id", &[])
                .await
                .unwrap();
            let values: Vec<(i32, i32, String)> = rows
                .iter()
                .map(|row| (row.get(0), row.get(1), row.get(2)))
                .collect();
            assert_eq!(values, vec![(2, 5, "new".into()), (3, 8, "last".into())]);
        }

        #[tokio::test]
        async fn cell_edits_change_nothing_when_one_of_the_rows_is_gone() {
            let (_db, client) = start_temp_postgres().await;
            client
                .batch_execute(
                    "CREATE TABLE t (id int PRIMARY KEY, qty int);
                     INSERT INTO t VALUES (1, 0), (2, 0)",
                )
                .await
                .unwrap();
            let adapter = PostgresAdapter::new(Arc::new(client), false, PgDialect::Postgres);
            for (ids, saved) in [([1, 9], false), ([1, 2], true)] {
                let cells = ids
                    .map(|id| CellUpdate {
                        primary_key_value: json!(id),
                        column_name: "qty".into(),
                        new_value: json!(5),
                    })
                    .to_vec();
                let result = adapter
                    .update_cells("t".into(), None, "id".into(), cells)
                    .await
                    .unwrap();
                assert_eq!(result.success, saved);
                assert_eq!(result.affected_rows, if saved { 2 } else { 0 });
            }
        }

        #[tokio::test]
        async fn copies_preserve_order_and_a_missing_key_prevents_all_copies() {
            let (_db, client) = start_temp_postgres().await;
            client
                .batch_execute(
                    "CREATE TABLE t (id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
                n int, doubled int GENERATED ALWAYS AS (n * 2) STORED);
                INSERT INTO t (n) VALUES (10), (20)",
                )
                .await
                .unwrap();
            let adapter = PostgresAdapter::new(Arc::new(client), false, PgDialect::Postgres);
            assert!(adapter
                .duplicate_rows("t".into(), None, "id".into(), vec![json!(1), json!(9)])
                .await
                .is_err());
            let result = adapter
                .duplicate_rows(
                    "t".into(),
                    None,
                    "id".into(),
                    vec![json!(2), json!(1), json!(2)],
                )
                .await
                .unwrap();
            assert_eq!(result.affected_rows, 3);
            let rows = adapter
                .client()
                .query("SELECT doubled FROM t ORDER BY id", &[])
                .await
                .unwrap();
            assert_eq!(
                rows.iter()
                    .map(|row| row.get::<_, i32>(0))
                    .collect::<Vec<_>>(),
                vec![20, 40, 40, 20, 40]
            );
        }
    }
}
