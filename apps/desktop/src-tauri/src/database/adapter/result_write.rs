use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::database::ident::{
    qualified_ansi, qualified_mssql, qualified_mysql, quote_ansi, quote_mssql, quote_mysql,
};
use crate::database::services::mutation::MutationResult;
use crate::Error;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ExactValue {
    pub value: Value,
    pub integer: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ResultEdit {
    pub column: String,
    pub value: Value,
    pub previous: Option<ExactValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct PostgresTarget {
    pub table_oid: u32,
    pub key_number: i16,
    pub partitioned: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
pub struct PostgresRelation {
    pub schema: String,
    pub name: String,
    pub kind: String,
    pub has_children: bool,
    pub table_oid: u32,
    pub key_number: i16,
}

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct ResultWrite {
    pub schema: Option<String>,
    pub table: String,
    pub postgres: Option<PostgresTarget>,
    pub key_column: String,
    pub key: ExactValue,
    pub edit: Option<ResultEdit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum ResultSyntax {
    Sqlite,
    #[cfg(feature = "duckdb-engine")]
    DuckDb,
    MySql,
    SqlServer,
    Postgres {
        only: bool,
    },
}

impl ResultSyntax {
    fn placeholder(self, position: usize) -> String {
        match self {
            Self::SqlServer => format!("@P{position}"),
            Self::Postgres { .. } => format!("${position}"),
            _ => "?".to_string(),
        }
    }

    fn bindable(self, exact: &ExactValue) -> Result<Value, Error> {
        let Value::String(text) = &exact.value else {
            return Ok(exact.value.clone());
        };
        if !exact.integer || matches!(self, Self::Postgres { .. }) {
            return Ok(exact.value.clone());
        }
        if let Ok(integer) = text.parse::<i64>() {
            return Ok(Value::from(integer));
        }
        let unsigned = match self {
            Self::MySql => text.parse::<u64>().ok(),
            #[cfg(feature = "duckdb-engine")]
            Self::DuckDb => text.parse::<u64>().ok(),
            _ => None,
        };
        unsigned.map(Value::from).ok_or_else(|| {
            Error::InvalidInput(format!(
                "{text} is not an integer this database can compare"
            ))
        })
    }
}

impl ResultWrite {
    /// @name statement
    /// @description Builds the one statement that edits or deletes a result row.
    /// It changes nothing unless the key matches exactly one row and, for an
    /// edit, the cell still holds the value the user saw.
    ///
    /// @example
    /// let (sql, params) = write.statement(ResultSyntax::Sqlite)?;
    pub(super) fn statement(&self, syntax: ResultSyntax) -> Result<(String, Vec<Value>), Error> {
        type Quote = fn(&str) -> String;
        type Qualify = fn(Option<&str>, &str) -> String;
        let (quote, qualify): (Quote, Qualify) = match syntax {
            ResultSyntax::MySql => (quote_mysql, qualified_mysql),
            ResultSyntax::SqlServer => (quote_mssql, qualified_mssql),
            _ => (quote_ansi, qualified_ansi),
        };
        if self.key.value.is_null() {
            return Err(Error::InvalidInput(
                "The row has no primary key value".into(),
            ));
        }

        let table = qualify(self.schema.as_deref(), &self.table);
        let target = match syntax {
            ResultSyntax::Postgres { only: true } => format!("ONLY {table}"),
            _ => table.clone(),
        };
        let key_column = quote(&self.key_column);
        let mut params = Vec::new();
        let mut bind = |value: Value| {
            params.push(value);
            syntax.placeholder(params.len())
        };

        let action = match &self.edit {
            Some(edit) if edit.column == self.key_column => {
                return Err(Error::InvalidInput("Primary keys are read-only".into()));
            }
            Some(edit) => format!(
                "UPDATE {target} SET {} = {}",
                quote(&edit.column),
                bind(edit.value.clone())
            ),
            None => format!("DELETE FROM {target}"),
        };

        let key = syntax.bindable(&self.key)?;
        let row = format!("{key_column} = {}", bind(key.clone()));
        let count = format!(
            "SELECT COUNT(*) AS hits FROM {target} WHERE {key_column} = {}",
            bind(key)
        );
        // MySQL refuses to read the table being written unless a derived table holds the result.
        let count = match syntax {
            ResultSyntax::MySql => format!("SELECT hits FROM ({count}) AS matched"),
            _ => count,
        };
        let mut sql = format!("{action} WHERE {row} AND ({count}) = 1");

        if let Some((column, previous)) = self
            .edit
            .as_ref()
            .and_then(|edit| Some((quote(&edit.column), edit.previous.as_ref()?)))
        {
            if previous.value.is_null() {
                sql.push_str(&format!(" AND {column} IS NULL"));
            } else {
                let previous = bind(syntax.bindable(previous)?);
                sql.push_str(&format!(" AND {column} = {previous}"));
            }
        }

        if matches!(syntax, ResultSyntax::Postgres { .. }) {
            let origin = self.postgres.as_ref().ok_or_else(|| {
                Error::InvalidInput("The source table of this result is unknown".into())
            })?;
            let table = bind(Value::String(table));
            let key_column = bind(Value::String(self.key_column.clone()));
            sql.push_str(&format!(
                " AND EXISTS (SELECT 1 FROM pg_catalog.pg_attribute a \
                 WHERE a.attrelid = {table}::text::regclass::oid AND a.attrelid = {}::oid \
                 AND a.attnum = {} AND a.attname = {key_column}::text)",
                origin.table_oid, origin.key_number
            ));
        }

        Ok((sql, params))
    }
}

pub(super) fn result_outcome(affected_rows: usize) -> MutationResult {
    MutationResult {
        success: affected_rows == 1,
        affected_rows,
        message: (affected_rows != 1).then(|| {
            "This row was changed or is gone. Run the query again to see the current data.".into()
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::adapter::{SqliteAdapter, WriteAdapter};
    use serde_json::json;
    use std::sync::{Arc, Mutex};

    fn exact(value: Value) -> ExactValue {
        ExactValue {
            value,
            integer: false,
        }
    }

    fn write(key: Value, edit: Option<(Value, Value)>) -> ResultWrite {
        ResultWrite {
            schema: None,
            table: "t".into(),
            postgres: None,
            key_column: "k".into(),
            key: exact(key),
            edit: edit.map(|(value, previous)| ResultEdit {
                column: "v".into(),
                value,
                previous: Some(exact(previous)),
            }),
        }
    }

    fn sqlite(setup: &str) -> (SqliteAdapter, Arc<Mutex<rusqlite::Connection>>) {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(setup).unwrap();
        let conn = Arc::new(Mutex::new(conn));
        (SqliteAdapter::new(conn.clone()), conn)
    }

    fn values(conn: &Mutex<rusqlite::Connection>) -> Vec<Option<String>> {
        let conn = conn.lock().unwrap();
        let mut statement = conn.prepare("SELECT v FROM main.t ORDER BY rowid").unwrap();
        let rows = statement.query_map([], |row| row.get(0)).unwrap();
        rows.collect::<Result<_, _>>().unwrap()
    }

    #[tokio::test]
    async fn refuses_a_key_that_matches_two_rows() {
        let (adapter, conn) = sqlite(
            "CREATE TABLE t(k TEXT COLLATE NOCASE, v TEXT);
             INSERT INTO t VALUES ('a', 'one'), ('A', 'two');",
        );
        for edit in [Some((json!("new"), json!("one"))), None] {
            let result = adapter.write_result(write(json!("a"), edit)).await.unwrap();
            assert!(!result.success);
            assert_eq!(result.affected_rows, 0);
        }
        assert_eq!(
            values(&conn),
            vec![Some("one".to_string()), Some("two".to_string())]
        );
    }

    #[tokio::test]
    async fn edits_only_while_the_cell_still_holds_the_old_value() {
        let (adapter, conn) = sqlite(
            "CREATE TABLE t(k INTEGER PRIMARY KEY, v TEXT);
             INSERT INTO t VALUES (1, 'theirs'), (2, NULL);
             CREATE TEMP TABLE t(k INTEGER PRIMARY KEY, v TEXT);
             INSERT INTO temp.t VALUES (1, 'theirs');",
        );
        for (key, previous, saved) in [
            (1, json!("mine"), false),
            (1, Value::Null, false),
            (1, json!("theirs"), true),
            (2, json!("mine"), false),
            (2, Value::Null, true),
        ] {
            let edit = write(json!(key), Some((json!("new"), previous)));
            assert_eq!(adapter.write_result(edit).await.unwrap().success, saved);
        }
        assert_eq!(values(&conn), vec![Some("new".to_string()); 2]);
    }

    #[cfg(feature = "duckdb-engine")]
    #[tokio::test]
    async fn duckdb_finds_unsigned_and_uuid_keys() {
        use crate::database::adapter::DuckDbAdapter;

        let conn = duckdb::Connection::open_in_memory().unwrap();
        let conn = Arc::new(Mutex::new(conn));
        let adapter = DuckDbAdapter::new(conn.clone());
        for (ty, text, integer) in [
            ("UBIGINT", "18446744073709551615", true),
            ("BIGINT", "9007199254740993", true),
            ("UUID", "7b6f0f4e-1d2c-4c4e-9a3b-0a1b2c3d4e5f", false),
        ] {
            let setup = format!(
                "CREATE OR REPLACE TABLE t(k {ty} PRIMARY KEY, v TEXT);
                 INSERT INTO t VALUES ('{text}', 'old');"
            );
            conn.lock().unwrap().execute_batch(&setup).unwrap();
            for edit in [Some((json!("new"), json!("old"))), None] {
                let mut write = write(json!(text), edit);
                write.key.integer = integer;
                let result = adapter.write_result(write).await.unwrap();
                assert_eq!(result.affected_rows, 1, "{ty}");
            }
        }
    }
}
