use std::time::Duration;

use tauri::State;
use uuid::Uuid;

use crate::{
    database::{
        services::query::QueryService,
        types::{QueryEvent, QueryStatus, StatementInfo, StatementResult},
    },
    error::Error,
    storage::QueryHistoryEntry,
    AppState,
};

#[tauri::command]
#[specta::specta]
pub async fn cancel_query(state: State<'_, AppState>) -> Result<(), Error> {
    state.stmt_manager.cancel_active_queries();
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn cancel_queries(
    query_ids: Vec<usize>,
    state: State<'_, AppState>,
) -> Result<(), Error> {
    state.stmt_manager.cancel_queries(&query_ids);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn start_query(
    connection_id: Uuid,
    query: &str,
    state: State<'_, AppState>,
) -> Result<Vec<usize>, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.start_query(connection_id, query).await
}

/// Runs a query and replies once its first statement has finished, carrying
/// the columns, the first page and the counts in that one response.
#[tauri::command]
#[specta::specta]
pub async fn run_query(
    connection_id: Uuid,
    query: &str,
    timeout_ms: u64,
    state: State<'_, AppState>,
) -> Result<StatementResult, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.run_query(connection_id, query, Duration::from_millis(timeout_ms))
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn start_query_stream(
    connection_id: Uuid,
    query: &str,
    on_event: tauri::ipc::Channel<QueryEvent>,
    state: State<'_, AppState>,
) -> Result<Vec<usize>, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.start_query_stream(connection_id, query, on_event).await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_query(
    query_id: usize,
    state: State<'_, AppState>,
) -> Result<StatementInfo, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.fetch_query(query_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn fetch_page(
    query_id: usize,
    page_index: usize,
    state: State<'_, AppState>,
) -> Result<Option<serde_json::Value>, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    let raw = svc.fetch_page(query_id, page_index).await?;
    Ok(raw.map(|r| serde_json::from_str(r.get()).unwrap_or(serde_json::Value::Null)))
}

#[tauri::command]
#[specta::specta]
pub async fn get_query_status(
    query_id: usize,
    state: State<'_, AppState>,
) -> Result<QueryStatus, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.get_query_status(query_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_page_count(query_id: usize, state: State<'_, AppState>) -> Result<usize, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.get_page_count(query_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_columns(
    query_id: usize,
    state: State<'_, AppState>,
) -> Result<Option<serde_json::Value>, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    let raw = svc.get_columns(query_id).await?;
    Ok(raw.map(|r| serde_json::from_str(r.get()).unwrap_or(serde_json::Value::Null)))
}

#[tauri::command]
#[specta::specta]
pub async fn save_query_to_history(
    connection_id: String,
    query: String,
    duration_ms: Option<u64>,
    status: String,
    row_count: u64,
    error_message: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.save_query_to_history(
        connection_id,
        query,
        duration_ms,
        status,
        row_count,
        error_message,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn get_query_history(
    connection_id: String,
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Vec<QueryHistoryEntry>, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.get_query_history(connection_id, limit).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_recent_queries(
    connection_id: Option<String>,
    limit: Option<u32>,
    status_filter: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<QueryHistoryEntry>, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.get_recent_queries(connection_id, limit, status_filter)
        .await
}
