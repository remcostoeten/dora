use tauri::State;
use uuid::Uuid;

use crate::{
    database::{
        duckdb::file_source::DataFileSourceEntry,
        duckdb::import_files::ImportFilesIntoDuckDbResult,
        duckdb::save_session::SaveDataFileSessionResult,
        services::{
            connection::{record_last_connected, ConnectionService},
            query::QueryService,
        },
        types::{ConnectionInfo, DatabaseConnectResult, DatabaseInfo},
    },
    error::Error,
    storage::ConnectionHistoryEntry,
    AppState,
};

#[tauri::command]
#[specta::specta]
pub async fn add_connection(
    name: String,
    database_info: DatabaseInfo,
    color: Option<i32>,
    state: State<'_, AppState>,
) -> Result<ConnectionInfo, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.add_connection(name, database_info, color).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_connection(
    conn_id: Uuid,
    name: String,
    database_info: DatabaseInfo,
    clear_password: bool,
    color: Option<i32>,
    state: State<'_, AppState>,
    refresher: State<'_, crate::database::RowCountRefresher>,
) -> Result<ConnectionInfo, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    let info = svc
        .update_connection(conn_id, name, database_info, clear_password, color)
        .await?;
    // A config change may point at a different database entirely; a cached
    // schema from the old target must not survive the reconnect.
    state.schemas.remove(&conn_id);
    crate::database::schema_persistence::forget_schema(&state.storage, conn_id);
    refresher.cancel(conn_id);
    Ok(info)
}

#[tauri::command]
#[specta::specta]
pub async fn update_connection_color(
    connection_id: Uuid,
    color: Option<i32>,
    state: State<'_, AppState>,
) -> Result<(), Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.update_connection_color(connection_id, color).await
}

#[tauri::command]
#[specta::specta]
pub async fn connect_to_database(
    connection_id: Uuid,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    monitor: State<'_, crate::database::ConnectionMonitor>,
    certificates: State<'_, crate::database::Certificates>,
) -> Result<DatabaseConnectResult, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    let started = std::time::Instant::now();
    let outcome = svc
        .open_connection(&monitor, &certificates, connection_id)
        .await?;
    if outcome.opened {
        crate::database::perf_metrics::record("connection_open", started, connection_id);
        super::run_off_reply_path(&app, move |state| {
            record_last_connected(&state.storage, connection_id);
        });
    }
    Ok(outcome.result)
}

#[tauri::command]
#[specta::specta]
pub async fn get_data_file_source_status(
    connection_id: Uuid,
    state: State<'_, AppState>,
) -> Result<Vec<DataFileSourceEntry>, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.get_data_file_source_status(connection_id)
}

#[tauri::command]
#[specta::specta]
pub async fn retry_data_file_registration(
    connection_id: Uuid,
    state: State<'_, AppState>,
    monitor: State<'_, crate::database::ConnectionMonitor>,
    certificates: State<'_, crate::database::Certificates>,
) -> Result<DatabaseConnectResult, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.retry_data_file_registration(&monitor, &certificates, connection_id)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn save_data_file_session_as_duckdb(
    connection_id: Uuid,
    destination_path: String,
    overwrite: bool,
    state: State<'_, AppState>,
) -> Result<SaveDataFileSessionResult, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.save_data_file_session_as_duckdb(connection_id, destination_path, overwrite)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn import_files_into_duckdb(
    connection_id: Uuid,
    file_paths: Vec<String>,
    state: State<'_, AppState>,
) -> Result<ImportFilesIntoDuckDbResult, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.import_files_into_duckdb(connection_id, file_paths)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn disconnect_from_database(
    connection_id: Uuid,
    state: State<'_, AppState>,
    live_monitor: State<'_, crate::database::LiveMonitorManager>,
    monitor: State<'_, crate::database::ConnectionMonitor>,
    refresher: State<'_, crate::database::RowCountRefresher>,
) -> Result<(), Error> {
    live_monitor.stop_monitors_for_connection(connection_id);
    state.stmt_manager.cancel_connection_queries(connection_id);
    refresher.cancel(connection_id);
    state.schemas.remove(&connection_id);

    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.disconnect_from_database(&monitor, connection_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_connections(state: State<'_, AppState>) -> Result<Vec<ConnectionInfo>, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.get_connections().await
}

#[tauri::command]
#[specta::specta]
pub async fn remove_connection(
    connection_id: Uuid,
    state: State<'_, AppState>,
    monitor: State<'_, crate::database::ConnectionMonitor>,
    refresher: State<'_, crate::database::RowCountRefresher>,
) -> Result<(), Error> {
    state.stmt_manager.cancel_connection_queries(connection_id);
    refresher.cancel(connection_id);
    state.schemas.remove(&connection_id);
    crate::database::schema_persistence::forget_schema(&state.storage, connection_id);
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.remove_connection(&monitor, connection_id).await
}

#[tauri::command]
#[specta::specta]
pub async fn test_connection(
    database_info: DatabaseInfo,
    connection_id: Option<Uuid>,
    certificates: State<'_, crate::database::Certificates>,
) -> Result<bool, Error> {
    ConnectionService::test_connection(database_info, connection_id, &certificates).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_engine_version(database_info: DatabaseInfo) -> Result<Option<String>, Error> {
    crate::database::engine_version::engine_version(database_info).await
}

#[tauri::command]
#[specta::specta]
pub async fn initialize_connections(state: State<'_, AppState>) -> Result<(), Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.initialize_connections().await
}

#[tauri::command]
#[specta::specta]
pub async fn get_recent_connections(
    limit: Option<u32>,
    state: State<'_, AppState>,
) -> Result<Vec<ConnectionInfo>, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.get_recent_connections(limit).await
}

#[tauri::command]
#[specta::specta]
pub async fn get_connection_history(
    db_type_filter: Option<String>,
    success_filter: Option<bool>,
    limit: Option<i64>,
    state: State<'_, AppState>,
) -> Result<Vec<ConnectionHistoryEntry>, Error> {
    let svc = QueryService {
        connection_repo: state.inner(),
        storage: &state.storage,
        stmt_manager: &state.stmt_manager,
    };
    svc.get_connection_history(db_type_filter, success_filter, limit)
        .await
}

#[tauri::command]
#[specta::specta]
pub async fn set_connection_pin(
    connection_id: Uuid,
    pin: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.set_connection_pin(connection_id, pin).await
}

#[tauri::command]
#[specta::specta]
pub async fn verify_pin_and_get_credentials(
    connection_id: Uuid,
    pin: String,
    state: State<'_, AppState>,
) -> Result<Option<String>, Error> {
    let svc = ConnectionService {
        connections: &state.connections,
        storage: &state.storage,
    };
    svc.verify_pin_and_get_credentials(connection_id, pin).await
}
