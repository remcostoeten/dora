use anyhow::anyhow;
use async_trait::async_trait;
use futures_util::TryStreamExt;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use tokio_postgres::types::Type;

use super::read::PostgresAdapter;
use super::write::WriteAdapter;
use crate::database::adapter::DatabaseAdapter;
use crate::database::ident::quote_ansi;
use crate::database::maintenance;
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::{
    json_to_pg_text, pg_column_type, qualified_table_name, CellUpdate, MutationResult,
};
use crate::Error;

#[async_trait]
impl WriteAdapter for PostgresAdapter {
    async fn update_cells(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        cells: Vec<CellUpdate>,
    ) -> Result<MutationResult, Error> {
        if cells.is_empty() {
            return Ok(outcome("Updated", 0));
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

        check_parameter_count(edits.len() + frequencies.values().sum::<usize>())?;
        let mut aliases = vec!["pk".to_string(), "n".to_string()];
        let mut assignments = Vec::new();
        for (i, (column, count)) in frequencies.iter().enumerate() {
            let name = quote_ansi(column);
            aliases.push(format!("v{i}"));
            if *count == edits.len() {
                assignments.push(format!("{name} = edits.v{i}"));
            } else {
                aliases.push(format!("has{i}"));
                assignments.push(format!(
                    "{name} = CASE WHEN edits.has{i} THEN edits.v{i} ELSE target.{name} END"
                ));
            }
        }

        let mut params = Parameters::default();
        let mut rows = Vec::with_capacity(edits.len());
        let row_count = edits.len();
        for (key, row) in edits {
            let mut fields = vec![params.bind(key, pk_type), row.count.to_string()];
            for (name, count) in &frequencies {
                let value = row.values.get(name);
                fields.push(match value {
                    Some(value) => {
                        let ty = columns.ty(name);
                        params.bind(json_to_pg_text(value, ty), ty)
                    }
                    None => "NULL".into(),
                });
                if *count != row_count {
                    fields.push(value.is_some().to_string());
                }
            }
            rows.push(format!("({})", fields.join(", ")));
        }
        let query = format!(
            "UPDATE {} AS target SET {} FROM (VALUES {}) AS edits({})
             WHERE target.{} = edits.pk",
            qualified_table_name(&table, schema.as_deref()),
            assignments.join(", "),
            rows.join(", "),
            aliases.join(", "),
            quote_ansi(&pk_column)
        );
        if cell_count == row_count {
            return Ok(outcome(
                "Updated",
                params.execute(self.client(), &query).await?,
            ));
        }
        let query = format!("{query} RETURNING edits.n::bigint");
        let stream = self.client().query_typed_raw(&query, params.0).await?;
        futures_util::pin_mut!(stream);
        let mut affected = 0;
        while let Some(row) = stream.try_next().await? {
            affected += row.try_get::<_, i64>(0)? as usize;
        }
        Ok(outcome("Updated", affected))
    }

    async fn insert_rows(
        &self,
        table: String,
        schema: Option<String>,
        rows: Vec<serde_json::Map<String, serde_json::Value>>,
    ) -> Result<MutationResult, Error> {
        let names = rows
            .iter()
            .flat_map(|row| row.keys())
            .collect::<BTreeSet<_>>();
        if names.is_empty() {
            return Ok(outcome("Inserted", 0));
        }
        let columns = Columns::load(self.client(), &table, schema.as_deref()).await?;
        let mut params = Parameters::default();
        check_parameter_count(rows.iter().map(|row| row.len()).sum())?;
        let mut tuples = Vec::new();
        for row in rows.iter().filter(|row| !row.is_empty()) {
            let mut fields = Vec::with_capacity(names.len());
            for &name in &names {
                let field = match row.get(name) {
                    Some(value) => {
                        let ty = columns.ty(name);
                        params.bind(json_to_pg_text(value, ty), ty)
                    }
                    None => "DEFAULT".into(),
                };
                fields.push(field);
            }
            tuples.push(format!("({})", fields.join(", ")));
        }
        let query = format!(
            "INSERT INTO {} ({}) VALUES {}",
            qualified_table_name(&table, schema.as_deref()),
            names
                .into_iter()
                .map(|name| quote_ansi(name))
                .collect::<Vec<_>>()
                .join(", "),
            tuples.join(", ")
        );
        Ok(outcome(
            "Inserted",
            params.execute(self.client(), &query).await?,
        ))
    }

    async fn duplicate_rows(
        &self,
        table: String,
        schema: Option<String>,
        pk_column: String,
        pk_values: Vec<serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if pk_values.is_empty() {
            return Ok(outcome("Inserted", 0));
        }
        let columns = Columns::load(self.client(), &table, schema.as_deref()).await?;
        let qualified = qualified_table_name(&table, schema.as_deref());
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
        check_parameter_count(pk_values.len())?;
        let mut keys = Vec::new();
        let ty = columns.ty(&pk_column);
        for (index, value) in pk_values.iter().enumerate() {
            let key = params.bind(json_to_pg_text(value, ty), ty);
            keys.push(format!("({key}, {index})"));
        }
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
                 SELECT {source}, requested.idx, count(*) FILTER (WHERE src.{pk} IS NULL) OVER ()
                 FROM (VALUES {}) AS requested(pk, idx)
                 LEFT JOIN {qualified} AS src ON src.{pk} = requested.pk
             ) AS copies({aliases}, idx, missing)
             WHERE missing = 0 ORDER BY idx",
            names.join(", "),
            keys.join(", "),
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
        Ok(outcome("Inserted", rows))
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
        let mut result = self
            .update_cells(
                table,
                schema,
                pk_column,
                vec![CellUpdate {
                    primary_key_value: pk_value,
                    column_name: column,
                    new_value,
                }],
            )
            .await?;
        if !result.success {
            result.message = Some("No rows were updated".into());
        }
        Ok(result)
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

        Ok(MutationResult {
            success: total_deleted > 0,
            affected_rows: total_deleted,
            message: Some(format!("Deleted {} row(s)", total_deleted)),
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

fn outcome(verb: &str, affected_rows: usize) -> MutationResult {
    MutationResult {
        success: affected_rows > 0,
        affected_rows,
        message: Some(format!("{verb} {affected_rows} row(s)")),
    }
}

fn check_parameter_count(count: usize) -> Result<(), Error> {
    if count > u16::MAX as usize {
        return Err(Error::InvalidInput(
            "Postgres batches support at most 65535 parameters".into(),
        ));
    }
    Ok(())
}

#[derive(Default)]
struct Parameters(Vec<(Option<String>, Type)>);

impl Parameters {
    fn bind(&mut self, value: Option<String>, ty: &str) -> String {
        self.0.push((value, Type::TEXT));
        format!("${}::text::{ty}", self.0.len())
    }

    async fn execute(self, client: &tokio_postgres::Client, query: &str) -> Result<usize, Error> {
        let stream = client.query_typed_raw(query, self.0).await?;
        futures_util::pin_mut!(stream);
        while stream.try_next().await?.is_some() {}
        stream
            .rows_affected()
            .map(|n| n as usize)
            .ok_or_else(|| Error::Internal("Missing Postgres write count".into()))
    }
}

struct Columns {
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
        let rows = client
            .query_typed(
                "SELECT a.attname::text, format_type(a.atttypid, a.atttypmod),
                    a.attgenerated = '' AND a.attidentity <> 'a'
             FROM pg_attribute a
             JOIN pg_class c ON c.oid = a.attrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $1 AND c.relname = $2
               AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum",
                &[
                    (&schema.unwrap_or("public"), Type::TEXT),
                    (&table, Type::TEXT),
                ],
            )
            .await?;
        let mut types = HashMap::new();
        let mut copyable = Vec::new();
        for row in rows {
            let name: String = row.try_get(0)?;
            if row.try_get::<_, bool>(2)? {
                copyable.push(name.clone());
            }
            types.insert(name, row.try_get(1)?);
        }
        Ok(Self { types, copyable })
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
            assert!(batch.is_err());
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
