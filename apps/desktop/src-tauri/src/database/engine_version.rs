use rusqlite::OpenFlags;

use crate::database::types::DatabaseInfo;
use crate::Error;

const VERSION_QUERY: &str = "SELECT sqlite_version()";

/// @name sqlite_version
/// @description Reads the SQLite library version a rusqlite connection runs on.
/// @example
/// let version = sqlite_version(&conn)?;
pub fn sqlite_version(conn: &rusqlite::Connection) -> Result<String, Error> {
    Ok(conn.query_row(VERSION_QUERY, [], |row| row.get(0))?)
}

/// @name engine_label
/// @description Formats the engine line shown after a connection test: plain SQLite files show the SQLite version, libSQL connections name libSQL and the SQLite version behind it.
/// @example
/// let label = engine_label(false, "3.45.1");
pub fn engine_label(is_libsql: bool, sqlite_version: &str) -> String {
    if is_libsql {
        format!("libSQL (SQLite {sqlite_version})")
    } else {
        format!("SQLite {sqlite_version}")
    }
}

async fn libsql_sqlite_version(url: String, auth_token: Option<String>) -> Result<String, Error> {
    let libsql_error = |error: libsql::Error| Error::Any(anyhow::anyhow!("libSQL: {error}"));
    let database = if url.starts_with("libsql://") || url.starts_with("https://") {
        libsql::Builder::new_remote(url, auth_token.unwrap_or_default())
            .build()
            .await
    } else {
        // Workaround: libsql asserts SQLite is uninitialized, but Storage already initialized it through rusqlite.
        unsafe { libsql::Builder::new_local(&url).skip_safety_assert(true) }
            .build()
            .await
    }
    .map_err(libsql_error)?;
    let conn = database.connect().map_err(libsql_error)?;
    let mut rows = conn.query(VERSION_QUERY, ()).await.map_err(libsql_error)?;
    let row = rows
        .next()
        .await
        .map_err(libsql_error)?
        .ok_or_else(|| Error::Internal("sqlite_version() returned no row".into()))?;
    row.get::<String>(0).map_err(libsql_error)
}

/// @name engine_version
/// @description Returns the engine label for SQLite and libSQL connections and `None` for every other database type.
/// @example
/// let label = engine_version(DatabaseInfo::SQLite { db_path }).await?;
pub async fn engine_version(database_info: DatabaseInfo) -> Result<Option<String>, Error> {
    match database_info {
        DatabaseInfo::SQLite { db_path } => {
            let version = tokio::task::spawn_blocking(move || {
                let conn = rusqlite::Connection::open_with_flags(
                    &db_path,
                    OpenFlags::SQLITE_OPEN_READ_ONLY
                        | OpenFlags::SQLITE_OPEN_URI
                        | OpenFlags::SQLITE_OPEN_NO_MUTEX,
                )?;
                sqlite_version(&conn)
            })
            .await
            .map_err(|error| Error::Internal(error.to_string()))??;
            Ok(Some(engine_label(false, &version)))
        }
        DatabaseInfo::LibSQL { url, auth_token } => {
            let version = libsql_sqlite_version(url, auth_token).await?;
            Ok(Some(engine_label(true, &version)))
        }
        _ => Ok(None),
    }
}
