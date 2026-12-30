mod auth;
mod commands;
mod secrets;
mod state;

use std::path::PathBuf;

use outnote_core::Database;
use tauri::Manager;

use crate::secrets::SecretStore;
use crate::state::AppState;

fn resolve_data_dir(app: &tauri::App) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("outnote"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = resolve_data_dir(app);
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("outnote.db");
            let db = Database::open(&db_path)?;
            let secrets = SecretStore::new(data_dir.join("secrets.json"));
            app.manage(AppState::new(db, db_path, data_dir, secrets));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::list_workspaces,
            commands::add_local_workspace,
            commands::add_outline_api_workspace,
            commands::add_outline_sso_workspace,
            commands::update_workspace_token,
            commands::delete_workspace,
            commands::sync_workspace,
            commands::list_collections,
            commands::list_all_collections,
            commands::create_collection,
            commands::list_notes,
            commands::get_note,
            commands::create_note,
            commands::update_note,
            commands::move_note,
            commands::set_note_pinned,
            commands::set_note_published,
            commands::list_workspace_users,
            commands::list_workspace_groups,
            commands::list_backlinks,
            commands::delete_note,
            commands::export_note_markdown,
            commands::search_notes,
            commands::list_tags,
            commands::get_conflict,
            commands::resolve_conflict,
            commands::upload_image,
            commands::get_attachment_data_url,
            commands::get_settings,
            commands::save_settings,
            commands::start_outline_sso_login,
            commands::complete_outline_sso_login,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OutNote");
}
