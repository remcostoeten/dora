use crate::database::types::is_postgres_pooler_url;

/// Ecto (Elixir) writes `DATABASE_URL` as `ecto://user:pass@host/db`; it is a
/// plain Postgres URL with a different scheme label.
const ECTO_SCHEME: &str = "ecto://";

pub fn is_postgres_connection_url(connection_string: &str) -> bool {
    let connection_string = strip_trailing_shell_comment(connection_string);
    connection_string.starts_with("postgres://")
        || connection_string.starts_with("postgresql://")
        || connection_string.starts_with(ECTO_SCHEME)
}

fn normalize_ecto_scheme(connection_string: &str) -> std::borrow::Cow<'_, str> {
    match connection_string.strip_prefix(ECTO_SCHEME) {
        Some(rest) => std::borrow::Cow::Owned(format!("postgres://{rest}")),
        None => std::borrow::Cow::Borrowed(connection_string),
    }
}

/// How strongly a URL asks for TLS, weakest first.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum TlsMode {
    Disable,
    Prefer,
    Require,
    Verify,
}

impl TlsMode {
    /// The `sslmode` value tokio_postgres accepts. It has no verifying mode, so
    /// the caller turns certificate checks on next to `require`.
    fn driver_value(self) -> &'static str {
        match self {
            Self::Disable => "disable",
            Self::Prefer => "prefer",
            Self::Require | Self::Verify => "require",
        }
    }
}

/// Reads the value of `sslmode`, `ssl` (pgjdbc, node-postgres, postgres.js) or
/// `sslaccept` (Prisma). An unknown value gives `None`.
fn parse_tls_mode(value: &str) -> Option<TlsMode> {
    match value.trim().to_ascii_lowercase().as_str() {
        "disable" | "disabled" | "false" | "0" | "off" | "no" => Some(TlsMode::Disable),
        "allow" | "prefer" | "preferred" => Some(TlsMode::Prefer),
        ""
        | "require"
        | "required"
        | "true"
        | "1"
        | "on"
        | "yes"
        | "no-verify"
        | "accept_invalid_certs" => Some(TlsMode::Require),
        "verify-ca" | "verify-full" | "strict" => Some(TlsMode::Verify),
        _ => None,
    }
}

/// Maps the TLS spellings of other clients onto what tokio_postgres accepts and
/// drops options it does not know. The strongest TLS request wins, except that
/// an explicit `sslmode=disable` is followed, as pgjdbc does.
pub fn clean_postgres_connection_string(connection_string: &str) -> (String, bool, bool) {
    let connection_string = normalize_ecto_scheme(strip_trailing_shell_comment(connection_string));
    let connection_string = connection_string.as_ref();
    let Ok(mut url) = url::Url::parse(connection_string) else {
        return (connection_string.to_string(), false, false);
    };

    // `query_pairs` reads `+` as a space, but Postgres clients read it literally.
    if let Some(query) = url.query().map(|query| query.replace('+', "%2B")) {
        url.set_query(Some(&query));
    }

    let is_pooler = is_postgres_pooler_url(&url);
    let mut disable_channel_binding = is_pooler;
    let mut sslmode: Option<TlsMode> = None;
    let mut other_tls: Option<TlsMode> = None;
    let mut params: Vec<(String, String)> = Vec::new();
    for (key, value) in url.query_pairs() {
        match key.to_ascii_lowercase().as_str() {
            "channel_binding" => disable_channel_binding = true,
            "sslmode" => match parse_tls_mode(&value) {
                Some(mode) => sslmode = sslmode.max(Some(mode)),
                None => params.push((key.into_owned(), value.into_owned())),
            },
            "ssl" | "sslaccept" => match parse_tls_mode(&value) {
                Some(mode) => other_tls = other_tls.max(Some(mode)),
                None => params.push((key.into_owned(), value.into_owned())),
            },
            "sslrootcert" if value == "system" => other_tls = Some(TlsMode::Verify),
            "gssencmode" if matches!(value.as_ref(), "disable" | "prefer") => {}
            _ if is_dora_postgres_option(&key) || is_foreign_client_option(&key) => {}
            _ => params.push((key.into_owned(), value.into_owned())),
        }
    }

    let tls_mode = if sslmode == Some(TlsMode::Disable) {
        sslmode
    } else {
        sslmode.max(other_tls)
    }
    .or(is_pooler.then_some(TlsMode::Require));
    let verify_tls = tls_mode == Some(TlsMode::Verify);
    if let Some(mode) = tls_mode {
        params.push(("sslmode".to_string(), mode.driver_value().to_string()));
    }

    url.query_pairs_mut().clear().extend_pairs(params);
    if url.query().is_some_and(str::is_empty) {
        url.set_query(None);
    }
    // tokio_postgres percent-decodes the query but reads `+` literally.
    if let Some(query) = url.query().map(|query| query.replace('+', "%20")) {
        url.set_query(Some(&query));
    }

    (url.to_string(), disable_channel_binding, verify_tls)
}

fn strip_trailing_shell_comment(input: &str) -> &str {
    let trimmed = input.trim();
    let mut quote: Option<char> = None;

    for (idx, ch) in trimmed.char_indices() {
        if let Some(active_quote) = quote {
            if ch == active_quote {
                quote = None;
            }
            continue;
        }

        if matches!(ch, '"' | '\'') {
            quote = Some(ch);
            continue;
        }

        if ch == '#'
            && trimmed[..idx]
                .chars()
                .last()
                .is_none_or(char::is_whitespace)
        {
            return trimmed[..idx].trim_end();
        }
    }

    trimmed
}

fn is_dora_postgres_option(key: &str) -> bool {
    matches!(
        key.to_ascii_lowercase().as_str(),
        "pgbouncer"
            | "pooler"
            | "simple_query"
            | "prepared_statements"
            | "prepared_statement"
            | "statement_cache_size"
            | "statement_cache_capacity"
    )
}

/// Options of other clients (Prisma, pgjdbc) that tokio_postgres rejects as
/// unknown. Security options are never skipped, so one the driver cannot honour
/// fails loudly instead of weakening the connection.
fn is_foreign_client_option(key: &str) -> bool {
    const SUPPORTED: [&str; 16] = [
        "user",
        "password",
        "dbname",
        "options",
        "application_name",
        "host",
        "hostaddr",
        "port",
        "connect_timeout",
        "tcp_user_timeout",
        "keepalives",
        "keepalives_idle",
        "keepalives_interval",
        "keepalives_retries",
        "target_session_attrs",
        "load_balance_hosts",
    ];
    !SUPPORTED.contains(&key) && !is_security_option(key)
}

/// Whether a connection option is about encryption, certificates or the login
/// method, so it must never be dropped without honouring it.
pub(crate) fn is_security_option(key: &str) -> bool {
    const MARKERS: [&str; 6] = ["ssl", "tls", "gss", "encrypt", "cert", "require_auth"];
    let key = key.to_ascii_lowercase();
    MARKERS.iter().any(|marker| key.contains(marker))
}

#[cfg(test)]
mod tests {
    use super::{clean_postgres_connection_string, is_postgres_connection_url};
    use tokio_postgres::config::SslMode;

    #[test]
    fn accepts_and_normalizes_ecto_scheme() {
        let url = "ecto://postgres:postgres@127.0.0.1:5433/phoenix_app";
        assert!(is_postgres_connection_url(url));
        let (cleaned, _, _) = clean_postgres_connection_string(url);
        assert_eq!(
            cleaned,
            "postgres://postgres:postgres@127.0.0.1:5433/phoenix_app"
        );
    }

    #[test]
    fn strips_dora_postgres_options() {
        let url = "postgres://user@host/db?pgbouncer=true&sslmode=require";
        let (cleaned, disable_channel_binding, verify_tls) = clean_postgres_connection_string(url);
        assert!(!cleaned.contains("pgbouncer"));
        assert_eq!(cleaned, "postgres://user@host/db?sslmode=require");
        assert!(!disable_channel_binding);
        assert!(!verify_tls);
    }

    #[test]
    fn pooler_forces_sslmode_require() {
        let url = "postgres://user@aws.pooler.supabase.com:6543/postgres";
        let (cleaned, disable_channel_binding, _) = clean_postgres_connection_string(url);
        assert!(cleaned.contains("sslmode=require"));
        assert!(disable_channel_binding);
    }

    #[test]
    fn verify_full_downgrades_to_require() {
        let url = "postgres://user@host/db?sslmode=verify-full";
        let (cleaned, _, verify_tls) = clean_postgres_connection_string(url);
        assert!(cleaned.contains("sslmode=require"));
        assert!(verify_tls);
    }

    #[test]
    fn skips_foreign_options_but_keeps_server_and_tls_options() {
        let url = "postgres://user@host/db?schema=public&connection_limit=1&options=-c%20search_path%3Dapp&sslrootcert=ca.pem";
        let (cleaned, _, _) = clean_postgres_connection_string(url);
        assert_eq!(
            cleaned,
            "postgres://user@host/db?options=-c%20search_path%3Dapp&sslrootcert=ca.pem"
        );
    }

    /// The `sslmode` the driver ends up with, whether it parses the URL, and
    /// whether certificates are checked.
    fn tls_of(query: &str) -> (Option<SslMode>, bool) {
        let (cleaned, _, verify_tls) =
            clean_postgres_connection_string(&format!("postgres://u:p@h/db?{query}"));
        let config = cleaned.parse::<tokio_postgres::Config>().ok();
        (config.map(|config| config.get_ssl_mode()), verify_tls)
    }

    #[test]
    fn tls_spellings_of_other_clients_connect() {
        for (mode, verify, queries) in [
            (
                SslMode::Disable,
                false,
                &[
                    "sslmode=disable",
                    "sslmode=DISABLE",
                    "sslmode=disabled",
                    "sslmode=false",
                    "sslmode=0",
                    "ssl=false",
                    "ssl=False",
                    "ssl=0",
                    "ssl=off",
                    "ssl=no",
                    "ssl=disable",
                    "sslmode=disable&ssl=true",
                ][..],
            ),
            (
                SslMode::Prefer,
                false,
                &[
                    "application_name=dora",
                    "sslmode=prefer",
                    "sslmode=Prefer",
                    "sslmode=preferred",
                    "sslmode=allow",
                    "ssl=prefer",
                    "ssl=allow",
                ][..],
            ),
            (
                SslMode::Require,
                false,
                &[
                    "sslmode=require",
                    "sslmode=REQUIRE",
                    "SSLMODE=require",
                    "sslmode=required",
                    "sslmode=no-verify",
                    "sslmode=true",
                    "sslmode=",
                    "ssl",
                    "ssl=true",
                    "ssl=TRUE",
                    "SSL=true",
                    "ssl=1",
                    "ssl=on",
                    "ssl=yes",
                    "ssl=require",
                    "ssl=no-verify",
                    "sslaccept=accept_invalid_certs",
                    "sslmode=prefer&ssl=true",
                    "sslmode=require&ssl=false",
                    "uselibpqcompat=true&sslmode=require",
                ][..],
            ),
            (
                SslMode::Require,
                true,
                &[
                    "sslmode=verify-ca",
                    "sslmode=verify-full",
                    "sslmode=VERIFY-FULL",
                    "ssl=verify-full",
                    "sslaccept=strict",
                    "sslmode=require&sslaccept=strict",
                    "sslmode=verify-full&ssl=true",
                    "sslmode=verify-full&sslmode=require",
                    "sslmode=verify-full&sslrootcert=system",
                ][..],
            ),
        ] {
            for query in queries {
                assert_eq!(tls_of(query), (Some(mode), verify), "{query}");
            }
        }
    }

    #[test]
    fn security_options_the_driver_cannot_honour_fail_loudly() {
        for query in [
            "sslmode=something",
            "ssl=something",
            "tls=true",
            "encrypt=true",
            "gssencmode=require",
            "require_auth=scram-sha-256",
            "sslcert=client.pem",
            "sslkey=client.key",
            "sslrootcert=ca.pem",
            "sslmode=require&sslrootcert=ca.pem",
            "clientCertificate=client.pem",
        ] {
            assert_eq!(tls_of(query).0, None, "{query}");
        }
    }

    #[test]
    fn gss_options_that_allow_plain_tls_are_skipped() {
        for query in ["gssencmode=disable", "gssencmode=prefer"] {
            assert_eq!(tls_of(query), (Some(SslMode::Prefer), false), "{query}");
        }
    }

    #[test]
    fn keeps_a_literal_plus_and_an_encoded_space() {
        let url = "postgres://u@h/db?password=a+b%2Bc&options=-c%20timezone%3DGMT+2";
        let (cleaned, _, _) = clean_postgres_connection_string(url);
        let config = cleaned.parse::<tokio_postgres::Config>().unwrap();
        assert_eq!(config.get_password(), Some("a+b+c".as_bytes()));
        assert_eq!(config.get_options(), Some("-c timezone=GMT+2"));
    }

    #[test]
    fn strips_trailing_env_comment() {
        let url = "postgres://user@localhost:5433/auth_drawer  # pasted from .env";
        let (cleaned, _, _) = clean_postgres_connection_string(url);
        assert_eq!(cleaned, "postgres://user@localhost:5433/auth_drawer");
    }
}
