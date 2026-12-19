use std::sync::{Arc, Mutex};
use std::time::Duration;

use app_lib::database::engine_version::{engine_label, engine_version};
use app_lib::database::stmt_manager::StatementManager;
use app_lib::database::types::{DatabaseClient, DatabaseInfo, QueryStatus, StatementResult};

const ISSUE_316_QUERY: &str = "select iif(date('now','end of year')='2026-12-31',1,0,2) iif";

fn local_sqlite_client() -> DatabaseClient {
    let connection = rusqlite::Connection::open(":memory:").expect("in-memory SQLite should open");
    DatabaseClient::SQLite {
        connection: Arc::new(Mutex::new(connection)),
    }
}

async fn run(sql: &str) -> StatementResult {
    let manager = StatementManager::new();
    let ids = manager
        .submit_query_for_connection(uuid::Uuid::nil(), local_sqlite_client(), sql)
        .expect("statement should submit");
    manager
        .wait_for_statement(ids[0], Duration::from_secs(10))
        .await
        .expect("statement should be tracked")
}

fn temp_database(name: &str) -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!("dora-{name}-{}.db", std::process::id()));
    rusqlite::Connection::open(&path)
        .expect("database file should be created")
        .execute_batch("create table t (id integer)")
        .expect("schema should apply");
    path
}

#[tokio::test]
async fn multi_argument_iif_runs_on_local_sqlite() {
    for (sql, expected) in [
        ("select iif(0,1,1,2)", "[[2]]"),
        ("select iif(0,1,0,2,3)", "[[3]]"),
    ] {
        let result = run(sql).await;

        assert_eq!(result.status, QueryStatus::Completed, "{:?}", result.error);
        assert_eq!(result.first_page.expect("a page of rows").get(), expected);
    }

    let issue = run(ISSUE_316_QUERY).await;
    assert_eq!(issue.status, QueryStatus::Completed, "{:?}", issue.error);
}

#[test]
fn local_sqlite_enforces_foreign_keys_by_default() {
    let connection = rusqlite::Connection::open(":memory:").expect("in-memory SQLite should open");
    let enabled: i64 = connection
        .pragma_query_value(None, "foreign_keys", |row| row.get(0))
        .expect("pragma should read");
    assert_eq!(enabled, 1);
}

#[tokio::test]
async fn engine_version_reports_the_sqlite_version_for_local_files() {
    let expected = format!("SQLite {}", rusqlite::version());
    let path = temp_database("engine-version");
    let db_path = path.to_string_lossy().into_owned();

    let sqlite = engine_version(DatabaseInfo::SQLite {
        db_path: db_path.clone(),
    })
    .await;
    let local_libsql = engine_version(DatabaseInfo::LibSQL {
        url: db_path,
        auth_token: None,
    })
    .await;
    let _ = std::fs::remove_file(&path);

    assert_eq!(
        sqlite.expect("version should read").as_deref(),
        Some(expected.as_str())
    );
    assert_eq!(
        local_libsql.expect("version should read").as_deref(),
        Some(expected.as_str())
    );
}

#[test]
fn only_local_libsql_connections_resolve_to_sqlite() {
    for url in ["/home/me/app.db", "file:local.db", "C:\\data\\app.db"] {
        let info = DatabaseInfo::LibSQL {
            url: url.into(),
            auth_token: None,
        };
        assert!(
            matches!(info.resolve_local_libsql(), DatabaseInfo::SQLite { db_path } if db_path == url),
            "{url}"
        );
    }
    for url in [
        "libsql://shop.turso.io",
        "http://127.0.0.1:8081",
        "HTTPS://db.example.com",
    ] {
        let info = DatabaseInfo::LibSQL {
            url: url.into(),
            auth_token: None,
        };
        assert!(
            matches!(info.resolve_local_libsql(), DatabaseInfo::LibSQL { .. }),
            "{url}"
        );
    }
}

#[test]
fn engine_labels_name_libsql_and_the_sqlite_version() {
    assert_eq!(engine_label(false, "3.45.1"), "SQLite 3.45.1");
    assert_eq!(engine_label(true, "3.45.1"), "libSQL (SQLite 3.45.1)");
}
