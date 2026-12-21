use std::sync::Arc;

use tauri::State;
use uuid::Uuid;

use crate::{
    database::{
        metadata::DatabaseMetadata,
        row_count_refresher::{pending_counts, RowCountRefresher},
        services::metadata::MetadataService,
        types::DatabaseSchema,
    },
    error::Error,
    AppState,
};

#[tauri::command]
#[specta::specta]
pub async fn resolve_postgres_relation(
    connection_id: Uuid,
    identifier: String,
    state: State<'_, AppState>,
) -> Result<(String, String, String, bool), Error> {
    let client = {
        let connection = state
            .connections
            .get(&connection_id)
            .ok_or_else(|| Error::Internal("Connection not found".into()))?;
        match &connection.value().database {
            crate::database::types::Database::Postgres {
                client: Some(client),
                ..
            } => Arc::clone(client),
            _ => return Err(Error::Internal("Postgres connection is not active".into())),
        }
    };
    let row = client
        .query_one(
            "SELECT n.nspname::text, c.relname::text, c.relkind::text,
                EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent = c.oid)
         FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
         WHERE c.oid = pg_catalog.to_regclass($1)",
            &[&identifier],
        )
        .await?;
    Ok((
        row.try_get(0)?,
        row.try_get(1)?,
        row.try_get(2)?,
        row.try_get(3)?,
    ))
}

#[tauri::command]
#[specta::specta]
pub async fn get_database_schema(
    connection_id: Uuid,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    refresher: State<'_, RowCountRefresher>,
) -> Result<Arc<DatabaseSchema>, Error> {
    let svc = MetadataService {
        connections: &state.connections,
        schemas: &state.schemas,
        schema_locks: &state.schema_locks,
    };
    // A cache miss means an introspection just ran; mirror its result to disk
    // so the next cold start can paint the sidebar before connecting. The
    // mirror is a serialize, an encrypt and a synced write, so it runs off the
    // reply path, and it writes whatever the cache holds by then: nothing if
    // the schema was invalidated, the patched copy if row counts already landed.
    let was_cached = state.schemas.contains_key(&connection_id);
    let schema = svc.get_database_schema(connection_id).await?;
    if !was_cached {
        super::run_off_reply_path(&app, move |state| {
            let cached = state
                .schemas
                .get(&connection_id)
                .map(|entry| Arc::clone(entry.value()));
            if let Some(cached) = cached {
                crate::database::schema_persistence::persist_schema(
                    &state.storage,
                    connection_id,
                    &cached,
                );
            }
        });
    }
    refresher.schedule(connection_id, pending_counts(&schema));
    Ok(schema)
}

#[tauri::command]
#[specta::specta]
pub async fn get_database_metadata(
    connection_id: Uuid,
    state: State<'_, AppState>,
) -> Result<DatabaseMetadata, Error> {
    let svc = MetadataService {
        connections: &state.connections,
        schemas: &state.schemas,
        schema_locks: &state.schema_locks,
    };
    svc.get_database_metadata(connection_id).await
}
