use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::{
    database::{
        adapter::result_write::ResultWrite,
        connection_repository::ConnectionRepository,
        maintenance::{DumpResult, SoftDeleteResult, TruncateResult},
        schema_updates::recount_table,
        services::mutation::{CellUpdate, ExportFormat, MutationResult, MutationService},
    },
    error::Error,
    AppState,
};

fn mutation_service<'a>(state: &'a AppState) -> MutationService<'a> {
    MutationService {
        connection_repo: state,
        schemas: &state.schemas,
    }
}

/// Engines without a transaction around a batch can have saved part of it.
fn recount_after_failed_batch(
    app: &AppHandle,
    state: &AppState,
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
) {
    let may_be_partly_saved = state
        .get_write_adapter(connection_id)
        .is_ok_and(|adapter| !adapter.batches_are_atomic());
    if may_be_partly_saved {
        recount_table(app, connection_id, table_name, schema_name);
    }
}

#[tauri::command]
#[specta::specta]
pub async fn insert_row(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    row_data: serde_json::Map<String, serde_json::Value>,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    svc.insert_row(connection_id, table_name, schema_name, row_data)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn write_result_row(
    connection_id: Uuid,
    write: ResultWrite,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    svc.write_result_row(connection_id, write).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_cell(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    primary_key_value: serde_json::Value,
    column_name: String,
    new_value: serde_json::Value,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    svc.update_cell(
        connection_id,
        table_name,
        schema_name,
        primary_key_column,
        primary_key_value,
        column_name,
        new_value,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn update_cells(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    cells: Vec<CellUpdate>,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    svc.update_cells(
        connection_id,
        table_name,
        schema_name,
        primary_key_column,
        cells,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn insert_rows(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    rows: Vec<serde_json::Map<String, serde_json::Value>>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    let result = svc
        .insert_rows(connection_id, table_name.clone(), schema_name.clone(), rows)
        .await;
    if matches!(&result, Err(error) if !matches!(error, Error::NotSaved(_))) {
        recount_table(&app, connection_id, table_name, schema_name);
    }
    result
}

#[tauri::command]
#[specta::specta]
pub async fn duplicate_rows(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    primary_key_values: Vec<serde_json::Value>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    let result = svc
        .duplicate_rows(
            connection_id,
            table_name.clone(),
            schema_name.clone(),
            primary_key_column,
            primary_key_values,
        )
        .await;
    if result.is_err() {
        recount_after_failed_batch(&app, state.inner(), connection_id, table_name, schema_name);
    }
    result
}

#[tauri::command]
#[specta::specta]
pub async fn get_blob_bytes(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    primary_key_value: serde_json::Value,
    column_name: String,
    state: State<'_, AppState>,
) -> Result<Vec<u8>, Error> {
    let svc = mutation_service(state.inner());
    svc.get_blob_bytes(
        connection_id,
        table_name,
        schema_name,
        primary_key_column,
        primary_key_value,
        column_name,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn delete_rows(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    primary_key_values: Vec<serde_json::Value>,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    svc.delete_rows(
        connection_id,
        table_name,
        schema_name,
        primary_key_column,
        primary_key_values,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn duplicate_row(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    primary_key_value: serde_json::Value,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    svc.duplicate_row(
        connection_id,
        table_name,
        schema_name,
        primary_key_column,
        primary_key_value,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn export_table(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    format: ExportFormat,
    limit: Option<u32>,
    where_clause: Option<String>,
    order_by: Option<String>,
    state: State<'_, AppState>,
) -> Result<String, Error> {
    let svc = mutation_service(state.inner());
    svc.export_table(
        connection_id,
        table_name,
        schema_name,
        format,
        limit,
        where_clause,
        order_by,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn soft_delete_rows(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    primary_key_values: Vec<serde_json::Value>,
    soft_delete_column: Option<String>,
    state: State<'_, AppState>,
) -> Result<SoftDeleteResult, Error> {
    let svc = mutation_service(state.inner());
    svc.soft_delete_rows(
        connection_id,
        table_name,
        schema_name,
        primary_key_column,
        primary_key_values,
        soft_delete_column,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn undo_soft_delete(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    primary_key_column: String,
    primary_key_values: Vec<serde_json::Value>,
    soft_delete_column: String,
    state: State<'_, AppState>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    svc.undo_soft_delete(
        connection_id,
        table_name,
        schema_name,
        primary_key_column,
        primary_key_values,
        soft_delete_column,
    )
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn truncate_table(
    connection_id: Uuid,
    table_name: String,
    schema_name: Option<String>,
    cascade: Option<bool>,
    state: State<'_, AppState>,
) -> Result<TruncateResult, Error> {
    let svc = mutation_service(state.inner());
    svc.truncate_table(connection_id, table_name, schema_name, cascade)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn truncate_database(
    connection_id: Uuid,
    schema_name: Option<String>,
    confirm: bool,
    state: State<'_, AppState>,
) -> Result<TruncateResult, Error> {
    let svc = mutation_service(state.inner());
    svc.truncate_database(connection_id, schema_name, confirm)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn dump_database(
    connection_id: Uuid,
    output_path: String,
    state: State<'_, AppState>,
) -> Result<DumpResult, Error> {
    let svc = mutation_service(state.inner());
    svc.dump_database(connection_id, output_path).await
}

#[tauri::command]
#[specta::specta]
pub async fn execute_batch(
    connection_id: Uuid,
    statements: Vec<String>,
    state: State<'_, AppState>,
    refresher: State<'_, crate::database::RowCountRefresher>,
) -> Result<MutationResult, Error> {
    let svc = mutation_service(state.inner());
    let result = svc.execute_batch(connection_id, statements).await;
    crate::database::schema_persistence::forget_schema(&state.storage, connection_id);
    refresher.cancel(connection_id);
    result
}
