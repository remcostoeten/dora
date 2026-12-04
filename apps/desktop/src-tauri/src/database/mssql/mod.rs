pub mod connect;
pub mod execute;
pub mod parser;
pub mod row_writer;
pub mod schema;

use std::sync::Arc;

use tokio::sync::Mutex;
use tokio_util::compat::Compat;

pub type MssqlClient = tiberius::Client<Compat<tokio::net::TcpStream>>;

/// A TDS client allows one request at a time, so every caller takes the lock
/// for the whole request, including draining its result stream.
pub type SharedMssqlClient = Arc<Mutex<MssqlClient>>;

/// @name mssql_error
/// @description Wraps a driver error in the app error type with a
/// `SQL Server <context>: <detail>` message the studio shows as is.
///
/// @example
/// let error = mssql_error("query failed", e);
pub fn mssql_error(context: &str, error: impl std::fmt::Display) -> crate::Error {
    crate::Error::Any(anyhow::anyhow!("SQL Server {}: {}", context, error))
}
