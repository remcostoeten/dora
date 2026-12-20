//! Integration tests for the credentials module.
//!
//! This module tests the credential extraction functionality provided by
//! [`app_lib::credentials`]. These tests verify proper handling of database
//! connection strings, password extraction, and URL sanitization.
//!
//! # Source Module
//! - [`app_lib::credentials`](../src/credentials.rs)

use app_lib::credentials::extract_sensitive_data;
use app_lib::database::types::DatabaseInfo;

#[test]
fn postgres_with_password() {
    let original = "postgres://Dora:s3cr3t@localhost:5432/mydb";
    let dbi = DatabaseInfo::Postgres {
        connection_string: original.to_string(),
        ssh_config: None,
    };

    let (sanitized, pw) = extract_sensitive_data(dbi).expect("ok");
    assert_eq!(pw.as_deref(), Some("s3cr3t"));

    match sanitized {
        DatabaseInfo::Postgres {
            connection_string, ..
        } => {
            assert_eq!(connection_string, "postgres://Dora@localhost:5432/mydb");
        }
        _ => unreachable!(),
    }
}
