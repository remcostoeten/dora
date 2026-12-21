//! Query execution for libSQL databases
//!
//! This module handles executing SQL statements against libSQL/Turso databases.

use std::sync::Arc;
use std::time::Instant;

use serde_json::value::RawValue;

use super::LibSqlConnection;
use crate::{
    database::{
        parser::ParsedStatement,
        sqlite_introspection::LossyRows,
        types::{ExecSender, Page, QueryExecEvent},
    },
    Error,
};

const PAGE_SIZE: usize = 500;

/// Execute a parsed statement on a libSQL connection
pub async fn execute_query(
    conn: &Arc<LibSqlConnection>,
    stmt: ParsedStatement,
    sender: &ExecSender,
) -> Result<(), Error> {
    let start = Instant::now();
    conn.note_statement(&stmt.statement);

    if stmt.returns_values {
        execute_query_with_results(conn, stmt, sender, start).await
    } else {
        execute_modification_query(conn, stmt, sender, start).await
    }
}

/// Execute a query that returns results (SELECT, etc.)
async fn execute_query_with_results(
    conn: &Arc<LibSqlConnection>,
    stmt: ParsedStatement,
    sender: &ExecSender,
    start: Instant,
) -> Result<(), Error> {
    let mut rows = conn
        .query(&stmt.statement, ())
        .await
        .map_err(|e| Error::Any(anyhow::anyhow!("LibSQL query failed: {}", e)))?;

    // Get column names
    let column_count = rows.column_count();
    let mut column_names = Vec::with_capacity(column_count as usize);
    for i in 0..column_count {
        let name = rows.column_name(i as i32).unwrap_or("?");
        column_names.push(name.to_string());
    }

    // Send column types
    let columns_json = serde_json::to_string(&column_names)?;
    let columns_raw = RawValue::from_string(columns_json)?;
    sender.send(QueryExecEvent::TypesResolved {
        columns: columns_raw,
    })?;

    // Collect rows into pages
    let mut current_page: Vec<Vec<serde_json::Value>> = Vec::with_capacity(PAGE_SIZE);
    let mut lossy = vec![LossyRows::default(); column_names.len()];
    let mut row_index = 0;

    while let Some(row) = rows
        .next()
        .await
        .map_err(|e| Error::Any(anyhow::anyhow!("LibSQL row fetch failed: {}", e)))?
    {
        let mut row_data = Vec::with_capacity(column_count as usize);

        for i in 0..column_count {
            let value = read_value(&row, i as i32)?;
            if matches!(value, libsql::Value::Blob(_)) {
                lossy[i as usize].mark(row_index);
            }
            row_data.push(value_to_json(value));
        }

        current_page.push(row_data);
        row_index += 1;

        if current_page.len() >= PAGE_SIZE {
            send_page(sender, &current_page)?;
            current_page.clear();
        }
    }

    // Send remaining rows
    if !current_page.is_empty() {
        send_page(sender, &current_page)?;
    }

    let may_be_temporary = conn.may_hide_tables();
    let origins = column_names
        .iter()
        .zip(lossy)
        .map(|(name, lossy)| {
            serde_json::json!({
                "name": name,
                "mayBeTemporary": may_be_temporary,
                "lossyRows": lossy.into_json()
            })
        })
        .collect::<Vec<_>>();
    sender.send(QueryExecEvent::ResultColumns {
        columns: serde_json::value::to_raw_value(&origins)?,
    })?;
    let elapsed_ms = start.elapsed().as_millis() as u64;
    sender.send(QueryExecEvent::Finished {
        elapsed_ms,
        affected_rows: 0,
        error: None,
    })?;

    Ok(())
}

/// Execute a modification query (INSERT, UPDATE, DELETE, etc.)
async fn execute_modification_query(
    conn: &Arc<LibSqlConnection>,
    stmt: ParsedStatement,
    sender: &ExecSender,
    start: Instant,
) -> Result<(), Error> {
    let affected_rows = conn
        .execute(&stmt.statement, ())
        .await
        .map_err(|e| Error::Any(anyhow::anyhow!("LibSQL execute failed: {}", e)))?;

    let elapsed_ms = start.elapsed().as_millis() as u64;
    sender.send(QueryExecEvent::Finished {
        elapsed_ms,
        affected_rows: affected_rows as usize,
        error: None,
    })?;

    Ok(())
}

fn read_value(row: &libsql::Row, idx: i32) -> Result<libsql::Value, Error> {
    row.get_value(idx).map_err(|e| {
        Error::Any(anyhow::anyhow!(
            "Failed to get value at index {}: {}",
            idx,
            e
        ))
    })
}

/// Convert a libSQL value to JSON
fn value_to_json(value: libsql::Value) -> serde_json::Value {
    use libsql::Value;

    match value {
        Value::Null => serde_json::Value::Null,
        Value::Integer(i) => crate::database::safe_int::i64_to_json(i),
        Value::Real(f) => serde_json::Value::from(f),
        Value::Text(s) => serde_json::Value::from(s),
        Value::Blob(b) => {
            use base64::Engine;
            serde_json::Value::from(base64::engine::general_purpose::STANDARD.encode(&b))
        }
    }
}

/// Send a page of results
fn send_page(sender: &ExecSender, rows: &[Vec<serde_json::Value>]) -> Result<(), Error> {
    let page_json = serde_json::to_string(rows)?;
    let page: Page = RawValue::from_string(page_json)?;

    sender.send(QueryExecEvent::Page {
        page_amount: rows.len(),
        page,
    })?;

    Ok(())
}
