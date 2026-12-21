use anyhow::Context;
use rusqlite::Row;
use uuid::Uuid;

use super::{
    serialize::{deserialize_database_info, serialize_connection_data},
    Storage,
};
use crate::{database::types::ConnectionInfo, Result};

pub(crate) const UNREADABLE_CONNECTION: &str =
    "Cannot decrypt this connection. Unlock your keyring and try again, or edit the connection and enter its details again.";

enum Unreadable {
    Fail,
    ListMetadata,
    Skip,
}

fn read_connection(row: &Row<'_>, unreadable: &Unreadable) -> Result<Option<ConnectionInfo>> {
    use super::serialize::{DB_TYPE_DUCKDB, DB_TYPE_LIBSQL, DB_TYPE_SQLITE};

    let raw: String = row.get(2)?;
    let type_id: i32 = row.get(3)?;
    let db_type: String = row.get(4)?;
    let legacy_path = matches!(type_id, DB_TYPE_SQLITE | DB_TYPE_DUCKDB | DB_TYPE_LIBSQL)
        && (raw == ":memory:"
            || raw.starts_with("file:")
            || raw.contains(['/', '\\'])
            || std::path::Path::new(&raw).extension().is_some());
    let data = if legacy_path || (raw.contains("://") && url::Url::parse(&raw).is_ok()) {
        raw
    } else {
        match crate::security::decrypt(&raw) {
            Ok(data) => data,
            Err(_) => match unreadable {
                Unreadable::Fail => {
                    return Err(crate::Error::ConnectionFailed(UNREADABLE_CONNECTION.into()))
                }
                Unreadable::Skip => return Ok(None),
                Unreadable::ListMetadata => String::new(),
            },
        }
    };
    Ok(Some(ConnectionInfo {
        id: Uuid::parse_str(&row.get::<_, String>(0)?).context("Invalid connection ID")?,
        name: row.get(1)?,
        database_type: if data.is_empty() && type_id == DB_TYPE_LIBSQL {
            crate::database::types::DatabaseInfo::LibSQL {
                url: data,
                auth_token: None,
            }
        } else {
            deserialize_database_info(&db_type, type_id, data)
        },
        connected: false,
        last_connected_at: row.get(5)?,
        favorite: row.get(6)?,
        color: row.get(7)?,
        sort_order: row.get(8)?,
        created_at: None,
        updated_at: None,
        pin_hash: row.get(9)?,
    }))
}

impl Storage {
    pub fn save_connection(&self, connection: &ConnectionInfo) -> Result<()> {
        let now = chrono::Utc::now().timestamp();
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;

        let (db_type_id, connection_data) = serialize_connection_data(&connection.database_type)?;

        let encrypted_data = crate::security::encrypt(&connection_data)
            .context("Failed to encrypt connection data")?;

        conn.execute(
            "INSERT INTO connections
             (id, name, connection_data, database_type_id, created_at, updated_at, sort_order, color, pin_hash)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6,
                (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM connections), ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                connection_data = excluded.connection_data,
                database_type_id = excluded.database_type_id,
                updated_at = excluded.updated_at,
                color = excluded.color,
                pin_hash = excluded.pin_hash",
            (
                &connection.id.to_string(),
                &connection.name,
                &encrypted_data,
                db_type_id,
                now,
                now,
                connection.color.as_deref(),
                connection.pin_hash.as_deref(),
            ),
        )
        .context("Failed to save connection")?;

        Ok(())
    }

    pub fn update_connection(&self, connection: &ConnectionInfo) -> Result<()> {
        let now = chrono::Utc::now().timestamp();
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;

        let (db_type_id, connection_data) = serialize_connection_data(&connection.database_type)?;

        let encrypted_data = crate::security::encrypt(&connection_data)
            .context("Failed to encrypt connection data")?;

        let updated_rows = conn
            .execute(
                "UPDATE connections
             SET name = ?2, connection_data = ?3, database_type_id = ?4, updated_at = ?5, color = ?6, pin_hash = ?7
             WHERE id = ?1",
                (
                    &connection.id.to_string(),
                    &connection.name,
                    &encrypted_data,
                    db_type_id,
                    now,
                    connection.color.as_deref(),
                    connection.pin_hash.as_deref(),
                ),
            )
            .context("Failed to update connection")?;

        if updated_rows == 0 {
            return Err(crate::Error::Any(anyhow::anyhow!(
                "Connection not found: {}",
                connection.id
            )));
        }

        Ok(())
    }

    pub(crate) fn update_connection_color(&self, id: Uuid, color: Option<i32>) -> Result<()> {
        let changed = self.get_sqlite_connection()?.execute(
            "UPDATE connections SET color = ?2, updated_at = ?3 WHERE id = ?1",
            (
                id.to_string(),
                color.map(|value| value.to_string()),
                chrono::Utc::now().timestamp(),
            ),
        )?;
        if changed == 0 {
            return Err(crate::Error::ConnectionNotFound(id));
        }
        Ok(())
    }

    pub(crate) fn rename_connection(
        &self,
        id: Uuid,
        name: &str,
        color: Option<&str>,
    ) -> Result<()> {
        let changed = self.get_sqlite_connection()?.execute(
            "UPDATE connections SET name = ?2, color = COALESCE(?3, color), updated_at = ?4 WHERE id = ?1",
            (id.to_string(), name, color, chrono::Utc::now().timestamp()),
        )?;
        if changed == 0 {
            return Err(crate::Error::ConnectionNotFound(id));
        }
        Ok(())
    }

    pub(crate) fn update_connection_pin(&self, id: Uuid, hash: Option<&str>) -> Result<()> {
        let changed = self.get_sqlite_connection()?.execute(
            "UPDATE connections SET pin_hash = ?2, updated_at = ?3 WHERE id = ?1",
            (id.to_string(), hash, chrono::Utc::now().timestamp()),
        )?;
        if changed == 0 {
            return Err(crate::Error::ConnectionNotFound(id));
        }
        Ok(())
    }

    pub fn get_connection(&self, connection_id: &Uuid) -> Result<Option<ConnectionInfo>> {
        self.find_connection(connection_id, Unreadable::Fail)
    }

    /// Like `get_connection`, but a connection that can't be decrypted comes back
    /// with an empty endpoint, so it can still be renamed or given a new one.
    pub(crate) fn get_connection_for_edit(
        &self,
        connection_id: &Uuid,
    ) -> Result<Option<ConnectionInfo>> {
        self.find_connection(connection_id, Unreadable::ListMetadata)
    }

    fn find_connection(
        &self,
        connection_id: &Uuid,
        unreadable: Unreadable,
    ) -> Result<Option<ConnectionInfo>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        let mut stmt = conn
            .prepare(
                "SELECT c.id, c.name, c.connection_data,
                        c.database_type_id,
                        COALESCE(dt.name, 'postgres') as db_type,
                        c.last_connected_at, c.favorite, c.color, c.sort_order, c.pin_hash
                 FROM connections c
                 LEFT JOIN database_types dt ON c.database_type_id = dt.id
                 WHERE c.id = ?1",
            )
            .context("Failed to prepare statement")?;

        let mut rows = stmt.query([connection_id.to_string()])?;
        match rows.next()? {
            Some(row) => read_connection(row, &unreadable),
            None => Ok(None),
        }
    }

    pub fn get_connections(&self) -> Result<Vec<ConnectionInfo>> {
        self.list_connections(Unreadable::ListMetadata)
    }

    pub(crate) fn readable_connections(&self) -> Result<Vec<ConnectionInfo>> {
        self.list_connections(Unreadable::Skip)
    }

    fn list_connections(&self, unreadable: Unreadable) -> Result<Vec<ConnectionInfo>> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        let mut stmt = conn
            .prepare(
                "SELECT c.id, c.name, c.connection_data,
                        c.database_type_id,
                        COALESCE(dt.name, 'postgres') as db_type,
                        c.last_connected_at, c.favorite, c.color, c.sort_order, c.pin_hash
                 FROM connections c
                 LEFT JOIN database_types dt ON c.database_type_id = dt.id
                 ORDER BY c.sort_order, c.name",
            )
            .context("Failed to prepare statement")?;

        let mut rows = stmt.query([])?;
        let mut connections = Vec::new();
        while let Some(row) = rows.next()? {
            if let Some(connection) = read_connection(row, &unreadable)? {
                connections.push(connection);
            }
        }
        Ok(connections)
    }

    pub fn remove_connection(&self, connection_id: &Uuid) -> Result<()> {
        let mut conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        let tx = conn
            .transaction()
            .context("Failed to start connection removal")?;
        tx.execute(
            "DELETE FROM agent_connection_grants WHERE connection_id = ?1 AND connection_kind = 'sql'",
            [connection_id.to_string()],
        )
        .context("Failed to remove agent grant")?;
        tx.execute(
            "DELETE FROM connections WHERE id = ?1",
            [connection_id.to_string()],
        )
        .context("Failed to remove connection")?;
        tx.commit().context("Failed to commit connection removal")?;
        Ok(())
    }

    pub fn update_last_connected(&self, connection_id: &Uuid) -> Result<()> {
        let now = chrono::Utc::now().timestamp();
        let conn = self
            .conn
            .lock()
            .map_err(|_| crate::Error::Internal("lock poisoned".into()))?;
        conn.execute(
            "UPDATE connections SET last_connected_at = ?1 WHERE id = ?2",
            (now, connection_id.to_string()),
        )
        .context("Failed to update last connected time")?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::Storage;
    use crate::database::types::{ConnectionInfo, DatabaseInfo};
    use uuid::Uuid;

    #[test]
    fn pin_hash_survives_save_update_and_reload() {
        let path = std::env::temp_dir().join(format!("dora-pin-storage-{}.sqlite", Uuid::new_v4()));
        let storage = Storage::new(path.clone()).expect("storage should initialize");
        let id = Uuid::new_v4();
        let mut connection = ConnectionInfo {
            id,
            name: "PIN test".to_string(),
            connected: false,
            database_type: DatabaseInfo::SQLite {
                db_path: ":memory:".to_string(),
            },
            last_connected_at: None,
            created_at: None,
            updated_at: None,
            pin_hash: Some("hash-one".to_string()),
            favorite: None,
            color: None,
            sort_order: None,
        };

        storage
            .save_connection(&connection)
            .expect("connection should save");
        assert_eq!(
            storage
                .get_connection(&id)
                .expect("connection should load")
                .expect("connection should exist")
                .pin_hash
                .as_deref(),
            Some("hash-one")
        );

        connection.pin_hash = Some("hash-two".to_string());
        storage
            .update_connection(&connection)
            .expect("connection should update");
        drop(storage);

        let reopened = Storage::new(path.clone()).expect("storage should reopen");
        assert_eq!(
            reopened
                .get_connections()
                .expect("connections should load")
                .into_iter()
                .find(|saved| saved.id == id)
                .expect("saved connection should exist")
                .pin_hash
                .as_deref(),
            Some("hash-two")
        );
        drop(reopened);
        std::fs::remove_file(path).expect("test database should be removable");
    }

    #[test]
    fn metadata_edits_preserve_locked_credentials() -> crate::Result<()> {
        let storage = Storage::new(":memory:".into())?;
        let id = Uuid::new_v4();
        let original = crate::security::encrypt("/data/saved.db")?;
        for (row_id, data) in [(id, original.as_str()), (Uuid::new_v4(), "/data/legacy.db")] {
            storage.get_sqlite_connection()?.execute(
                "INSERT INTO connections (id, name, connection_data, database_type_id, created_at, updated_at)
                 VALUES (?1, 'Saved', ?2, 2, 1, 1)",
                (row_id.to_string(), data),
            )?;
        }
        let key = crate::security::TEST_KEY.replace([7; 32]);
        assert!(matches!(
            storage.get_connection(&id),
            Err(crate::Error::ConnectionFailed(_))
        ));
        let listed = storage.get_connections()?;
        assert_eq!(listed.len(), 2);
        assert!(
            matches!(&listed.iter().find(|row| row.id == id).unwrap().database_type,
            DatabaseInfo::SQLite { db_path } if db_path.is_empty())
        );
        assert_eq!(storage.readable_connections()?.len(), 1);
        storage.update_connection_color(id, Some(120))?;
        storage.rename_connection(id, "Renamed", None)?;
        storage.update_last_connected(&id)?;
        let saved: String = storage.get_sqlite_connection()?.query_row(
            "SELECT connection_data FROM connections WHERE id = ?1",
            [id.to_string()],
            |row| row.get(0),
        )?;
        assert_eq!(saved, original);
        crate::security::TEST_KEY.set(key);
        let recovered = storage.get_connection(&id)?.unwrap();
        assert_eq!(recovered.color.as_deref(), Some("120"));
        assert_eq!(recovered.name, "Renamed");
        assert!(
            matches!(recovered.database_type, DatabaseInfo::SQLite { db_path } if db_path == "/data/saved.db")
        );
        Ok(())
    }
}
