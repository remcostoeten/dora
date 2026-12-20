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

pub fn clean_postgres_connection_string(connection_string: &str) -> (String, bool, bool) {
    let connection_string = normalize_ecto_scheme(strip_trailing_shell_comment(connection_string));
    let connection_string = connection_string.as_ref();
    let Ok(mut url) = url::Url::parse(connection_string) else {
        return (connection_string.to_string(), false, false);
    };

    let is_pooler = is_postgres_pooler_url(&url);
    let mut disable_channel_binding = is_pooler;
    let mut verify_tls = false;
    let mut has_sslmode = false;
    let params: Vec<_> = url
        .query_pairs()
        .filter_map(|(key, value)| {
            if key == "channel_binding" {
                disable_channel_binding = true;
                None
            } else if key == "sslmode" && matches!(value.as_ref(), "verify-ca" | "verify-full") {
                has_sslmode = true;
                verify_tls = true;
                Some((key.into_owned(), "require".to_string()))
            } else if key == "sslmode" {
                has_sslmode = true;
                let mode = if value == "allow" {
                    "prefer"
                } else {
                    value.as_ref()
                };
                Some((key.into_owned(), mode.to_string()))
            } else if is_dora_postgres_option(&key) || is_foreign_client_option(&key) {
                None
            } else {
                Some((key.into_owned(), value.into_owned()))
            }
        })
        .collect();

    url.query_pairs_mut().clear().extend_pairs(params);
    if is_pooler && !has_sslmode {
        url.query_pairs_mut().append_pair("sslmode", "require");
    }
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
/// unknown. TLS options are never skipped, so a certificate setting the driver
/// cannot honour fails loudly instead of weakening the connection.
fn is_foreign_client_option(key: &str) -> bool {
    const SUPPORTED: [&str; 18] = [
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
        "sslnegotiation",
        "require_auth",
    ];
    !SUPPORTED.contains(&key) && !key.to_ascii_lowercase().contains("ssl")
}

#[cfg(test)]
mod tests {
    use super::{clean_postgres_connection_string, is_postgres_connection_url};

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

    #[test]
    fn strips_trailing_env_comment() {
        let url = "postgres://user@localhost:5433/auth_drawer  # pasted from .env";
        let (cleaned, _, _) = clean_postgres_connection_string(url);
        assert_eq!(cleaned, "postgres://user@localhost:5433/auth_drawer");
    }
}
