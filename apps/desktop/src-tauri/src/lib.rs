#![warn(clippy::unwrap_used)]
#![cfg_attr(test, allow(clippy::unwrap_used))]

#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

mod bindings;
pub mod commands;
pub mod commands_system;
pub mod config;
pub mod crash;
pub mod credential_storage;
pub mod credentials;
pub mod database;
mod docker;
mod error;
pub mod http;
mod init;
mod integrations;
pub mod kv;
#[cfg(target_os = "linux")]
pub mod linux_renderer;
pub mod mcp;
mod observability;
mod ollama_installer;
mod storage;
mod test_queries;
pub mod utils;
mod window;

use std::sync::{Arc, RwLock};

use dashmap::DashMap;
use tauri::Manager;
use uuid::Uuid;
pub mod security;
use crate::{
    commands_system::CommandRegistry,
    database::{
        stmt_manager::StatementManager,
        types::{DatabaseConnection, DatabaseSchema},
        ConnectionMonitor,
    },
    storage::Storage,
};
pub use error::{Error, Result};

#[derive(Debug)]
pub struct AppState {
    pub connections: DashMap<Uuid, DatabaseConnection>,
    pub kv_connections: DashMap<Uuid, kv::KvConnection>,
    pub schemas: DashMap<Uuid, Arc<DatabaseSchema>>,
    /// Per-connection introspection locks: two concurrent schema reads for the
    /// same connection must run one introspection, not two.
    pub schema_locks: DashMap<Uuid, Arc<tokio::sync::Mutex<()>>>,
    /// SQLite database for application data
    pub storage: Storage,
    pub stmt_manager: StatementManager,
    /// Command registry with keyboard shortcuts
    pub command_registry: RwLock<CommandRegistry>,
    /// Cancellation flags keyed by AI request id, set by the abort command and observed by the streaming loop.
    pub ai_cancel_flags: DashMap<String, Arc<std::sync::atomic::AtomicBool>>,
    /// Cancellation flags keyed by Ollama pull request id.
    pub ollama_cancel_flags: DashMap<String, Arc<std::sync::atomic::AtomicBool>>,
    /// Cancellation flags keyed by Ollama install request id.
    pub ollama_install_cancel_flags: DashMap<String, Arc<std::sync::atomic::AtomicBool>>,
}

impl AppState {
    pub fn new() -> Result<Self> {
        let config = config::AppConfig::load()?;
        let db_path = config.resolve_active_path()?;

        let storage = Storage::new(db_path)?;

        // Initialize command registry and load custom shortcuts from database
        let mut command_registry = CommandRegistry::new();
        if let Err(e) = commands_system::load_custom_shortcuts(&storage, &mut command_registry) {
            log::warn!("Failed to load custom shortcuts: {}", e);
        }

        let state = Self {
            connections: DashMap::new(),
            kv_connections: DashMap::new(),
            schemas: DashMap::new(),
            schema_locks: DashMap::new(),
            storage,
            stmt_manager: StatementManager::new(),
            command_registry: RwLock::new(command_registry),
            ai_cancel_flags: DashMap::new(),
            ollama_cancel_flags: DashMap::new(),
            ollama_install_cancel_flags: DashMap::new(),
        };
        credential_storage::warm_up();
        Ok(state)
    }
}

#[allow(clippy::missing_panics_doc)]
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    let crash_dir = crash::crash_dir(&context.config().identifier);
    if let Some(dir) = crash_dir.clone() {
        crash::install_panic_hook(dir);
    }

    // Release builds must not read a .env near the working directory: it can set DORA_DUCKDB_HELPER or DORA_OAUTH_PROXY_BASE.
    #[cfg(debug_assertions)]
    let _ = dotenvy::dotenv();

    // Set up `tracing` before anything else so startup events are captured.
    observability::init();

    #[cfg(target_os = "linux")]
    linux_renderer::log_decision();

    // Install ring as the default crypto provider for rustls
    rustls::crypto::ring::default_provider()
        .install_default()
        .expect("Failed to install rustls crypto provider");

    let app_state = match AppState::new() {
        Ok(app_state) => app_state,
        Err(e) => {
            eprintln!("Error initializing app state: {}", e);
            std::process::exit(1);
        }
    };
    if let Err(error) = app_state.storage.recover_interrupted_agent_proposals() {
        log::warn!("Failed to recover agent proposals: {error}");
    }
    let certificates = database::Certificates::new();

    tauri::Builder::default()
        .manage(app_state)
        .manage(certificates)
        .manage(docker::DockerSessions::default())
        .manage(crash::CrashReporter::new(crash_dir))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            #[cfg(debug_assertions)]
            if std::env::var_os("DORA_DEBUG_FORCE_PANIC").is_some() {
                panic!("Forced panic from DORA_DEBUG_FORCE_PANIC");
            }

            #[cfg(debug_assertions)]
            {
                match std::panic::catch_unwind(|| crate::bindings::export_ts_bindings()) {
                    Ok(_) => log::info!("TypeScript bindings exported successfully"),
                    Err(_) => log::error!("Failed to export TypeScript bindings"),
                }
            }

            log::info!("Creating main window");
            init::build_window(app)?;
            log::info!("Main window setup complete");
            #[cfg(target_os = "linux")]
            {
                use tauri::Listener;
                app.listen(linux_renderer::FIRST_PAINT_EVENT, |_| {
                    linux_renderer::confirm_first_paint()
                });
                linux_renderer::watch_first_paint(app.handle().clone());
            }
            init::build_menu(app)?;

            let handle = app.handle();
            let monitor = ConnectionMonitor::new(handle.clone());
            let live_monitor = crate::database::LiveMonitorManager::new(handle.clone());
            let row_count_refresher = crate::database::RowCountRefresher::new(handle.clone());
            handle.manage(monitor);
            handle.manage(live_monitor);
            handle.manage(row_count_refresher);

            let settled_app = handle.clone();
            handle
                .state::<AppState>()
                .stmt_manager
                .on_statement_settled(Arc::new(move |connection_id, effect, outcome| {
                    database::schema_updates::apply_settled_statement(
                        &settled_app,
                        connection_id,
                        effect,
                        outcome,
                    );
                }));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::kv::kv_add_connection,
            commands::kv::kv_update_connection,
            commands::kv::kv_test_connection,
            commands::kv::kv_connect,
            commands::kv::kv_disconnect,
            commands::kv::kv_get_connections,
            commands::kv::kv_remove_connection,
            commands::kv::kv_scan,
            commands::kv::kv_read,
            commands::kv::kv_delete_key,
            commands::kv::kv_set_ttl,
            commands::kv::kv_set_string,
            commands::kv::kv_hash_set,
            commands::kv::kv_hash_delete,
            commands::kv::kv_list_set,
            commands::kv::kv_list_push,
            commands::kv::kv_list_remove_at,
            commands::kv::kv_set_add,
            commands::kv::kv_set_remove,
            commands::kv::kv_sorted_set_add,
            commands::kv::kv_sorted_set_remove,
            commands::kv::kv_execute_raw,
            commands::kv::kv_get_command_history,
            // Database commands
            database::commands::bootstrap,
            database::commands::test_connection,
            database::commands::get_engine_version,
            database::commands::add_connection,
            database::commands::update_connection,
            database::commands::update_connection_color,
            database::commands::connect_to_database,
            database::commands::get_data_file_source_status,
            database::commands::retry_data_file_registration,
            database::commands::save_data_file_session_as_duckdb,
            database::commands::import_files_into_duckdb,
            database::commands::disconnect_from_database,
            database::commands::cancel_query,
            database::commands::cancel_queries,
            database::commands::start_query,
            database::commands::run_query,
            database::commands::start_query_stream,
            database::commands::fetch_query,
            database::commands::fetch_page,
            database::commands::get_query_status,
            database::commands::get_page_count,
            database::commands::get_columns,
            database::commands::get_connections,
            database::commands::remove_connection,
            database::commands::initialize_connections,
            database::commands::save_query_to_history,
            database::commands::get_query_history,
            database::commands::start_live_monitor,
            database::commands::stop_live_monitor,
            database::commands::resolve_postgres_relation,
            database::commands::write_result_row,
            database::commands::get_database_schema,
            database::commands::save_script,
            database::commands::update_script,
            database::commands::get_scripts,
            database::commands::delete_script,
            database::commands::save_session_state,
            database::commands::get_session_state,
            database::commands::get_setting,
            database::commands::set_setting,
            database::commands::get_agent_settings,
            database::commands::set_agent_enabled,
            database::commands::list_agent_connections,
            database::commands::set_agent_grant,
            database::commands::list_agent_proposals,
            database::commands::approve_agent_proposal,
            database::commands::reject_agent_proposal,
            database::commands::list_agent_activity,
            database::commands::get_agent_setup_info,
            database::commands::get_connection_history,
            database::commands::supabase_save_token,
            database::commands::supabase_oauth_connect,
            database::commands::supabase_list_projects,
            database::commands::supabase_account,
            database::commands::supabase_pooler_host,
            database::commands::supabase_disconnect,
            database::commands::supabase_is_connected,
            database::commands::supabase_save_project_password,
            database::commands::supabase_get_project_password,
            database::commands::turso_save_token,
            database::commands::turso_list_databases,
            database::commands::turso_create_token,
            database::commands::turso_disconnect,
            database::commands::turso_is_connected,
            database::commands::turso_cli_available,
            database::commands::turso_mint_token,
            database::commands::turso_install_cli,
            database::commands::turso_cli_logged_in,
            database::commands::turso_cli_login,
            database::commands::turso_account,
            database::commands::posthog_save_credentials,
            database::commands::posthog_run_query,
            database::commands::posthog_config,
            database::commands::posthog_disconnect,
            database::commands::posthog_is_connected,
            database::commands::neon_save_token,
            database::commands::neon_list_organizations,
            database::commands::neon_list_projects,
            database::commands::neon_list_branches,
            database::commands::neon_list_branch_databases,
            database::commands::neon_list_branch_roles,
            database::commands::neon_account,
            database::commands::neon_create_connection_uri,
            database::commands::neon_disconnect,
            database::commands::neon_is_connected,
            database::commands::cloudflare_save_token,
            database::commands::cloudflare_list_accounts,
            database::commands::cloudflare_list_databases,
            database::commands::cloudflare_account,
            database::commands::cloudflare_disconnect,
            database::commands::cloudflare_is_connected,
            database::commands::xata_save_token,
            database::commands::xata_list_databases,
            database::commands::xata_build_connection_string,
            database::commands::xata_account,
            database::commands::xata_disconnect,
            database::commands::xata_is_connected,
            database::commands::planetscale_save_token,
            database::commands::planetscale_account,
            database::commands::planetscale_list_databases,
            database::commands::planetscale_list_branches,
            database::commands::planetscale_create_password,
            database::commands::planetscale_disconnect,
            database::commands::planetscale_is_connected,
            database::commands::vercel_save_token,
            database::commands::vercel_list_stores,
            database::commands::vercel_account,
            database::commands::vercel_disconnect,
            database::commands::vercel_is_connected,
            // Mutation API commands
            database::commands::update_cell,
            database::commands::update_cells,
            database::commands::insert_rows,
            database::commands::duplicate_rows,
            database::commands::get_blob_bytes,
            database::commands::delete_rows,
            database::commands::insert_row,
            database::commands::duplicate_row,
            database::commands::execute_batch,
            database::commands::export_table,
            // Metadata commands
            database::commands::get_database_metadata,
            crate::database::perf_metrics::get_perf_report,
            crate::database::perf_metrics::clear_perf_samples,
            // Soft delete commands
            database::commands::soft_delete_rows,
            database::commands::undo_soft_delete,
            // Truncate commands
            database::commands::truncate_table,
            database::commands::truncate_database,
            // Dump commands
            database::commands::dump_database,
            // Recent queries/connections
            database::commands::get_recent_queries,
            database::commands::get_recent_connections,
            database::commands::set_connection_pin,
            database::commands::verify_pin_and_get_credentials,
            // Snippet commands
            database::commands::get_snippets,
            database::commands::save_snippet,
            database::commands::update_snippet,
            database::commands::delete_snippet,
            database::commands::seed_system_snippets,
            // Snippet folder commands
            database::commands::get_snippet_folders,
            database::commands::create_snippet_folder,
            database::commands::update_snippet_folder,
            database::commands::delete_snippet_folder,
            // Seeding commands
            database::commands::seed_table,
            // Query Builder commands
            database::commands::parse_sql,
            database::commands::build_sql,
            // Schema Export commands
            database::commands::export_schema_sql,
            database::commands::export_schema_drizzle,
            // AI commands
            database::commands::ai_complete,
            database::commands::ai_complete_stream,
            database::commands::ai_set_provider,
            database::commands::ai_get_provider,
            database::commands::ai_get_config,
            database::commands::ai_set_config,
            database::commands::ai_get_status,
            database::commands::ai_list_provider_models,
            database::commands::ai_resolve_provider_model,
            database::commands::ai_get_usage_summary,
            database::commands::ai_set_gemini_key,
            database::commands::ai_configure_ollama,
            database::commands::ai_get_ollama_status,
            database::commands::ai_list_ollama_catalog,
            database::commands::ai_pull_ollama_model,
            database::commands::ai_cancel_ollama_pull,
            database::commands::ai_delete_ollama_model,
            database::commands::ai_list_ollama_models,
            database::commands::ai_install_ollama,
            database::commands::ai_cancel_ollama_install,
            database::commands::ai_start_ollama,
            database::commands::ai_groq_status,
            database::commands::ai_abort_stream,
            database::commands::ai_keys_list,
            database::commands::ai_keys_add,
            database::commands::ai_keys_delete,
            database::commands::ai_keys_set_active,
            database::commands::ai_keys_test,
            database::commands::ai_keys_test_provider,
            database::commands::ai_keys_test_raw,
            // Window commands
            window::commands::minimize_window,
            window::commands::maximize_window,
            window::commands::close_window,
            window::commands::open_sqlite_db,
            window::commands::save_sqlite_db,
            window::commands::open_file,
            window::commands::open_text_file_dialog,
            window::commands::save_text_file_dialog,
            window::commands::save_binary_file_dialog,
            window::commands::open_data_files,
            window::commands::probe_database_file,
            window::commands::pick_folder,
            window::commands::read_project_file,
            window::commands::list_dir,
            // Commands system
            commands_system::get_all_commands,
            commands_system::get_command,
            commands_system::update_command_shortcut,
            commands_system::get_custom_shortcuts,
            // Test queries
            test_queries::populate_test_queries_command,
            // Utils
            utils::check_tcp_port,
            // Storage management
            database::commands::list_databases,
            database::commands::get_active_storage_path,
            database::commands::switch_storage,
            database::commands::register_database,
            database::commands::create_database,
            database::commands::reset_storage,
            commands::credential_storage::get_credential_storage_status,
            commands::credential_storage::get_keyring_install_plan,
            commands::credential_storage::install_credential_keyring,
            commands::build_cache::get_build_cache_stats,
            commands::build_cache::clean_build_cache,
            commands::build_cache::open_build_cache_folder,
            docker::docker_info,
            docker::docker_list_containers,
            docker::docker_inspect_containers,
            docker::docker_container_logs,
            docker::docker_container_action,
            docker::docker_remove_container,
            docker::docker_pull_image,
            docker::docker_image_exists,
            docker::docker_exec,
            docker::docker_system_df,
            docker::docker_copy_file_to_container,
            docker::docker_create_database_container,
            docker::docker_stream_logs,
            docker::docker_stream_stats,
            docker::docker_open_terminal,
            docker::docker_session_write,
            docker::docker_session_end,
            crash::get_pending_crash_report,
            crash::acknowledge_crash_report,
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|_app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                crate::ollama_installer::stop_managed_server();
            }
        });
}
