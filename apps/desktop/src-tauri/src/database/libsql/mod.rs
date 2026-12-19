//! LibSQL/Turso database module
//!
//! Covers databases served over HTTP: Turso and self-hosted `sqld`. Local
//! files open through the SQLite module, see `DatabaseInfo::resolve_local_libsql`.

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
