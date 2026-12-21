use anyhow::Context;
use rusqlite::Connection;

pub(super) struct Migrator {
    migrations: &'static [&'static str],
}

impl Migrator {
    pub(super) fn new() -> Self {
        Self {
            migrations: &[
                include_str!("../../migrations/001.sql"),
                include_str!("../../migrations/002.sql"),
                include_str!("../../migrations/003.sql"),
                include_str!("../../migrations/004.sql"),
                include_str!("../../migrations/005.sql"),
                include_str!("../../migrations/006.sql"),
                include_str!("../../migrations/007.sql"),
                include_str!("../../migrations/008.sql"),
                include_str!("../../migrations/009.sql"),
                include_str!("../../migrations/010.sql"),
                include_str!("../../migrations/011.sql"),
                include_str!("../../migrations/012.sql"),
                include_str!("../../migrations/013.sql"),
                include_str!("../../migrations/014.sql"),
                include_str!("../../migrations/015.sql"),
                include_str!("../../migrations/016.sql"),
                include_str!("../../migrations/017.sql"),
            ],
        }
    }

    pub(super) fn target_version(&self) -> i32 {
        self.migrations.len() as i32
    }

    pub(super) fn migrate(&self, conn: &mut Connection) -> anyhow::Result<()> {
        let current_version: i32 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .context("Failed to get current database version")?;

        let target_version = self.migrations.len() as i32;

        if current_version == target_version {
            return Ok(());
        }

        if current_version > target_version {
            anyhow::bail!(
                "Database version ({}) is newer than application version ({}). Please update the application.",
                current_version,
                target_version
            );
        }

        let tx = conn
            .transaction()
            .context("Failed to start migration transaction")?;

        for (i, migration) in self.migrations.iter().enumerate() {
            let migration_version = (i + 1) as i32;

            if migration_version <= current_version {
                continue;
            }

            tx.execute_batch(migration).map_err(|err| {
                anyhow::anyhow!("Failed to execute migration {migration_version}: {err}")
            })?;

            tx.pragma_update(None, "user_version", migration_version)
                .with_context(|| format!("Failed to update version to {}", migration_version))?;
        }

        let integrity_check: String = tx
            .pragma_query_value(None, "integrity_check", |row| row.get(0))
            .context("Failed to check database integrity")?;

        anyhow::ensure!(
            integrity_check == "ok",
            "Database integrity check failed: {}",
            integrity_check
        );

        tx.commit()
            .context("Failed to commit migration transaction")?;

        conn.execute("PRAGMA optimize", [])
            .context("Failed to optimize database")?;

        Ok(())
    }

    #[cfg(test)]
    fn with_migrations(migrations: &'static [&'static str]) -> Self {
        Self { migrations }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failed_migration_rolls_back_changes_and_user_version() {
        let mut conn = Connection::open_in_memory().expect("open sqlite");

        // Seed an initial v1 schema cleanly.
        let initial = Migrator::with_migrations(&["CREATE TABLE items (id INTEGER PRIMARY KEY);"]);
        initial.migrate(&mut conn).expect("initial migration");
        conn.execute("INSERT INTO items (id) VALUES (1)", [])
            .expect("seed row");

        // Attempt an upgrade where migration 2 succeeds inside the transaction
        // and migration 3 fails with invalid SQL.
        let failing = Migrator::with_migrations(&[
            "CREATE TABLE items (id INTEGER PRIMARY KEY);",
            "CREATE TABLE step_two (id INTEGER PRIMARY KEY); INSERT INTO step_two (id) VALUES (42);",
            "THIS IS NOT VALID SQL;",
        ]);

        let err = failing
            .migrate(&mut conn)
            .expect_err("failing migration should return an error");
        assert!(
            err.to_string().contains("Failed to execute migration 3"),
            "unexpected error: {err}"
        );

        let version: i32 = conn
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .expect("read user_version");
        assert_eq!(
            version, 1,
            "user_version must stay at 1 after failed upgrade"
        );

        let step_two_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'step_two'",
                [],
                |row| row.get(0),
            )
            .expect("check rolled-back table");
        assert_eq!(
            step_two_exists, 0,
            "earlier migration in the failed transaction must roll back"
        );

        let item_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM items", [], |row| row.get(0))
            .expect("check original table");
        assert_eq!(item_count, 1, "pre-existing rows must remain intact");
    }

    #[test]
    fn newer_database_version_is_rejected() {
        let mut conn = Connection::open_in_memory().expect("open sqlite");
        conn.pragma_update(None, "user_version", 99)
            .expect("set newer user_version");

        let migrator = Migrator::with_migrations(&["CREATE TABLE t (id INTEGER PRIMARY KEY);"]);
        let err = migrator
            .migrate(&mut conn)
            .expect_err("newer user_version should be rejected");
        assert!(
            err.to_string().contains("newer than application version"),
            "unexpected error: {err}"
        );
    }
}
