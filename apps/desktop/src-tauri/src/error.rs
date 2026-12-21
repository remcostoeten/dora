use std::fmt::Debug;

use uuid::Uuid;

pub type Result<T = ()> = std::result::Result<T, Error>;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct BackendErrorShape {
    pub kind: String,
    pub detail: String,
}

/// Database engine discriminator for driver-scoped errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum DatabaseKind {
    Postgres,
    Mysql,
    Sqlite,
    Libsql,
}

/// Unified error type crossing the Tauri IPC boundary.
///
/// Variants split into two groups:
/// - Typed application errors (preferred for new code) — map to specific
///   frontend handling via the `kind` discriminator in the serialized shape.
/// - Transparent wrappers around foreign errors (kept as an escape hatch for
///   existing call sites and to preserve `?`-propagation via `From` impls).
///
/// Wire shape on serialize: `{ "kind": "<Variant>", "detail": "<string>" }`.
/// Specta exposes the same typed shape to generated TypeScript bindings.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    // ---- Typed application errors -----------------------------------------
    #[error("connection not found: {0}")]
    ConnectionNotFound(Uuid),

    #[error("connection failed: {0}")]
    ConnectionFailed(String),

    #[error("authentication failed")]
    AuthFailed,

    #[error("permission denied: {0}")]
    PermissionDenied(String),

    #[error("driver error [{kind:?}]: {message}")]
    Driver { kind: DatabaseKind, message: String },

    #[error("serialization failed: {0}")]
    Serialization(String),

    #[error("query cancelled")]
    Cancelled,

    #[error("timeout after {ms}ms")]
    Timeout { ms: u64 },

    #[error("not implemented: {0}")]
    NotImplemented(&'static str),

    #[error("invalid input: {0}")]
    InvalidInput(String),

    #[error("io error: {0}")]
    Io(String),

    #[error("internal: {0}")]
    Internal(String),

    /// A write that failed without saving anything. Only the code that ran the
    /// write can know this; every other write error may have saved rows.
    #[error("{0}")]
    NotSaved(Box<Error>),

    // ---- Transparent wrappers (escape hatches for existing call sites) ----
    #[error(transparent)]
    Any(#[from] anyhow::Error),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
    #[error(transparent)]
    Rusqlite(#[from] rusqlite::Error),
    #[error(transparent)]
    Fmt(#[from] std::fmt::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error("{}", postgres_detail(.0))]
    Postgres(#[from] tokio_postgres::Error),
    #[error(transparent)]
    MySQL(#[from] mysql_async::Error),
    #[cfg(feature = "duckdb-engine")]
    #[error(transparent)]
    DuckDB(#[from] duckdb::Error),
}

/// tokio-postgres prints a server error as the bare words "db error" and keeps
/// the real message on its source, so surface the server's own text.
fn postgres_detail(error: &tokio_postgres::Error) -> String {
    match error.as_db_error() {
        Some(db_error) => match db_error.detail() {
            Some(detail) => format!("{} ({})", db_error.message(), detail),
            None => db_error.message().to_string(),
        },
        None => match std::error::Error::source(error) {
            Some(source) => format!("{error}: {source}"),
            None => error.to_string(),
        },
    }
}

impl<T: Debug> From<tokio::sync::mpsc::error::SendError<T>> for Error {
    fn from(_error: tokio::sync::mpsc::error::SendError<T>) -> Self {
        // A send on the query results channel only fails when the receiver has
        // been dropped — i.e. the consumer/listener task was aborted, which on
        // this channel only happens on cancellation or a superseding query.
        // It is benign, so map it to Cancelled rather than a scary "please
        // report" internal error.
        Error::Cancelled
    }
}

impl From<std::io::Error> for Error {
    fn from(error: std::io::Error) -> Self {
        Error::Io(error.to_string())
    }
}

impl Error {
    /// @name not_saved
    /// @description Marks a write error as having saved nothing, so the caller
    /// may send the same rows again.
    ///
    /// @example
    /// let tx = conn.transaction().map_err(Error::not_saved)?;
    pub fn not_saved(error: impl Into<Error>) -> Self {
        match error.into() {
            error @ Error::NotSaved(_) => error,
            error => Error::NotSaved(Box::new(error)),
        }
    }

    /// @name not_saved_if
    /// @description Applies [`Error::not_saved`] when the driver proved that the
    /// write left nothing behind.
    ///
    /// @example
    /// let error = Error::not_saved_if(refused(&error), error);
    pub fn not_saved_if(is_proven: bool, error: impl Into<Error>) -> Self {
        if is_proven {
            Error::not_saved(error)
        } else {
            error.into()
        }
    }

    /// The serialized `kind` tag for this variant. Stable — frontend switches on it.
    fn tag(&self) -> &'static str {
        match self {
            Error::ConnectionNotFound(_) => "ConnectionNotFound",
            Error::ConnectionFailed(_) => "ConnectionFailed",
            Error::AuthFailed => "AuthFailed",
            Error::PermissionDenied(_) => "PermissionDenied",
            Error::Driver { .. } => "Driver",
            Error::Serialization(_) | Error::Json(_) => "Serialization",
            Error::Cancelled => "Cancelled",
            Error::Timeout { .. } => "Timeout",
            Error::NotImplemented(_) => "NotImplemented",
            Error::InvalidInput(_) => "InvalidInput",
            Error::Io(_) => "Io",
            Error::NotSaved(_) => "NotSaved",
            #[cfg(feature = "duckdb-engine")]
            Error::DuckDB(_) => "Driver",
            Error::Rusqlite(_) | Error::Postgres(_) | Error::MySQL(_) => "Driver",
            Error::Internal(_) | Error::Any(_) | Error::Tauri(_) | Error::Fmt(_) => "Internal",
        }
    }
}

impl serde::Serialize for Error {
    fn serialize<S>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error>
    where
        S: serde::ser::Serializer,
    {
        use serde::ser::SerializeMap;
        let kind = self.tag();
        let detail = self.to_string();
        let mut map = serializer.serialize_map(Some(2))?;
        map.serialize_entry("kind", kind)?;
        map.serialize_entry("detail", &detail)?;
        map.end()
    }
}

impl specta::Type for Error {
    fn inline(
        type_map: &mut specta::TypeCollection,
        generics: specta::Generics,
    ) -> specta::DataType {
        BackendErrorShape::inline(type_map, generics)
    }
}
