mod agent;
mod ai_keys;
mod ai_usage;
mod connection_history;
mod connections;
mod kv_connections;
mod migrator;
mod queries;
mod schema_snapshots;
mod serialize;
mod settings;
mod snippet_folders;
mod types;

pub use agent::{
    hash_agent_statements, AgentActivityEntry, AgentConnectionKind, AgentPermission, AgentProposal,
    AgentProposalRisk, AgentProposalStatus, NewAgentHistoryEntry, NewAgentProposal,
};
pub use ai_keys::AiApiKeyRecord;
pub use ai_usage::{AiUsageInsert, AiUsageRow};
pub(crate) use connections::UNREADABLE_CONNECTION;
pub use kv_connections::{KvCommandHistoryEntry, KvConnectionInfo};
pub use types::{ConnectionHistoryEntry, QueryHistoryEntry, SavedQuery, SnippetFolder};

use std::path::PathBuf;
use std::sync::Mutex;

use anyhow::Context;
use rusqlite::Connection;

use self::migrator::Migrator;
use crate::Result;

#[derive(Debug)]
pub struct Storage {
    pub(super) conn: Mutex<Connection>,
    active_path: Mutex<PathBuf>,
}

impl Storage {
    pub fn new(db_path: PathBuf) -> Result<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).with_context(|| {
                format!("Failed to create database directory: {}", parent.display())
            })?;
        }

        let mut conn = Connection::open(&db_path)
            .with_context(|| format!("Failed to open SQLite database at {}", db_path.display()))?;

        Self::init_pragmas(&mut conn)?;
        Migrator::new().migrate(&mut conn)?;

        Self::try_migrate_legacy_gemini_key(&mut conn);
        Ok(Self {
            conn: Mutex::new(conn),
            active_path: Mutex::new(db_path),
        })
    }

    /// @name open_existing
    /// @description Opens existing app storage without running migrations, so a
    /// headless process can never migrate storage under a running GUI.
    ///
    /// @example
    /// let storage = Storage::open_existing(path)?;
    pub fn open_existing(db_path: PathBuf) -> Result<Self> {
        if !db_path.exists() {
            return Err(crate::Error::Any(anyhow::anyhow!(
                "Dora storage does not exist yet. Open Dora once, then try again."
            )));
        }

        let mut conn = Connection::open(&db_path)
            .with_context(|| format!("Failed to open SQLite database at {}", db_path.display()))?;
        Self::init_pragmas(&mut conn)?;

        let current_version: i32 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .context("Failed to read storage version")?;
        let target_version = Migrator::new().target_version();
        if current_version != target_version {
            return Err(crate::Error::Any(anyhow::anyhow!(
                "Dora storage is at version {current_version}, this binary expects {target_version}. Open the current version of Dora once, then try again."
            )));
        }

        Ok(Self {
            conn: Mutex::new(conn),
            active_path: Mutex::new(db_path),
        })
    }

    fn init_pragmas(conn: &mut Connection) -> Result<()> {
        conn.execute_batch(
            "
            PRAGMA foreign_keys = ON;
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            PRAGMA busy_timeout = 30000;
            PRAGMA case_sensitive_like = ON;
            PRAGMA extended_result_codes = ON;
            ",
        )
        .context("Failed to execute database initialization SQL")?;
        Ok(())
    }

    /// Lock and return the underlying SQLite connection.
    pub fn get_sqlite_connection(&self) -> Result<std::sync::MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|e| crate::Error::Any(anyhow::anyhow!("Failed to lock connection: {}", e)))
    }

    pub fn active_path_string(&self) -> Result<String> {
        Ok(self
            .active_path
            .lock()
            .map_err(|e| crate::Error::Any(anyhow::anyhow!("lock active_path: {e}")))?
            .to_string_lossy()
            .into_owned())
    }

    /// WAL checkpoint → open new connection at `new_path` with migrations → swap in place.
    pub fn swap_database(&self, new_path: PathBuf) -> Result<()> {
        let mut guard = self.get_sqlite_connection()?;

        guard
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .context("WAL checkpoint failed")?;

        if let Some(parent) = new_path.parent() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("create db dir: {}", parent.display()))?;
        }

        let mut new_conn = Connection::open(&new_path)
            .with_context(|| format!("open db at {}", new_path.display()))?;

        Self::init_pragmas(&mut new_conn)?;
        Migrator::new().migrate(&mut new_conn)?;

        Self::try_migrate_legacy_gemini_key(&mut new_conn);
        let mut active_path = self
            .active_path
            .lock()
            .map_err(|e| crate::Error::Any(anyhow::anyhow!("lock active_path: {e}")))?;
        *guard = new_conn;
        *active_path = new_path;

        Ok(())
    }

    /// Delete all rows from every user table in the active database.
    pub fn reset_all_rows(&self) -> Result<()> {
        let mut guard = self.get_sqlite_connection()?;

        let tables: Vec<String> = {
            let mut stmt = guard
                .prepare(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name != '_sqlx_migrations'",
                )
                .context("query table list")?;
            let rows: Vec<rusqlite::Result<String>> = stmt
                .query_map([], |row| row.get(0))
                .context("fetch table names")?
                .collect();
            rows.into_iter().filter_map(|r| r.ok()).collect()
        };

        guard
            .execute_batch("PRAGMA foreign_keys = OFF;")
            .context("disable fk")?;

        let result = (|| -> Result<()> {
            let tx = guard.transaction().context("start reset transaction")?;

            for table in &tables {
                let escaped_table = table.replace('"', "\"\"");
                tx.execute(&format!("DELETE FROM \"{escaped_table}\";"), [])
                    .with_context(|| format!("delete from {table}"))?;
            }

            tx.commit().context("commit reset transaction")?;
            Ok(())
        })();

        let re_enable_result = guard
            .execute_batch("PRAGMA foreign_keys = ON;")
            .context("re-enable fk");

        match (result, re_enable_result) {
            (Ok(()), Ok(())) => Ok(()),
            (Err(error), _) => Err(error),
            (Ok(()), Err(error)) => Err(error.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::serialize::serialize_connection_data;
    use super::*;
    use crate::database::types::DatabaseInfo;
    use uuid::Uuid;

    struct TempDbPath(PathBuf);

    impl TempDbPath {
        fn new(prefix: &str) -> Self {
            Self(std::env::temp_dir().join(format!("dora-{prefix}-{}.sqlite", Uuid::new_v4())))
        }

        fn path(&self) -> PathBuf {
            self.0.clone()
        }
    }

    impl Drop for TempDbPath {
        fn drop(&mut self) {
            for suffix in ["", "-wal", "-shm"] {
                let _ = std::fs::remove_file(format!("{}{suffix}", self.0.display()));
            }
        }
    }

    #[test]
    fn upgrades_v1_storage_file_and_preserves_existing_data() {
        let temp = TempDbPath::new("upgrade-v1");
        let conn_id = Uuid::new_v4();
        let (db_type_id, serialized) = serialize_connection_data(&DatabaseInfo::SQLite {
            db_path: "/tmp/legacy-app.sqlite".to_string(),
        })
        .expect("serialize connection data");
        let encrypted = crate::security::encrypt(&serialized).expect("encrypt connection data");

        {
            let conn = Connection::open(temp.path()).expect("open v1 db");
            conn.execute_batch(include_str!("../../migrations/001.sql"))
                .expect("apply v1 schema");
            conn.pragma_update(None, "user_version", 1)
                .expect("set user_version=1");
            conn.execute(
                "INSERT INTO connections (id, name, connection_data, database_type_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, 1700000000, 1700000000)",
                (&conn_id.to_string(), "Legacy SQLite", &encrypted, db_type_id),
            )
            .expect("insert v1 connection");
            conn.execute(
                "INSERT INTO saved_queries (name, query_text, connection_id, created_at, updated_at)
                 VALUES ('Users count', 'SELECT count(*) FROM users', ?1, 1700000000, 1700000000)",
                [&conn_id.to_string()],
            )
            .expect("insert v1 saved query");
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at)
                 VALUES ('gemini_api_key', 'legacy-gemini-v1-key', 1700000000)",
                [],
            )
            .expect("insert legacy gemini setting");
        }

        // open_existing refuses an un-upgraded file rather than mutating it.
        let before_upgrade = Storage::open_existing(temp.path());
        assert!(
            before_upgrade.is_err(),
            "open_existing should reject a v1 storage file before migration"
        );

        let storage = Storage::new(temp.path()).expect("upgrade v1 storage to latest");
        let version: i32 = storage
            .get_sqlite_connection()
            .expect("lock upgraded db")
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("read user_version");
        assert_eq!(version, Migrator::new().target_version());

        let connection = storage
            .get_connection(&conn_id)
            .expect("load migrated connection")
            .expect("connection should survive upgrade");
        assert_eq!(connection.name, "Legacy SQLite");
        assert!(
            matches!(connection.database_type, DatabaseInfo::SQLite { db_path } if db_path == "/tmp/legacy-app.sqlite")
        );

        let saved = storage
            .get_saved_queries(Some(&conn_id))
            .expect("load migrated saved queries");
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].name, "Users count");

        let decrypted_keys = storage
            .ai_keys_active_decrypted("gemini")
            .expect("load migrated gemini keys");
        assert_eq!(decrypted_keys, vec!["legacy-gemini-v1-key".to_string()]);
        assert_eq!(
            storage
                .get_setting("gemini_api_key")
                .expect("check legacy setting"),
            None
        );

        // Now that the schema is at the target version, open_existing succeeds.
        drop(storage);
        Storage::open_existing(temp.path()).expect("open_existing should succeed after upgrade");
    }

    #[test]
    fn swap_database_switches_without_deadlocking_and_migrates_target() {
        let first = TempDbPath::new("swap-first");
        let second = TempDbPath::new("swap-second");

        {
            let conn = Connection::open(second.path()).expect("open second db");
            conn.execute_batch(include_str!("../../migrations/001.sql"))
                .expect("apply v1 schema to second db");
            conn.pragma_update(None, "user_version", 1)
                .expect("set user_version=1");
            conn.execute(
                "INSERT INTO app_settings (key, value, updated_at)
                 VALUES ('gemini_api_key', 'swapped-db-gemini-key', 1700000000)",
                [],
            )
            .expect("seed legacy gemini key in second db");
        }

        let storage = Storage::new(first.path()).expect("init first storage");
        storage
            .set_setting("marker", "first")
            .expect("write marker to first db");

        storage
            .swap_database(second.path())
            .expect("swap_database should not deadlock");

        assert_eq!(
            storage.active_path_string().expect("active path"),
            second.path().to_string_lossy()
        );
        assert_eq!(
            storage.get_setting("marker").expect("read marker"),
            None,
            "active storage should now read from the swapped database"
        );
        assert_eq!(
            storage
                .ai_keys_active_decrypted("gemini")
                .expect("read migrated gemini key"),
            vec!["swapped-db-gemini-key".to_string()]
        );
        assert_eq!(
            storage
                .get_setting("gemini_api_key")
                .expect("legacy setting cleared"),
            None
        );
    }

    #[test]
    fn failed_key_cleanup_rolls_back_only_the_swap_target_migration() -> Result<()> {
        let first = TempDbPath::new("source");
        let second = TempDbPath::new("target");
        let storage = Storage::new(first.path())?;
        storage.set_setting("gemini_api_key", "first")?;
        {
            let target = Storage::new(second.path())?;
            target.set_setting("gemini_api_key", "second")?;
            target.get_sqlite_connection()?.execute_batch(
                "CREATE TRIGGER reject_cleanup BEFORE DELETE ON app_settings
                 BEGIN SELECT RAISE(ABORT, 'blocked'); END;",
            )?;
        }
        storage.swap_database(second.path())?;
        assert_eq!(
            storage.get_setting("gemini_api_key")?.as_deref(),
            Some("second")
        );
        assert!(storage.ai_keys_list("gemini")?.is_empty());
        storage.swap_database(first.path())?;
        assert_eq!(storage.ai_keys_active_decrypted("gemini")?, ["first"]);
        Ok(())
    }
}
