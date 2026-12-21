//! LibSQL/Turso database module
//!
//! Covers databases served over HTTP: Turso and self-hosted `sqld`. Local
//! files open through the SQLite module, see `DatabaseInfo::resolve_local_libsql`.

use std::ops::Deref;
use std::sync::atomic::{AtomicBool, Ordering};

pub mod execute;
pub mod parser;
pub mod schema;

const REMOTE_SCHEMES: [&str; 5] = ["libsql://", "http://", "https://", "ws://", "wss://"];

/// @name is_remote_url
/// @description Tells a libSQL server address apart from a path to a local file.
/// @example
/// let remote = is_remote_url("libsql://shop.turso.io");
pub fn is_remote_url(url: &str) -> bool {
    let lowered = url.to_ascii_lowercase();
    REMOTE_SCHEMES
        .iter()
        .any(|scheme| lowered.starts_with(scheme))
}

/// An open libSQL connection that remembers whether a statement on it may have
/// created a temporary object. A temporary table hides the real table with the
/// same name, and libSQL does not report which of the two a result came from.
pub struct LibSqlConnection {
    connection: libsql::Connection,
    mentioned_temp: AtomicBool,
}

impl std::fmt::Debug for LibSqlConnection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LibSqlConnection")
            .field("mentioned_temp", &self.mentioned_temp)
            .finish_non_exhaustive()
    }
}

impl LibSqlConnection {
    pub fn new(connection: libsql::Connection) -> Self {
        Self {
            connection,
            mentioned_temp: AtomicBool::new(false),
        }
    }

    /// Call this with every statement the user wrote, before it runs.
    pub fn note_statement(&self, sql: &str) {
        if mentions_temp(sql) {
            self.mentioned_temp.store(true, Ordering::SeqCst);
        }
    }

    pub fn may_hide_tables(&self) -> bool {
        self.mentioned_temp.load(Ordering::SeqCst)
    }
}

impl Deref for LibSqlConnection {
    type Target = libsql::Connection;

    fn deref(&self) -> &Self::Target {
        &self.connection
    }
}

fn mentions_temp(sql: &str) -> bool {
    sql.split(|c: char| !c.is_alphanumeric() && c != '_')
        .any(|word| word.eq_ignore_ascii_case("temp") || word.eq_ignore_ascii_case("temporary"))
}

#[cfg(test)]
mod tests {
    use super::mentions_temp;

    #[test]
    fn notices_statements_that_can_create_temporary_objects() {
        for sql in [
            "CREATE TEMP TABLE users(id)",
            "create temporary view users as select 1",
            "CREATE TABLE temp.users(id)",
            "CREATE TABLE \"temp\".users(id)",
        ] {
            assert!(mentions_temp(sql), "{sql}");
        }
        assert!(!mentions_temp("SELECT template, temperature FROM users"));
    }
}
