use super::*;

fn read(family: SqlFamily, sql: &str) -> Result<ApprovedRead, McpFailure> {
    check_read_statement(family, sql, 200)
}

fn read_code(family: SqlFamily, sql: &str) -> McpErrorCode {
    match read(family, sql) {
        Ok(approved) => panic!("expected {sql:?} to be refused, got {}", approved.sql),
        Err(failure) => failure.code,
    }
}

fn statements(sql: &[&str]) -> Vec<String> {
    sql.iter().map(|statement| statement.to_string()).collect()
}

fn write_risk(family: SqlFamily, sql: &[&str]) -> AgentProposalRisk {
    match check_write(family, &statements(sql)) {
        Ok(checked) => checked.risk,
        Err(failure) => panic!("expected {sql:?} to parse, got {}", failure.message),
    }
}

#[test]
fn a_plain_select_gets_a_row_limit_one_past_the_maximum() {
    let approved = read(SqlFamily::Postgres, "SELECT id FROM users").unwrap();
    assert_eq!(approved.sql, "SELECT id FROM users LIMIT 201");
}

#[test]
fn a_smaller_limit_is_kept_and_a_larger_one_is_clamped() {
    assert!(read(SqlFamily::Sqlite, "SELECT 1 LIMIT 5")
        .unwrap()
        .sql
        .ends_with("LIMIT 5"));
    assert!(read(SqlFamily::MySql, "SELECT 1 LIMIT 100000")
        .unwrap()
        .sql
        .ends_with("LIMIT 201"));
}

#[test]
fn a_computed_limit_is_refused() {
    assert_eq!(
        read_code(SqlFamily::Postgres, "SELECT 1 LIMIT (SELECT 5)"),
        McpErrorCode::UnsupportedLimit
    );
}

#[test]
fn writes_and_schema_changes_are_refused_as_reads() {
    for sql in [
        "INSERT INTO users (id) VALUES (1)",
        "UPDATE users SET name = 'x'",
        "DELETE FROM users",
        "DROP TABLE users",
        "CREATE TABLE t (id INT)",
        "EXPLAIN ANALYZE SELECT 1",
    ] {
        assert_eq!(
            read_code(SqlFamily::Postgres, sql),
            McpErrorCode::StatementNotAllowed,
            "{sql}"
        );
    }
}

#[test]
fn explain_without_analyze_is_a_read() {
    assert!(read(SqlFamily::Postgres, "EXPLAIN SELECT 1").is_ok());
}

#[test]
fn select_into_and_locking_reads_are_refused() {
    assert_eq!(
        read_code(SqlFamily::Postgres, "SELECT * INTO copy FROM users"),
        McpErrorCode::StatementNotAllowed
    );
    assert_eq!(
        read_code(SqlFamily::Postgres, "SELECT * FROM users FOR UPDATE"),
        McpErrorCode::StatementNotAllowed
    );
}

#[test]
fn a_data_modifying_cte_is_refused() {
    assert!(read(
        SqlFamily::Postgres,
        "WITH gone AS (DELETE FROM users RETURNING id) SELECT * FROM gone"
    )
    .is_err());
}

#[test]
fn only_one_statement_is_accepted() {
    assert_eq!(
        read_code(SqlFamily::Sqlite, "SELECT 1; DELETE FROM users"),
        McpErrorCode::MultipleStatements
    );
}

#[test]
fn mysql_executable_comments_are_refused() {
    assert_eq!(
        read_code(SqlFamily::MySql, "SELECT 1 /*!50000 , SLEEP(10) */"),
        McpErrorCode::StatementNotAllowed
    );
}

#[test]
fn functions_outside_the_allowlist_are_refused() {
    assert_eq!(
        read_code(SqlFamily::Postgres, "SELECT pg_sleep(10)"),
        McpErrorCode::FunctionNotAllowed
    );
    assert_eq!(
        read_code(SqlFamily::Sqlite, "SELECT load_extension('evil')"),
        McpErrorCode::FunctionNotAllowed
    );
    assert_eq!(
        read_code(SqlFamily::Postgres, "SELECT pg_read_file('/etc/passwd')"),
        McpErrorCode::FunctionNotAllowed
    );
}

#[test]
fn write_functions_are_refused_in_reads() {
    assert_eq!(
        read_code(SqlFamily::Postgres, "SELECT nextval('users_id_seq')"),
        McpErrorCode::FunctionNotAllowed
    );
}

#[test]
fn credential_catalogs_are_refused() {
    assert!(read(SqlFamily::Postgres, "SELECT * FROM pg_authid").is_err());
    assert!(read(SqlFamily::Postgres, "SELECT * FROM pg_catalog.pg_shadow").is_err());
    assert!(read(SqlFamily::MySql, "SELECT * FROM mysql.user").is_err());
}

#[test]
fn narrow_writes_are_standard() {
    assert_eq!(
        write_risk(SqlFamily::Postgres, &["INSERT INTO users (id) VALUES (1)"]),
        AgentProposalRisk::Standard
    );
    assert_eq!(
        write_risk(
            SqlFamily::Postgres,
            &["UPDATE users SET name = 'x' WHERE id = 1"]
        ),
        AgentProposalRisk::Standard
    );
    assert_eq!(
        write_risk(SqlFamily::Sqlite, &["DELETE FROM users WHERE id IN (1, 2)"]),
        AgentProposalRisk::Standard
    );
}

#[test]
fn broad_or_unclear_writes_are_destructive() {
    for sql in [
        "UPDATE users SET name = 'x'",
        "DELETE FROM users",
        "DELETE FROM users WHERE id = 1 OR 1 = 1",
        "DELETE FROM users WHERE id = owner_id",
        "DELETE FROM users WHERE id > 5",
        "DROP TABLE users",
        "TRUNCATE users",
        "INSERT INTO users (id) VALUES (1) ON CONFLICT (id) DO UPDATE SET id = 2",
    ] {
        assert_eq!(
            write_risk(SqlFamily::Postgres, &[sql]),
            AgentProposalRisk::Destructive,
            "{sql}"
        );
    }
}

#[test]
fn one_destructive_statement_makes_the_batch_destructive() {
    assert_eq!(
        write_risk(
            SqlFamily::Postgres,
            &["INSERT INTO users (id) VALUES (1)", "DELETE FROM users"]
        ),
        AgentProposalRisk::Destructive
    );
}

#[test]
fn standard_writes_still_pass_the_function_policy() {
    let refused = check_write(
        SqlFamily::Postgres,
        &statements(&["INSERT INTO users (id) VALUES (pg_sleep(1))"]),
    );
    assert_eq!(
        refused.err().map(|failure| failure.code),
        Some(McpErrorCode::FunctionNotAllowed)
    );
    assert!(check_write(
        SqlFamily::Postgres,
        &statements(&["INSERT INTO users (id) VALUES (gen_random_uuid())"])
    )
    .is_ok());
}

#[test]
fn proposals_are_reviewed_by_a_person_so_functions_are_not_restricted() {
    assert_eq!(
        check_proposal(
            SqlFamily::Postgres,
            &statements(&["DELETE FROM users WHERE created_at < now() - pg_sleep(1)"])
        )
        .ok(),
        Some(AgentProposalRisk::Destructive)
    );
}

#[test]
fn mysql_refuses_schema_changes_inside_a_batch() {
    let result = check_write(
        SqlFamily::MySql,
        &statements(&["CREATE TABLE t (id INT)", "INSERT INTO t (id) VALUES (1)"]),
    );
    assert_eq!(
        result.err().map(|failure| failure.code),
        Some(McpErrorCode::AtomicBatchUnsupported)
    );
}
