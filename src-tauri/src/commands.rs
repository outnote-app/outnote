use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use outnote_core::{
    markdown::{
        attach_todoist_link_to_line, extract_note_tasks, extract_todoist_task_states,
        promote_bullet_to_task_at_line, replace_task_line_body, toggle_markdown_task_at_line,
        update_linked_todoist_checkbox, update_linked_todoist_pill_label,
    },
    AppSettings, ArchivedAndDeletedDocs, AuthMode, CachedAttachment, Collection, ConflictInfo,
    ConflictResolution, CreateTaskRequest, LocalFolderProvider, Note, NoteFilter, NoteSummary,
    OutlineCollaborator, OutlineComment, OutlineNotificationsPage, OutlineProvider,
    OutlineRevision, OutlineShare, OutlineTemplate, PromoteTaskOptions, SearchHit, SyncEngine,
    SyncResult, TagCount, TaskAccount, TaskComment, TaskItem, TaskProvider, TaskSyncResult,
    TaskWorkspaceData, TodoistProvider, UpdateTaskRequest, Workspace, WorkspaceGroup,
    WorkspaceKind, WorkspaceProvider, WorkspaceUser,
};
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::auth::{complete_sso_now, normalize_server_url, open_sso_window, SsoReadyPayload};
use crate::state::AppState;

fn err_str(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[tauri::command]
pub async fn list_workspaces(state: State<'_, AppState>) -> Result<Vec<Workspace>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_workspaces().map_err(err_str)
}

#[tauri::command]
pub async fn add_local_workspace(
    state: State<'_, AppState>,
    name: String,
    local_path: String,
) -> Result<Workspace, String> {
    let provider = LocalFolderProvider::new(&local_path).map_err(err_str)?;
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.create_workspace(
            &name,
            WorkspaceKind::LocalFolder,
            None,
            Some(&local_path),
            AuthMode::None,
        )
        .map_err(err_str)?
    };
    let sync_db = state.open_sync_db()?;
    let _ = SyncEngine::sync_workspace(&sync_db, &ws.id, &provider)
        .await
        .map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    db.get_workspace(&ws.id).map_err(err_str)
}

#[tauri::command]
pub async fn add_outline_api_workspace(
    state: State<'_, AppState>,
    name: String,
    base_url: String,
    api_token: String,
) -> Result<Workspace, String> {
    let (normalized, _) = normalize_server_url(&base_url)?;
    let token = api_token.trim().to_string();
    if token.is_empty() {
        return Err("API token cannot be empty".into());
    }
    let provider = OutlineProvider::with_api_token(&normalized, token.clone()).map_err(err_str)?;
    let info = provider.auth_info().await.map_err(err_str)?;
    let ws_name = if name.trim().is_empty() {
        info.team_name
    } else {
        name.trim().to_string()
    };

    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        if let Some(existing) = db
            .list_workspaces()
            .map_err(err_str)?
            .into_iter()
            .find(|w| {
                w.kind == WorkspaceKind::Outline
                    && w.base_url.as_deref().map(|u| u.trim_end_matches('/'))
                        == Some(normalized.as_str())
            })
        {
            db.update_workspace_auth_mode(&existing.id, AuthMode::ApiToken)
                .map_err(err_str)?;
            db.get_workspace(&existing.id).map_err(err_str)?
        } else {
            db.create_workspace(
                &ws_name,
                WorkspaceKind::Outline,
                Some(&normalized),
                None,
                AuthMode::ApiToken,
            )
            .map_err(err_str)?
        }
    };
    state
        .secrets
        .set_secret(&ws.id, AuthMode::ApiToken, &token)?;

    let sync_db = state.open_sync_db()?;
    match SyncEngine::sync_workspace(&sync_db, &ws.id, &provider).await {
        Ok(res) if res.auth_expired => {
            eprintln!(
                "Outline API sync auth expired for {}: {:?}",
                ws.id, res.message
            );
        }
        Ok(_) => {
            SyncEngine::sync_outline_metadata(&sync_db, &ws.id, &provider).await;
        }
        Err(err) => {
            eprintln!("Initial Outline API sync failed for {}: {err}", ws.id);
        }
    }
    let db = state.db.lock().map_err(err_str)?;
    db.get_workspace(&ws.id).map_err(err_str)
}

#[tauri::command]
pub async fn add_outline_sso_workspace(
    state: State<'_, AppState>,
    name: String,
    base_url: String,
) -> Result<Workspace, String> {
    let (normalized, _) = normalize_server_url(&base_url)?;
    let pending = {
        let mut map = state.pending_sso.lock().map_err(err_str)?;
        map.remove(&normalized)
    }
    .ok_or_else(|| {
        "No verified SSO session found for this server URL — sign in first.".to_string()
    })?;

    let ws_name = if name.trim().is_empty() {
        pending.team_name
    } else {
        name.trim().to_string()
    };
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        if let Some(existing) = db
            .list_workspaces()
            .map_err(err_str)?
            .into_iter()
            .find(|w| {
                w.kind == WorkspaceKind::Outline
                    && w.base_url.as_deref().map(|u| u.trim_end_matches('/'))
                        == Some(normalized.as_str())
            })
        {
            db.update_workspace_auth_mode(&existing.id, AuthMode::SessionCookies)
                .map_err(err_str)?;
            db.get_workspace(&existing.id).map_err(err_str)?
        } else {
            db.create_workspace(
                &ws_name,
                WorkspaceKind::Outline,
                Some(&normalized),
                None,
                AuthMode::SessionCookies,
            )
            .map_err(err_str)?
        }
    };
    state
        .secrets
        .set_secret(&ws.id, AuthMode::SessionCookies, &pending.cookies)?;

    let provider = OutlineProvider::with_cookies(&normalized, pending.cookies).map_err(err_str)?;
    let sync_db = state.open_sync_db()?;
    match SyncEngine::sync_workspace(&sync_db, &ws.id, &provider).await {
        Ok(res) if res.auth_expired => {
            eprintln!(
                "Outline SSO sync auth expired for {}: {:?}",
                ws.id, res.message
            );
        }
        Ok(_) => {
            SyncEngine::sync_outline_metadata(&sync_db, &ws.id, &provider).await;
        }
        Err(err) => {
            eprintln!("Initial Outline SSO sync failed for {}: {err}", ws.id);
        }
    }
    let db = state.db.lock().map_err(err_str)?;
    db.get_workspace(&ws.id).map_err(err_str)
}

#[tauri::command]
pub async fn update_workspace_token(
    state: State<'_, AppState>,
    workspace_id: String,
    api_token: String,
) -> Result<(), String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let base_url = ws
        .base_url
        .ok_or_else(|| "Workspace does not have a server URL".to_string())?;
    let token = api_token.trim().to_string();
    let provider = OutlineProvider::with_api_token(&base_url, token.clone()).map_err(err_str)?;
    provider.auth_info().await.map_err(err_str)?;
    state
        .secrets
        .set_secret(&workspace_id, AuthMode::ApiToken, &token)?;
    let db = state.db.lock().map_err(err_str)?;
    db.update_workspace_auth_mode(&workspace_id, AuthMode::ApiToken)
        .map_err(err_str)
}

#[tauri::command]
pub async fn delete_workspace(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<(), String> {
    state.secrets.delete_workspace_secrets(&workspace_id);
    let db = state.db.lock().map_err(err_str)?;
    db.delete_workspace(&workspace_id).map_err(err_str)
}

#[tauri::command]
pub async fn sync_workspace(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<SyncResult, String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let sync_db = state.open_sync_db()?;

    match ws.kind {
        WorkspaceKind::LocalFolder => {
            let path = ws
                .local_path
                .ok_or_else(|| "Missing local folder path".to_string())?;
            let provider = LocalFolderProvider::new(path).map_err(err_str)?;
            SyncEngine::sync_workspace(&sync_db, &ws.id, &provider)
                .await
                .map_err(err_str)
        }
        WorkspaceKind::Outline => {
            let base_url = ws
                .base_url
                .ok_or_else(|| "Missing Outline server URL".to_string())?;
            let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
            let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;
            let res = SyncEngine::sync_workspace(&sync_db, &ws.id, &provider)
                .await
                .map_err(err_str)?;
            if !res.auth_expired {
                SyncEngine::sync_outline_metadata(&sync_db, &ws.id, &provider).await;
            }
            Ok(res)
        }
    }
}

#[tauri::command]
pub async fn list_collections(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<Vec<Collection>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_collections(&workspace_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_notes(
    state: State<'_, AppState>,
    filter: NoteFilter,
) -> Result<Vec<NoteSummary>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_notes(&filter).map_err(err_str)
}

#[tauri::command]
pub async fn get_note(state: State<'_, AppState>, note_id: String) -> Result<Note, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.get_note(&note_id).map_err(err_str)
}

#[tauri::command]
pub async fn create_note(
    state: State<'_, AppState>,
    workspace_id: String,
    collection_id: Option<String>,
    parent_note_id: Option<String>,
    title: String,
    content_md: String,
    is_draft: bool,
) -> Result<Note, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.create_note(
        &workspace_id,
        collection_id.as_deref(),
        parent_note_id.as_deref(),
        &title,
        &content_md,
        is_draft,
    )
    .map_err(err_str)
}

#[tauri::command]
pub async fn update_note(
    state: State<'_, AppState>,
    note_id: String,
    title: String,
    content_md: String,
) -> Result<Note, String> {
    let (prev_states, updated) = {
        let db = state.db.lock().map_err(err_str)?;
        let prev = db.get_note(&note_id).map_err(err_str)?;
        let prev_states = extract_todoist_task_states(&prev.content_md);
        let updated = db
            .update_note_content(&note_id, &title, &content_md)
            .map_err(err_str)?;
        (prev_states, updated)
    };

    let next_states = extract_todoist_task_states(&content_md);
    if !prev_states.is_empty() && !next_states.is_empty() {
        let prev_map: std::collections::HashMap<String, bool> = prev_states.into_iter().collect();
        let changed: Vec<(String, bool)> = next_states
            .into_iter()
            .filter(|(rid, checked)| prev_map.get(rid).copied() != Some(*checked))
            .collect();
        for (remote_id, checked) in changed {
            let task_opt = {
                let db = state.db.lock().map_err(err_str)?;
                db.find_task_item_by_remote_id(&remote_id).ok().flatten()
            };
            if let Some(task) = task_opt {
                if let Ok(token) = state.secrets.get_named_secret("todoist", &task.account_id) {
                    if let Ok(provider) = TodoistProvider::new(token) {
                        if provider
                            .set_task_completed(&remote_id, checked)
                            .await
                            .is_ok()
                        {
                            if let Ok(db) = state.db.lock() {
                                let _ = db.set_task_item_completed(&task.id, checked);
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(updated)
}

#[tauri::command]
pub async fn set_note_icon(
    state: State<'_, AppState>,
    note_id: String,
    icon: Option<String>,
) -> Result<Note, String> {
    let cleaned = icon
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let (ws, note) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        (ws, note)
    };

    if ws.kind == WorkspaceKind::Outline {
        if let (Some(base_url), Some(rid), Ok(auth)) = (
            ws.base_url.as_deref(),
            note.remote_id.as_deref(),
            state.secrets.get_outline_auth(&ws.id, ws.auth_mode),
        ) {
            if let Ok(provider) = OutlineProvider::new(base_url, auth) {
                if let Ok(updated) = provider.update_note_icon(rid, cleaned.as_deref()).await {
                    let db = state.db.lock().map_err(err_str)?;
                    let saved = db
                        .set_note_icon(&note_id, updated.icon.as_deref(), note.local_dirty)
                        .map_err(err_str)?;
                    if !note.local_dirty {
                        return db
                            .mark_note_synced(
                                &note_id,
                                &updated.remote_id,
                                updated.remote_url_id.as_deref(),
                                updated.revision,
                                updated.updated_at.as_deref(),
                            )
                            .map_err(err_str);
                    }
                    return Ok(saved);
                }
            }
        }
        let db = state.db.lock().map_err(err_str)?;
        return db
            .set_note_icon(&note_id, cleaned.as_deref(), true)
            .map_err(err_str);
    }

    let db = state.db.lock().map_err(err_str)?;
    db.set_note_icon(&note_id, cleaned.as_deref(), false)
        .map_err(err_str)
}

#[tauri::command]
pub async fn set_note_pinned(
    state: State<'_, AppState>,
    note_id: String,
    pinned: bool,
) -> Result<Note, String> {
    let (ws, note, existing_star_id) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        let star_id = db.get_note_remote_star_id(&note_id).map_err(err_str)?;
        let updated = db
            .set_note_pinned_with_star(
                &note_id,
                pinned,
                if pinned { star_id.as_deref() } else { None },
            )
            .map_err(err_str)?;
        (ws, updated, star_id)
    };

    if ws.kind == WorkspaceKind::Outline {
        if let (Some(base_url), Some(rid), Ok(auth)) = (
            ws.base_url,
            note.remote_id.clone(),
            state.secrets.get_outline_auth(&ws.id, ws.auth_mode),
        ) {
            if let Ok(provider) = OutlineProvider::new(&base_url, auth) {
                if pinned {
                    if let Ok(star) = provider.create_star(&rid).await {
                        let db = state.db.lock().map_err(err_str)?;
                        return db
                            .set_note_pinned_with_star(&note_id, true, Some(&star.id))
                            .map_err(err_str);
                    }
                } else {
                    let star_id = match existing_star_id {
                        Some(id) => Some(id),
                        None => provider.list_stars().await.ok().and_then(|stars| {
                            stars
                                .into_iter()
                                .find(|s| s.document_id.as_deref() == Some(rid.as_str()))
                                .map(|s| s.id)
                        }),
                    };
                    if let Some(sid) = star_id {
                        let _ = provider.delete_star(&sid).await;
                    }
                }
            }
        }
    }

    let db = state.db.lock().map_err(err_str)?;
    db.get_note(&note_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_workspace_users(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<Vec<WorkspaceUser>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_workspace_users(&workspace_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_workspace_groups(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<Vec<WorkspaceGroup>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_workspace_groups(&workspace_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_backlinks(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<Vec<NoteSummary>, String> {
    let (ws, note) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        (ws, note)
    };

    let mut extra_remote_doc_ids = Vec::new();
    if ws.kind == WorkspaceKind::Outline {
        if let (Some(base_url), Some(rid), Ok(auth)) = (
            ws.base_url,
            note.remote_id.clone(),
            state.secrets.get_outline_auth(&ws.id, ws.auth_mode),
        ) {
            if let Ok(provider) = OutlineProvider::new(&base_url, auth) {
                if let Ok(Ok(ids)) = tokio::time::timeout(
                    std::time::Duration::from_secs(4),
                    provider.list_backlink_document_ids(&rid),
                )
                .await
                {
                    extra_remote_doc_ids = ids;
                }
            }
        }
    }

    let db = state.db.lock().map_err(err_str)?;
    db.list_backlinks(&note_id, &extra_remote_doc_ids)
        .map_err(err_str)
}

#[tauri::command]
pub async fn set_note_published(
    state: State<'_, AppState>,
    note_id: String,
    published: bool,
    collection_id: Option<String>,
) -> Result<Note, String> {
    let (ws, note, target_col_id, target_col_remote_id, parent_remote_id) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        let cols = db.list_collections(&ws.id).map_err(err_str)?;
        let chosen_col = collection_id
            .as_deref()
            .and_then(|cid| cols.iter().find(|c| c.id == cid))
            .or_else(|| {
                note.collection_id
                    .as_deref()
                    .and_then(|cid| cols.iter().find(|c| c.id == cid))
            })
            .or_else(|| if published { cols.first() } else { None });
        let parent_rid = note
            .parent_note_id
            .as_deref()
            .and_then(|pid| db.get_note(pid).ok())
            .and_then(|p| p.remote_id);
        (
            ws,
            note,
            chosen_col.map(|c| c.id.clone()),
            chosen_col.and_then(|c| c.remote_id.clone()),
            parent_rid,
        )
    };

    if ws.kind == WorkspaceKind::Outline {
        let base_url = ws
            .base_url
            .ok_or_else(|| "Missing Outline server URL".to_string())?;
        let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
        let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;

        if published {
            let remote = if let Some(rid) = note.remote_id.as_deref() {
                provider
                    .publish_note(
                        rid,
                        target_col_remote_id.as_deref(),
                        &note.title,
                        &note.content_md,
                    )
                    .await
                    .map_err(err_str)?
            } else {
                provider
                    .create_note(
                        target_col_remote_id.as_deref(),
                        parent_remote_id.as_deref(),
                        &note.title,
                        &note.content_md,
                        false,
                    )
                    .await
                    .map_err(err_str)?
            };
            let db = state.db.lock().map_err(err_str)?;
            return db
                .set_note_draft_state(
                    &note_id,
                    false,
                    target_col_id.as_deref(),
                    Some(&remote.remote_id),
                    remote.remote_url_id.as_deref(),
                    Some(remote.revision),
                    remote.updated_at.as_deref(),
                    true,
                )
                .map_err(err_str);
        } else {
            if let Some(rid) = note.remote_id.as_deref() {
                let remote = provider.unpublish_note(rid).await.map_err(err_str)?;
                let db = state.db.lock().map_err(err_str)?;
                return db
                    .set_note_draft_state(
                        &note_id,
                        true,
                        target_col_id.as_deref(),
                        Some(&remote.remote_id),
                        remote.remote_url_id.as_deref(),
                        Some(remote.revision),
                        remote.updated_at.as_deref(),
                        false,
                    )
                    .map_err(err_str);
            }
            let db = state.db.lock().map_err(err_str)?;
            return db
                .set_note_draft_state(
                    &note_id,
                    true,
                    target_col_id.as_deref(),
                    None,
                    None,
                    None,
                    None,
                    false,
                )
                .map_err(err_str);
        }
    }

    let db = state.db.lock().map_err(err_str)?;
    db.set_note_draft_state(
        &note_id,
        !published,
        target_col_id.as_deref(),
        None,
        None,
        None,
        None,
        false,
    )
    .map_err(err_str)
}

#[tauri::command]
pub async fn delete_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    let (ws, remote_id) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        db.delete_note(&note_id).map_err(err_str)?;
        (ws, note.remote_id)
    };

    if let Some(rid) = remote_id {
        match ws.kind {
            WorkspaceKind::LocalFolder => {
                if let Some(path) = ws.local_path {
                    if let Ok(p) = LocalFolderProvider::new(path) {
                        let _ = p.delete_note(&rid).await;
                    }
                }
            }
            WorkspaceKind::Outline => {
                if let (Some(base_url), Ok(auth)) = (
                    ws.base_url,
                    state.secrets.get_outline_auth(&ws.id, ws.auth_mode),
                ) {
                    if let Ok(p) = OutlineProvider::new(&base_url, auth) {
                        let _ = p.delete_note(&rid).await;
                    }
                }
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn search_notes(
    state: State<'_, AppState>,
    workspace_id: Option<String>,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.search_notes(workspace_id.as_deref(), &query, limit.unwrap_or(30))
        .map_err(err_str)
}

#[tauri::command]
pub async fn list_tags(
    state: State<'_, AppState>,
    workspace_id: Option<String>,
) -> Result<Vec<TagCount>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_tags(workspace_id.as_deref()).map_err(err_str)
}

#[tauri::command]
pub async fn rename_tag(
    state: State<'_, AppState>,
    old_tag: String,
    new_tag: String,
) -> Result<usize, String> {
    let db = state.db.lock().map_err(err_str)?;
    let updated = db.rename_tag(&old_tag, &new_tag).map_err(err_str)?;
    Ok(updated.len())
}

#[tauri::command]
pub async fn get_conflict(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<ConflictInfo, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.get_conflict(&note_id).map_err(err_str)
}

#[tauri::command]
pub async fn resolve_conflict(
    state: State<'_, AppState>,
    note_id: String,
    resolution: ConflictResolution,
) -> Result<Note, String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        db.get_workspace(&note.workspace_id).map_err(err_str)?
    };
    let sync_db = state.open_sync_db()?;

    match ws.kind {
        WorkspaceKind::LocalFolder => {
            let path = ws
                .local_path
                .ok_or_else(|| "Missing local folder path".to_string())?;
            let provider = LocalFolderProvider::new(path).map_err(err_str)?;
            SyncEngine::resolve_conflict(&sync_db, &note_id, resolution, &provider)
                .await
                .map_err(err_str)
        }
        WorkspaceKind::Outline => {
            let base_url = ws
                .base_url
                .ok_or_else(|| "Missing Outline server URL".to_string())?;
            let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
            let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;
            SyncEngine::resolve_conflict(&sync_db, &note_id, resolution, &provider)
                .await
                .map_err(err_str)
        }
    }
}

#[tauri::command]
pub async fn upload_image(
    state: State<'_, AppState>,
    workspace_id: String,
    note_id: Option<String>,
    filename: String,
    content_type: String,
    base64_data: String,
) -> Result<String, String> {
    let bytes = BASE64
        .decode(base64_data.trim())
        .map_err(|e| format!("Invalid base64 image data: {e}"))?;
    let (ws, remote_note_id) = {
        let db = state.db.lock().map_err(err_str)?;
        let ws = db.get_workspace(&workspace_id).map_err(err_str)?;
        let rid = note_id
            .as_deref()
            .and_then(|id| db.get_note(id).ok())
            .and_then(|n| n.remote_id);
        (ws, rid)
    };

    match ws.kind {
        WorkspaceKind::LocalFolder => {
            let path = ws
                .local_path
                .ok_or_else(|| "Missing local folder path".to_string())?;
            let provider = LocalFolderProvider::new(path).map_err(err_str)?;
            let uploaded = provider
                .upload_attachment(remote_note_id.as_deref(), &filename, &content_type, bytes)
                .await
                .map_err(err_str)?;
            Ok(uploaded.url)
        }
        WorkspaceKind::Outline => {
            let base_url = ws
                .base_url
                .ok_or_else(|| "Missing Outline server URL".to_string())?;
            let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
            let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;
            let uploaded = provider
                .upload_attachment(
                    remote_note_id.as_deref(),
                    &filename,
                    &content_type,
                    bytes.clone(),
                )
                .await
                .map_err(err_str)?;
            // Warm local cache immediately so the pasted image renders offline.
            let cache_dir = state.attachments_dir().join(&ws.id);
            let _ = std::fs::create_dir_all(&cache_dir);
            let file_path = cache_dir.join(Uuid::new_v4().to_string());
            if std::fs::write(&file_path, &bytes).is_ok() {
                if let Ok(db) = state.db.lock() {
                    let _ = db.put_cached_attachment(&CachedAttachment {
                        cache_key: format!("{}:{}", ws.id, uploaded.url),
                        workspace_id: ws.id.clone(),
                        remote_url: uploaded.url.clone(),
                        local_path: file_path.to_string_lossy().to_string(),
                        content_type,
                        updated_at: Utc::now().to_rfc3339(),
                    });
                }
            }
            Ok(uploaded.url)
        }
    }
}

#[tauri::command]
pub async fn get_attachment_data_url(
    state: State<'_, AppState>,
    workspace_id: String,
    attachment_url: String,
) -> Result<String, String> {
    if attachment_url.starts_with("data:") {
        return Ok(attachment_url);
    }

    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        if let Some(cached) = db
            .get_cached_attachment(&workspace_id, &attachment_url)
            .map_err(err_str)?
        {
            if let Ok(bytes) = std::fs::read(&cached.local_path) {
                return Ok(format!(
                    "data:{};base64,{}",
                    cached.content_type,
                    BASE64.encode(bytes)
                ));
            }
        }
        db.get_workspace(&workspace_id).map_err(err_str)?
    };

    match ws.kind {
        WorkspaceKind::LocalFolder => {
            let path = ws
                .local_path
                .ok_or_else(|| "Missing local folder path".to_string())?;
            let provider = LocalFolderProvider::new(path).map_err(err_str)?;
            let (bytes, ct) = provider.read_asset(&attachment_url).map_err(err_str)?;
            Ok(format!("data:{ct};base64,{}", BASE64.encode(bytes)))
        }
        WorkspaceKind::Outline => {
            let base_url = ws
                .base_url
                .ok_or_else(|| "Missing Outline server URL".to_string())?;
            let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
            let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;
            let downloaded = provider
                .download_attachment(&attachment_url)
                .await
                .map_err(err_str)?;

            let cache_dir = state.attachments_dir().join(&ws.id);
            let _ = std::fs::create_dir_all(&cache_dir);
            let file_path = cache_dir.join(Uuid::new_v4().to_string());
            if std::fs::write(&file_path, &downloaded.bytes).is_ok() {
                if let Ok(db) = state.db.lock() {
                    let _ = db.put_cached_attachment(&CachedAttachment {
                        cache_key: format!("{}:{}", ws.id, attachment_url),
                        workspace_id: ws.id.clone(),
                        remote_url: attachment_url,
                        local_path: file_path.to_string_lossy().to_string(),
                        content_type: downloaded.content_type.clone(),
                        updated_at: Utc::now().to_rfc3339(),
                    });
                }
            }
            Ok(format!(
                "data:{};base64,{}",
                downloaded.content_type,
                BASE64.encode(downloaded.bytes)
            ))
        }
    }
}

fn sanitize_attachment_filename(filename: &str, content_type: &str) -> String {
    let cleaned: String = filename
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ' ') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let cleaned = cleaned.trim().trim_matches('.').to_string();
    let fallback_ext = match content_type {
        "application/pdf" => "pdf",
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        "text/plain" => "txt",
        "text/csv" => "csv",
        "application/json" => "json",
        "application/zip" => "zip",
        _ => "bin",
    };
    if cleaned.is_empty() {
        return format!("attachment.{fallback_ext}");
    }
    if std::path::Path::new(&cleaned).extension().is_none() && fallback_ext != "bin" {
        format!("{cleaned}.{fallback_ext}")
    } else {
        cleaned
    }
}

async fn download_and_cache_outline_attachment(
    state: &AppState,
    ws: &Workspace,
    attachment_url: &str,
    filename: &str,
    cache_dir: &std::path::Path,
) -> Result<std::path::PathBuf, String> {
    let base_url = ws
        .base_url
        .as_deref()
        .ok_or_else(|| "Missing Outline server URL".to_string())?;
    let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
    let provider = OutlineProvider::new(base_url, auth).map_err(err_str)?;
    let downloaded = provider
        .download_attachment(attachment_url)
        .await
        .map_err(err_str)?;
    let safe_name = sanitize_attachment_filename(filename, &downloaded.content_type);
    let file_path = cache_dir.join(format!("{}-{safe_name}", Uuid::new_v4()));
    std::fs::write(&file_path, &downloaded.bytes).map_err(err_str)?;
    if let Ok(db) = state.db.lock() {
        let _ = db.put_cached_attachment(&CachedAttachment {
            cache_key: format!("{}:{}", ws.id, attachment_url),
            workspace_id: ws.id.clone(),
            remote_url: attachment_url.to_string(),
            local_path: file_path.to_string_lossy().to_string(),
            content_type: downloaded.content_type,
            updated_at: Utc::now().to_rfc3339(),
        });
    }
    Ok(file_path)
}

#[tauri::command]
pub async fn open_attachment(
    state: State<'_, AppState>,
    workspace_id: String,
    attachment_url: String,
    filename: String,
) -> Result<String, String> {
    let (ws, cached_opt) = {
        let db = state.db.lock().map_err(err_str)?;
        let cached = db
            .get_cached_attachment(&workspace_id, &attachment_url)
            .map_err(err_str)?;
        let ws = db.get_workspace(&workspace_id).map_err(err_str)?;
        (ws, cached)
    };

    let target_path = match ws.kind {
        WorkspaceKind::LocalFolder => {
            if attachment_url.starts_with("http://") || attachment_url.starts_with("https://") {
                tauri_plugin_opener::open_url(&attachment_url, None::<&str>).map_err(err_str)?;
                return Ok(attachment_url);
            }
            let path = ws
                .local_path
                .ok_or_else(|| "Missing local folder path".to_string())?;
            let provider = LocalFolderProvider::new(path).map_err(err_str)?;
            provider
                .resolve_asset_path(&attachment_url)
                .map_err(err_str)?
        }
        WorkspaceKind::Outline => {
            let cache_dir = state.attachments_dir().join(&ws.id);
            std::fs::create_dir_all(&cache_dir).map_err(err_str)?;

            if let Some(cached) = cached_opt {
                let existing = std::path::PathBuf::from(&cached.local_path);
                if existing.exists() {
                    if existing.extension().is_some() {
                        existing
                    } else {
                        let safe_name =
                            sanitize_attachment_filename(&filename, &cached.content_type);
                        let named_path = cache_dir.join(format!("{}-{safe_name}", Uuid::new_v4()));
                        std::fs::copy(&existing, &named_path).map_err(err_str)?;
                        named_path
                    }
                } else {
                    download_and_cache_outline_attachment(
                        &state,
                        &ws,
                        &attachment_url,
                        &filename,
                        &cache_dir,
                    )
                    .await?
                }
            } else {
                download_and_cache_outline_attachment(
                    &state,
                    &ws,
                    &attachment_url,
                    &filename,
                    &cache_dir,
                )
                .await?
            }
        }
    };

    tauri_plugin_opener::open_path(&target_path, None::<&str>).map_err(err_str)?;
    Ok(target_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.get_settings().map_err(err_str)
}

#[tauri::command]
pub async fn save_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    let db = state.db.lock().map_err(err_str)?;
    db.save_settings(&settings).map_err(err_str)
}

#[tauri::command]
pub async fn start_outline_sso_login(
    app: AppHandle,
    base_url: String,
    workspace_id: Option<String>,
) -> Result<(), String> {
    open_sso_window(app, base_url, workspace_id).await
}

#[tauri::command]
pub async fn complete_outline_sso_login(
    app: AppHandle,
    base_url: String,
    workspace_id: Option<String>,
) -> Result<SsoReadyPayload, String> {
    complete_sso_now(app, base_url, workspace_id).await
}

#[tauri::command]
pub async fn list_all_collections(state: State<'_, AppState>) -> Result<Vec<Collection>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_all_collections().map_err(err_str)
}

#[tauri::command]
pub async fn create_collection(
    state: State<'_, AppState>,
    workspace_id: String,
    name: String,
) -> Result<Collection, String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let rc = match ws.kind {
        WorkspaceKind::LocalFolder => {
            let path = ws
                .local_path
                .ok_or_else(|| "Missing local folder path".to_string())?;
            let provider = LocalFolderProvider::new(path).map_err(err_str)?;
            provider.create_collection(&name).await.map_err(err_str)?
        }
        WorkspaceKind::Outline => {
            let base_url = ws
                .base_url
                .ok_or_else(|| "Missing Outline server URL".to_string())?;
            let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
            let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;
            provider.create_collection(&name).await.map_err(err_str)?
        }
    };
    let db = state.db.lock().map_err(err_str)?;
    db.upsert_collection(
        &workspace_id,
        Some(&rc.remote_id),
        &rc.name,
        rc.description.as_deref(),
        rc.icon.as_deref(),
        rc.color.as_deref(),
        rc.sort_order,
    )
    .map_err(err_str)
}

#[tauri::command]
pub async fn move_note(
    state: State<'_, AppState>,
    note_id: String,
    collection_id: String,
    parent_note_id: Option<String>,
) -> Result<Note, String> {
    let (ws, note, target_col_remote_id, parent_remote_id, descendants) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        let target_col = db
            .list_collections(&ws.id)
            .map_err(err_str)?
            .into_iter()
            .find(|c| c.id == collection_id)
            .ok_or_else(|| {
                "Notes can only be moved between collections in the same workspace".to_string()
            })?;
        let descendants = db.list_descendant_notes(&note_id).map_err(err_str)?;

        let parent_rid = if let Some(pid) = parent_note_id.as_deref() {
            if pid == note_id {
                return Err("A note cannot be nested under itself".into());
            }
            if descendants.iter().any(|d| d.id == pid) {
                return Err("Cannot move a note under one of its own sub-notes".into());
            }
            let parent = db.get_note(pid).map_err(err_str)?;
            if parent.workspace_id != note.workspace_id {
                return Err("Parent note must belong to the same workspace".into());
            }
            if parent.collection_id.as_deref() != Some(collection_id.as_str()) {
                return Err("Parent note must belong to the target collection".into());
            }
            if ws.kind == WorkspaceKind::Outline
                && note.remote_id.is_some()
                && parent.remote_id.is_none()
            {
                return Err("Sync the parent note before nesting a synced note under it".into());
            }
            parent.remote_id
        } else {
            None
        };

        (ws, note, target_col.remote_id, parent_rid, descendants)
    };

    let collection_changed = note.collection_id.as_deref() != Some(collection_id.as_str());
    let mut new_remote_id: Option<String> = None;
    let mut moved_descendant_remotes: Vec<(String, String)> = Vec::new();

    if let Some(col_rid) = target_col_remote_id.as_deref() {
        match ws.kind {
            WorkspaceKind::LocalFolder => {
                let path = ws
                    .local_path
                    .ok_or_else(|| "Missing local folder path".to_string())?;
                let provider = LocalFolderProvider::new(path).map_err(err_str)?;
                if let Some(remote_id) = note.remote_id.as_deref() {
                    let moved = provider
                        .move_note(remote_id, col_rid, parent_remote_id.as_deref())
                        .await
                        .map_err(err_str)?;
                    new_remote_id = Some(moved.remote_id);
                }
                if collection_changed {
                    for desc in &descendants {
                        if let Some(desc_rid) = desc.remote_id.as_deref() {
                            if let Ok(moved_desc) =
                                provider.move_note(desc_rid, col_rid, None).await
                            {
                                moved_descendant_remotes
                                    .push((desc.id.clone(), moved_desc.remote_id));
                            }
                        }
                    }
                }
            }
            WorkspaceKind::Outline => {
                if let Some(remote_id) = note.remote_id.as_deref() {
                    let base_url = ws
                        .base_url
                        .ok_or_else(|| "Missing Outline server URL".to_string())?;
                    let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
                    let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;
                    let moved = provider
                        .move_note(remote_id, col_rid, parent_remote_id.as_deref())
                        .await
                        .map_err(err_str)?;
                    new_remote_id = Some(moved.remote_id);
                }
            }
        }
    }

    let db = state.db.lock().map_err(err_str)?;
    let moved_note = db
        .move_note_local(
            &note_id,
            Some(&collection_id),
            parent_note_id.as_deref(),
            new_remote_id.as_deref(),
        )
        .map_err(err_str)?;
    for (desc_id, desc_remote_id) in moved_descendant_remotes {
        let _ = db.update_note_remote_id(&desc_id, &desc_remote_id);
    }
    Ok(moved_note)
}

#[tauri::command]
pub async fn export_note_markdown(
    state: State<'_, AppState>,
    note_id: String,
    dest_path: String,
) -> Result<(), String> {
    let note = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_note(&note_id).map_err(err_str)?
    };
    let content = if note.content_md.trim_start().starts_with("# ") {
        note.content_md
    } else {
        format!("# {}\n\n{}", note.title, note.content_md)
    };
    let path = std::path::Path::new(&dest_path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(err_str)?;
        }
    }
    std::fs::write(path, content.as_bytes()).map_err(err_str)
}

#[tauri::command]
pub async fn export_note_html(dest_path: String, html: String) -> Result<(), String> {
    let path = std::path::Path::new(&dest_path);
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent).map_err(err_str)?;
        }
    }
    std::fs::write(path, html.as_bytes()).map_err(err_str)
}

#[tauri::command]
pub fn supports_direct_pdf_export() -> bool {
    cfg!(windows)
}

#[tauri::command]
pub async fn export_current_view_pdf(
    app: AppHandle,
    dest_path: String,
    page_size: Option<String>,
    landscape: Option<bool>,
) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        use tokio::sync::oneshot;
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment6, ICoreWebView2_7, COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE,
            COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT,
        };
        use webview2_com::PrintToPdfCompletedHandler;
        use windows_core::{Interface, HSTRING};

        let abs_path = {
            let p = std::path::PathBuf::from(&dest_path);
            if p.is_absolute() {
                p
            } else {
                std::env::current_dir().map(|cwd| cwd.join(&p)).unwrap_or(p)
            }
        };
        if let Some(parent) = abs_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(err_str)?;
            }
        }
        let dest_str = abs_path.to_string_lossy().to_string();

        let win = app
            .get_webview_window("main")
            .ok_or_else(|| "Main window not available".to_string())?;
        let (tx, rx) = oneshot::channel::<Result<(), String>>();
        let tx_slot = std::sync::Arc::new(std::sync::Mutex::new(Some(tx)));
        let tx_err = tx_slot.clone();
        let is_landscape = landscape.unwrap_or(false);
        let paper = page_size.unwrap_or_else(|| "letter".to_string());

        win.with_webview(move |platform_webview| {
            let result: Result<(), String> = (|| {
                let controller = platform_webview.controller();
                let env = platform_webview.environment();
                let core_webview =
                    unsafe { controller.CoreWebView2() }.map_err(|e| e.to_string())?;
                let webview7: ICoreWebView2_7 = core_webview
                    .cast()
                    .map_err(|e| format!("WebView2 PrintToPdf unavailable: {e}"))?;
                let env6: ICoreWebView2Environment6 = env
                    .cast()
                    .map_err(|e| format!("WebView2 print settings unavailable: {e}"))?;
                let settings = unsafe { env6.CreatePrintSettings() }.map_err(|e| e.to_string())?;
                unsafe {
                    let _ = settings.SetShouldPrintBackgrounds(true);
                    let _ = settings.SetShouldPrintHeaderAndFooter(false);
                    let _ = settings.SetOrientation(if is_landscape {
                        COREWEBVIEW2_PRINT_ORIENTATION_LANDSCAPE
                    } else {
                        COREWEBVIEW2_PRINT_ORIENTATION_PORTRAIT
                    });
                    if paper.eq_ignore_ascii_case("a4") {
                        let _ = settings.SetPageWidth(8.27);
                        let _ = settings.SetPageHeight(11.69);
                    } else {
                        let _ = settings.SetPageWidth(8.5);
                        let _ = settings.SetPageHeight(11.0);
                    }
                    let _ = settings.SetMarginTop(0.65);
                    let _ = settings.SetMarginBottom(0.65);
                    let _ = settings.SetMarginLeft(0.7);
                    let _ = settings.SetMarginRight(0.7);
                }

                let path_hs = HSTRING::from(&dest_str);
                let tx_cb = tx_slot.clone();
                let handler = PrintToPdfCompletedHandler::create(Box::new(move |hr_res, ok| {
                    let outcome = match hr_res {
                        Ok(()) if ok => Ok(()),
                        Ok(()) => Err("PDF export did not complete".to_string()),
                        Err(e) => Err(format!("PDF export failed: {e}")),
                    };
                    if let Ok(mut guard) = tx_cb.lock() {
                        if let Some(sender) = guard.take() {
                            let _ = sender.send(outcome);
                        }
                    }
                    Ok(())
                }));

                unsafe { webview7.PrintToPdf(&path_hs, &settings, &handler) }
                    .map_err(|e| format!("Failed to start PDF export: {e}"))?;
                Ok(())
            })();

            if let Err(err) = result {
                if let Ok(mut guard) = tx_err.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(Err(err));
                    }
                }
            }
        })
        .map_err(err_str)?;

        match tokio::time::timeout(std::time::Duration::from_secs(45), rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("PDF export channel closed unexpectedly".to_string()),
            Err(_) => Err("PDF export timed out".to_string()),
        }
    }

    #[cfg(not(windows))]
    {
        let _ = (app, dest_path, page_size, landscape);
        Err("DIRECT_PDF_UNSUPPORTED".to_string())
    }
}

fn outline_provider_for_workspace(
    state: &AppState,
    ws: &Workspace,
) -> Result<OutlineProvider, String> {
    if ws.kind != WorkspaceKind::Outline {
        return Err("This feature is available on Outline workspaces.".into());
    }
    let base_url = ws
        .base_url
        .as_deref()
        .ok_or_else(|| "Missing Outline server URL".to_string())?;
    let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
    OutlineProvider::new(base_url, auth).map_err(err_str)
}

fn outline_context_for_note(
    state: &AppState,
    note_id: &str,
) -> Result<(OutlineProvider, String, Note), String> {
    let (ws, note) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        (ws, note)
    };
    let rid = note
        .remote_id
        .clone()
        .ok_or_else(|| "Sync this note to Outline first.".to_string())?;
    let provider = outline_provider_for_workspace(state, &ws)?;
    Ok((provider, rid, note))
}

#[tauri::command]
pub async fn list_comments(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<Vec<OutlineComment>, String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider.list_comments(&rid).await.map_err(err_str)
}

#[tauri::command]
pub async fn create_comment(
    state: State<'_, AppState>,
    note_id: String,
    text: String,
    parent_comment_id: Option<String>,
) -> Result<OutlineComment, String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider
        .create_comment(&rid, &text, parent_comment_id.as_deref())
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn resolve_comment(
    state: State<'_, AppState>,
    note_id: String,
    comment_id: String,
    resolved: bool,
) -> Result<OutlineComment, String> {
    let (provider, _, _) = outline_context_for_note(&state, &note_id)?;
    provider
        .resolve_comment(&comment_id, resolved)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn delete_comment(
    state: State<'_, AppState>,
    note_id: String,
    comment_id: String,
) -> Result<(), String> {
    let (provider, _, _) = outline_context_for_note(&state, &note_id)?;
    provider.delete_comment(&comment_id).await.map_err(err_str)
}

#[tauri::command]
pub async fn toggle_comment_reaction(
    state: State<'_, AppState>,
    note_id: String,
    comment_id: String,
    emoji: String,
    add: bool,
) -> Result<(), String> {
    let (provider, _, _) = outline_context_for_note(&state, &note_id)?;
    provider
        .toggle_comment_reaction(&comment_id, &emoji, add)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn list_notifications(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<OutlineNotificationsPage, String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let provider = outline_provider_for_workspace(&state, &ws)?;
    provider.list_notifications().await.map_err(err_str)
}

#[tauri::command]
pub async fn mark_notification_viewed(
    state: State<'_, AppState>,
    workspace_id: String,
    notification_id: String,
) -> Result<(), String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let provider = outline_provider_for_workspace(&state, &ws)?;
    provider
        .mark_notification_viewed(&notification_id)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn mark_all_notifications_viewed(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<(), String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let provider = outline_provider_for_workspace(&state, &ws)?;
    provider
        .mark_all_notifications_viewed()
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn list_templates(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<Vec<OutlineTemplate>, String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let provider = outline_provider_for_workspace(&state, &ws)?;
    provider.list_templates().await.map_err(err_str)
}

#[tauri::command]
pub async fn create_note_from_template(
    state: State<'_, AppState>,
    workspace_id: String,
    template_id: String,
    collection_id: Option<String>,
) -> Result<Note, String> {
    let (ws, col_remote_id) = {
        let db = state.db.lock().map_err(err_str)?;
        let ws = db.get_workspace(&workspace_id).map_err(err_str)?;
        let cols = db.list_collections(&ws.id).map_err(err_str)?;
        let col_rid = collection_id
            .as_deref()
            .and_then(|cid| cols.iter().find(|c| c.id == cid))
            .or_else(|| cols.first())
            .and_then(|c| c.remote_id.clone());
        (ws, col_rid)
    };
    let provider = outline_provider_for_workspace(&state, &ws)?;
    let rn = provider
        .create_note_from_template(&template_id, col_remote_id.as_deref(), None)
        .await
        .map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    let local_col_id = rn.collection_remote_id.as_deref().and_then(|crid| {
        db.find_collection_by_remote_id(&workspace_id, crid)
            .ok()
            .flatten()
            .map(|c| c.id)
    });
    db.upsert_remote_note_with_icon(
        &workspace_id,
        local_col_id.as_deref().or(collection_id.as_deref()),
        None,
        &rn.remote_id,
        rn.remote_url_id.as_deref(),
        &rn.title,
        &rn.content_md,
        rn.is_draft,
        rn.revision,
        rn.updated_at.as_deref(),
        rn.created_at.as_deref(),
        Some(rn.icon.as_deref()),
    )
    .map_err(err_str)
}

#[tauri::command]
pub async fn templatize_note(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<OutlineTemplate, String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider.templatize_note(&rid).await.map_err(err_str)
}

#[tauri::command]
pub async fn list_revisions(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<Vec<OutlineRevision>, String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider.list_revisions(&rid).await.map_err(err_str)
}

#[tauri::command]
pub async fn get_revision(
    state: State<'_, AppState>,
    note_id: String,
    revision_id: String,
) -> Result<OutlineRevision, String> {
    let (provider, _, _) = outline_context_for_note(&state, &note_id)?;
    provider.get_revision(&revision_id).await.map_err(err_str)
}

#[tauri::command]
pub async fn restore_revision(
    state: State<'_, AppState>,
    note_id: String,
    revision_id: String,
) -> Result<Note, String> {
    let (provider, rid, note) = outline_context_for_note(&state, &note_id)?;
    let rev = provider.get_revision(&revision_id).await.map_err(err_str)?;
    let restored_md = rev.text.unwrap_or_else(|| note.content_md.clone());
    let updated = provider
        .update_note(&rid, &rev.title, &restored_md)
        .await
        .map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    db.upsert_remote_note_with_icon(
        &note.workspace_id,
        note.collection_id.as_deref(),
        note.parent_note_id.as_deref(),
        &updated.remote_id,
        updated.remote_url_id.as_deref(),
        &updated.title,
        &updated.content_md,
        updated.is_draft,
        updated.revision,
        updated.updated_at.as_deref(),
        Some(&note.created_at),
        Some(updated.icon.as_deref()),
    )
    .map_err(err_str)
}

#[tauri::command]
pub async fn get_document_share(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<Option<OutlineShare>, String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider.get_document_share(&rid).await.map_err(err_str)
}

#[tauri::command]
pub async fn upsert_document_share(
    state: State<'_, AppState>,
    note_id: String,
    published: bool,
    include_child_documents: bool,
) -> Result<OutlineShare, String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider
        .upsert_document_share(&rid, published, include_child_documents)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn revoke_document_share(
    state: State<'_, AppState>,
    note_id: String,
    share_id: String,
) -> Result<(), String> {
    let (provider, _, _) = outline_context_for_note(&state, &note_id)?;
    provider.revoke_share(&share_id).await.map_err(err_str)
}

#[tauri::command]
pub async fn list_document_collaborators(
    state: State<'_, AppState>,
    note_id: String,
) -> Result<Vec<OutlineCollaborator>, String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider
        .list_document_collaborators(&rid)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn add_document_collaborator(
    state: State<'_, AppState>,
    note_id: String,
    kind: String,
    target_id: String,
    permission: String,
) -> Result<(), String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider
        .add_document_collaborator(&rid, &kind, &target_id, &permission)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn remove_document_collaborator(
    state: State<'_, AppState>,
    note_id: String,
    kind: String,
    target_id: String,
) -> Result<(), String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider
        .remove_document_collaborator(&rid, &kind, &target_id)
        .await
        .map_err(err_str)
}

#[tauri::command]
pub async fn archive_note(state: State<'_, AppState>, note_id: String) -> Result<(), String> {
    let (provider, rid, _) = outline_context_for_note(&state, &note_id)?;
    provider.archive_note(&rid).await.map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    db.delete_note(&note_id).map_err(err_str)
}

#[tauri::command]
pub async fn list_archived_and_deleted(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<ArchivedAndDeletedDocs, String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let provider = outline_provider_for_workspace(&state, &ws)?;
    let archived = provider.list_archived_notes().await.unwrap_or_default();
    let deleted = provider.list_deleted_notes().await.unwrap_or_default();
    Ok(ArchivedAndDeletedDocs { archived, deleted })
}

#[tauri::command]
pub async fn restore_remote_note(
    state: State<'_, AppState>,
    workspace_id: String,
    remote_id: String,
) -> Result<Note, String> {
    let ws = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_workspace(&workspace_id).map_err(err_str)?
    };
    let provider = outline_provider_for_workspace(&state, &ws)?;
    let rn = provider.restore_note(&remote_id).await.map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    let local_col_id = rn.collection_remote_id.as_deref().and_then(|crid| {
        db.find_collection_by_remote_id(&workspace_id, crid)
            .ok()
            .flatten()
            .map(|c| c.id)
    });
    db.upsert_remote_note_with_icon(
        &workspace_id,
        local_col_id.as_deref(),
        None,
        &rn.remote_id,
        rn.remote_url_id.as_deref(),
        &rn.title,
        &rn.content_md,
        rn.is_draft,
        rn.revision,
        rn.updated_at.as_deref(),
        rn.created_at.as_deref(),
        Some(rn.icon.as_deref()),
    )
    .map_err(err_str)
}

// ── Todoist & Tasks Commands ───────────────────────────────────────────────

fn todoist_provider_for_account(
    state: &AppState,
    account_id: &str,
) -> Result<TodoistProvider, String> {
    let token = state.secrets.get_named_secret("todoist", account_id)?;
    TodoistProvider::new(token).map_err(err_str)
}

fn default_task_account_id(state: &AppState, account_id: Option<&str>) -> Result<String, String> {
    if let Some(id) = account_id.filter(|s| !s.trim().is_empty()) {
        return Ok(id.to_string());
    }
    let db = state.db.lock().map_err(err_str)?;
    db.list_task_accounts()
        .map_err(err_str)?
        .into_iter()
        .next()
        .map(|a| a.id)
        .ok_or_else(|| "No Todoist account connected.".to_string())
}

#[tauri::command]
pub async fn list_task_accounts(state: State<'_, AppState>) -> Result<Vec<TaskAccount>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_task_accounts().map_err(err_str)
}

#[tauri::command]
pub async fn connect_todoist_account(
    state: State<'_, AppState>,
    api_token: String,
    name: Option<String>,
) -> Result<TaskAccount, String> {
    let token = api_token.trim().to_string();
    let provider = TodoistProvider::new(token.clone()).map_err(err_str)?;
    let user = provider.verify_token().await.map_err(err_str)?;
    let display_name = name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Todoist");
    let account = {
        let db = state.db.lock().map_err(err_str)?;
        db.upsert_task_account(
            "todoist",
            display_name,
            Some(&user.id),
            Some(&user.name),
            user.email.as_deref(),
        )
        .map_err(err_str)?
    };
    state
        .secrets
        .set_named_secret("todoist", &account.id, &token)?;
    if let Ok(snapshot) = provider.full_sync().await {
        if let Ok(db) = state.db.lock() {
            let _ = db.apply_todoist_snapshot(&account.id, &snapshot);
        }
    }
    let db = state.db.lock().map_err(err_str)?;
    db.get_task_account(&account.id).map_err(err_str)
}

#[tauri::command]
pub async fn delete_task_account(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<(), String> {
    state.secrets.delete_named_secret("todoist", &account_id);
    let db = state.db.lock().map_err(err_str)?;
    db.delete_task_account(&account_id).map_err(err_str)
}

#[tauri::command]
pub async fn sync_task_account(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<TaskSyncResult, String> {
    let provider = todoist_provider_for_account(&state, &account_id)?;
    let now = Utc::now().to_rfc3339();
    match provider.full_sync().await {
        Ok(snapshot) => {
            let db = state.db.lock().map_err(err_str)?;
            let (projects_synced, tasks_synced, notes_updated) = db
                .apply_todoist_snapshot(&account_id, &snapshot)
                .map_err(err_str)?;
            Ok(TaskSyncResult {
                account_id,
                projects_synced,
                tasks_synced,
                notes_updated,
                auth_expired: false,
                message: None,
                synced_at: now,
            })
        }
        Err(outnote_core::OutNoteError::AuthExpired(msg)) => Ok(TaskSyncResult {
            account_id,
            auth_expired: true,
            message: Some(msg),
            synced_at: now,
            ..Default::default()
        }),
        Err(e) => Err(err_str(e)),
    }
}

#[tauri::command]
pub async fn get_tasks_workspace_data(
    state: State<'_, AppState>,
    account_id: Option<String>,
) -> Result<TaskWorkspaceData, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.get_tasks_workspace_data(account_id.as_deref())
        .map_err(err_str)
}

#[tauri::command]
pub async fn create_task(
    state: State<'_, AppState>,
    account_id: Option<String>,
    input: CreateTaskRequest,
    project_id: Option<String>,
    section_id: Option<String>,
    parent_task_id: Option<String>,
) -> Result<TaskItem, String> {
    let aid = default_task_account_id(&state, account_id.as_deref())?;
    let mut req = input;
    {
        let db = state.db.lock().map_err(err_str)?;
        if req.project_remote_id.is_none() {
            if let Some(pid) = project_id.as_deref() {
                if let Ok(p) = db.get_task_project(pid) {
                    req.project_remote_id = Some(p.remote_id);
                }
            }
        }
        if req.section_remote_id.is_none() {
            if let Some(sid) = section_id.as_deref() {
                if let Ok(s) = db.get_task_section(sid) {
                    req.section_remote_id = Some(s.remote_id);
                }
            }
        }
        if req.parent_remote_id.is_none() {
            if let Some(tid) = parent_task_id.as_deref() {
                if let Ok(t) = db.get_task_item(tid) {
                    req.parent_remote_id = Some(t.remote_id);
                }
            }
        }
    }
    let provider = todoist_provider_for_account(&state, &aid)?;
    let created = provider.create_task(&req).await.map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    db.upsert_task_item(&aid, &created, None).map_err(err_str)
}

#[tauri::command]
pub async fn quick_add_task(
    state: State<'_, AppState>,
    account_id: Option<String>,
    text: String,
    project_id: Option<String>,
    section_id: Option<String>,
    parent_task_id: Option<String>,
) -> Result<TaskItem, String> {
    let aid = default_task_account_id(&state, account_id.as_deref())?;
    let provider = todoist_provider_for_account(&state, &aid)?;
    let (project_rid, section_rid, parent_rid) = {
        let db = state.db.lock().map_err(err_str)?;
        let pr = project_id
            .as_deref()
            .and_then(|id| db.get_task_project(id).ok())
            .map(|p| p.remote_id);
        let sr = section_id
            .as_deref()
            .and_then(|id| db.get_task_section(id).ok())
            .map(|s| s.remote_id);
        let par = parent_task_id
            .as_deref()
            .and_then(|id| db.get_task_item(id).ok())
            .map(|t| t.remote_id);
        (pr, sr, par)
    };
    let created = if section_rid.is_some() || parent_rid.is_some() {
        provider
            .create_task(&CreateTaskRequest {
                title: text.trim().to_string(),
                project_remote_id: project_rid,
                section_remote_id: section_rid,
                parent_remote_id: parent_rid,
                ..Default::default()
            })
            .await
            .map_err(err_str)?
    } else {
        let mut item = provider
            .quick_add_task(text.trim())
            .await
            .map_err(err_str)?;
        if let Some(target_proj) = project_rid {
            if item.project_remote_id.as_deref() != Some(target_proj.as_str()) {
                if let Ok(moved) = provider
                    .update_task(
                        &item.remote_id,
                        &UpdateTaskRequest {
                            project_remote_id: Some(target_proj),
                            ..Default::default()
                        },
                    )
                    .await
                {
                    item = moved;
                }
            }
        }
        item
    };
    let db = state.db.lock().map_err(err_str)?;
    db.upsert_task_item(&aid, &created, None).map_err(err_str)
}

#[tauri::command]
pub async fn update_task(
    state: State<'_, AppState>,
    task_id: String,
    patch: UpdateTaskRequest,
) -> Result<TaskItem, String> {
    let task = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_task_item(&task_id).map_err(err_str)?
    };
    let provider = todoist_provider_for_account(&state, &task.account_id)?;
    let updated = provider
        .update_task(&task.remote_id, &patch)
        .await
        .map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    let saved = db
        .upsert_task_item(&task.account_id, &updated, task.linked_note_id.as_deref())
        .map_err(err_str)?;
    if let Some(note_id) = saved.linked_note_id.as_deref() {
        if let Ok(note) = db.get_note(note_id) {
            let project_name = saved
                .project_id
                .as_deref()
                .and_then(|pid| db.get_task_project(pid).ok())
                .map(|p| p.name)
                .unwrap_or_else(|| "Todoist".into());
            let due_hint = saved
                .due_string
                .as_deref()
                .or_else(|| saved.due_date.as_deref().map(|d| &d[..d.len().min(10)]))
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let badge = if let Some(d) = due_hint {
                let pretty = match d.to_ascii_lowercase().as_str() {
                    "today" => "Today",
                    "tomorrow" => "Tomorrow",
                    _ => d,
                };
                format!("✓ {project_name} · {pretty}")
            } else {
                format!("✓ {project_name}")
            };
            let (new_md, changed) =
                update_linked_todoist_pill_label(&note.content_md, &saved.remote_id, &badge);
            if changed {
                let _ = db.update_note_content(&note.id, &note.title, &new_md);
            }
        }
    }
    Ok(saved)
}

#[tauri::command]
pub async fn set_task_completed(
    state: State<'_, AppState>,
    task_id: String,
    completed: bool,
) -> Result<TaskItem, String> {
    let task = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_task_item(&task_id).map_err(err_str)?
    };
    let provider = todoist_provider_for_account(&state, &task.account_id)?;
    provider
        .set_task_completed(&task.remote_id, completed)
        .await
        .map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    let updated = db
        .set_task_item_completed(&task_id, completed)
        .map_err(err_str)?;
    if let Some(note_id) = updated.linked_note_id.as_deref() {
        if let Ok(note) = db.get_note(note_id) {
            let (new_md, changed) =
                update_linked_todoist_checkbox(&note.content_md, &updated.remote_id, completed);
            if changed {
                let _ = db.update_note_content(&note.id, &note.title, &new_md);
            }
        }
    }
    Ok(updated)
}

#[tauri::command]
pub async fn delete_task(state: State<'_, AppState>, task_id: String) -> Result<(), String> {
    let task = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_task_item(&task_id).map_err(err_str)?
    };
    let provider = todoist_provider_for_account(&state, &task.account_id)?;
    provider
        .delete_task(&task.remote_id)
        .await
        .map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    db.delete_task_item(&task_id).map_err(err_str)
}

#[tauri::command]
pub async fn reschedule_overdue_to_today(
    state: State<'_, AppState>,
    account_id: Option<String>,
) -> Result<usize, String> {
    let aid = default_task_account_id(&state, account_id.as_deref())?;
    let today = Utc::now().format("%Y-%m-%d").to_string();
    let overdue: Vec<TaskItem> = {
        let db = state.db.lock().map_err(err_str)?;
        let data = db.get_tasks_workspace_data(Some(&aid)).map_err(err_str)?;
        let my_uid = data
            .accounts
            .iter()
            .find(|a| a.id == aid)
            .and_then(|a| a.remote_user_id.as_deref())
            .map(str::to_string);
        data.tasks
            .into_iter()
            .filter(|t| {
                let is_mine = t.assignee_id.is_none()
                    || my_uid
                        .as_deref()
                        .is_some_and(|u| t.assignee_id.as_deref() == Some(u));
                !t.completed
                    && is_mine
                    && t.due_date
                        .as_deref()
                        .map(|d| d.len() >= 10 && &d[..10] < today.as_str())
                        .unwrap_or(false)
            })
            .collect()
    };
    let provider = todoist_provider_for_account(&state, &aid)?;
    let mut moved = 0;
    for t in overdue {
        if let Ok(updated) = provider
            .update_task(
                &t.remote_id,
                &UpdateTaskRequest {
                    due_string: Some("today".into()),
                    ..Default::default()
                },
            )
            .await
        {
            if let Ok(db) = state.db.lock() {
                let _ = db.upsert_task_item(&aid, &updated, t.linked_note_id.as_deref());
            }
            moved += 1;
        }
    }
    Ok(moved)
}

#[tauri::command]
pub async fn list_task_comments(
    state: State<'_, AppState>,
    task_id: String,
) -> Result<Vec<TaskComment>, String> {
    let task = {
        let db = state.db.lock().map_err(err_str)?;
        db.get_task_item(&task_id).map_err(err_str)?
    };
    if let Ok(provider) = todoist_provider_for_account(&state, &task.account_id) {
        if let Ok(remote_comments) = provider.list_comments(&task.remote_id).await {
            let db = state.db.lock().map_err(err_str)?;
            return db
                .replace_task_comments(&task.account_id, &task_id, &remote_comments)
                .map_err(err_str);
        }
    }
    let db = state.db.lock().map_err(err_str)?;
    db.list_task_comments(&task_id).map_err(err_str)
}

#[tauri::command]
pub async fn create_task_comment(
    state: State<'_, AppState>,
    task_id: String,
    content: String,
) -> Result<TaskComment, String> {
    let (task, author_name) = {
        let db = state.db.lock().map_err(err_str)?;
        let task = db.get_task_item(&task_id).map_err(err_str)?;
        let acc = db.get_task_account(&task.account_id).map_err(err_str)?;
        (task, acc.remote_user_name.unwrap_or_else(|| "Me".into()))
    };
    let provider = todoist_provider_for_account(&state, &task.account_id)?;
    let comment = provider
        .create_comment(&task.remote_id, &content)
        .await
        .map_err(err_str)?;
    let db = state.db.lock().map_err(err_str)?;
    db.add_task_comment(&task.account_id, &task_id, &comment, &author_name)
        .map_err(err_str)
}

#[tauri::command]
pub async fn list_note_tasks(
    state: State<'_, AppState>,
) -> Result<Vec<outnote_core::NoteTaskItem>, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.list_note_tasks().map_err(err_str)
}

#[tauri::command]
pub async fn toggle_note_task(
    state: State<'_, AppState>,
    note_id: String,
    line_index: usize,
    checked: bool,
) -> Result<Note, String> {
    let (updated, linked_remote_id) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let linked = extract_note_tasks(&note.content_md)
            .into_iter()
            .find(|t| t.line_index == line_index)
            .and_then(|t| t.linked_todoist_remote_id);
        let new_md = toggle_markdown_task_at_line(&note.content_md, line_index, checked);
        let updated = db
            .update_note_content(&note_id, &note.title, &new_md)
            .map_err(err_str)?;
        (updated, linked)
    };
    if let Some(rid) = linked_remote_id {
        let task_opt = {
            let db = state.db.lock().map_err(err_str)?;
            db.find_task_item_by_remote_id(&rid).ok().flatten()
        };
        if let Some(task) = task_opt {
            if let Ok(provider) = todoist_provider_for_account(&state, &task.account_id) {
                if provider.set_task_completed(&rid, checked).await.is_ok() {
                    if let Ok(db) = state.db.lock() {
                        let _ = db.set_task_item_completed(&task.id, checked);
                    }
                }
            }
        }
    }
    Ok(updated)
}

#[tauri::command]
pub async fn promote_note_task_to_todoist(
    state: State<'_, AppState>,
    note_id: String,
    line_index: usize,
    project_id: Option<String>,
    options: Option<PromoteTaskOptions>,
) -> Result<(Note, TaskItem), String> {
    let aid = default_task_account_id(&state, None)?;
    let opts = options.unwrap_or_default();
    let (note, normalized_md, parsed, project_remote_id, project_label) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let normalized_md = promote_bullet_to_task_at_line(&note.content_md, line_index);
        let parsed = extract_note_tasks(&normalized_md)
            .into_iter()
            .find(|t| t.line_index == line_index)
            .ok_or_else(|| "Task checkbox line not found in note.".to_string())?;
        let proj = project_id
            .as_deref()
            .and_then(|pid| db.get_task_project(pid).ok());
        (
            note,
            normalized_md,
            parsed,
            proj.as_ref().map(|p| p.remote_id.clone()),
            proj.map(|p| p.name).unwrap_or_else(|| "Todoist".into()),
        )
    };

    if let Some(existing_rid) = parsed.linked_todoist_remote_id {
        let db = state.db.lock().map_err(err_str)?;
        if let Some(existing) = db
            .find_task_item_by_remote_id(&existing_rid)
            .map_err(err_str)?
        {
            return Ok((note, existing));
        }
    }

    let final_title = opts
        .title_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| parsed.text.clone());

    let provider = todoist_provider_for_account(&state, &aid)?;
    let created = provider
        .create_task(&CreateTaskRequest {
            title: final_title.clone(),
            description_md: Some(format!("From OutNote: {}", note.title)),
            project_remote_id,
            due_string: opts.due_string.clone(),
            due_date: opts.due_date.clone(),
            priority: opts.priority,
            assignee_remote_id: opts.assignee_remote_id.clone(),
            labels: opts.labels.clone(),
            ..Default::default()
        })
        .await
        .map_err(err_str)?;

    let badge = opts
        .badge_label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            let due_hint = opts
                .due_string
                .as_deref()
                .or(opts.due_date.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(d) = due_hint {
                format!("✓ {project_label} · {d}")
            } else {
                format!("✓ {project_label}")
            }
        });

    let body_md = if opts
        .title_override
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some()
    {
        replace_task_line_body(&normalized_md, line_index, &final_title)
    } else {
        normalized_md
    };

    let db = state.db.lock().map_err(err_str)?;
    let task = db
        .upsert_task_item(&aid, &created, Some(&note.id))
        .map_err(err_str)?;
    let new_md = attach_todoist_link_to_line(&body_md, line_index, &badge, &created.remote_id);
    let updated_note = db
        .update_note_content(&note.id, &note.title, &new_md)
        .map_err(err_str)?;
    Ok((updated_note, task))
}

#[tauri::command]
pub async fn link_task_to_note(
    state: State<'_, AppState>,
    task_id: String,
    note_id: Option<String>,
) -> Result<TaskItem, String> {
    let db = state.db.lock().map_err(err_str)?;
    db.set_task_linked_note(&task_id, note_id.as_deref())
        .map_err(err_str)
}

#[tauri::command]
pub async fn create_note_for_task(
    state: State<'_, AppState>,
    task_id: String,
    workspace_id: String,
    collection_id: Option<String>,
) -> Result<(Note, TaskItem), String> {
    let db = state.db.lock().map_err(err_str)?;
    let task = db.get_task_item(&task_id).map_err(err_str)?;
    let project_label = task
        .project_id
        .as_deref()
        .and_then(|pid| db.get_task_project(pid).ok())
        .map(|p| p.name)
        .unwrap_or_else(|| "Todoist".into());
    let checkbox = if task.completed { "x" } else { " " };
    let mut md = String::new();
    if !task.description_md.trim().is_empty() {
        md.push_str(task.description_md.trim());
        md.push_str("\n\n");
    }
    md.push_str(&format!(
        "- [{checkbox}] {} [✓ {}](todoist://task/{})\n",
        task.title.trim(),
        project_label.replace('[', "(").replace(']', ")"),
        task.remote_id
    ));
    let note = db
        .create_note(
            &workspace_id,
            collection_id.as_deref(),
            None,
            task.title.trim(),
            &md,
            false,
        )
        .map_err(err_str)?;
    let updated_task = db
        .set_task_linked_note(&task_id, Some(&note.id))
        .map_err(err_str)?;
    Ok((note, updated_task))
}
