use anyhow::Context;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use super::Storage;
use crate::security;
use crate::Result;

#[derive(Debug, Clone, Serialize, Deserialize, specta::Type)]
pub struct AiApiKeyRecord {
    pub id: i64,
    pub provider: String,
    pub label: String,
    pub is_active: bool,
    pub last_tested: Option<i64>,
    pub last_status: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl Storage {
    pub fn ai_keys_list(&self, provider: &str) -> Result<Vec<AiApiKeyRecord>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, provider, label, is_active, last_tested, last_status, created_at, updated_at \
                 FROM ai_api_keys WHERE provider = ?1 ORDER BY created_at ASC",
            )
            .context("Failed to prepare ai_keys_list statement")?;
        let rows = stmt
            .query_map([provider], |row| {
                Ok(AiApiKeyRecord {
                    id: row.get(0)?,
                    provider: row.get(1)?,
                    label: row.get(2)?,
                    is_active: row.get::<_, i64>(3)? != 0,
                    last_tested: row.get(4)?,
                    last_status: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                })
            })
            .context("Failed to query ai_api_keys")?;

        let mut out = Vec::new();
        for row in rows {
            out.push(row.context("Failed to read ai_api_keys row")?);
        }
        Ok(out)
    }

    pub fn ai_keys_active_decrypted(&self, provider: &str) -> Result<Vec<String>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        let mut stmt = conn
            .prepare(
                "SELECT ciphertext FROM ai_api_keys \
                 WHERE provider = ?1 AND is_active = 1 ORDER BY id ASC",
            )
            .context("Failed to prepare ai_keys_active statement")?;
        let rows = stmt
            .query_map([provider], |row| row.get::<_, String>(0))
            .context("Failed to query active ai_api_keys")?;

        let mut keys = Vec::new();
        for row in rows {
            let ct = row.context("Failed to read ciphertext")?;
            match security::decrypt(&ct) {
                Ok(pt) if !pt.is_empty() => keys.push(pt),
                Ok(_) => {}
                Err(e) => {
                    tracing::warn!("Failed to decrypt ai_api_keys row: {}", e);
                }
            }
        }
        Ok(keys)
    }

    pub fn ai_keys_add(&self, provider: &str, label: &str, plaintext: &str) -> Result<i64> {
        let conn = self.get_sqlite_connection()?;
        Self::insert_key(&conn, provider, label, plaintext)
    }

    fn insert_key(conn: &Connection, provider: &str, label: &str, plaintext: &str) -> Result<i64> {
        let ciphertext = security::encrypt(plaintext).context("Failed to encrypt API key")?;
        let now = chrono::Utc::now().timestamp();
        conn.execute(
            "INSERT INTO ai_api_keys (provider, label, ciphertext, is_active, created_at, updated_at) \
             VALUES (?1, ?2, ?3, 1, ?4, ?4)",
            (provider, label, ciphertext, now),
        )
        .context("Failed to insert ai_api_keys row")?;
        Ok(conn.last_insert_rowid())
    }

    pub fn ai_keys_delete(&self, id: i64) -> Result<()> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        conn.execute("DELETE FROM ai_api_keys WHERE id = ?1", [id])
            .context("Failed to delete ai_api_keys row")?;
        Ok(())
    }

    pub fn ai_keys_set_active(&self, id: i64, active: bool) -> Result<()> {
        let now = chrono::Utc::now().timestamp();
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        conn.execute(
            "UPDATE ai_api_keys SET is_active = ?1, updated_at = ?2 WHERE id = ?3",
            (if active { 1 } else { 0 }, now, id),
        )
        .context("Failed to update ai_api_keys is_active")?;
        Ok(())
    }

    pub fn ai_keys_record_test(&self, id: i64, ok: bool, message: &str) -> Result<()> {
        let now = chrono::Utc::now().timestamp();
        let status = if ok {
            format!("ok: {}", message)
        } else {
            format!("err: {}", message)
        };
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        conn.execute(
            "UPDATE ai_api_keys SET last_tested = ?1, last_status = ?2, updated_at = ?1 WHERE id = ?3",
            (now, status, id),
        )
        .context("Failed to record ai_keys test")?;
        Ok(())
    }

    pub fn ai_keys_get(&self, id: i64) -> Result<Option<AiApiKeyRecord>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, provider, label, is_active, last_tested, last_status, created_at, updated_at \
                 FROM ai_api_keys WHERE id = ?1",
            )
            .context("Failed to prepare ai_keys_get statement")?;
        let mut rows = stmt
            .query_map([id], |row| {
                Ok(AiApiKeyRecord {
                    id: row.get(0)?,
                    provider: row.get(1)?,
                    label: row.get(2)?,
                    is_active: row.get::<_, i64>(3)? != 0,
                    last_tested: row.get(4)?,
                    last_status: row.get(5)?,
                    created_at: row.get(6)?,
                    updated_at: row.get(7)?,
                })
            })
            .context("Failed to query ai_api_keys by id")?;

        if let Some(row) = rows.next() {
            Ok(Some(row.context("Failed to read ai_api_keys row")?))
        } else {
            Ok(None)
        }
    }

    pub(crate) fn set_gemini_key(&self, key: &str) -> Result<()> {
        let mut conn = self.get_sqlite_connection()?;
        Self::insert_key(&conn, "gemini", "default", key)?;
        Self::try_migrate_legacy_gemini_key(&mut conn);
        Ok(())
    }

    pub(super) fn try_migrate_legacy_gemini_key(conn: &mut Connection) {
        if let Err(error) = Self::migrate_legacy_gemini_key(conn) {
            tracing::warn!("Gemini key migration skipped: {error}");
        }
    }

    fn migrate_legacy_gemini_key(conn: &mut Connection) -> Result<()> {
        let tx = conn.transaction()?;
        let legacy: Option<String> = tx
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'gemini_api_key'",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(key) = legacy
            .as_deref()
            .map(str::trim)
            .filter(|key| !key.is_empty())
        {
            let mut stmt = tx.prepare(
                "SELECT ciphertext FROM ai_api_keys WHERE provider = 'gemini' ORDER BY id",
            )?;
            let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
            let mut already_stored = false;
            for row in rows {
                let decrypted =
                    security::decrypt(&row?).context("Failed to verify saved API key")?;
                already_stored |= decrypted.trim() == key;
            }
            if !already_stored {
                Self::insert_key(&tx, "gemini", "Migrated", key)?;
            }
            tx.execute("DELETE FROM app_settings WHERE key = 'gemini_api_key'", [])?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn ai_keys_get_decrypted(&self, id: i64) -> Result<Option<String>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        let mut stmt = conn
            .prepare("SELECT ciphertext FROM ai_api_keys WHERE id = ?1")
            .context("Failed to prepare ai_keys_get statement")?;
        let mut rows = stmt
            .query_map([id], |row| row.get::<_, String>(0))
            .context("Failed to query ai_api_keys by id")?;
        if let Some(row) = rows.next() {
            let ct = row.context("Failed to read ciphertext")?;
            let pt = security::decrypt(&ct)
                .map_err(|e| crate::Error::Any(anyhow::anyhow!("Decrypt failed: {}", e)))?;
            Ok(Some(pt))
        } else {
            Ok(None)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use uuid::Uuid;

    struct TempDbPath(PathBuf);

    impl Drop for TempDbPath {
        fn drop(&mut self) {
            for suffix in ["", "-wal", "-shm"] {
                let _ = std::fs::remove_file(format!("{}{suffix}", self.0.display()));
            }
        }
    }

    struct TempStorage {
        // Declared before `_cleanup` so Rust drops `storage` (closing SQLite)
        // before removing the file on Windows.
        storage: Storage,
        _cleanup: TempDbPath,
    }

    impl TempStorage {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("dora-ai-keys-test-{}.sqlite", Uuid::new_v4()));
            let storage = Storage::new(path.clone()).expect("init storage");
            Self {
                storage,
                _cleanup: TempDbPath(path),
            }
        }
    }

    #[test]
    fn migrate_legacy_gemini_key_preserves_distinct_key_when_another_exists() {
        let temp = TempStorage::new();
        temp.storage
            .ai_keys_add("gemini", "Primary", "existing-gemini-key")
            .expect("add existing key");
        temp.storage
            .set_setting("gemini_api_key", "different-legacy-key")
            .expect("seed legacy setting");

        Storage::migrate_legacy_gemini_key(&mut temp.storage.get_sqlite_connection().unwrap())
            .expect("migrate legacy key");

        let decrypted = temp
            .storage
            .ai_keys_active_decrypted("gemini")
            .expect("load active keys");
        assert_eq!(
            decrypted,
            vec![
                "existing-gemini-key".to_string(),
                "different-legacy-key".to_string(),
            ]
        );
        assert_eq!(
            temp.storage
                .get_setting("gemini_api_key")
                .expect("read legacy setting"),
            None
        );
    }

    #[test]
    fn migrate_legacy_gemini_key_deduplicates_when_same_key_already_exists() {
        let temp = TempStorage::new();
        temp.storage
            .ai_keys_add("gemini", "Primary", "same-gemini-key")
            .expect("add existing key");
        temp.storage
            .set_setting("gemini_api_key", "  same-gemini-key  ")
            .expect("seed matching legacy setting");

        Storage::migrate_legacy_gemini_key(&mut temp.storage.get_sqlite_connection().unwrap())
            .expect("migrate legacy key");

        let records = temp
            .storage
            .ai_keys_list("gemini")
            .expect("list gemini keys");
        assert_eq!(records.len(), 1, "duplicate key must not be added");
        assert_eq!(
            temp.storage
                .get_setting("gemini_api_key")
                .expect("read legacy setting"),
            None
        );
    }

    #[test]
    fn unreadable_key_preserves_legacy_setting_in_either_order() -> Result<()> {
        for corrupt_first in [true, false] {
            let temp = TempStorage::new();
            let storage = &temp.storage;
            storage.set_setting("gemini_api_key", "legacy")?;
            for corrupt in [corrupt_first, !corrupt_first] {
                let id = storage.ai_keys_add("gemini", "Saved", "legacy")?;
                if corrupt {
                    storage.get_sqlite_connection()?.execute(
                        "UPDATE ai_api_keys SET ciphertext = 'not-hex' WHERE id = ?1",
                        [id],
                    )?;
                }
            }
            assert!(Storage::migrate_legacy_gemini_key(
                &mut storage.get_sqlite_connection().unwrap()
            )
            .is_err());
            assert_eq!(
                storage.get_setting("gemini_api_key")?.as_deref(),
                Some("legacy")
            );
            storage.set_gemini_key("new")?;
            assert_eq!(
                storage.get_setting("gemini_api_key")?.as_deref(),
                Some("legacy")
            );
            assert_eq!(
                storage.ai_keys_active_decrypted("gemini")?,
                ["legacy", "new"]
            );
        }
        Ok(())
    }

    #[test]
    fn setting_a_new_key_imports_a_distinct_legacy_key() -> Result<()> {
        let temp = TempStorage::new();
        temp.storage.set_setting("gemini_api_key", "legacy")?;
        temp.storage.set_gemini_key("new")?;
        assert_eq!(
            temp.storage.ai_keys_active_decrypted("gemini")?,
            ["new", "legacy"]
        );
        assert_eq!(temp.storage.get_setting("gemini_api_key")?, None);
        Ok(())
    }
}
