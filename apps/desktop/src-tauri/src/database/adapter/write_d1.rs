//! Cloudflare D1 write adapter.
//!
//! D1 is the SQLite dialect over an HTTP transport. The SQL this builds mirrors
//! `write_libsql.rs` (identifier quoting, `?` placeholders), but every statement
//! is executed via `D1Http::query`, which autocommits each call — D1 has no
//! interactive transactions, so `execute_batch` runs statements sequentially
//! rather than wrapping them in `BEGIN/COMMIT`.

use async_trait::async_trait;
use serde_json::Value;

use super::grid_sql;
use super::read::D1Adapter;
use super::result_write::{result_outcome, ResultSyntax, ResultWrite};
use super::write::{
    batch_outcome, delete_outcome, duplicate_outcome, require_copyable_columns, update_outcome,
    WriteAdapter,
};
use crate::database::d1::is_refusal;
use crate::database::ident::quote_ansi;
use crate::database::maintenance::{DumpResult, SoftDeleteResult, TruncateResult};
use crate::database::services::mutation::MutationResult;
use crate::Error;

/// Runs a single statement over HTTP and returns the rows it produced (empty for
/// writes without `RETURNING`) plus the `changes` counter from `meta`, which also
/// counts rows changed by triggers and cascades.
async fn run(
    adapter: &D1Adapter,
    sql: &str,
    params: Vec<Value>,
) -> Result<(Vec<crate::database::d1::D1Row>, usize), Error> {
    let result_sets = adapter.http().query(sql, params).await?;
    match result_sets.into_iter().next() {
        Some(set) => {
            let changes = set.meta.changes as usize;
            Ok((set.results, changes))
        }
        None => Ok((Vec::new(), 0)),
    }
}

#[async_trait]
impl WriteAdapter for D1Adapter {
    async fn insert_row(
        &self,
        table: String,
        _schema: Option<String>,
        row_data: serde_json::Map<String, serde_json::Value>,
    ) -> Result<MutationResult, Error> {
        if row_data.is_empty() {
            return Ok(MutationResult {
                success: false,
                affected_rows: 0,
                message: Some("No data to insert".to_string()),
            });
        }

        let query = grid_sql::insert_row_sql(&table, row_data.keys().map(String::as_str));
        let params: Vec<Value> = row_data.values().cloned().collect();

        let (_rows, changes) = run(self, &query, params)
            .await
            .map_err(|error| Error::not_saved_if(is_refusal(&error), error))?;
        Ok(batch_outcome("Inserted", changes.min(1), 1))
    }

    async fn write_result(&self, write: ResultWrite) -> Result<MutationResult, Error> {
        let write = ResultWrite {
            schema: None,
            ..write
        };
        let (sql, params) = write.statement(ResultSyntax::Sqlite)?;
        let (_, changes) = run(self, &sql, params).await?;
        // D1 also counts rows changed by triggers and cascades; the statement itself reaches one row.
        Ok(result_outcome(changes.min(1)))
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
        let query = grid_sql::update_cell_sql(&table, schema.as_deref(), &column, &pk_column);
        let (_rows, changes) = run(self, &query, vec![new_value, pk_value]).await?;
        Ok(update_outcome(changes.min(1)))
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

        let query =
            grid_sql::delete_rows_sql(&table, schema.as_deref(), &pk_column, pk_values.len());
        let query = format!("{query} RETURNING 1 AS deleted");
        let (rows, _changes) = run(self, &query, pk_values).await?;
        Ok(delete_outcome(rows.len()))
    }

    async fn duplicate_row(
        &self,
        table: String,
        _schema: Option<String>,
        pk_column: String,
        pk_value: serde_json::Value,
    ) -> Result<MutationResult, Error> {
        let (rows, _changes) = run(
            self,
            grid_sql::COPYABLE_COLUMNS_SQL,
            vec![
                Value::String(table.clone()),
                Value::String(pk_column.clone()),
            ],
        )
        .await?;
        let columns: Vec<String> = rows
            .iter()
            .filter_map(|row| row.get("name").and_then(Value::as_str).map(str::to_string))
            .collect();
        require_copyable_columns(&columns)?;

        let query = grid_sql::duplicate_row_sql(&quote_ansi(&table), &columns, &pk_column);
        let (_rows, changes) = run(self, &query, vec![pk_value]).await?;
        duplicate_outcome(changes.min(1), &table, &pk_column)
    }

    async fn truncate_table(
        &self,
        table: String,
        _schema: Option<String>,
        _cascade: Option<bool>,
    ) -> Result<TruncateResult, Error> {
        // SQLite/D1 has no TRUNCATE; an unfiltered DELETE is the equivalent.
        let query = grid_sql::delete_all_sql(&table);
        let (_rows, changes) = run(self, &query, Vec::new()).await?;
        Ok(TruncateResult {
            success: true,
            affected_rows: changes,
            tables_truncated: vec![table],
            message: Some(format!("Deleted {} row(s)", changes)),
        })
    }

    async fn truncate_database(
        &self,
        _schema: Option<String>,
        _confirm: bool,
    ) -> Result<TruncateResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::truncate_database for Cloudflare D1",
        ))
    }

    async fn soft_delete_rows(
        &self,
        _table: String,
        _schema: Option<String>,
        _pk_column: String,
        _pk_values: Vec<serde_json::Value>,
        _soft_delete_column: Option<String>,
    ) -> Result<SoftDeleteResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::soft_delete_rows for Cloudflare D1",
        ))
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
            "WriteAdapter::undo_soft_delete for Cloudflare D1",
        ))
    }

    async fn dump_database(&self, _output_path: String) -> Result<DumpResult, Error> {
        Err(Error::NotImplemented(
            "WriteAdapter::dump_database for Cloudflare D1",
        ))
    }

    async fn execute_batch(&self, statements: Vec<String>) -> Result<MutationResult, Error> {
        if statements.is_empty() {
            return Ok(MutationResult {
                success: true,
                affected_rows: 0,
                message: Some("No statements to execute".to_string()),
            });
        }

        // D1 autocommits each /query call, so there is no interactive
        // transaction to wrap the batch in — run each statement in order and
        // report how much already committed if a later statement fails.
        let mut affected_rows = 0usize;
        for (index, stmt) in statements.iter().enumerate() {
            match run(self, stmt, Vec::new()).await {
                Ok((_rows, changes)) => {
                    affected_rows += changes;
                }
                Err(error) => {
                    if index == 0 {
                        return Err(error);
                    }
                    return Err(Error::Any(anyhow::anyhow!(
                        "D1 batch stopped at statement {} of {} ({} prior statement(s) already committed, {} row(s) affected — Cloudflare D1 does not support multi-statement rollback): {error}",
                        index + 1,
                        statements.len(),
                        index,
                        affected_rows
                    )));
                }
            }
        }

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
    use crate::database::d1::D1Http;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    /// Spins up a tiny local HTTP server that records each SQL statement sent
    /// to D1 `/query` and replies with the corresponding scripted JSON payload.
    async fn spawn_mock_d1(
        responses: Vec<(u16, String)>,
    ) -> (String, Arc<Mutex<Vec<String>>>, tokio::task::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local mock D1 listener");
        let addr = listener.local_addr().expect("local addr");
        let received = Arc::new(Mutex::new(Vec::new()));
        let received_clone = received.clone();

        let handle = tokio::spawn(async move {
            for (status, body) in responses {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };

                // Read HTTP headers + body using Content-Length so keep-alive or
                // split TCP frames decode reliably on every OS.
                let mut buf = Vec::new();
                let mut header_end = None;
                let mut content_len = 0usize;
                let mut chunk = [0u8; 4096];

                loop {
                    let n = match stream.read(&mut chunk).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => n,
                    };
                    buf.extend_from_slice(&chunk[..n]);

                    if header_end.is_none() {
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            let end = pos + 4;
                            header_end = Some(end);
                            let headers = String::from_utf8_lossy(&buf[..pos]);
                            for line in headers.lines() {
                                if let Some((k, v)) = line.split_once(':') {
                                    if k.eq_ignore_ascii_case("content-length") {
                                        content_len = v.trim().parse().unwrap_or(0);
                                    }
                                }
                            }
                        }
                    }

                    if let Some(end) = header_end {
                        if buf.len() >= end + content_len {
                            break;
                        }
                    }
                }

                if let Some(end) = header_end {
                    let req_body = &buf[end..buf.len().min(end + content_len)];
                    if let Ok(json) = serde_json::from_slice::<Value>(req_body) {
                        if let Some(sql) = json.get("sql").and_then(Value::as_str) {
                            received_clone.lock().unwrap().push(sql.to_string());
                        }
                    }
                }

                let reason = match status {
                    200 => "OK",
                    400 => "Bad Request",
                    _ => "Error",
                };
                let reply = format!(
                    "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(reply.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });

        (format!("http://{addr}"), received, handle)
    }

    #[tokio::test]
    async fn execute_batch_reports_partial_commit_and_stops_after_mid_batch_failure() {
        let (base_url, received, server) = spawn_mock_d1(vec![
            (
                200,
                r#"{"success":true,"errors":[],"result":[{"results":[],"meta":{"changes":2}}]}"#
                    .to_string(),
            ),
            (
                200,
                r#"{"success":false,"errors":[{"code":7500,"message":"UNIQUE constraint failed: users.email"}],"result":[]}"#
                    .to_string(),
            ),
        ])
        .await;

        let adapter = D1Adapter::new(Arc::new(D1Http::with_base_url(
            base_url,
            "acct-1".to_string(),
            "db-1".to_string(),
            "tok-test".to_string(),
        )));

        let err = adapter
            .execute_batch(vec![
                "INSERT INTO users (email) VALUES ('a@example.com'), ('b@example.com')".to_string(),
                "INSERT INTO users (email) VALUES ('a@example.com')".to_string(),
                "INSERT INTO users (email) VALUES ('c@example.com')".to_string(),
            ])
            .await
            .expect_err("mid-batch D1 failure should return an error");

        let msg = err.to_string();
        assert!(
            msg.contains("statement 2 of 3"),
            "error should identify failing statement: {msg}"
        );
        assert!(
            msg.contains("1 prior statement(s) already committed"),
            "error should report already-committed prior statements: {msg}"
        );
        assert!(
            msg.contains("2 row(s) affected"),
            "error should report rows affected before failure: {msg}"
        );
        assert!(
            msg.contains("UNIQUE constraint failed: users.email"),
            "error should preserve underlying D1 error: {msg}"
        );

        let sent = received.lock().unwrap().clone();
        assert_eq!(
            sent.len(),
            2,
            "batch must stop on failure and not send statement 3"
        );
        assert!(sent[0].contains("a@example.com"));
        assert!(sent[1].contains("a@example.com"));

        server.await.expect("mock D1 server should finish cleanly");
    }

    #[tokio::test]
    async fn insert_rows_tells_a_refused_row_apart_from_a_lost_one() {
        for (message, saved_nothing) in [
            (
                "UNIQUE constraint failed: users.email: SQLITE_CONSTRAINT",
                true,
            ),
            ("D1_ERROR: Network connection lost.", false),
        ] {
            let body = format!(
                r#"{{"success":false,"errors":[{{"code":7500,"message":"{message}"}}],"result":[]}}"#
            );
            let (base_url, _received, server) = spawn_mock_d1(vec![(400, body)]).await;
            let adapter = D1Adapter::new(Arc::new(D1Http::with_base_url(
                base_url,
                "acct-1".to_string(),
                "db-1".to_string(),
                "tok-test".to_string(),
            )));
            let mut row = serde_json::Map::new();
            row.insert("email".into(), Value::String("a@example.com".into()));

            let error = adapter
                .insert_rows("users".into(), None, vec![row])
                .await
                .expect_err("a D1 error must fail the row");

            assert_eq!(matches!(error, Error::NotSaved(_)), saved_nothing);
            assert!(error.to_string().contains(message));
            server.await.expect("mock D1 server should finish cleanly");
        }
    }

    #[tokio::test]
    async fn execute_batch_first_statement_failure_does_not_claim_prior_commit() {
        let (base_url, received, server) = spawn_mock_d1(vec![(
            200,
            r#"{"success":false,"errors":[{"code":7500,"message":"no such table: missing"}],"result":[]}"#
                .to_string(),
        )])
        .await;

        let adapter = D1Adapter::new(Arc::new(D1Http::with_base_url(
            base_url,
            "acct-1".to_string(),
            "db-1".to_string(),
            "tok-test".to_string(),
        )));

        let err = adapter
            .execute_batch(vec![
                "DELETE FROM missing".to_string(),
                "DELETE FROM users".to_string(),
            ])
            .await
            .expect_err("first statement failure should error");

        let msg = err.to_string();
        assert!(msg.contains("no such table: missing"), "unexpected: {msg}");
        assert!(
            !msg.contains("already committed"),
            "must not claim prior commits when statement 1 fails: {msg}"
        );
        assert_eq!(received.lock().unwrap().len(), 1);

        server.await.expect("mock D1 server should finish cleanly");
    }

    #[tokio::test]
    async fn execute_batch_sums_affected_rows_when_all_statements_succeed() {
        let (base_url, received, server) = spawn_mock_d1(vec![
            (
                200,
                r#"{"success":true,"errors":[],"result":[{"results":[],"meta":{"changes":1}}]}"#
                    .to_string(),
            ),
            (
                200,
                r#"{"success":true,"errors":[],"result":[{"results":[],"meta":{"changes":3}}]}"#
                    .to_string(),
            ),
        ])
        .await;

        let adapter = D1Adapter::new(Arc::new(D1Http::with_base_url(
            base_url,
            "acct-1".to_string(),
            "db-1".to_string(),
            "tok-test".to_string(),
        )));

        let outcome = adapter
            .execute_batch(vec![
                "UPDATE users SET active = 1 WHERE id = 1".to_string(),
                "DELETE FROM sessions WHERE expired = 1".to_string(),
            ])
            .await
            .expect("full D1 batch should succeed");

        assert!(outcome.success);
        assert_eq!(outcome.affected_rows, 4);
        assert_eq!(received.lock().unwrap().len(), 2);

        server.await.expect("mock D1 server should finish cleanly");
    }
}
