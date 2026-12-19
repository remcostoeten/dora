use std::sync::{Arc, Mutex};
use std::time::Duration;

use app_lib::database::engine_version::{engine_label, engine_version, sqlite_version};
use app_lib::database::stmt_manager::StatementManager;
use app_lib::database::types::{DatabaseClient, DatabaseInfo, QueryStatus, StatementResult};

const BUNDLED_SQLITE_VERSION: &str = "3.45.1";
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

#[tokio::test]
async fn local_sqlite_files_run_on_the_libsql_bundled_sqlite() {
    let result = run("select sqlite_version()").await;

    assert_eq!(result.status, QueryStatus::Completed, "{:?}", result.error);
    let page = result.first_page.expect("a page of rows");
    assert_eq!(page.get(), format!(r#"[["{BUNDLED_SQLITE_VERSION}"]]"#));
}

#[tokio::test]
async fn multi_argument_iif_is_rejected_by_the_bundled_sqlite() {
    for sql in [ISSUE_316_QUERY, "select iif(0,1,1,2)"] {
        let result = run(sql).await;

        assert_eq!(
            result.status,
            QueryStatus::Error,
            "{sql} should fail on SQLite 3.45"
        );
        let message = result.error.expect("a failed statement carries its error");
        assert!(
            message.contains("wrong number of arguments to function iif()"),
            "{message}"
        );
    }
}

#[tokio::test]
async fn engine_version_reports_the_sqlite_version_for_local_files() {
    let connection = rusqlite::Connection::open(":memory:").expect("in-memory SQLite should open");
    assert_eq!(
        sqlite_version(&connection).expect("version should read"),
        BUNDLED_SQLITE_VERSION
    );

    let path = std::env::temp_dir().join(format!("dora-engine-version-{}.db", std::process::id()));
    rusqlite::Connection::open(&path)
        .expect("database file should be created")
        .execute_batch("create table t (id integer)")
        .expect("schema should apply");

    let label = engine_version(DatabaseInfo::SQLite {
        db_path: path.to_string_lossy().into_owned(),
    })
    .await
    .expect("engine version should read");
    let _ = std::fs::remove_file(&path);

    assert_eq!(label.as_deref(), Some("SQLite 3.45.1"));
}

#[test]
fn engine_labels_name_libsql_and_the_sqlite_version() {
    assert_eq!(engine_label(false, "3.45.1"), "SQLite 3.45.1");
    assert_eq!(engine_label(true, "3.45.1"), "libSQL (SQLite 3.45.1)");
}
