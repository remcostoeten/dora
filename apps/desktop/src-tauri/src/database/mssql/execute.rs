use std::time::Instant;

use futures_util::TryStreamExt;
use serde_json::value::RawValue;
use tiberius::QueryItem;

use super::{mssql_error, row_writer, MssqlClient, SharedMssqlClient};
use crate::{
    database::{
        parser::ParsedStatement,
        types::{ExecSender, Page, QueryExecEvent},
    },
    Error,
};

const PAGE_SIZE: usize = 500;

/// @name execute_query
/// @description Runs one parsed statement as a SQL batch, so session state
/// such as temp tables and `USE` survives between console statements.
/// Row-returning statements stream the first result set; everything else
/// reports `@@ROWCOUNT`.
///
/// @example
/// execute_query(&client, stmt, &sender).await?;
pub async fn execute_query(
    client: &SharedMssqlClient,
    stmt: ParsedStatement,
    sender: &ExecSender,
) -> Result<(), Error> {
    let start = Instant::now();
    let mut client = client.lock().await;

    if stmt.returns_values {
        stream_rows(&mut *client, &stmt.statement, sender).await?;
        sender.send(QueryExecEvent::Finished {
            elapsed_ms: start.elapsed().as_millis() as u64,
            affected_rows: 0,
            error: None,
        })?;
    } else {
        let affected_rows = run_counted(&mut *client, &stmt.statement).await?;
        sender.send(QueryExecEvent::Finished {
            elapsed_ms: start.elapsed().as_millis() as u64,
            affected_rows,
            error: None,
        })?;
    }

    Ok(())
}

fn is_single_statement_ddl(sql: &str) -> bool {
    let code = super::parser::code_words(sql);
    let mut words = code.iter().map(String::as_str);
    let verb = words.next().unwrap_or_default();
    let object = words.next().unwrap_or_default();
    let object = if object == "OR" {
        words.nth(1).unwrap_or_default()
    } else {
        object
    };
    matches!(verb, "CREATE" | "ALTER")
        && matches!(
            object,
            "PROCEDURE" | "PROC" | "VIEW" | "FUNCTION" | "TRIGGER" | "SCHEMA" | "RULE" | "DEFAULT"
        )
}

pub(crate) async fn run_counted(client: &mut MssqlClient, sql: &str) -> Result<usize, Error> {
    if is_single_statement_ddl(sql) {
        client
            .simple_query(sql)
            .await
            .map_err(|e| mssql_error("query failed", e))?
            .into_results()
            .await
            .map_err(|e| mssql_error("query failed", e))?;
        return Ok(0);
    }

    let counted = format!("{}\n;SELECT CAST(@@ROWCOUNT AS BIGINT)", sql);
    let results = client
        .simple_query(counted)
        .await
        .map_err(|e| mssql_error("query failed", e))?
        .into_results()
        .await
        .map_err(|e| mssql_error("query failed", e))?;

    let affected = results
        .last()
        .and_then(|rows| rows.first())
        .and_then(|row| row.try_get::<i64, _>(0).ok().flatten())
        .unwrap_or(0);
    Ok(affected.max(0) as usize)
}

async fn stream_rows(
    client: &mut MssqlClient,
    sql: &str,
    sender: &ExecSender,
) -> Result<(), Error> {
    let mut stream = client
        .simple_query(sql)
        .await
        .map_err(|e| mssql_error("query failed", e))?;

    let mut columns_sent = false;
    let mut current_page: Vec<Vec<serde_json::Value>> = Vec::with_capacity(PAGE_SIZE);
    let mut page_count = 0;

    while let Some(item) = stream
        .try_next()
        .await
        .map_err(|e| mssql_error("query failed", e))?
    {
        match item {
            QueryItem::Metadata(meta) if meta.result_index() == 0 => {
                let names: Vec<&str> = meta.columns().iter().map(|c| c.name()).collect();
                send_columns(sender, &names)?;
                columns_sent = true;
            }
            QueryItem::Row(row) if row.result_index() == 0 => {
                current_page.push(row_writer::row_to_json(row));
                if current_page.len() >= PAGE_SIZE {
                    send_page(sender, &current_page, page_count)?;
                    page_count += 1;
                    current_page.clear();
                }
            }
            QueryItem::Metadata(_) | QueryItem::Row(_) => {}
        }
    }

    if !columns_sent {
        send_columns(sender, &[])?;
    }
    if !current_page.is_empty() {
        send_page(sender, &current_page, page_count)?;
    }
    Ok(())
}

/// @name query_all
/// @description Runs a statement and collects the first result set as column
/// names plus JSON rows. Used by export and other one-shot reads.
///
/// @example
/// let (columns, rows) = query_all(&client, "SELECT * FROM [dbo].[users]").await?;
pub async fn query_all(
    client: &SharedMssqlClient,
    sql: &str,
) -> Result<(Vec<String>, Vec<Vec<serde_json::Value>>), Error> {
    let mut client = client.lock().await;
    let mut stream = client
        .simple_query(sql)
        .await
        .map_err(|e| mssql_error("query failed", e))?;

    let mut columns = Vec::new();
    let mut rows = Vec::new();
    while let Some(item) = stream
        .try_next()
        .await
        .map_err(|e| mssql_error("query failed", e))?
    {
        match item {
            QueryItem::Metadata(meta) if meta.result_index() == 0 => {
                columns = meta
                    .columns()
                    .iter()
                    .map(|c| c.name().to_string())
                    .collect();
            }
            QueryItem::Row(row) if row.result_index() == 0 => {
                rows.push(row_writer::row_to_json(row));
            }
            QueryItem::Metadata(_) | QueryItem::Row(_) => {}
        }
    }
    Ok((columns, rows))
}

fn send_columns(sender: &ExecSender, names: &[&str]) -> Result<(), Error> {
    let columns_json = serde_json::to_string(names)?;
    sender.send(QueryExecEvent::TypesResolved {
        columns: RawValue::from_string(columns_json)?,
    })?;
    Ok(())
}

fn send_page(
    sender: &ExecSender,
    rows: &[Vec<serde_json::Value>],
    page_index: usize,
) -> Result<(), Error> {
    let page: Page = RawValue::from_string(serde_json::to_string(rows)?)?;
    sender.send(QueryExecEvent::Page {
        page_amount: page_index + 1,
        page,
    })?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_batch_only_ddl() {
        assert!(is_single_statement_ddl("CREATE VIEW v AS SELECT 1"));
        assert!(is_single_statement_ddl(
            "create or alter procedure p as select 1"
        ));
        assert!(is_single_statement_ddl(
            "ALTER FUNCTION f() RETURNS INT AS BEGIN RETURN 1 END"
        ));
        assert!(is_single_statement_ddl(
            "-- create proc\nCREATE PROCEDURE p @a INT AS INSERT INTO t VALUES (@a)"
        ));
        assert!(is_single_statement_ddl(
            "/* header */ CREATE VIEW v AS SELECT 1"
        ));
        assert!(!is_single_statement_ddl("CREATE TABLE t (id INT)"));
        assert!(!is_single_statement_ddl("UPDATE t SET a = 1"));
    }
}
