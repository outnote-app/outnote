mod auth;
mod commands;
mod secrets;
mod state;

use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::time::Duration;

use outnote_core::{resolve_restored_window_state, Database, MonitorRect, WindowState};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, PhysicalPosition, PhysicalSize, Position, Size, WindowEvent};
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

fn capture_window_state(win: &tauri::WebviewWindow, state: &AppState) {
    if win.is_minimized().unwrap_or(false) {
        return;
    }
    let is_max = win.is_maximized().unwrap_or(false);
    let Ok(mut slot) = state.window_state.lock() else {
        return;
    };
    if is_max {
        if let Some(prev) = slot.as_mut() {
            prev.maximized = true;
            return;
        }
    }
    let (Ok(pos), Ok(size)) = (win.outer_position(), win.inner_size()) else {
        return;
    };
    if size.width >= 400 && size.height >= 300 && pos.x > -30_000 && pos.y > -30_000 {
        *slot = Some(WindowState {
            x: pos.x,
            y: pos.y,
            width: size.width,
            height: size.height,
            maximized: is_max,
        });
    }
}

fn flush_window_state(handle: &tauri::AppHandle) {
    let Some(state) = handle.try_state::<AppState>() else {
        return;
    };
    let snapshot = state.window_state.lock().ok().and_then(|g| g.clone());
    let Some(ws) = snapshot else {
        return;
    };
    if let Ok(db) = state.db.lock() {
        let _ = db.save_window_state(&ws);
    };
}

fn schedule_debounced_window_save(handle: tauri::AppHandle) {
    let gen = {
        let Some(state) = handle.try_state::<AppState>() else {
            return;
        };
        state.window_save_gen.fetch_add(1, Ordering::SeqCst) + 1
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(400)).await;
        let current = handle
            .try_state::<AppState>()
            .map(|s| s.window_save_gen.load(Ordering::SeqCst));
        if current == Some(gen) {
            flush_window_state(&handle);
        }
    });
}

fn restore_main_window(app: &tauri::App) {
    let Some(win) = app.get_webview_window("main") else {
        return;
    };
    let saved = app
        .try_state::<AppState>()
        .and_then(|state| {
            state
                .db
                .lock()
                .ok()
                .and_then(|db| db.get_window_state().ok())
        })
        .flatten();
    let monitors: Vec<MonitorRect> = win
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let pos = m.position();
            let size = m.size();
            MonitorRect {
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
            }
        })
        .collect();

    if let Some(saved_ws) = saved {
        if let Some(geom) = resolve_restored_window_state(&saved_ws, &monitors) {
            if let Some(state) = app.try_state::<AppState>() {
                if let Ok(mut slot) = state.window_state.lock() {
                    *slot = Some(WindowState {
                        x: geom.position.map(|p| p.0).unwrap_or(saved_ws.x),
                        y: geom.position.map(|p| p.1).unwrap_or(saved_ws.y),
                        width: geom.width,
                        height: geom.height,
                        maximized: geom.maximized,
                    });
                }
            }
            // Set position first so Windows applies target monitor DPI before resizing.
            if let Some((x, y)) = geom.position {
                let _ = win.set_position(Position::Physical(PhysicalPosition::new(x, y)));
            } else {
                let _ = win.center();
            }
            let _ = win.set_size(Size::Physical(PhysicalSize::new(geom.width, geom.height)));
            if geom.maximized {
                let _ = win.maximize();
            }
        }
    }

    let _ = win.show();

    let handle = app.handle().clone();
    let win_for_events = win.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if let Some(state) = handle.try_state::<AppState>() {
                capture_window_state(&win_for_events, &state);
            }
            schedule_debounced_window_save(handle.clone());
        }
        WindowEvent::Focused(false) | WindowEvent::CloseRequested { .. } => {
            if let Some(state) = handle.try_state::<AppState>() {
                capture_window_state(&win_for_events, &state);
            }
            flush_window_state(&handle);
        }
        WindowEvent::Destroyed => {
            flush_window_state(&handle);
        }
        _ => {}
    });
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
            restore_main_window(app);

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
                            "quit" => {
                                if let (Some(win), Some(state)) = (
                                    handle.get_webview_window("main"),
                                    handle.try_state::<AppState>(),
                                ) {
                                    capture_window_state(&win, &state);
                                }
                                flush_window_state(handle);
                                handle.exit(0);
                            }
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
            commands::export_note_html,
            commands::supports_direct_pdf_export,
            commands::export_current_view_pdf,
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
