use percent_encoding::percent_decode_str;
use tiberius::{AuthMethod, Config, EncryptionLevel};
use tokio::net::TcpStream;
use tokio_util::compat::TokioAsyncWriteCompatExt;

use super::{mssql_error, MssqlClient};
use crate::database::{ssh_tunnel::SshTunnel, types::SshConfig};
use crate::Error;

pub const DEFAULT_PORT: u16 = 1433;

const SESSION_SETUP: &str = "SET QUOTED_IDENTIFIER ON; SET ANSI_NULLS ON; SET ANSI_PADDING ON; \
     SET ANSI_WARNINGS ON; SET CONCAT_NULL_YIELDS_NULL ON; SET ARITHABORT ON;";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MssqlParams {
    pub host: String,
    pub port: u16,
    pub database: Option<String>,
    pub user: String,
    pub password: Option<String>,
    pub encrypt: bool,
    pub trust_server_certificate: bool,
    pub tunnel_addr: Option<String>,
}

fn decode(value: &str) -> String {
    percent_decode_str(value).decode_utf8_lossy().into_owned()
}

fn is_truthy(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "true" | "yes" | "1" | "on" | "strict" | "mandatory" | "require" | "required"
    )
}

fn is_falsy(value: &str) -> bool {
    matches!(
        value.trim().to_ascii_lowercase().as_str(),
        "false" | "no" | "0" | "off" | "optional" | "disable" | "disabled"
    )
}

/// @name parse_connection_string
/// @description Reads a `sqlserver://` or `mssql://` URL into connection
/// parameters. Encryption is on unless the URL turns it off with `encrypt=false`,
/// and `trustServerCertificate=true` accepts self-signed server certificates.
///
/// @example
/// let params = parse_connection_string("sqlserver://sa:pw@localhost:1433/master?trustServerCertificate=true")?;
/// assert!(params.trust_server_certificate);
pub fn parse_connection_string(connection_string: &str) -> Result<MssqlParams, Error> {
    let url = url::Url::parse(connection_string.trim()).map_err(|_| {
        Error::InvalidInput(format!(
            "Invalid SQL Server connection string: {}",
            crate::utils::redact_connection_string(connection_string)
        ))
    })?;

    if !matches!(url.scheme(), "sqlserver" | "mssql") {
        return Err(Error::InvalidInput(
            "SQL Server connection strings start with sqlserver://".to_string(),
        ));
    }

    let host = url
        .host_str()
        .filter(|host| !host.is_empty())
        .ok_or_else(|| Error::InvalidInput("SQL Server connection string has no host".into()))?
        .to_string();
    let database = Some(decode(url.path().trim_start_matches('/'))).filter(|db| !db.is_empty());

    let mut params = MssqlParams {
        host,
        port: url.port().unwrap_or(DEFAULT_PORT),
        database,
        user: decode(url.username()),
        password: url.password().map(decode),
        encrypt: true,
        trust_server_certificate: false,
        tunnel_addr: None,
    };

    for (key, value) in url.query_pairs() {
        match key.to_ascii_lowercase().as_str() {
            "encrypt" => params.encrypt = !is_falsy(&value),
            "trustservercertificate" | "trust_server_certificate" => {
                params.trust_server_certificate = is_truthy(&value)
            }
            "database" | "databasename" | "initial catalog" if params.database.is_none() => {
                params.database = Some(value.into_owned())
            }
            _ => {}
        }
    }

    Ok(params)
}

/// @name build_config
/// @description Turns parsed parameters into a tiberius config with SQL
/// Server authentication and the requested TLS posture.
///
/// @example
/// let config = build_config(&params);
pub fn build_config(params: &MssqlParams) -> Config {
    let mut config = Config::new();
    config.host(&params.host);
    config.port(params.port);
    config.application_name("Dora");
    if let Some(database) = &params.database {
        config.database(database);
    }
    config.authentication(AuthMethod::sql_server(
        &params.user,
        params.password.as_deref().unwrap_or(""),
    ));
    config.encryption(if params.encrypt {
        EncryptionLevel::Required
    } else {
        EncryptionLevel::Off
    });
    if params.trust_server_certificate {
        config.trust_cert();
    }
    config
}

async fn open(config: Config, addr: String) -> Result<MssqlClient, tiberius::error::Error> {
    let tcp = TcpStream::connect(addr).await?;
    tcp.set_nodelay(true)?;
    MssqlClient::connect(config, tcp.compat_write()).await
}

async fn open_with_redirect(
    mut config: Config,
    tunnel_addr: Option<String>,
) -> Result<MssqlClient, Error> {
    let addr = tunnel_addr.clone().unwrap_or_else(|| config.get_addr());
    match open(config.clone(), addr).await {
        Ok(client) => Ok(client),
        Err(tiberius::error::Error::Routing { .. }) if tunnel_addr.is_some() => Err(mssql_error(
            "connect failed",
            "the server redirected the login to another host, which an SSH tunnel cannot follow",
        )),
        Err(tiberius::error::Error::Routing { host, port }) => {
            config.host(&host);
            config.port(port);
            let addr = config.get_addr();
            open(config, addr)
                .await
                .map_err(|e| mssql_error("connect failed", e))
        }
        Err(e) => Err(mssql_error("connect failed", e)),
    }
}

/// @name start_tunnel
/// @description Opens an SSH tunnel to the server in `params` and routes the
/// TCP connection through its local end. The server hostname stays in
/// `params` so TLS still validates the certificate against it.
///
/// @example
/// let tunnel = start_tunnel(&mut params, &ssh_config)?;
pub fn start_tunnel(params: &mut MssqlParams, ssh: &SshConfig) -> Result<SshTunnel, Error> {
    log::info!("Starting SSH tunnel to {}:{}", params.host, params.port);
    let tunnel = SshTunnel::start(
        &ssh.host,
        ssh.port,
        &ssh.username,
        ssh.private_key_path.as_deref(),
        ssh.password.as_deref(),
        ssh.host_key_fingerprint.as_deref(),
        params.host.clone(),
        params.port,
    )
    .map_err(|e| Error::Any(anyhow::anyhow!("SSH tunnel failed: {}", e)))?;
    params.tunnel_addr = Some(format!("127.0.0.1:{}", tunnel.local_port));
    Ok(tunnel)
}

/// @name connect
/// @description Opens a TDS session, follows one Azure SQL gateway redirect,
/// applies the session options SSMS and the ODBC driver set, and probes
/// `@@VERSION`. The whole sequence shares one deadline and returns the client
/// with the server version.
///
/// @example
/// let (client, version) = connect(&params).await?;
pub async fn connect(params: &MssqlParams) -> Result<(MssqlClient, String), Error> {
    let config = build_config(params);
    let tunnel_addr = params.tunnel_addr.clone();
    tokio::time::timeout(crate::http::CONNECT_TIMEOUT, async move {
        let mut client = open_with_redirect(config, tunnel_addr).await?;
        client
            .simple_query(SESSION_SETUP)
            .await
            .map_err(|e| mssql_error("session setup failed", e))?
            .into_results()
            .await
            .map_err(|e| mssql_error("session setup failed", e))?;
        let version = server_version(&mut client).await?;
        Ok::<_, Error>((client, version))
    })
    .await
    .map_err(|_| {
        mssql_error(
            "connect failed",
            format!("timed out after {:?}", crate::http::CONNECT_TIMEOUT),
        )
    })?
}

async fn server_version(client: &mut MssqlClient) -> Result<String, Error> {
    let row = client
        .simple_query("SELECT @@VERSION")
        .await
        .map_err(|e| mssql_error("probe failed", e))?
        .into_row()
        .await
        .map_err(|e| mssql_error("probe failed", e))?;
    Ok(row
        .and_then(|row| row.try_get::<&str, _>(0).ok().flatten().map(str::to_string))
        .unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_url_with_defaults() {
        let params =
            parse_connection_string("sqlserver://sa:Str0ng%21Pass@localhost/master").unwrap();
        assert_eq!(params.host, "localhost");
        assert_eq!(params.port, 1433);
        assert_eq!(params.database.as_deref(), Some("master"));
        assert_eq!(params.user, "sa");
        assert_eq!(params.password.as_deref(), Some("Str0ng!Pass"));
        assert!(params.encrypt);
        assert!(!params.trust_server_certificate);
    }

    #[test]
    fn reads_tls_flags() {
        let params = parse_connection_string(
            "mssql://app@db.example.com:14330/shop?encrypt=false&TrustServerCertificate=true",
        )
        .unwrap();
        assert_eq!(params.port, 14330);
        assert!(!params.encrypt);
        assert!(params.trust_server_certificate);
        assert_eq!(params.password, None);
    }

    #[test]
    fn keeps_encryption_on_for_unknown_values() {
        let params = parse_connection_string("sqlserver://sa@h/db?encrypt=true%20").unwrap();
        assert!(params.encrypt);
        let params = parse_connection_string("sqlserver://sa@h/db?encrypt=maybe").unwrap();
        assert!(params.encrypt);
    }

    #[test]
    fn rejects_other_schemes() {
        assert!(parse_connection_string("postgres://u@h/db").is_err());
        assert!(parse_connection_string("not a url").is_err());
    }
}
