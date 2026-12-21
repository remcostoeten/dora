use sqlparser::{ast::Statement, dialect::MsSqlDialect};

use crate::database::{
    self,
    parser::{ParsedStatement, SqlDialectExt},
    statement_effect::StatementEffect,
};

const MAX_GO_REPEAT: usize = 1000;

const ROW_RETURNING_WORDS: [&str; 4] = ["SELECT", "OUTPUT", "EXEC", "EXECUTE"];

const BATCH_SCOPED_WORDS: [&str; 6] = ["DECLARE", "BEGIN", "IF", "WHILE", "GOTO", "TRY"];

const MUTATING_WORDS: [&str; 20] = [
    "INSERT", "UPDATE", "DELETE", "MERGE", "CREATE", "ALTER", "DROP", "TRUNCATE", "EXEC",
    "EXECUTE", "GRANT", "REVOKE", "DENY", "INTO", "BACKUP", "RESTORE", "DBCC", "USE", "SET",
    "OUTPUT",
];

impl SqlDialectExt for MsSqlDialect {
    fn returns_values(stmt: &Statement) -> bool {
        matches!(
            stmt,
            Statement::Query(_)
                | Statement::Explain { .. }
                | Statement::Execute { .. }
                | Statement::ShowColumns { .. }
                | Statement::ShowTables { .. }
                | Statement::ShowCreate { .. }
        )
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Scan {
    Code,
    String,
    LineComment,
    BlockComment(usize),
    Bracket,
    Quoted,
}

fn code_mask(sql: &str) -> Vec<bool> {
    let chars: Vec<char> = sql.chars().collect();
    let mut mask = vec![false; chars.len()];
    let mut state = Scan::Code;
    let mut i = 0;

    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        match state {
            Scan::Code => match (c, next) {
                ('\'', _) => state = Scan::String,
                ('-', Some('-')) => {
                    state = Scan::LineComment;
                    i += 1;
                }
                ('/', Some('*')) => {
                    state = Scan::BlockComment(1);
                    i += 1;
                }
                ('[', _) => state = Scan::Bracket,
                ('"', _) => state = Scan::Quoted,
                _ => mask[i] = true,
            },
            Scan::String => {
                if c == '\'' {
                    if next == Some('\'') {
                        i += 1;
                    } else {
                        state = Scan::Code;
                    }
                }
            }
            Scan::LineComment => {
                if c == '\n' {
                    state = Scan::Code;
                    mask[i] = true;
                }
            }
            Scan::BlockComment(depth) => match (c, next) {
                ('/', Some('*')) => {
                    state = Scan::BlockComment(depth + 1);
                    i += 1;
                }
                ('*', Some('/')) => {
                    state = if depth == 1 {
                        Scan::Code
                    } else {
                        Scan::BlockComment(depth - 1)
                    };
                    i += 1;
                }
                _ => {}
            },
            Scan::Bracket => {
                if c == ']' {
                    if next == Some(']') {
                        i += 1;
                    } else {
                        state = Scan::Code;
                    }
                }
            }
            Scan::Quoted => {
                if c == '"' {
                    if next == Some('"') {
                        i += 1;
                    } else {
                        state = Scan::Code;
                    }
                }
            }
        }
        i += 1;
    }

    mask
}

pub(crate) fn code_words(sql: &str) -> Vec<String> {
    let mask = code_mask(sql);
    let mut words = Vec::new();
    let mut current = String::new();

    for (c, is_code) in sql.chars().zip(mask) {
        if is_code && (c.is_alphanumeric() || matches!(c, '_' | '@' | '#' | '$')) {
            current.push(c.to_ascii_uppercase());
        } else if !current.is_empty() {
            words.push(std::mem::take(&mut current));
        }
    }
    if !current.is_empty() {
        words.push(current);
    }
    words
}

fn go_repeat(line: &str, line_mask: &[bool]) -> Option<usize> {
    let code: String = line
        .chars()
        .zip(line_mask)
        .map(|(c, is_code)| if *is_code { c } else { ' ' })
        .collect();
    let first_visible = line
        .chars()
        .zip(line_mask)
        .find(|(c, _)| !c.is_whitespace());
    if !matches!(first_visible, Some((_, true))) {
        return None;
    }

    let mut parts = code.split_whitespace();
    if !parts.next()?.eq_ignore_ascii_case("GO") {
        return None;
    }
    match (parts.next(), parts.next()) {
        (None, _) => Some(1),
        (Some(count), None) => count
            .parse::<usize>()
            .ok()
            .map(|n| n.clamp(1, MAX_GO_REPEAT)),
        _ => None,
    }
}

/// @name split_batches
/// @description Splits a script on `GO` separator lines the way SSMS and
/// sqlcmd do. `GO` is a client-side command, never sent to the server; `GO n`
/// repeats the preceding batch n times. A `GO` inside a string or comment is
/// left alone.
///
/// @example
/// let batches = split_batches("CREATE TABLE t (id int)\nGO\nSELECT 1");
/// assert_eq!(batches.len(), 2);
pub fn split_batches(sql: &str) -> Vec<String> {
    let mask = code_mask(sql);
    let mut batches = Vec::new();
    let mut current = String::new();
    let mut offset = 0;

    for line in sql.split_inclusive('\n') {
        let len = line.chars().count();
        let line_mask = &mask[offset..offset + len];
        offset += len;

        if let Some(repeat) = go_repeat(line, line_mask) {
            if !current.trim().is_empty() {
                for _ in 0..repeat {
                    batches.push(current.trim().to_string());
                }
            }
            current.clear();
            continue;
        }
        current.push_str(line);
    }

    if !current.trim().is_empty() {
        batches.push(current.trim().to_string());
    }
    batches
}

fn whole_batch(batch: &str) -> ParsedStatement {
    let words = code_words(batch);
    let has = |list: &[&str]| words.iter().any(|word| list.contains(&word.as_str()));
    let starts_read_only = matches!(
        words.first().map(String::as_str),
        Some("SELECT") | Some("WITH")
    );

    ParsedStatement {
        statement: batch.trim_end_matches(';').trim().to_string(),
        returns_values: has(&ROW_RETURNING_WORDS),
        is_read_only: starts_read_only && !has(&MUTATING_WORDS),
        effect: if has(&MUTATING_WORDS) || has(&["ROLLBACK"]) {
            StatementEffect::Schema
        } else {
            StatementEffect::Unchanged
        },
    }
}

fn needs_whole_batch(batch: &str) -> bool {
    code_words(batch)
        .iter()
        .any(|word| BATCH_SCOPED_WORDS.contains(&word.as_str()) || word.starts_with('@'))
}

/// @name parse_statements
/// @description Splits T-SQL into the statements the console runs one by one.
/// Each `GO` batch is split further on `;` when it parses cleanly; a batch that
/// uses local variables or control flow, or that the parser cannot read, runs
/// as one unit so batch-scoped state survives.
///
/// @example
/// let statements = parse_statements("SELECT 1; SELECT 2")?;
/// assert_eq!(statements.len(), 2);
pub fn parse_statements(query: &str) -> anyhow::Result<Vec<ParsedStatement>> {
    let mut statements = Vec::new();

    for batch in split_batches(query) {
        if needs_whole_batch(&batch) {
            statements.push(whole_batch(&batch));
            continue;
        }
        match database::parser::parse_statements(&MsSqlDialect {}, &batch) {
            Ok(parsed) if !parsed.is_empty() => {
                statements.extend(parsed.into_iter().map(|mut stmt| {
                    let words = code_words(&stmt.statement);
                    let has = |word: &str| words.iter().any(|w| w == word);
                    if has("OUTPUT") {
                        stmt.returns_values = true;
                    }
                    if MUTATING_WORDS.iter().any(|word| has(word)) {
                        stmt.is_read_only = false;
                    }
                    stmt
                }));
            }
            _ => statements.push(whole_batch(&batch)),
        }
    }

    Ok(statements)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_on_go_lines() {
        let batches =
            split_batches("CREATE TABLE t (id int)\ngo\nINSERT INTO t VALUES (1)\nGO 3\n");
        assert_eq!(
            batches,
            vec![
                "CREATE TABLE t (id int)",
                "INSERT INTO t VALUES (1)",
                "INSERT INTO t VALUES (1)",
                "INSERT INTO t VALUES (1)",
            ]
        );
    }

    #[test]
    fn ignores_go_inside_strings_and_comments() {
        let sql = "SELECT 'a\nGO\nb'\n/*\nGO\n*/\nSELECT 2";
        assert_eq!(split_batches(sql).len(), 1);
    }

    #[test]
    fn go_must_be_alone_on_its_line() {
        assert_eq!(split_batches("SELECT 1 AS go\nSELECT 2").len(), 1);
        assert_eq!(split_batches("SELECT 1\n  GO -- done\nSELECT 2").len(), 2);
    }

    #[test]
    fn classifies_simple_statements() {
        let statements = parse_statements("SELECT 1; SELECT 2;").unwrap();
        assert_eq!(statements.len(), 2);
        assert!(statements
            .iter()
            .all(|s| s.returns_values && s.is_read_only));

        let statements = parse_statements("INSERT INTO t (a) VALUES (1)").unwrap();
        assert_eq!(statements.len(), 1);
        assert!(!statements[0].returns_values);
        assert!(!statements[0].is_read_only);
    }

    #[test]
    fn keeps_variable_batches_whole() {
        let statements = parse_statements("DECLARE @x INT = 1;\nSELECT @x AS x;").unwrap();
        assert_eq!(statements.len(), 1);
        assert!(statements[0].returns_values);
        assert!(!statements[0].is_read_only);
    }

    #[test]
    fn output_clause_returns_rows() {
        let statements =
            parse_statements("INSERT INTO [dbo].[t] ([a]) OUTPUT INSERTED.* VALUES (1)").unwrap();
        assert_eq!(statements.len(), 1);
        assert!(statements[0].returns_values);
        assert!(!statements[0].is_read_only);
    }

    #[test]
    fn select_into_is_not_read_only() {
        let statements = parse_statements("SELECT * INTO #copy FROM users").unwrap();
        assert!(!statements[0].is_read_only);
    }
}
