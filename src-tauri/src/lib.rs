mod auth;
mod commands;
mod secrets;
mod state;

use std::path::PathBuf;

use outnote_core::Database;
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

use crate::secrets::SecretStore;
use crate::state::AppState;

fn resolve_data_dir(app: &tauri::App) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("outnote"))
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let data_dir = resolve_data_dir(app);
            std::fs::create_dir_all(&data_dir)?;
            let db_path = data_dir.join("outnote.db");
            let db = Database::open(&db_path)?;
            let secrets = SecretStore::new(data_dir.join("secrets.json"));
            app.manage(AppState::new(db, db_path, data_dir, secrets));

            // Best-effort global Quick Capture hotkey (never panic if already bound or headless)
            let _ = app.global_shortcut().on_shortcut(
                "CommandOrControl+Alt+Space",
                |handle, _sc, event| {
                    if event.state() == ShortcutState::Pressed {
                        show_main_window(handle);
                        let _ = handle.emit("outnote-quick-capture", ());
                    }
                },
            );

            // Best-effort native System Tray
            if let (Ok(show_item), Ok(capture_item), Ok(daily_item), Ok(quit_item)) = (
                MenuItemBuilder::with_id("show", "Show OutNote").build(app),
                MenuItemBuilder::with_id("quick_capture", "Quick Capture (Ctrl+Alt+Space)")
                    .build(app),
                MenuItemBuilder::with_id("daily_note", "Today's Daily Note").build(app),
                MenuItemBuilder::with_id("quit", "Quit OutNote").build(app),
            ) {
                if let Ok(menu) = MenuBuilder::new(app)
                    .items(&[&show_item, &capture_item, &daily_item, &quit_item])
                    .build()
                {
                    let mut tray = TrayIconBuilder::with_id("outnote-tray")
                        .menu(&menu)
                        .tooltip("OutNote")
                        .show_menu_on_left_click(false)
                        .on_menu_event(|handle, event| match event.id.as_ref() {
                            "show" => show_main_window(handle),
                            "quick_capture" => {
                                show_main_window(handle);
                                let _ = handle.emit("outnote-quick-capture", ());
                            }
                            "daily_note" => {
                                show_main_window(handle);
                                let _ = handle.emit("outnote-open-daily-note", ());
                            }
                            "quit" => handle.exit(0),
                            _ => {}
                        })
                        .on_tray_icon_event(|tray, event| {
                            if let TrayIconEvent::Click {
                                button: MouseButton::Left,
                                button_state: MouseButtonState::Up,
                                ..
                            } = event
                            {
                                show_main_window(tray.app_handle());
                            }
                        });
                    if let Some(icon) = app.default_window_icon() {
                        tray = tray.icon(icon.clone());
                    }
                    let _ = tray.build(app);
                }
            }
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
            commands::set_note_icon,
            commands::set_note_pinned,
            commands::set_note_published,
            commands::list_workspace_users,
            commands::list_workspace_groups,
            commands::list_backlinks,
            commands::list_comments,
            commands::create_comment,
            commands::resolve_comment,
            commands::delete_comment,
            commands::toggle_comment_reaction,
            commands::list_notifications,
            commands::mark_notification_viewed,
            commands::mark_all_notifications_viewed,
            commands::list_templates,
            commands::create_note_from_template,
            commands::templatize_note,
            commands::list_revisions,
            commands::get_revision,
            commands::restore_revision,
            commands::get_document_share,
            commands::upsert_document_share,
            commands::revoke_document_share,
            commands::list_document_collaborators,
            commands::add_document_collaborator,
            commands::remove_document_collaborator,
            commands::archive_note,
            commands::list_archived_and_deleted,
            commands::restore_remote_note,
            commands::delete_note,
            commands::export_note_markdown,
            commands::search_notes,
            commands::list_tags,
            commands::rename_tag,
            commands::get_conflict,
            commands::resolve_conflict,
            commands::upload_image,
            commands::get_attachment_data_url,
            commands::open_attachment,
            commands::get_settings,
            commands::save_settings,
            commands::start_outline_sso_login,
            commands::complete_outline_sso_login,
            commands::list_task_accounts,
            commands::connect_todoist_account,
            commands::delete_task_account,
            commands::sync_task_account,
            commands::get_tasks_workspace_data,
            commands::create_task,
            commands::quick_add_task,
            commands::update_task,
            commands::set_task_completed,
            commands::delete_task,
            commands::reschedule_overdue_to_today,
            commands::list_task_comments,
            commands::create_task_comment,
            commands::list_note_tasks,
            commands::toggle_note_task,
            commands::promote_note_task_to_todoist,
            commands::link_task_to_note,
            commands::create_note_for_task,
        ])
        .run(tauri::generate_context!())
        .expect("error while running OutNote");
}
