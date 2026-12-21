use std::time::Instant;

use rusqlite::Connection;

use crate::{
    database::{
        parser::ParsedStatement, sqlite::row_writer::RowWriter, types::ExecSender, QueryExecEvent,
    },
    utils::serialize_as_json_array,
    Error,
};

pub const DEFAULT_QUERY_PAGE_SIZE: usize = 500;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct SqliteExecuteConfig {
    query_page_size: usize,
}

impl SqliteExecuteConfig {
    pub fn new(query_page_size: usize) -> Self {
        Self {
            query_page_size: query_page_size.max(1),
        }
    }

    pub fn query_page_size(self) -> usize {
        self.query_page_size
    }
}

impl Default for SqliteExecuteConfig {
    fn default() -> Self {
        Self::new(DEFAULT_QUERY_PAGE_SIZE)
    }
}

/// Make sure to run this on a task where blocking is allowed.
pub fn execute_query(
    client: &Connection,
    stmt: ParsedStatement,
    sender: &ExecSender,
) -> Result<(), Error> {
    execute_query_with_config(client, stmt, sender, SqliteExecuteConfig::default())
}

/// Make sure to run this on a task where blocking is allowed.
pub fn execute_query_with_config(
    client: &Connection,
    stmt: ParsedStatement,
    sender: &ExecSender,
    config: SqliteExecuteConfig,
) -> Result<(), Error> {
    let start = std::time::Instant::now();

    if stmt.returns_values {
        execute_query_with_results(client, &stmt.statement, sender, start, config)?;
    } else {
        execute_modification_query(client, &stmt.statement, sender, start)?;
    }

    Ok(())
}

fn execute_query_with_results(
    client: &Connection,
    query: &str,
    sender: &ExecSender,
    started_at: Instant,
    config: SqliteExecuteConfig,
) -> Result<(), Error> {
    log::info!("Starting SQLite query: {}", query);

    match client.prepare(query) {
        Ok(mut stmt) => {
            let columns: Vec<_> = stmt.columns().collect();
            let column_names = columns.iter().map(|c| c.name());
            let column_types: Vec<_> = columns
                .iter()
                .map(|c| c.decl_type().map(ToString::to_string))
                .collect();
            let columns = serialize_as_json_array(column_names)?;

            match stmt.query([]) {
                Ok(mut rows) => {
                    sender.send(QueryExecEvent::TypesResolved { columns })?;

                    let mut total_rows = 0;
                    let mut writer = RowWriter::new(column_types);
                    let mut origins = Vec::new();

                    loop {
                        match rows.next() {
                            Ok(Some(row)) => {
                                if total_rows == 0 {
                                    origins = row
                                        .as_ref()
                                        .columns_with_metadata()
                                        .map(|column| {
                                            serde_json::json!({
                                                "name": column.name(),
                                                "database": column.database_name(),
                                                "table": column.table_name(),
                                                "origin": column.origin_name()
                                            })
                                        })
                                        .collect();
                                }
                                writer.add_row(row)?;
                                total_rows += 1;

                                if writer.len() >= config.query_page_size() {
                                    sender.send(QueryExecEvent::Page {
                                        page_amount: writer.len(),
                                        page: writer.finish(),
                                    })?;
                                }
                            }
                            Ok(None) => {
                                // End of results
                                break;
                            }
                            Err(e) => {
                                log::error!("Error processing SQLite row: {}", e);
                                let error_msg = format!("Query failed: {}", e);

                                sender.send(QueryExecEvent::Finished {
                                    elapsed_ms: started_at.elapsed().as_millis() as u64,
                                    // TODO(vini): this is actually not necessarily true?
                                    //             Might not matter, though
                                    affected_rows: 0,
                                    error: Some(error_msg.clone()),
                                })?;
                                return Err(Error::Any(anyhow::anyhow!(error_msg)));
                            }
                        }
                    }

                    if !writer.is_empty() {
                        sender.send(QueryExecEvent::Page {
                            page_amount: writer.len(),
                            page: writer.finish(),
                        })?;
                    }

                    for (origin, lossy) in origins.iter_mut().zip(writer.into_lossy_rows()) {
                        origin["lossyRows"] = lossy.into_json();
                    }
                    if origins.iter().any(|column| column["table"].is_string()) {
                        sender.send(QueryExecEvent::ResultColumns {
                            columns: serde_json::value::to_raw_value(&origins)?,
                        })?;
                    }
                    let duration = started_at.elapsed().as_millis() as u64;
                    log::info!(
                        "SQLite query completed: {} rows in {}ms",
                        total_rows,
                        duration
                    );

                    sender.send(QueryExecEvent::Finished {
                        elapsed_ms: started_at.elapsed().as_millis() as u64,
                        affected_rows: 0,
                        error: None,
                    })?;

                    Ok(())
                }
                Err(e) => {
                    log::error!("SQLite query execution failed: {:?}", e);
                    let error_msg = format!("Query failed: {}", e);

                    sender.send(QueryExecEvent::Finished {
                        elapsed_ms: started_at.elapsed().as_millis() as u64,
                        affected_rows: 0,
                        error: Some(error_msg.clone()),
                    })?;

                    // TODO(vini): is this necessary, if we already sent the error to the receiver thread?
                    Err(Error::Any(anyhow::anyhow!(error_msg)))
                }
            }
        }
        Err(e) => {
            log::error!("SQLite statement preparation failed: {:?}", e);
            let error_msg = format!("Query failed: {}", e);

            sender.send(QueryExecEvent::Finished {
                elapsed_ms: started_at.elapsed().as_millis() as u64,
                affected_rows: 0,
                error: Some(error_msg.clone()),
            })?;

            Err(Error::Any(anyhow::anyhow!(error_msg)))
        }
    }
}

fn execute_modification_query(
    client: &Connection,
    query: &str,
    sender: &ExecSender,
    started_at: Instant,
) -> Result<(), Error> {
    log::info!("Executing modification query: {}", query);

    match client.execute(query, []) {
        Ok(rows_affected) => {
            sender.send(QueryExecEvent::Finished {
                elapsed_ms: started_at.elapsed().as_millis() as u64,
                affected_rows: rows_affected,
                error: None,
            })?;
            Ok(())
        }
        Err(e) => {
            log::error!("Modification query failed: {:?}", e);
            let error_msg = format!("Query failed: {}", e);

            sender.send(QueryExecEvent::Finished {
                elapsed_ms: started_at.elapsed().as_millis() as u64,
                affected_rows: 0,
                error: Some(error_msg.clone()),
            })?;

            Err(Error::Any(anyhow::anyhow!(error_msg)))
        }
    }
}

#[cfg(test)]
mod tests {

    use std::{ops::Not, sync::Arc};

    use rusqlite::Connection;
    use std::sync::Mutex;

    use super::{execute_query, execute_query_with_config, SqliteExecuteConfig};
    use crate::database::{sqlite::parser::parse_statements, types::channel, QueryExecEvent};

    async fn run_query(
        conn: Arc<Mutex<Connection>>,
        query: &str,
    ) -> anyhow::Result<Vec<QueryExecEvent>> {
        run_query_with_config(conn, query, SqliteExecuteConfig::default()).await
    }

    async fn run_query_with_config(
        conn: Arc<Mutex<Connection>>,
        query: &str,
        config: SqliteExecuteConfig,
    ) -> anyhow::Result<Vec<QueryExecEvent>> {
        let mut parsed_stmt = parse_statements(query).unwrap();
        assert_eq!(parsed_stmt.len(), 1);
        assert!(parsed_stmt[0].returns_values);
        let stmt = parsed_stmt.pop().unwrap();

        let (sender, mut recv) = channel();

        tokio::task::spawn_blocking(move || {
            let conn = conn.lock().unwrap();
            execute_query_with_config(&conn, stmt, &sender, config).unwrap();
        });

        let mut events = Vec::new();

        while let Some(event) = recv.recv().await {
            events.push(event);
        }

        Ok(events)
    }

    #[tokio::test]
    async fn reports_shadowing_and_lossy_rows_across_pages() -> anyhow::Result<()> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(
            "CREATE TABLE main.t(id TEXT PRIMARY KEY);
            INSERT INTO main.t VALUES ('0xDEAD'), (X'DEAD');
            CREATE TEMP TABLE t(id TEXT PRIMARY KEY);
            INSERT INTO temp.t VALUES ('0xDEAD');
            ATTACH ':memory:' AS other;
            CREATE TABLE other.t(id TEXT PRIMARY KEY);
            INSERT INTO other.t VALUES ('0xDEAD');",
        )?;
        let conn = Arc::new(Mutex::new(conn));
        for (sql, database, lossy_rows) in [
            ("SELECT * FROM t", "temp", serde_json::json!([])),
            (
                "SELECT * FROM main.t ORDER BY typeof(id) DESC",
                "main",
                serde_json::json!([1]),
            ),
            ("SELECT * FROM other.t", "other", serde_json::json!([])),
        ] {
            let events =
                run_query_with_config(conn.clone(), sql, SqliteExecuteConfig::new(1)).await?;
            let columns = events
                .iter()
                .find_map(|event| match event {
                    QueryExecEvent::ResultColumns { columns } => Some(columns),
                    _ => None,
                })
                .expect("missing result origins");
            let origins: serde_json::Value = serde_json::from_str(columns.get())?;
            assert_eq!(origins[0]["database"], database);
            assert_eq!(origins[0]["lossyRows"], lossy_rows);
        }
        Ok(())
    }

    #[tokio::test]
    async fn test_query_page_size_config() -> anyhow::Result<()> {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let conn = Arc::new(Mutex::new(conn));

        let query = "WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM t WHERE x < 7) SELECT * FROM t;";
        let mut events = run_query_with_config(conn, query, SqliteExecuteConfig::new(3))
            .await?
            .into_iter();

        assert!(matches!(
            events.next().unwrap(),
            QueryExecEvent::TypesResolved { .. }
        ));

        for expected in [3, 3, 1] {
            match events.next().unwrap() {
                QueryExecEvent::Page { page_amount, .. } => assert_eq!(page_amount, expected),
                other => return Err(anyhow::anyhow!("Expected Page event, got {:?}", other)),
            }
        }

        assert!(matches!(
            events.next().unwrap(),
            QueryExecEvent::Finished { error: None, .. }
        ));
        Ok(())
    }

    /// Run a query that returns no results (modification-only?), returning the number of rows affected.
    async fn run_modification_query(
        conn: Arc<Mutex<Connection>>,
        query: &str,
    ) -> anyhow::Result<usize> {
        let mut parsed_stmt = parse_statements(query).unwrap();
        assert_eq!(parsed_stmt.len(), 1);
        assert!(parsed_stmt[0].returns_values.not());
        let stmt = parsed_stmt.pop().unwrap();

        let (sender, mut recv) = channel();

        tokio::task::spawn_blocking(move || {
            let conn = conn.lock().unwrap();
            execute_query(&conn, stmt, &sender).unwrap();
        });

        let event = recv
            .recv()
            .await
            .ok_or(anyhow::anyhow!("Channel unexpectedly closed"))?;
        assert!(matches!(event, QueryExecEvent::Finished { .. }));
        match event {
            QueryExecEvent::Finished {
                affected_rows,
                error,
                ..
            } => {
                assert!(error.is_none());
                Ok(affected_rows)
            }
            other => Err(anyhow::anyhow!("Expected Finished event, got {:?}", other)),
        }
    }

    #[tokio::test]
    async fn test_simple_query() -> anyhow::Result<()> {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let query = "SELECT * FROM (VALUES (1, 'Alice'), (2, 'Bob'), (3, 'Charlie'))";
        let mut parsed_stmt = parse_statements(query).unwrap();
        assert_eq!(parsed_stmt.len(), 1);
        assert!(parsed_stmt[0].returns_values);
        assert_eq!(parsed_stmt[0].statement, query);
        let stmt = parsed_stmt.pop().unwrap();

        let (sender, mut recv) = channel();

        tokio::task::spawn_blocking(move || {
            execute_query(&conn, stmt, &sender).unwrap();
        });

        let event = recv.recv().await.unwrap();
        assert!(matches!(event, QueryExecEvent::TypesResolved { .. }));

        let event = recv.recv().await.unwrap();
        assert!(matches!(event, QueryExecEvent::Page { .. }));
        match event {
            QueryExecEvent::Page { page_amount, page } => {
                assert_eq!(page_amount, 3);
                assert_eq!(
                    serde_json::to_string(&page).unwrap(),
                    r#"[[1,"Alice"],[2,"Bob"],[3,"Charlie"]]"#
                );
            }
            other => return Err(anyhow::anyhow!("Expected Page event, got {:?}", other)),
        }

        let event = recv.recv().await.unwrap();
        dbg!(&event);
        assert!(matches!(event, QueryExecEvent::Finished { .. }));
        Ok(())
    }

    #[tokio::test]
    async fn test_mixed_queries() -> anyhow::Result<()> {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let conn = Arc::new(Mutex::new(conn));
        let affected_rows = run_modification_query(
            conn.clone(),
            "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, age INTEGER);",
        )
        .await?;
        assert_eq!(affected_rows, 0);

        let query =
            "INSERT INTO users (name, age) VALUES ('Alice', 25), ('Bob', 30),('Charlie', 35), ('Diana', 28);";
        let affected_rows = run_modification_query(conn.clone(), query).await?;
        assert_eq!(affected_rows, 4);

        let query = "UPDATE users SET age = age + 1 WHERE name = 'Alice';";
        let affected_rows = run_modification_query(conn.clone(), query).await?;
        assert_eq!(affected_rows, 1);

        let query = "DELETE FROM users WHERE name = 'Bob';";
        let affected_rows = run_modification_query(conn.clone(), query).await?;
        assert_eq!(affected_rows, 1);

        let query = "DELETE FROM users WHERE name = 'Joe';";
        let affected_rows = run_modification_query(conn.clone(), query).await?;
        assert_eq!(affected_rows, 0);

        let query = "SELECT * FROM users";
        let mut events = run_query(conn.clone(), query).await?.into_iter();
        let types_resolved = events.next().unwrap();
        match types_resolved {
            QueryExecEvent::TypesResolved { columns } => {
                assert_eq!(
                    serde_json::to_string(&columns).unwrap(),
                    r#"["id","name","age"]"#
                );
            }
            other => {
                return Err(anyhow::anyhow!(
                    "Expected TypesResolved event, got {:?}",
                    other
                ))
            }
        }

        let page = events.next().unwrap();
        match page {
            QueryExecEvent::Page { page_amount, page } => {
                assert_eq!(page_amount, 3);
                assert_eq!(
                    serde_json::to_string(&page).unwrap(),
                    r#"[[1,"Alice",26],[3,"Charlie",35],[4,"Diana",28]]"#
                );
            }
            other => return Err(anyhow::anyhow!("Expected Page event, got {:?}", other)),
        }

        assert!(matches!(
            events.next(),
            Some(QueryExecEvent::ResultColumns { .. })
        ));
        let finished = events.next().unwrap();
        match finished {
            QueryExecEvent::Finished {
                elapsed_ms,
                affected_rows,
                error,
            } => {
                // This particular query does run fast enough in my machine to be 0ms, so it's hard to assert anything about it
                let _ = elapsed_ms;
                assert!(error.is_none());
                assert_eq!(affected_rows, 0);
            }
            other => return Err(anyhow::anyhow!("Expected Finished event, got {:?}", other)),
        }
        Ok(())
    }

    #[tokio::test]
    async fn test_query_with_many_rows() -> anyhow::Result<()> {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let conn = Arc::new(Mutex::new(conn));

        // Returns 1, 2, 3, .., 155
        let query = "WITH RECURSIVE t(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM t WHERE x < 155) SELECT * FROM t;";
        let mut events = run_query(conn.clone(), query).await?.into_iter();
        let types_resolved = events.next().unwrap();
        match types_resolved {
            QueryExecEvent::TypesResolved { columns } => {
                assert_eq!(serde_json::to_string(&columns).unwrap(), r#"["x"]"#);
            }
            other => {
                return Err(anyhow::anyhow!(
                    "Expected TypesResolved event, got {:?}",
                    other
                ))
            }
        }

        let page_1 = events.next().unwrap();
        match page_1 {
            QueryExecEvent::Page { page_amount, page } => {
                assert_eq!(page_amount, 155);
                let page = serde_json::to_string(&page).unwrap();
                assert!(page.starts_with("[[1],[2]"));
                assert!(page.ends_with("[154],[155]]"));
            }
            other => return Err(anyhow::anyhow!("Expected Page event, got {:?}", other)),
        }

        let finished = events.next().unwrap();
        match finished {
            QueryExecEvent::Finished {
                affected_rows,
                error,
                ..
            } => {
                assert!(error.is_none());
                assert_eq!(affected_rows, 0);
            }
            other => return Err(anyhow::anyhow!("Expected Finished event, got {:?}", other)),
        }
        Ok(())
    }
}
