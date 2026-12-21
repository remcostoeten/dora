use anyhow::Context;
use dashmap::DashMap;
use mysql_async::prelude::Queryable;
use std::sync::{Arc, Mutex};
use tracing::instrument;
use uuid::Uuid;

use crate::{
    credentials,
    database::{
        duckdb::{
            file_source::{self, DataFileSourceEntry, DataFileSourceStatus},
            import_files::ImportFilesIntoDuckDbResult,
            save_session::{self, SaveDataFileSessionResult},
        },
        libsql::LibSqlConnection,
        mssql::connect as mssql_connect,
        postgres::{
            connect::connect,
            connection_string::{clean_postgres_connection_string, is_security_option},
        },
        types::{
            ConnectionInfo, Database, DatabaseConnectResult, DatabaseConnection, DatabaseInfo,
        },
        Certificates, ConnectionMonitor,
    },
    error::Error,
    storage::Storage,
};

/// A GUI client issues few concurrent queries; mysql_async's default
/// constraints (min 10 / max 100) would hold ten idle server sessions per
/// saved connection. Min 0 means an idle Dora holds nothing.
const MYSQL_POOL_MIN: usize = 0;
const MYSQL_POOL_MAX: usize = 4;

/// How long an idle pooled session survives. mysql_async's default is zero,
/// and with a minimum of zero that closes every connection the moment it is
/// returned, so each query paid a full connect and auth. Three minutes keeps a
/// browsing session on one connection, still lets an idle Dora drop to nothing,
/// and stays under the four minute idle cut-off common to cloud load balancers.
const MYSQL_POOL_IDLE_TTL: std::time::Duration = std::time::Duration::from_secs(180);

/// The version only refines the dialect, so a server that accepts a connection
/// but never answers must not keep the connect waiting.
const VERSION_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

tokio::task_local! {
    pub static MYSQL_SESSION_SETUP: Vec<String>;
}

/// The pool options every MySQL-wire connection is opened with.
pub fn mysql_opts_with_pool_constraints(
    mysql_url: &url::Url,
    max_connections: usize,
) -> Result<mysql_async::Opts, Error> {
    let mysql_url = normalize_mysql_ssl_params(mysql_url);
    let opts = mysql_async::Opts::from_url(mysql_url.as_str())
        .map_err(|e| Error::Any(anyhow::anyhow!("Invalid MySQL URL: {}", e)))?;
    let constraints = mysql_async::PoolConstraints::new(MYSQL_POOL_MIN, max_connections)
        .expect("MYSQL_POOL_MIN <= max_connections");
    let session_setup = MYSQL_SESSION_SETUP
        .try_with(Clone::clone)
        .unwrap_or_default();
    Ok(mysql_async::OptsBuilder::from_opts(opts)
        .pool_opts(
            mysql_async::PoolOpts::default()
                .with_constraints(constraints)
                .with_inactive_connection_ttl(MYSQL_POOL_IDLE_TTL),
        )
        .setup(session_setup)
        .into())
}

/// Maps the SSL spellings other clients use (`sslmode`, `ssl-mode`, `sslaccept`,
/// `ssl`, `useSSL`, `tls`) onto `require_ssl`, and skips options of other
/// clients that mysql_async rejects as unknown. Other security options stay, so
/// one the driver cannot honour fails loudly instead of weakening the connection.
fn normalize_mysql_ssl_params(mysql_url: &url::Url) -> url::Url {
    const SSL_KEYS: [&str; 10] = [
        "require_ssl",
        "sslmode",
        "ssl-mode",
        "ssl_mode",
        "sslaccept",
        "ssl",
        "usessl",
        "requiressl",
        "tls",
        "verifyservercertificate",
    ];
    const SUPPORTED: [&str; 19] = [
        "pool_min",
        "pool_max",
        "inactive_connection_ttl",
        "ttl_check_interval",
        "conn_ttl",
        "abs_conn_ttl",
        "abs_conn_ttl_jitter",
        "tcp_keepalive",
        "max_allowed_packet",
        "wait_timeout",
        "enable_cleartext_plugin",
        "reset_connection",
        "tcp_nodelay",
        "stmt_cache_size",
        "prefer_socket",
        "secure_auth",
        "client_found_rows",
        "socket",
        "compression",
    ];
    const TLS_OPTIONS: [&str; 3] = ["verify_ca", "verify_identity", "built_in_roots"];
    const DISABLED: [&str; 6] = ["disable", "disabled", "false", "0", "off", "no"];

    let mut require_ssl = false;
    let mut kept: Vec<(String, String)> = Vec::new();
    for (key, value) in mysql_url.query_pairs() {
        if SSL_KEYS.contains(&key.to_ascii_lowercase().as_str()) {
            if !DISABLED.contains(&value.to_ascii_lowercase().as_str()) {
                require_ssl = true;
            }
            continue;
        }
        if SUPPORTED.contains(&key.as_ref())
            || TLS_OPTIONS.contains(&key.as_ref())
            || is_security_option(&key)
        {
            kept.push((key.into_owned(), value.into_owned()));
        }
    }

    let mut normalized = mysql_url.clone();
    if kept.is_empty() && !require_ssl {
        normalized.set_query(None);
        return normalized;
    }
    {
        let mut pairs = normalized.query_pairs_mut();
        pairs.clear();
        for (key, value) in &kept {
            pairs.append_pair(key, value);
        }
        if require_ssl {
            pairs.append_pair("require_ssl", "true");
        }
    }
    normalized
}

/// `Pool::disconnect()` is mysql_async's deterministic teardown; plain `Drop`
/// only closes server sessions best-effort. Sync call sites can't await it, so
/// spawn the close.
pub(crate) fn spawn_mysql_pool_disconnect(pool: mysql_async::Pool) {
    tauri::async_runtime::spawn(async move {
        if let Err(e) = pool.disconnect().await {
            log::warn!("MySQL pool disconnect failed: {e}");
        }
    });
}

fn connect_result(connected: bool) -> DatabaseConnectResult {
    DatabaseConnectResult {
        connected,
        file_sources: None,
        error: None,
    }
}

/// Returns `None` when the server fails to report its version in time, which
/// leaves the default dialect in place.
async fn probe_version<E: std::fmt::Display>(
    engine: &str,
    timeout: std::time::Duration,
    query: impl std::future::Future<Output = Result<Option<String>, E>>,
) -> Option<String> {
    match tokio::time::timeout(timeout, query).await {
        Ok(Ok(version)) => version,
        Ok(Err(error)) => {
            log::warn!("Failed to read the {engine} version: {error}");
            None
        }
        Err(_) => {
            log::warn!("{engine} did not report its version within {timeout:?}");
            None
        }
    }
}

/// `Builder::new_remote` and `connect` are lazy, so a remote libSQL handle only
/// proves the URL and token work once a statement round-trips.
async fn probe_libsql(conn: &libsql::Connection) -> Result<(), String> {
    match tokio::time::timeout(crate::http::CONNECT_TIMEOUT, conn.query("SELECT 1", ())).await {
        Ok(Ok(_)) => Ok(()),
        Ok(Err(e)) => Err(e.to_string()),
        Err(_) => Err(format!(
            "Connection timed out after {:?}",
            crate::http::CONNECT_TIMEOUT
        )),
    }
}

fn connect_failed(error: impl std::fmt::Display) -> DatabaseConnectResult {
    DatabaseConnectResult {
        connected: false,
        file_sources: None,
        error: Some(error.to_string()),
    }
}

fn duckdb_data_file_connect_result(
    connected: bool,
    file_source_entries: Vec<DataFileSourceEntry>,
) -> DatabaseConnectResult {
    DatabaseConnectResult {
        connected,
        file_sources: Some(file_source_entries),
        error: None,
    }
}

/// What [`ConnectionService::open_connection`] did. `opened` is true only when
/// this call created the handle, not when the connection was already open.
pub struct ConnectOutcome {
    pub result: DatabaseConnectResult,
    pub opened: bool,
}

/// Stamps `last_connected_at`. Best-effort: a failed write is logged and never
/// fails the connect that triggered it.
pub fn record_last_connected(storage: &Storage, connection_id: Uuid) {
    if let Err(e) = storage.update_last_connected(&connection_id) {
        log::warn!("Failed to update last connected timestamp: {}", e);
    }
}

pub struct ConnectionService<'a> {
    pub connections: &'a DashMap<Uuid, DatabaseConnection>,
    pub storage: &'a Storage,
}

impl<'a> ConnectionService<'a> {
    #[instrument(skip(self, database_info))]
    pub async fn add_connection(
        &self,
        name: String,
        database_info: DatabaseInfo,
        color: Option<i32>,
    ) -> Result<ConnectionInfo, Error> {
        let id = Uuid::new_v4();
        let database_info = database_info.resolve_local_libsql();

        let original_database_info = database_info.clone();
        let (mut database_info, password) = credentials::extract_sensitive_data(database_info)?;

        if let Some(password) = password {
            if let Err(error) = credentials::store_sensitive_data(&id, &password) {
                log::warn!(
                    "Could not store password in OS credential store for connection {id}; falling back to encrypted connection storage: {error}"
                );
                database_info = original_database_info;
            }
        }

        let connection = DatabaseConnection::new(id, name, database_info);
        let mut info = connection.to_connection_info();

        if let Some(color_hue) = color {
            info.color = Some(color_hue.to_string());
        }

        self.storage.save_connection(&info)?;
        self.connections.insert(id, connection);

        Ok(info)
    }

    #[instrument(skip(self, database_info), fields(conn_id = %conn_id))]
    pub async fn update_connection(
        &self,
        conn_id: Uuid,
        name: String,
        database_info: DatabaseInfo,
        clear_password: bool,
        color: Option<i32>,
    ) -> Result<ConnectionInfo, Error> {
        let database_info = database_info.resolve_local_libsql();
        let mut saved = self
            .storage
            .get_connection_for_edit(&conn_id)?
            .ok_or(Error::ConnectionNotFound(conn_id))?;
        if clear_password && database_info.has_empty_endpoint() {
            return Err(Error::InvalidInput(
                "Enter the connection details before removing the saved password.".into(),
            ));
        }
        let runtime_differs = self.connections.get(&conn_id).is_some_and(|runtime| {
            runtime.to_connection_info().database_type != saved.database_type
        });
        let unchanged = saved.database_type == database_info && !runtime_differs;
        if !clear_password && (database_info.has_empty_endpoint() || unchanged) {
            let color = color.map(|value| value.to_string());
            self.storage
                .rename_connection(conn_id, &name, color.as_deref())?;
            if let Some(mut runtime) = self.connections.get_mut(&conn_id) {
                runtime.name = name.clone();
                runtime.updated_at = chrono::Utc::now().timestamp_millis();
                saved.connected = runtime.connected;
            }
            saved.name = name;
            saved.color = color.or(saved.color);
            return Ok(saved);
        }
        let original_database_info = database_info.clone();
        let (mut database_info, password) = credentials::extract_sensitive_data(database_info)?;
        self.connections
            .entry(conn_id)
            .or_insert_with(|| DatabaseConnection::from_connection_info(saved));
        let password_changed = password.is_some() || clear_password;
        if let Some(password) = password {
            if let Err(error) = credentials::store_sensitive_data(&conn_id, &password) {
                log::warn!(
                    "Could not store password in OS credential store for connection {conn_id}; falling back to encrypted connection storage: {error}"
                );
                database_info = original_database_info;
            }
        } else if clear_password {
            credentials::delete_password(&conn_id)?;
        }

        if let Some(mut connection_entry) = self.connections.get_mut(&conn_id) {
            let connection = connection_entry.value_mut();

            let config_changed = password_changed
                || match (&connection.database, &database_info) {
                    // Postgres-wire (vanilla + CockroachDB) and MySQL-wire
                    // (vanilla + MariaDB) collapse onto a single runtime variant;
                    // the incoming `DatabaseInfo` may still be either contract
                    // variant, so match both against the same `Database` arm.
                    (
                        Database::Postgres {
                            connection_string: old,
                            ssh_config: old_ssh,
                            ..
                        },
                        DatabaseInfo::Postgres {
                            connection_string: new,
                            ssh_config: new_ssh,
                        }
                        | DatabaseInfo::CockroachDB {
                            connection_string: new,
                            ssh_config: new_ssh,
                        },
                    ) => old != new || old_ssh != new_ssh,
                    (
                        Database::MySQL {
                            connection_string: old,
                            ssh_config: old_ssh,
                            ..
                        },
                        DatabaseInfo::MySQL {
                            connection_string: new,
                            ssh_config: new_ssh,
                        }
                        | DatabaseInfo::MariaDB {
                            connection_string: new,
                            ssh_config: new_ssh,
                        },
                    ) => old != new || old_ssh != new_ssh,
                    (
                        Database::SQLite { db_path: old, .. },
                        DatabaseInfo::SQLite { db_path: new },
                    ) => old != new,
                    (
                        Database::DuckDB {
                            db_path: old,
                            file_sources: old_sources,
                            ..
                        },
                        DatabaseInfo::DuckDB {
                            db_path: new,
                            file_sources: new_sources,
                        },
                    ) => old != new || old_sources != new_sources,
                    (
                        Database::LibSQL {
                            url: old_url,
                            auth_token: old_token,
                            ..
                        },
                        DatabaseInfo::LibSQL {
                            url: new_url,
                            auth_token: new_token,
                        },
                    ) => old_url != new_url || old_token != new_token,
                    (
                        Database::Mssql {
                            connection_string: old,
                            ssh_config: old_ssh,
                            ..
                        },
                        DatabaseInfo::Mssql {
                            connection_string: new,
                            ssh_config: new_ssh,
                        },
                    ) => old != new || old_ssh != new_ssh,
                    _ => true,
                };

            if config_changed {
                match &mut connection.database {
                    Database::Postgres { client, tunnel, .. } => {
                        *client = None;
                        *tunnel = None;
                    }
                    Database::MySQL { pool, tunnel, .. } => {
                        if let Some(old_pool) = pool.take() {
                            spawn_mysql_pool_disconnect((*old_pool).clone());
                        }
                        *tunnel = None;
                    }
                    Database::SQLite {
                        connection: conn, ..
                    } => *conn = None,
                    Database::DuckDB {
                        connection: conn, ..
                    } => *conn = None,
                    Database::LibSQL {
                        connection: conn, ..
                    } => *conn = None,
                    Database::D1 {
                        connection: conn, ..
                    } => *conn = None,
                    Database::Posthog {
                        connection: conn, ..
                    } => *conn = None,
                    Database::Mssql { client, tunnel, .. } => {
                        *client = None;
                        *tunnel = None;
                    }
                }
                connection.connected = false;
                connection.database = match database_info {
                    DatabaseInfo::Postgres {
                        connection_string,
                        ssh_config,
                    } => Database::Postgres {
                        use_simple_query: crate::database::types::detect_pgbouncer_flag(
                            &connection_string,
                        ),
                        connection_string,
                        ssh_config,
                        client: None,
                        tunnel: None,
                        dialect: crate::database::dialect::PgDialect::Postgres,
                    },
                    DatabaseInfo::CockroachDB {
                        connection_string,
                        ssh_config,
                    } => Database::Postgres {
                        use_simple_query: false,
                        connection_string,
                        ssh_config,
                        client: None,
                        tunnel: None,
                        dialect: crate::database::dialect::PgDialect::CockroachDb,
                    },
                    DatabaseInfo::MySQL {
                        connection_string,
                        ssh_config,
                    } => Database::MySQL {
                        connection_string,
                        ssh_config,
                        pool: None,
                        tunnel: None,
                        dialect: crate::database::dialect::MySqlDialect::MySql,
                    },
                    DatabaseInfo::MariaDB {
                        connection_string,
                        ssh_config,
                    } => Database::MySQL {
                        connection_string,
                        ssh_config,
                        pool: None,
                        tunnel: None,
                        dialect: crate::database::dialect::MySqlDialect::MariaDb,
                    },
                    DatabaseInfo::SQLite { db_path } => Database::SQLite {
                        db_path,
                        connection: None,
                    },
                    DatabaseInfo::DuckDB {
                        db_path,
                        file_sources,
                    } => Database::DuckDB {
                        db_path,
                        file_sources,
                        file_source_entries: Vec::new(),
                        connection: None,
                    },
                    DatabaseInfo::LibSQL { url, auth_token } => Database::LibSQL {
                        url,
                        auth_token,
                        connection: None,
                    },
                    DatabaseInfo::D1 { url } => Database::D1 {
                        url,
                        connection: None,
                    },
                    DatabaseInfo::Posthog { url } => Database::Posthog {
                        url,
                        connection: None,
                    },
                    DatabaseInfo::Mssql {
                        connection_string,
                        ssh_config,
                    } => Database::Mssql {
                        connection_string,
                        ssh_config,
                        client: None,
                        tunnel: None,
                    },
                };
            } else {
                match (&mut connection.database, database_info) {
                    (
                        Database::Postgres {
                            connection_string,
                            ssh_config,
                            ..
                        },
                        DatabaseInfo::Postgres {
                            connection_string: new_connection_string,
                            ssh_config: new_ssh_config,
                        }
                        | DatabaseInfo::CockroachDB {
                            connection_string: new_connection_string,
                            ssh_config: new_ssh_config,
                        },
                    ) => {
                        *connection_string = new_connection_string;
                        *ssh_config = new_ssh_config;
                    }
                    (
                        Database::MySQL {
                            connection_string,
                            ssh_config,
                            ..
                        },
                        DatabaseInfo::MySQL {
                            connection_string: new_connection_string,
                            ssh_config: new_ssh_config,
                        }
                        | DatabaseInfo::MariaDB {
                            connection_string: new_connection_string,
                            ssh_config: new_ssh_config,
                        },
                    ) => {
                        *connection_string = new_connection_string;
                        *ssh_config = new_ssh_config;
                    }
                    (
                        Database::SQLite { db_path, .. },
                        DatabaseInfo::SQLite {
                            db_path: new_db_path,
                        },
                    ) => {
                        *db_path = new_db_path;
                    }
                    (
                        Database::DuckDB {
                            db_path,
                            file_sources,
                            ..
                        },
                        DatabaseInfo::DuckDB {
                            db_path: new_db_path,
                            file_sources: new_file_sources,
                        },
                    ) => {
                        *db_path = new_db_path;
                        *file_sources = new_file_sources;
                    }
                    (
                        Database::LibSQL {
                            url, auth_token, ..
                        },
                        DatabaseInfo::LibSQL {
                            url: new_url,
                            auth_token: new_auth_token,
                        },
                    ) => {
                        *url = new_url;
                        *auth_token = new_auth_token;
                    }
                    (
                        Database::Mssql {
                            connection_string,
                            ssh_config,
                            ..
                        },
                        DatabaseInfo::Mssql {
                            connection_string: new_connection_string,
                            ssh_config: new_ssh_config,
                        },
                    ) => {
                        *connection_string = new_connection_string;
                        *ssh_config = new_ssh_config;
                    }
                    _ => {}
                }
            }

            connection.updated_at = chrono::Utc::now().timestamp_millis();
            connection.name = name;
        }

        let mut updated_info = self
            .connections
            .get(&conn_id)
            .map(|conn| conn.to_connection_info())
            .with_context(|| format!("Connection not found: {}", conn_id))?;

        if let Some(color_hue) = color {
            updated_info.color = Some(color_hue.to_string());
        }

        self.storage.update_connection(&updated_info)?;

        Ok(updated_info)
    }

    pub async fn update_connection_color(
        &self,
        connection_id: Uuid,
        color: Option<i32>,
    ) -> Result<(), Error> {
        self.storage.update_connection_color(connection_id, color)
    }

    /// Adds one saved connection to the runtime when startup skipped it because
    /// the keyring was locked. Decrypts only this row.
    fn load_saved(&self, connection_id: Uuid) -> Result<(), Error> {
        if !self.connections.contains_key(&connection_id) {
            if let Some(saved) = self.storage.get_connection(&connection_id)? {
                self.connections
                    .entry(connection_id)
                    .or_insert_with(|| DatabaseConnection::from_connection_info(saved));
            }
        }
        Ok(())
    }

    /// Opens the connection and stamps `last_connected_at` before returning.
    pub async fn connect_to_database(
        &self,
        monitor: &ConnectionMonitor,
        certificates: &Certificates,
        connection_id: Uuid,
    ) -> Result<DatabaseConnectResult, Error> {
        let outcome = self
            .open_connection(monitor, certificates, connection_id)
            .await?;
        if outcome.opened {
            record_last_connected(self.storage, connection_id);
        }
        Ok(outcome.result)
    }

    /// Opens the connection without writing to storage. The `last_connected_at`
    /// stamp is a synced SQLite commit, so a caller that has a reply to send
    /// writes it afterwards through [`record_last_connected`].
    #[instrument(skip(self, monitor, certificates), fields(connection_id = %connection_id))]
    pub async fn open_connection(
        &self,
        monitor: &ConnectionMonitor,
        certificates: &Certificates,
        connection_id: Uuid,
    ) -> Result<ConnectOutcome, Error> {
        self.load_saved(connection_id)?;

        // Check if already connected to avoid reconnection loops
        if let Some(connection_entry) = self.connections.get(&connection_id) {
            if connection_entry.connected {
                log::debug!("Already connected to database: {}", connection_id);
                let file_sources = match &connection_entry.database {
                    Database::DuckDB {
                        file_sources,
                        file_source_entries,
                        ..
                    } if !file_sources.is_empty() => Some(file_source_entries.clone()),
                    _ => None,
                };
                return Ok(ConnectOutcome {
                    result: DatabaseConnectResult {
                        connected: true,
                        file_sources,
                        error: None,
                    },
                    opened: false,
                });
            }
        }

        let result = self
            .open_handle(monitor, certificates, connection_id)
            .await?;
        Ok(ConnectOutcome {
            opened: result.connected,
            result,
        })
    }

    async fn open_handle(
        &self,
        monitor: &ConnectionMonitor,
        certificates: &Certificates,
        connection_id: Uuid,
    ) -> Result<DatabaseConnectResult, Error> {
        let mut connection_entry = self
            .connections
            .get_mut(&connection_id)
            .with_context(|| format!("Connection not found: {}", connection_id))?;

        let connection = connection_entry.value_mut();

        match &mut connection.database {
            Database::Postgres {
                connection_string,
                ssh_config,
                client,
                tunnel,
                dialect,
                ..
            } => {
                // If we have an SSH config, start the tunnel
                if let Some(ssh_conf) = ssh_config {
                    // Parse inner connection string to find the target host/port for the tunnel
                    if let Ok(url) = url::Url::parse(connection_string) {
                        let target_host = url.host_str().unwrap_or("localhost").to_string();
                        let target_port = url.port().unwrap_or(5432);

                        log::info!("Starting SSH tunnel to {}:{}", target_host, target_port);

                        // We need the password/key to be available.
                        // They might be in the ssh_conf struct or in credential store?
                        // SshConfig struct has private_key_path and password options.
                        // But credentials might be sensitive.

                        // Assuming SshConfig in DatabaseInfo has them fully populated?
                        // DatabaseInfo::Postgres { ssh_config: Option<SshConfig> }
                        // But user sensitive data is usually stripped in add_connection.
                        // We might need to retrieve SSH password from keychain if it was stored separately?
                        // For now, let's assume SshConfig holds path to key or password string if persisted.
                        // Ideally we store SSH password similarly to DB password.

                        let tun = crate::database::ssh_tunnel::SshTunnel::start(
                            &ssh_conf.host,
                            ssh_conf.port,
                            &ssh_conf.username,
                            ssh_conf.private_key_path.as_deref(),
                            ssh_conf.password.as_deref(),
                            ssh_conf.host_key_fingerprint.as_deref(),
                            target_host,
                            target_port,
                        )?;

                        *tunnel = Some(Arc::new(tun));
                    }
                }

                let (cleaned_string, disable_channel_binding, verify_tls) =
                    clean_postgres_connection_string(connection_string);

                let mut config: tokio_postgres::Config =
                    cleaned_string.parse().with_context(|| {
                        format!(
                            "Failed to parse connection string: {}",
                            crate::utils::redact_connection_string(&cleaned_string)
                        )
                    })?;
                if disable_channel_binding {
                    config.channel_binding(tokio_postgres::config::ChannelBinding::Disable);
                }
                if config.get_password().is_none() {
                    if let Some(pw) = credentials::get_password(&connection_id)? {
                        config.password(pw);
                    }
                }

                if let Some(tun) = tunnel {
                    // If tunneling, we must rewrite the config to point to localhost:local_port
                    let local_port = tun.local_port;
                    log::info!("Tunneling Postgres connection via 127.0.0.1:{}", local_port);

                    // We can't easily modify tokio_postgres::Config host/port after parsing?
                    // We can setting host/port.
                    config.host("127.0.0.1");
                    config.port(local_port);
                    // Disable TLS verification or ensure it matches "localhost"?
                    // Actually if we connect to localhost, certificates might mismatch if they expect the real domain.
                    // But usually via tunnel we disable SSL or accept invalid because we trust the tunnel.
                    // For now, let's assume standard behavior.
                }

                match connect(&config, certificates, verify_tls).await {
                    Ok((pg_client, conn_check)) => {
                        // Detect the real engine (Postgres vs CockroachDB) so
                        // capability gating (e.g. LISTEN/NOTIFY) is based on the
                        // server, not the user's variant choice. The per-engine
                        // `dialect` field is the source of truth; detection
                        // failures are non-fatal and leave the existing (vanilla)
                        // dialect in place.
                        let version = probe_version("Postgres", VERSION_PROBE_TIMEOUT, async {
                            let row = pg_client.query_one("SELECT version()", &[]).await?;
                            row.try_get::<usize, String>(0).map(Some)
                        })
                        .await;
                        let detected_pg =
                            version.map(|v| crate::database::dialect::detect_pg_dialect(&v));
                        if let Some(detected_pg) = detected_pg {
                            *dialect = detected_pg;
                        }
                        let detected = detected_pg.map(Into::into);

                        *client = Some(Arc::new(pg_client));
                        connection.connected = true;
                        connection.detected_dialect = detected;

                        monitor.add_connection(connection_id, conn_check).await;

                        Ok(connect_result(true))
                    }
                    Err(e) => {
                        log::error!("Failed to connect to Postgres: {}", e);
                        *tunnel = None; // Drop tunnel if DB connection fails
                        connection.connected = false;
                        Ok(connect_failed(&e))
                    }
                }
            }
            Database::MySQL {
                connection_string,
                ssh_config,
                pool,
                tunnel,
                dialect,
            } => {
                // If we have an SSH config, start the tunnel and rewrite the MySQL target to localhost.
                let mut mysql_url = url::Url::parse(connection_string).with_context(|| {
                    format!(
                        "Failed to parse MySQL connection string: {}",
                        crate::utils::redact_connection_string(connection_string)
                    )
                })?;

                if mysql_url.password().is_none() {
                    if let Some(pw) = credentials::get_password(&connection_id)? {
                        let _ = mysql_url.set_password(Some(&pw));
                    }
                }

                if let Some(ssh_conf) = ssh_config {
                    let target_host = mysql_url.host_str().unwrap_or("localhost").to_string();
                    let target_port = mysql_url.port().unwrap_or(3306);

                    log::info!("Starting SSH tunnel to {}:{}", target_host, target_port);
                    let tun = crate::database::ssh_tunnel::SshTunnel::start(
                        &ssh_conf.host,
                        ssh_conf.port,
                        &ssh_conf.username,
                        ssh_conf.private_key_path.as_deref(),
                        ssh_conf.password.as_deref(),
                        ssh_conf.host_key_fingerprint.as_deref(),
                        target_host,
                        target_port,
                    )?;
                    *tunnel = Some(Arc::new(tun));

                    if let Some(tun) = tunnel {
                        mysql_url.set_host(Some("127.0.0.1")).map_err(|_| {
                            Error::Any(anyhow::anyhow!("Failed to set MySQL host for tunnel"))
                        })?;
                        mysql_url.set_port(Some(tun.local_port)).map_err(|_| {
                            Error::Any(anyhow::anyhow!("Failed to set MySQL port for tunnel"))
                        })?;
                    }
                }

                let mysql_opts = mysql_opts_with_pool_constraints(&mysql_url, MYSQL_POOL_MAX)?;
                let mysql_pool = mysql_async::Pool::new(mysql_opts);

                let conn_attempt =
                    tokio::time::timeout(crate::http::CONNECT_TIMEOUT, mysql_pool.get_conn()).await;

                match conn_attempt {
                    Ok(Ok(mut conn)) => {
                        // No ping: `get_conn` completed the handshake, and the
                        // VERSION() probe below proves liveness — a ping would
                        // just add one more round trip to every connect.

                        // Detect the real engine (MySQL vs MariaDB). The
                        // per-engine `dialect` field is the source of truth.
                        // Non-fatal: on failure we keep the existing (vanilla)
                        // dialect.
                        let version = probe_version(
                            "MySQL",
                            VERSION_PROBE_TIMEOUT,
                            conn.query_first::<String, _>("SELECT VERSION()"),
                        )
                        .await;
                        let detected_mysql =
                            version.map(|v| crate::database::dialect::detect_mysql_dialect(&v));
                        if let Some(detected_mysql) = detected_mysql {
                            *dialect = detected_mysql;
                        }
                        let detected = detected_mysql.map(Into::into);
                        drop(conn);

                        *pool = Some(Arc::new(mysql_pool));
                        connection.connected = true;
                        connection.detected_dialect = detected;

                        Ok(connect_result(true))
                    }
                    Ok(Err(e)) => {
                        log::error!("Failed to connect to MySQL: {}", e);
                        spawn_mysql_pool_disconnect(mysql_pool);
                        *tunnel = None;
                        *pool = None;
                        connection.connected = false;
                        Ok(connect_failed(&e))
                    }
                    Err(_) => {
                        log::error!(
                            "MySQL connection timed out after {:?}",
                            crate::http::CONNECT_TIMEOUT
                        );
                        spawn_mysql_pool_disconnect(mysql_pool);
                        *tunnel = None;
                        *pool = None;
                        connection.connected = false;
                        Ok(connect_failed(format!(
                            "Connection timed out after {:?}",
                            crate::http::CONNECT_TIMEOUT
                        )))
                    }
                }
            }
            Database::SQLite {
                db_path,
                connection: sqlite_conn,
            } => match rusqlite::Connection::open(&db_path) {
                Ok(conn) => {
                    *sqlite_conn = Some(Arc::new(Mutex::new(conn)));
                    connection.connected = true;

                    log::info!("Successfully connected to SQLite database: {}", db_path);
                    Ok(connect_result(true))
                }
                Err(e) => {
                    log::error!("Failed to connect to SQLite database {}: {}", db_path, e);
                    connection.connected = false;
                    Ok(connect_failed(&e))
                }
            },
            Database::DuckDB {
                db_path,
                file_sources,
                file_source_entries,
                connection: duckdb_conn,
            } => {
                // File-source connections live entirely in memory; a real
                // `.duckdb` file connection opens the file directly. Either path
                // (in-process or helper) is selected inside `build_duckdb_backend`.
                let built =
                    crate::database::duckdb_backend::build_duckdb_backend(db_path, file_sources)
                        .await;

                match built {
                    Ok((conn_handle, registration)) => {
                        if !file_sources.is_empty() {
                            for entry in &registration {
                                match entry.status {
                                    DataFileSourceStatus::Missing => log::warn!(
                                        "DuckDB data file no longer exists: {}",
                                        entry.path
                                    ),
                                    DataFileSourceStatus::Failed => log::warn!(
                                        "Failed to register DuckDB data file {}: {}",
                                        entry.path,
                                        entry.error.as_deref().unwrap_or("unknown error")
                                    ),
                                    DataFileSourceStatus::Active => {}
                                }
                            }
                            if !file_source::has_active_sources(&registration) {
                                log::error!(
                                    "No DuckDB data files could be opened from {} source(s)",
                                    file_sources.len()
                                );
                                *file_source_entries = registration.clone();
                                connection.connected = false;
                                return Ok(duckdb_data_file_connect_result(false, registration));
                            }
                        }

                        *file_source_entries = registration.clone();
                        *duckdb_conn = Some(conn_handle);
                        connection.connected = true;

                        log::info!("Successfully connected to DuckDB database: {}", db_path);
                        if file_sources.is_empty() {
                            Ok(connect_result(true))
                        } else {
                            Ok(duckdb_data_file_connect_result(true, registration))
                        }
                    }
                    Err(e) => {
                        log::error!("Failed to connect to DuckDB database {}: {}", db_path, e);
                        connection.connected = false;
                        if file_sources.is_empty() {
                            Ok(connect_failed(&e))
                        } else {
                            // The engine never opened, so no source has a status of
                            // its own; report the open error against each one rather
                            // than an empty panel next to a bare "connection failed".
                            let entries = file_source::failed_entries(file_sources, &e.to_string());
                            *file_source_entries = entries.clone();
                            Ok(duckdb_data_file_connect_result(false, entries))
                        }
                    }
                }
            }
            Database::LibSQL {
                url,
                auth_token,
                connection: libsql_conn,
            } => {
                let url_str = url.clone();
                let token = auth_token.clone().unwrap_or_default();
                let result = libsql::Builder::new_remote(url.clone(), token)
                    .build()
                    .await;

                match result {
                    Ok(db) => match db.connect() {
                        Ok(conn) => {
                            if let Err(e) = probe_libsql(&conn).await {
                                log::error!("Failed to reach LibSQL database {}: {}", url_str, e);
                                connection.connected = false;
                                return Ok(connect_failed(e));
                            }
                            *libsql_conn = Some(Arc::new(LibSqlConnection::new(conn)));
                            connection.connected = true;

                            log::info!("Successfully connected to LibSQL database: {}", url_str);
                            Ok(connect_result(true))
                        }
                        Err(e) => {
                            log::error!("Failed to connect to LibSQL database {}: {}", url_str, e);
                            connection.connected = false;
                            Ok(connect_failed(&e))
                        }
                    },
                    Err(e) => {
                        log::error!("Failed to build LibSQL database {}: {}", url_str, e);
                        connection.connected = false;
                        Ok(connect_failed(&e))
                    }
                }
            }
            Database::D1 {
                url,
                connection: d1_conn,
            } => {
                // D1 has no wire protocol: "connecting" means loading the
                // encrypted Cloudflare token, building the HTTP handle, and
                // probing it with a trivial query so a bad/expired token fails
                // here rather than on first use.
                let url_str = url.clone();
                let token = match crate::integrations::cloudflare::connect_token(&self.storage) {
                    Ok(token) => token,
                    Err(e) => {
                        log::error!("Cloudflare D1 connect failed for {}: {}", url_str, e);
                        connection.connected = false;
                        return Ok(connect_failed(&e));
                    }
                };

                let http = match crate::database::d1::D1Http::from_url(url, &token) {
                    Ok(http) => http,
                    Err(e) => {
                        log::error!("Malformed D1 URL {}: {}", url_str, e);
                        connection.connected = false;
                        return Ok(connect_failed(&e));
                    }
                };

                match http.query("SELECT 1", Vec::new()).await {
                    Ok(_) => {
                        *d1_conn = Some(Arc::new(http));
                        connection.connected = true;

                        log::info!("Successfully connected to Cloudflare D1: {}", url_str);
                        Ok(connect_result(true))
                    }
                    Err(e) => {
                        log::error!("Failed to reach Cloudflare D1 {}: {}", url_str, e);
                        connection.connected = false;
                        Ok(connect_failed(&e))
                    }
                }
            }
            Database::Posthog {
                url,
                connection: posthog_conn,
            } => {
                // PostHog has no wire protocol: "connecting" means loading the
                // encrypted personal API key, building the HTTP handle, and
                // probing it with a trivial HogQL query so a bad/expired key
                // fails here rather than on first use.
                let url_str = url.clone();
                let api_key = match crate::integrations::posthog::connect_token(&self.storage) {
                    Ok(api_key) => api_key,
                    Err(e) => {
                        log::error!("PostHog connect failed for {}: {}", url_str, e);
                        connection.connected = false;
                        return Ok(connect_failed(&e));
                    }
                };

                let http = match crate::database::posthog::PosthogHttp::from_url(url, &api_key) {
                    Ok(http) => http,
                    Err(e) => {
                        log::error!("Malformed PostHog URL {}: {}", url_str, e);
                        connection.connected = false;
                        return Ok(connect_failed(&e));
                    }
                };

                match http.query("SELECT 1").await {
                    Ok(_) => {
                        *posthog_conn = Some(Arc::new(http));
                        connection.connected = true;

                        log::info!("Successfully connected to PostHog: {}", url_str);
                        Ok(connect_result(true))
                    }
                    Err(e) => {
                        log::error!("Failed to reach PostHog {}: {}", url_str, e);
                        connection.connected = false;
                        Ok(connect_failed(&e))
                    }
                }
            }
            Database::Mssql {
                connection_string,
                ssh_config,
                client,
                tunnel,
            } => {
                let mut params = mssql_connect::parse_connection_string(connection_string)?;
                if params.password.is_none() {
                    params.password = credentials::get_password(&connection_id)?;
                }
                if let Some(ssh_conf) = ssh_config {
                    let tun = mssql_connect::start_tunnel(&mut params, ssh_conf)?;
                    *tunnel = Some(Arc::new(tun));
                }

                match mssql_connect::connect(&params).await {
                    Ok((mssql_client, version)) => {
                        log::info!(
                            "Connected to SQL Server: {}",
                            version.lines().next().unwrap_or_default()
                        );
                        *client = Some(Arc::new(tokio::sync::Mutex::new(mssql_client)));
                        connection.connected = true;
                        Ok(connect_result(true))
                    }
                    Err(e) => {
                        log::error!("Failed to connect to SQL Server: {}", e);
                        *tunnel = None;
                        *client = None;
                        connection.connected = false;
                        Ok(connect_failed(&e))
                    }
                }
            }
        }
    }

    pub fn get_data_file_source_status(
        &self,
        connection_id: Uuid,
    ) -> Result<Vec<DataFileSourceEntry>, Error> {
        let connection_entry = self
            .connections
            .get(&connection_id)
            .with_context(|| format!("Connection not found: {}", connection_id))?;

        match &connection_entry.database {
            Database::DuckDB {
                file_sources,
                file_source_entries,
                ..
            } if !file_sources.is_empty() => Ok(file_source_entries.clone()),
            _ => Ok(Vec::new()),
        }
    }

    pub async fn retry_data_file_registration(
        &self,
        monitor: &ConnectionMonitor,
        certificates: &Certificates,
        connection_id: Uuid,
    ) -> Result<DatabaseConnectResult, Error> {
        // Extract the handle + sources without holding the DashMap ref across
        // the await on the (possibly out-of-process) backend.
        let (duckdb_conn, file_sources_snapshot) = {
            let mut connection_entry = self
                .connections
                .get_mut(&connection_id)
                .with_context(|| format!("Connection not found: {}", connection_id))?;

            match &mut connection_entry.value_mut().database {
                Database::DuckDB {
                    file_sources,
                    connection: Some(duckdb_conn),
                    ..
                } if !file_sources.is_empty() => (duckdb_conn.clone(), file_sources.clone()),
                Database::DuckDB { file_sources, .. } if !file_sources.is_empty() => {
                    drop(connection_entry);
                    return self
                        .connect_to_database(monitor, certificates, connection_id)
                        .await;
                }
                _ => {
                    return Err(Error::Any(anyhow::anyhow!(
                        "Connection is not a DuckDB data-file session"
                    )))
                }
            }
        };

        let registration = duckdb_conn.register_sources(file_sources_snapshot).await?;
        let connected = file_source::has_active_sources(&registration);

        {
            let mut connection_entry = self
                .connections
                .get_mut(&connection_id)
                .with_context(|| format!("Connection not found: {}", connection_id))?;
            let connection = connection_entry.value_mut();
            if let Database::DuckDB {
                file_source_entries,
                ..
            } = &mut connection.database
            {
                *file_source_entries = registration.clone();
            }
            connection.connected = connected;
        }

        Ok(duckdb_data_file_connect_result(connected, registration))
    }

    pub async fn save_data_file_session_as_duckdb(
        &self,
        connection_id: Uuid,
        destination_path: String,
        overwrite: bool,
    ) -> Result<SaveDataFileSessionResult, Error> {
        // Extract the handle and a snapshot of the entries, then drop the
        // DashMap ref before awaiting the (possibly out-of-process) backend.
        let (duckdb_conn, file_source_entries) = {
            let connection_entry = self
                .connections
                .get(&connection_id)
                .with_context(|| format!("Connection not found: {}", connection_id))?;

            match &connection_entry.database {
                Database::DuckDB {
                    file_sources,
                    file_source_entries,
                    connection: Some(duckdb_conn),
                    ..
                } if !file_sources.is_empty() => (duckdb_conn.clone(), file_source_entries.clone()),
                Database::DuckDB { file_sources, .. } if !file_sources.is_empty() => {
                    return Err(Error::InvalidInput(
                        "Connect the data-file session before saving".to_string(),
                    ));
                }
                _ => {
                    return Err(Error::InvalidInput(
                        "Connection is not a DuckDB data-file session".to_string(),
                    ));
                }
            }
        };

        if !file_source::has_active_sources(&file_source_entries) {
            return Err(Error::InvalidInput(
                "No active data files to save".to_string(),
            ));
        }

        save_session::validate_destination_path(&destination_path).map_err(Error::InvalidInput)?;

        let result = duckdb_conn
            .materialize_data_file_session(file_source_entries, destination_path, overwrite)
            .await?;

        log::info!(
            "Saved {} table(s) from data-file session {} to {}",
            result.tables.len(),
            connection_id,
            result.path
        );

        Ok(result)
    }

    pub async fn import_files_into_duckdb(
        &self,
        connection_id: Uuid,
        file_paths: Vec<String>,
    ) -> Result<ImportFilesIntoDuckDbResult, Error> {
        if file_paths.is_empty() {
            return Err(Error::InvalidInput(
                "At least one file path is required".to_string(),
            ));
        }

        // Extract the handle, then drop the DashMap ref before awaiting.
        let duckdb_conn = {
            let connection_entry = self
                .connections
                .get(&connection_id)
                .with_context(|| format!("Connection not found: {}", connection_id))?;

            if !connection_entry.connected {
                return Err(Error::InvalidInput(
                    "Connect the DuckDB database before importing files".to_string(),
                ));
            }

            match &connection_entry.database {
                Database::DuckDB {
                    file_sources,
                    connection: Some(duckdb_conn),
                    ..
                } if file_sources.is_empty() => duckdb_conn.clone(),
                Database::DuckDB { file_sources, .. } if !file_sources.is_empty() => {
                    return Err(Error::InvalidInput(
                        "Import files is only available for native DuckDB database connections"
                            .to_string(),
                    ));
                }
                Database::DuckDB { .. } => {
                    return Err(Error::InvalidInput(
                        "Connect the DuckDB database before importing files".to_string(),
                    ));
                }
                _ => {
                    return Err(Error::InvalidInput(
                        "Import files is only available for DuckDB database connections"
                            .to_string(),
                    ));
                }
            }
        };

        let result = duckdb_conn.import_files(file_paths).await?;

        log::info!(
            "Imported {} table(s) into DuckDB connection {}",
            result.tables.len(),
            connection_id
        );

        Ok(result)
    }

    #[instrument(skip(self, monitor), fields(connection_id = %connection_id))]
    pub async fn disconnect_from_database(
        &self,
        monitor: &ConnectionMonitor,
        connection_id: Uuid,
    ) -> Result<(), Error> {
        monitor.remove_connection(connection_id).await;

        let mut connection_entry = self
            .connections
            .get_mut(&connection_id)
            .with_context(|| format!("Connection not found: {}", connection_id))?;
        let connection = connection_entry.value_mut();

        match &mut connection.database {
            Database::Postgres { client, tunnel, .. } => {
                *client = None;
                *tunnel = None;
            }
            Database::MySQL { pool, tunnel, .. } => {
                if let Some(old_pool) = pool.take() {
                    spawn_mysql_pool_disconnect((*old_pool).clone());
                }
                *tunnel = None;
            }
            Database::SQLite {
                connection: sqlite_conn,
                ..
            } => *sqlite_conn = None,
            Database::DuckDB {
                connection: duckdb_conn,
                ..
            } => *duckdb_conn = None,
            Database::LibSQL {
                connection: libsql_conn,
                ..
            } => *libsql_conn = None,
            Database::D1 {
                connection: d1_conn,
                ..
            } => *d1_conn = None,
            Database::Posthog {
                connection: posthog_conn,
                ..
            } => *posthog_conn = None,
            Database::Mssql { client, tunnel, .. } => {
                *client = None;
                *tunnel = None;
            }
        }
        connection.connected = false;
        Ok(())
    }

    pub async fn get_connections(&self) -> Result<Vec<ConnectionInfo>, Error> {
        let mut stored_connections = self.storage.get_connections()?;

        for connection in &mut stored_connections {
            if let Some(runtime_connection) = self.connections.get(&connection.id) {
                connection.connected = runtime_connection.connected;
            } else {
                connection.connected = false;
            }
        }

        Ok(stored_connections)
    }

    pub async fn remove_connection(
        &self,
        monitor: &ConnectionMonitor,
        connection_id: Uuid,
    ) -> Result<(), Error> {
        monitor.remove_connection(connection_id).await;

        if let Err(e) = credentials::delete_password(&connection_id) {
            log::debug!(
                "Could not delete password from keyring (may not exist): {}",
                e
            );
        }

        self.storage.remove_connection(&connection_id)?;
        if let Some((_, mut removed)) = self.connections.remove(&connection_id) {
            if let Database::MySQL { pool, .. } = &mut removed.database {
                if let Some(old_pool) = pool.take() {
                    spawn_mysql_pool_disconnect((*old_pool).clone());
                }
            }
        }

        Ok(())
    }

    pub async fn initialize_connections(&self) -> Result<(), Error> {
        let stored_connections = self.storage.readable_connections()?;

        for stored_connection in stored_connections {
            let connection = DatabaseConnection::from_connection_info(stored_connection);
            self.connections.insert(connection.id, connection);
        }

        log::info!(
            "Initialized {} connections from storage",
            self.connections.len()
        );
        Ok(())
    }

    pub async fn get_recent_connections(
        &self,
        limit: Option<u32>,
    ) -> Result<Vec<ConnectionInfo>, Error> {
        let connections = self.storage.get_connections()?;

        let mut sorted: Vec<_> = connections
            .into_iter()
            .filter(|c| c.last_connected_at.is_some())
            .collect();

        sorted.sort_by(|a, b| b.last_connected_at.cmp(&a.last_connected_at));

        if let Some(limit) = limit {
            sorted.truncate(limit as usize);
        }

        Ok(sorted)
    }

    pub async fn set_connection_pin(
        &self,
        connection_id: Uuid,
        pin: Option<String>,
    ) -> Result<(), Error> {
        self.load_saved(connection_id)?;
        let mut connection_entry = self
            .connections
            .get_mut(&connection_id)
            .with_context(|| format!("Connection not found: {}", connection_id))?;
        let connection = connection_entry.value_mut();

        if let Some(p) = pin {
            // Hash the PIN
            let hashed = bcrypt::hash(p, bcrypt::DEFAULT_COST)
                .map_err(|e| Error::Any(anyhow::anyhow!("Failed to hash PIN: {}", e)))?;
            connection.pin_hash = Some(hashed);
        } else {
            connection.pin_hash = None;
        }

        // Persist update
        connection.updated_at = chrono::Utc::now().timestamp_millis();
        self.storage
            .update_connection_pin(connection_id, connection.pin_hash.as_deref())?;

        Ok(())
    }

    pub async fn verify_pin_and_get_credentials(
        &self,
        connection_id: Uuid,
        pin: String,
    ) -> Result<Option<String>, Error> {
        self.load_saved(connection_id)?;
        let connection_entry = self
            .connections
            .get(&connection_id)
            .with_context(|| format!("Connection not found: {}", connection_id))?;
        let connection = connection_entry.value();

        if let Some(hash) = &connection.pin_hash {
            let valid = bcrypt::verify(&pin, hash)
                .map_err(|e| Error::Any(anyhow::anyhow!("Failed to verify PIN: {}", e)))?;

            if !valid {
                return Err(Error::PermissionDenied(
                    "Invalid connection PIN".to_string(),
                ));
            }

            // PIN matches, retrieve password
            credentials::get_password(&connection_id).map_err(Into::into)
        } else {
            Err(Error::PermissionDenied(
                "Set a connection PIN before revealing credentials".to_string(),
            ))
        }
    }
}

// Static method that doesn't need state
impl ConnectionService<'_> {
    #[instrument(skip(database_info, certificates))]
    pub async fn test_connection(
        database_info: DatabaseInfo,
        connection_id: Option<Uuid>,
        certificates: &Certificates,
    ) -> Result<bool, Error> {
        if connection_id.is_some() && database_info.has_empty_endpoint() {
            return Err(Error::ConnectionFailed(
                crate::storage::UNREADABLE_CONNECTION.into(),
            ));
        }
        match database_info.resolve_local_libsql() {
            DatabaseInfo::CockroachDB {
                connection_string,
                ssh_config,
            }
            | DatabaseInfo::Postgres {
                connection_string,
                ssh_config,
            } => {
                let temp_tunnel = if let Some(conf) = ssh_config {
                    if let Ok(url) = url::Url::parse(&connection_string) {
                        let target_host = url.host_str().unwrap_or("localhost").to_string();
                        let target_port = url.port().unwrap_or(5432);

                        log::info!("Testing SSH tunnel to {}:{}", target_host, target_port);

                        match crate::database::ssh_tunnel::SshTunnel::start(
                            &conf.host,
                            conf.port,
                            &conf.username,
                            conf.private_key_path.as_deref(),
                            conf.password.as_deref(),
                            conf.host_key_fingerprint.as_deref(),
                            target_host,
                            target_port,
                        ) {
                            Ok(tun) => Some(Arc::new(tun)),
                            Err(e) => {
                                log::error!("SSH tunnel test failed: {}", e);
                                return Err(Error::Any(anyhow::anyhow!(
                                    "SSH tunnel failed: {}",
                                    e
                                )));
                            }
                        }
                    } else {
                        None
                    }
                } else {
                    None
                };

                let (cleaned_string, disable_channel_binding, verify_tls) =
                    clean_postgres_connection_string(&connection_string);

                let mut config: tokio_postgres::Config =
                    cleaned_string.parse().with_context(|| {
                        format!(
                            "Failed to parse connection string: {}",
                            crate::utils::redact_connection_string(&cleaned_string)
                        )
                    })?;
                if disable_channel_binding {
                    config.channel_binding(tokio_postgres::config::ChannelBinding::Disable);
                }

                if config.get_password().is_none() {
                    if let Some(ref id) = connection_id {
                        if let Some(pw) = credentials::get_password(id)? {
                            config.password(pw);
                        }
                    }
                }

                if let Some(ref tun) = temp_tunnel {
                    let local_port = tun.local_port;
                    log::info!("Tunneling test connection via 127.0.0.1:{}", local_port);
                    config.host("127.0.0.1");
                    config.port(local_port);
                }

                log::info!("Testing Postgres connection: {config:?}");
                match connect(&config, certificates, verify_tls).await {
                    Ok(_) => {
                        drop(temp_tunnel);
                        Ok(true)
                    }
                    Err(e) => {
                        log::error!("Postgres connection test failed: {}", e);
                        drop(temp_tunnel);
                        Err(Error::from(e))
                    }
                }
            }
            DatabaseInfo::SQLite { db_path } => match rusqlite::Connection::open(db_path) {
                Ok(_) => Ok(true),
                Err(e) => {
                    log::error!("SQLite connection test failed: {}", e);
                    Err(Error::from(e))
                }
            },
            DatabaseInfo::DuckDB {
                db_path,
                file_sources,
            } => {
                let (_conn, entries) =
                    crate::database::duckdb_backend::build_duckdb_backend(&db_path, &file_sources)
                        .await?;
                if file_sources.is_empty() {
                    Ok(true)
                } else {
                    if !file_source::has_active_sources(&entries) {
                        let detail = entries
                            .iter()
                            .find(|entry| entry.status != DataFileSourceStatus::Active)
                            .map(|entry| match entry.status {
                                DataFileSourceStatus::Missing => {
                                    format!("file not found: {}", entry.path)
                                }
                                DataFileSourceStatus::Failed => format!(
                                    "{}: {}",
                                    entry.path,
                                    entry.error.as_deref().unwrap_or("registration failed")
                                ),
                                DataFileSourceStatus::Active => String::new(),
                            })
                            .unwrap_or_else(|| "no data files provided".to_string());
                        Err(Error::Any(anyhow::anyhow!(
                            "Could not open data file source: {}",
                            detail
                        )))
                    } else {
                        Ok(true)
                    }
                }
            }
            DatabaseInfo::LibSQL { url, auth_token } => {
                log::info!("Testing LibSQL connection: {}", url);

                let result = libsql::Builder::new_remote(url, auth_token.unwrap_or_default())
                    .build()
                    .await;

                match result {
                    Ok(db) => match db.connect() {
                        Ok(conn) => match probe_libsql(&conn).await {
                            Ok(()) => Ok(true),
                            Err(e) => {
                                log::error!("LibSQL connection test failed: {}", e);
                                Err(Error::Any(anyhow::anyhow!(
                                    "LibSQL connection failed: {}",
                                    e
                                )))
                            }
                        },
                        Err(e) => {
                            log::error!("LibSQL connection test failed: {}", e);
                            Err(Error::Any(anyhow::anyhow!(
                                "LibSQL connection failed: {}",
                                e
                            )))
                        }
                    },
                    Err(e) => {
                        log::error!("LibSQL build failed: {}", e);
                        Err(Error::Any(anyhow::anyhow!("LibSQL build failed: {}", e)))
                    }
                }
            }
            DatabaseInfo::MariaDB {
                connection_string,
                ssh_config,
            }
            | DatabaseInfo::MySQL {
                connection_string,
                ssh_config,
            } => {
                let mut mysql_url = url::Url::parse(&connection_string).with_context(|| {
                    format!(
                        "Failed to parse MySQL connection string: {}",
                        crate::utils::redact_connection_string(&connection_string)
                    )
                })?;

                let temp_tunnel = if let Some(conf) = ssh_config {
                    if let Some(target_host) = mysql_url.host_str() {
                        let target_port = mysql_url.port().unwrap_or(3306);
                        log::info!("Testing SSH tunnel to {}:{}", target_host, target_port);

                        match crate::database::ssh_tunnel::SshTunnel::start(
                            &conf.host,
                            conf.port,
                            &conf.username,
                            conf.private_key_path.as_deref(),
                            conf.password.as_deref(),
                            conf.host_key_fingerprint.as_deref(),
                            target_host.to_string(),
                            target_port,
                        ) {
                            Ok(tun) => Some(Arc::new(tun)),
                            Err(e) => {
                                log::error!("SSH tunnel test failed: {}", e);
                                return Err(Error::Any(anyhow::anyhow!(
                                    "SSH tunnel failed: {}",
                                    e
                                )));
                            }
                        }
                    } else {
                        None
                    }
                } else {
                    None
                };

                if let Some(ref tun) = temp_tunnel {
                    mysql_url.set_host(Some("127.0.0.1")).map_err(|_| {
                        Error::Any(anyhow::anyhow!("Failed to set MySQL host for tunnel"))
                    })?;
                    mysql_url.set_port(Some(tun.local_port)).map_err(|_| {
                        Error::Any(anyhow::anyhow!("Failed to set MySQL port for tunnel"))
                    })?;
                }

                // A test issues a single query; one pooled connection is enough.
                let mysql_opts = mysql_opts_with_pool_constraints(&mysql_url, 1)?;
                let pool = mysql_async::Pool::new(mysql_opts);

                let conn_attempt =
                    tokio::time::timeout(crate::http::CONNECT_TIMEOUT, pool.get_conn()).await;
                let result = match conn_attempt {
                    Ok(Ok(mut conn)) => match conn.ping().await {
                        Ok(()) => Ok(true),
                        Err(e) => Err(Error::Any(anyhow::anyhow!("MySQL ping failed: {}", e))),
                    },
                    Ok(Err(e)) => Err(Error::Any(anyhow::anyhow!("MySQL connect failed: {}", e))),
                    Err(_) => Err(Error::Any(anyhow::anyhow!(
                        "MySQL connect timed out after {:?}",
                        crate::http::CONNECT_TIMEOUT
                    ))),
                };

                if let Err(e) = pool.disconnect().await {
                    log::warn!("MySQL pool disconnect failed: {e}");
                }

                result
            }
            DatabaseInfo::D1 { url } => {
                log::info!("Testing Cloudflare D1 connection: {}", url);
                // The API token lives in the encrypted Cloudflare setting, not on
                // the connection, and was already validated when it was saved
                // (and again the first time the database list was fetched). This
                // static test path has no storage handle, so it validates the
                // `d1://account/database` URL shape; the live query probe runs in
                // `connect_to_database`.
                crate::database::d1::parse_d1_url(&url)?;
                Ok(true)
            }
            DatabaseInfo::Posthog { url } => {
                log::info!("Testing PostHog connection: {}", url);
                // The API key lives in the encrypted PostHog setting, not on the
                // connection, and was already validated when it was saved. This
                // static test path has no storage handle, so it validates the
                // `posthog://region/project` URL shape; the live query probe runs
                // in `connect_to_database`.
                crate::database::posthog::parse_posthog_url(&url)?;
                Ok(true)
            }
            DatabaseInfo::Mssql {
                connection_string,
                ssh_config,
            } => {
                let mut params = mssql_connect::parse_connection_string(&connection_string)?;
                if params.password.is_none() {
                    if let Some(ref id) = connection_id {
                        params.password = credentials::get_password(id)?;
                    }
                }
                let temp_tunnel = match ssh_config {
                    Some(conf) => Some(mssql_connect::start_tunnel(&mut params, &conf)?),
                    None => None,
                };

                log::info!(
                    "Testing SQL Server connection to {}:{}",
                    params.host,
                    params.port
                );
                let (client, _version) = mssql_connect::connect(&params).await?;
                drop(client);
                drop(temp_tunnel);
                Ok(true)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::database::{
        postgres::connection_string::clean_postgres_connection_string, types::detect_pgbouncer_flag,
    };

    use super::{
        mysql_opts_with_pool_constraints, normalize_mysql_ssl_params, probe_version,
        MYSQL_POOL_IDLE_TTL, MYSQL_POOL_MAX,
    };

    #[tokio::test]
    async fn a_version_probe_without_an_answer_gives_up() {
        let timeout = std::time::Duration::from_millis(10);
        let silent = std::future::pending::<Result<Option<String>, String>>();
        assert_eq!(probe_version("Postgres", timeout, silent).await, None);

        let refused = async { Err::<Option<String>, _>("permission denied") };
        assert_eq!(probe_version("Postgres", timeout, refused).await, None);

        let answered = async { Ok::<_, String>(Some("CockroachDB v25".to_string())) };
        assert_eq!(
            probe_version("Postgres", timeout, answered).await,
            Some("CockroachDB v25".to_string())
        );
    }

    /// A zero idle TTL makes mysql_async close a connection as soon as it is
    /// returned to a pool whose minimum is zero, which turned every table open
    /// into a fresh connect.
    #[test]
    fn mysql_pool_keeps_returned_connections_for_reuse() {
        let url = url::Url::parse("mysql://root:rootpass@127.0.0.1:3307/dora").unwrap();

        let opts = mysql_opts_with_pool_constraints(&url, MYSQL_POOL_MAX).unwrap();

        let pool_opts = opts.pool_opts();
        assert_eq!(pool_opts.constraints().min(), 0);
        assert_eq!(pool_opts.constraints().max(), MYSQL_POOL_MAX);
        assert_eq!(pool_opts.inactive_connection_ttl(), MYSQL_POOL_IDLE_TTL);
        assert!(!MYSQL_POOL_IDLE_TTL.is_zero());
    }

    fn normalized(raw: &str) -> String {
        normalize_mysql_ssl_params(&url::Url::parse(raw).unwrap()).to_string()
    }

    #[test]
    fn mysql_ssl_spellings_become_require_ssl() {
        for raw in [
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?sslmode=require",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?sslaccept=strict",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?ssl-mode=REQUIRED",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?ssl={\"rejectUnauthorized\":true}",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?ssl_mode=REQUIRED",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?ssl-mode=VERIFY_IDENTITY",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?SSLMODE=require",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?ssl=true",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?sslaccept=accept_invalid_certs",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?useSSL=true",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?requireSSL=true",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?tls=true",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?verifyServerCertificate=true",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?useSSL=true&verifyServerCertificate=false",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?require_ssl=true",
            "mysql://u:p@aws.connect.psdb.cloud:3306/db?require_ssl=1",
        ] {
            assert_eq!(
                normalized(raw),
                "mysql://u:p@aws.connect.psdb.cloud:3306/db?require_ssl=true",
                "{raw}"
            );
            let url = normalize_mysql_ssl_params(&url::Url::parse(raw).unwrap());
            assert!(mysql_async::Opts::from_url(url.as_str()).is_ok(), "{raw}");
        }
    }

    #[test]
    fn mysql_ssl_disabled_is_dropped_and_other_params_kept() {
        assert_eq!(
            normalized("mysql://u:p@localhost:3306/db?sslmode=disable&pool_min=1"),
            "mysql://u:p@localhost:3306/db?pool_min=1"
        );
        for query in [
            "ssl-mode=DISABLED",
            "ssl=false",
            "ssl=0",
            "ssl=no",
            "tls=off",
            "useSSL=false",
            "require_ssl=false",
            "charset=utf8mb4",
        ] {
            assert_eq!(
                normalized(&format!("mysql://u:p@localhost:3306/db?{query}")),
                "mysql://u:p@localhost:3306/db",
                "{query}"
            );
        }
        assert_eq!(
            normalized("mysql://u:p@localhost:3306/db"),
            "mysql://u:p@localhost:3306/db"
        );
    }

    #[test]
    fn mysql_foreign_options_are_skipped_but_tls_options_kept() {
        assert_eq!(
            normalized("mysql://u:p@localhost:3306/db?charset=utf8mb4&useSSL=true&verify_ca=true"),
            "mysql://u:p@localhost:3306/db?verify_ca=true&require_ssl=true"
        );
    }

    #[test]
    fn mysql_security_options_the_driver_cannot_honour_fail_loudly() {
        for query in [
            "ssl-ca=ca.pem",
            "sslcert=client.pem",
            "enabledTLSProtocols=TLSv1.3",
            "encrypt=true",
            "trustCertificateKeyStoreUrl=file:ca.jks",
        ] {
            let url = url::Url::parse(&format!("mysql://u:p@localhost:3306/db?{query}")).unwrap();
            assert!(
                mysql_opts_with_pool_constraints(&url, MYSQL_POOL_MAX).is_err(),
                "{query}"
            );
        }
    }

    #[test]
    fn pooler_host_enables_simple_query_mode_without_provider_specific_flag() {
        let url =
            "postgresql://postgres.project:pw@aws-0-eu-central-1.pooler.supabase.com:6543/postgres";

        assert!(detect_pgbouncer_flag(url));

        let (cleaned, disable_channel_binding, verify_tls) = clean_postgres_connection_string(url);
        assert!(disable_channel_binding);
        assert!(!verify_tls);
        assert!(cleaned.contains("sslmode=require"));
    }

    #[test]
    fn explicit_pooler_hints_are_removed_before_tokio_postgres_parsing() {
        let url = "postgresql://user:pw@example.com/db?sslmode=require&prepared_statements=false&statement_cache_size=0";

        assert!(detect_pgbouncer_flag(url));

        let (cleaned, disable_channel_binding, verify_tls) = clean_postgres_connection_string(url);
        assert!(!disable_channel_binding);
        assert!(!verify_tls);
        assert_eq!(
            cleaned,
            "postgresql://user:pw@example.com/db?sslmode=require"
        );
    }

    #[test]
    fn generic_pooler_ports_enable_pooler_mode() {
        assert!(detect_pgbouncer_flag(
            "postgresql://user:pw@example.com:6432/db"
        ));
        assert!(detect_pgbouncer_flag(
            "postgresql://user:pw@example.com:6543/db"
        ));
    }

    #[test]
    fn verify_full_sslmode_uses_tls_verification_without_passing_unknown_mode_through() {
        let url = "postgresql://user:pw@example.com/db?sslmode=verify-full";

        let (cleaned, disable_channel_binding, verify_tls) = clean_postgres_connection_string(url);
        assert!(!disable_channel_binding);
        assert!(verify_tls);
        assert_eq!(
            cleaned,
            "postgresql://user:pw@example.com/db?sslmode=require"
        );
    }
}
