use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use outnote_core::{
    AppSettings, AuthMode, CachedAttachment, Collection, ConflictInfo, ConflictResolution,
    LocalFolderProvider, Note, NoteFilter, NoteSummary, OutlineProvider, SearchHit, SyncEngine,
    SyncResult, TagCount, Workspace, WorkspaceGroup, WorkspaceKind, WorkspaceProvider,
    WorkspaceUser,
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
            let res = SyncEngine::sync_workspace(&sync_db, &ws.id, &provider)
                .await
                .map_err(err_str)?;
            if !res.auth_expired {
                SyncEngine::sync_outline_metadata(&sync_db, &ws.id, &provider).await;
            }
            Ok(res)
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
    let db = state.db.lock().map_err(err_str)?;
    db.update_note_content(&note_id, &title, &content_md)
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
    let (ws, note, target_col_remote_id, parent_remote_id) = {
        let db = state.db.lock().map_err(err_str)?;
        let note = db.get_note(&note_id).map_err(err_str)?;
        let ws = db.get_workspace(&note.workspace_id).map_err(err_str)?;
        let target_col = db
            .list_collections(&ws.id)
            .map_err(err_str)?
            .into_iter()
            .find(|c| c.id == collection_id)
            .ok_or_else(|| "Target collection not found".to_string())?;
        let parent_rid = parent_note_id
            .as_deref()
            .and_then(|pid| db.get_note(pid).ok())
            .and_then(|p| p.remote_id);
        (ws, note, target_col.remote_id, parent_rid)
    };

    let mut new_remote_id: Option<String> = None;
    if let (Some(remote_id), Some(col_rid)) =
        (note.remote_id.as_deref(), target_col_remote_id.as_deref())
    {
        let moved = match ws.kind {
            WorkspaceKind::LocalFolder => {
                let path = ws
                    .local_path
                    .ok_or_else(|| "Missing local folder path".to_string())?;
                let provider = LocalFolderProvider::new(path).map_err(err_str)?;
                provider
                    .move_note(remote_id, col_rid, parent_remote_id.as_deref())
                    .await
                    .map_err(err_str)?
            }
            WorkspaceKind::Outline => {
                let base_url = ws
                    .base_url
                    .ok_or_else(|| "Missing Outline server URL".to_string())?;
                let auth = state.secrets.get_outline_auth(&ws.id, ws.auth_mode)?;
                let provider = OutlineProvider::new(&base_url, auth).map_err(err_str)?;
                provider
                    .move_note(remote_id, col_rid, parent_remote_id.as_deref())
                    .await
                    .map_err(err_str)?
            }
        };
        new_remote_id = Some(moved.remote_id);
    }

    let db = state.db.lock().map_err(err_str)?;
    db.move_note_local(
        &note_id,
        Some(&collection_id),
        parent_note_id.as_deref(),
        new_remote_id.as_deref(),
    )
    .map_err(err_str)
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
    std::fs::write(&dest_path, content.as_bytes()).map_err(err_str)
}
