use chrono::Utc;

use crate::db::Database;
use crate::error::{OutNoteError, Result};
use crate::models::{ConflictResolution, Note, SyncResult};
use crate::providers::outline::OutlineProvider;
use crate::providers::WorkspaceProvider;

#[derive(Debug, Clone)]
pub struct SyncOutcome {
    pub result: SyncResult,
    pub updated_notes: Vec<Note>,
}

pub struct SyncEngine;

impl SyncEngine {
    /// Two-way sync between local SQLite cache and a WorkspaceProvider.
    ///
    /// Conflict safety invariant:
    /// Before pushing a locally modified note that already exists remotely, checks the
    /// remote revision. If `remote.revision > local.remote_revision`, the remote version
    /// is NEVER overwritten; instead, `conflict_remote_md` / `conflict_remote_title` are
    /// saved on the note for explicit user resolution.
    pub async fn sync_workspace<P: WorkspaceProvider>(
        db: &Database,
        workspace_id: &str,
        provider: &P,
    ) -> Result<SyncResult> {
        let now = Utc::now().to_rfc3339();
        let mut result = SyncResult {
            workspace_id: workspace_id.to_string(),
            synced_at: now.clone(),
            ..Default::default()
        };

        // 1. Pull collections
        let remote_cols = match provider.list_collections().await {
            Ok(c) => c,
            Err(OutNoteError::AuthExpired(msg)) => {
                result.auth_expired = true;
                result.message = Some(msg);
                return Ok(result);
            }
            Err(e) => return Err(e),
        };

        for rc in &remote_cols {
            db.upsert_collection(
                workspace_id,
                Some(&rc.remote_id),
                &rc.name,
                rc.description.as_deref(),
                rc.icon.as_deref(),
                rc.color.as_deref(),
                rc.sort_order,
            )?;
            result.collections_synced += 1;
        }

        // 2. Pull remote notes
        let remote_notes = match provider.list_notes().await {
            Ok(n) => n,
            Err(OutNoteError::AuthExpired(msg)) => {
                result.auth_expired = true;
                result.message = Some(msg);
                return Ok(result);
            }
            Err(e) => return Err(e),
        };

        // Index remote notes by id so dirty pushes can compare revisions without extra round trips.
        let mut remote_map = std::collections::HashMap::with_capacity(remote_notes.len());
        for rn in &remote_notes {
            remote_map.insert(rn.remote_id.clone(), rn.clone());
        }

        let sync_icons = provider.supports_remote_icons();
        let sync_hierarchy = provider.supports_remote_hierarchy();
        for rn in &remote_notes {
            let local_col_id = match rn.collection_remote_id.as_deref() {
                Some(cid) => db
                    .find_collection_by_remote_id(workspace_id, cid)?
                    .map(|c| c.id),
                None => None,
            };
            let icon_update = if sync_icons {
                Some(rn.icon.as_deref())
            } else {
                None
            };

            if let Some(existing) = db.find_note_by_remote_id(workspace_id, &rn.remote_id)? {
                if existing.local_dirty {
                    if rn.revision > existing.remote_revision {
                        db.set_note_conflict(&existing.id, &rn.title, &rn.content_md)?;
                        result.conflicts += 1;
                    }
                    continue;
                }
                if rn.revision != existing.remote_revision
                    || rn.title != existing.title
                    || rn.content_md != existing.content_md
                    || local_col_id != existing.collection_id
                    || (sync_icons && rn.icon != existing.icon)
                {
                    db.upsert_remote_note_with_icon(
                        workspace_id,
                        local_col_id.as_deref(),
                        existing.parent_note_id.as_deref(),
                        &rn.remote_id,
                        rn.remote_url_id.as_deref(),
                        &rn.title,
                        &rn.content_md,
                        rn.is_draft,
                        rn.revision,
                        rn.updated_at.as_deref(),
                        rn.created_at.as_deref(),
                        icon_update,
                    )?;
                    result.notes_pulled += 1;
                }
            } else {
                db.upsert_remote_note_with_icon(
                    workspace_id,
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
                    icon_update,
                )?;
                result.notes_pulled += 1;
            }
        }

        // 3. Reconcile parent_note_id links for providers with remote hierarchy (Outline).
        //    Handles both nesting under a parent and un-nesting back to top-level while
        //    preserving local sub-note hierarchy for LocalFolder workspaces.
        if sync_hierarchy {
            let mut parent_updates: Vec<(String, Option<String>)> = Vec::new();
            for rn in &remote_notes {
                let Some(child) = db.find_note_by_remote_id(workspace_id, &rn.remote_id)? else {
                    continue;
                };
                if child.local_dirty {
                    continue;
                }
                let desired_parent_id = match rn.parent_remote_id.as_deref() {
                    Some(parent_rid) => db
                        .find_note_by_remote_id(workspace_id, parent_rid)?
                        .map(|p| p.id)
                        .filter(|pid| pid != &child.id),
                    None => None,
                };
                if child.parent_note_id != desired_parent_id {
                    parent_updates.push((child.id, desired_parent_id));
                }
            }
            for (child_id, parent_local_id) in parent_updates {
                db.set_note_parent_local(&child_id, parent_local_id.as_deref())?;
            }
        }

        // 3.5. Prune locally clean, non-draft notes that were deleted remotely.
        for (local_id, remote_id, is_draft) in db.list_clean_remote_note_ids(workspace_id)? {
            if !is_draft && !remote_map.contains_key(&remote_id) {
                db.delete_note(&local_id)?;
            }
        }

        // 4. Push locally dirty notes (revision-checked!), ordering parents before children.
        let mut remaining_dirty = db.list_dirty_notes(workspace_id)?;
        let mut local_to_remote_id: std::collections::HashMap<String, String> = remote_notes
            .iter()
            .filter_map(|rn| {
                db.find_note_by_remote_id(workspace_id, &rn.remote_id)
                    .ok()
                    .flatten()
                    .map(|n| (n.id, rn.remote_id.clone()))
            })
            .collect();

        let local_cols = db.list_collections(workspace_id)?;
        let col_remote_lookup: std::collections::HashMap<String, Option<String>> = local_cols
            .into_iter()
            .map(|c| (c.id, c.remote_id))
            .collect();

        // Order new dirty notes so parents are created before their child sub-notes.
        let mut ordered_dirty = Vec::with_capacity(remaining_dirty.len());
        while !remaining_dirty.is_empty() {
            let mut progressed = false;
            let mut next_round = Vec::new();
            for note in remaining_dirty {
                let parent_ready = match note.parent_note_id.as_deref() {
                    None => true,
                    Some(pid) => {
                        local_to_remote_id.contains_key(pid)
                            || db.get_note(pid).ok().and_then(|p| p.remote_id).is_some()
                    }
                };
                if parent_ready {
                    ordered_dirty.push(note);
                    progressed = true;
                } else {
                    next_round.push(note);
                }
            }
            if !progressed {
                ordered_dirty.extend(next_round);
                break;
            }
            remaining_dirty = next_round;
        }

        for note in ordered_dirty {
            if note.conflict_remote_md.is_some() {
                // Already flagged as conflicted; wait for explicit user decision.
                continue;
            }

            if let Some(remote_id) = note.remote_id.as_deref() {
                let latest_remote = match remote_map.get(remote_id) {
                    Some(rn) => rn.clone(),
                    None => match provider.get_note(remote_id).await {
                        Ok(rn) => rn,
                        Err(OutNoteError::AuthExpired(msg)) => {
                            result.auth_expired = true;
                            result.message = Some(msg);
                            return Ok(result);
                        }
                        Err(e) => return Err(e),
                    },
                };

                if latest_remote.revision > note.remote_revision {
                    db.set_note_conflict(
                        &note.id,
                        &latest_remote.title,
                        &latest_remote.content_md,
                    )?;
                    result.conflicts += 1;
                    continue;
                }

                let updated = match provider
                    .update_note_with_icon(
                        remote_id,
                        &note.title,
                        &note.content_md,
                        note.icon.as_deref(),
                    )
                    .await
                {
                    Ok(u) => u,
                    Err(OutNoteError::AuthExpired(msg)) => {
                        result.auth_expired = true;
                        result.message = Some(msg);
                        return Ok(result);
                    }
                    Err(e) => return Err(e),
                };
                db.mark_note_synced(
                    &note.id,
                    &updated.remote_id,
                    updated.remote_url_id.as_deref(),
                    updated.revision,
                    updated.updated_at.as_deref(),
                )?;
                local_to_remote_id.insert(note.id.clone(), updated.remote_id.clone());
                result.notes_pushed += 1;
            } else {
                let col_remote_id = note
                    .collection_id
                    .as_ref()
                    .and_then(|cid| col_remote_lookup.get(cid))
                    .and_then(|o| o.as_deref());
                let parent_remote_id = note.parent_note_id.as_deref().and_then(|pid| {
                    local_to_remote_id
                        .get(pid)
                        .cloned()
                        .or_else(|| db.get_note(pid).ok().and_then(|p| p.remote_id))
                });
                let created = match provider
                    .create_note_with_icon(
                        col_remote_id,
                        parent_remote_id.as_deref(),
                        &note.title,
                        &note.content_md,
                        note.is_draft,
                        note.icon.as_deref(),
                    )
                    .await
                {
                    Ok(c) => c,
                    Err(OutNoteError::AuthExpired(msg)) => {
                        result.auth_expired = true;
                        result.message = Some(msg);
                        return Ok(result);
                    }
                    Err(e) => return Err(e),
                };
                db.mark_note_synced(
                    &note.id,
                    &created.remote_id,
                    created.remote_url_id.as_deref(),
                    created.revision,
                    created.updated_at.as_deref(),
                )?;
                local_to_remote_id.insert(note.id.clone(), created.remote_id.clone());
                result.notes_pushed += 1;
            }
        }

        db.update_workspace_sync_time(workspace_id, &now)?;
        Ok(result)
    }

    pub async fn resolve_conflict<P: WorkspaceProvider>(
        db: &Database,
        note_id: &str,
        resolution: ConflictResolution,
        provider: &P,
    ) -> Result<Note> {
        let note = db.get_note(note_id)?;
        let remote_id = note
            .remote_id
            .clone()
            .ok_or_else(|| OutNoteError::InvalidConfig("Note has no remote document ID".into()))?;

        match resolution {
            ConflictResolution::KeepMine => {
                let pushed = provider
                    .update_note_with_icon(
                        &remote_id,
                        &note.title,
                        &note.content_md,
                        note.icon.as_deref(),
                    )
                    .await?;
                db.apply_conflict_resolution_local(
                    note_id,
                    ConflictResolution::KeepMine,
                    Some(pushed.revision),
                    pushed.updated_at.as_deref(),
                )
            }
            ConflictResolution::UseRemote => {
                let latest = provider.get_note(&remote_id).await?;
                db.set_note_conflict(note_id, &latest.title, &latest.content_md)?;
                db.apply_conflict_resolution_local(
                    note_id,
                    ConflictResolution::UseRemote,
                    Some(latest.revision),
                    latest.updated_at.as_deref(),
                )
            }
            ConflictResolution::SaveCopy => {
                let latest = provider.get_note(&remote_id).await?;
                db.set_note_conflict(note_id, &latest.title, &latest.content_md)?;
                db.apply_conflict_resolution_local(
                    note_id,
                    ConflictResolution::SaveCopy,
                    Some(latest.revision),
                    latest.updated_at.as_deref(),
                )
            }
        }
    }

    /// Best-effort sync of Outline workspace directory (users/groups), current user identity,
    /// and document stars. Never fails the primary note sync if a role restricts directory endpoints.
    pub async fn sync_outline_metadata(
        db: &Database,
        workspace_id: &str,
        provider: &OutlineProvider,
    ) {
        if let Ok(info) = provider.auth_info().await {
            let _ = db.update_workspace_identity(workspace_id, &info.user_id, &info.user_name);
        }
        if let Ok(users) = provider.list_users().await {
            let rows: Vec<_> = users
                .into_iter()
                .map(|u| (u.id, u.name, u.email, u.avatar_url, u.color))
                .collect();
            let _ = db.replace_workspace_users(workspace_id, &rows);
        }
        if let Ok(groups) = provider.list_groups().await {
            let rows: Vec<_> = groups
                .into_iter()
                .map(|g| (g.id, g.name, g.member_count))
                .collect();
            let _ = db.replace_workspace_groups(workspace_id, &rows);
        }
        if let Ok(stars) = provider.list_stars().await {
            let doc_stars: Vec<(String, String)> = stars
                .into_iter()
                .filter_map(|s| s.document_id.map(|doc_id| (doc_id, s.id)))
                .collect();
            let _ = db.sync_remote_stars(workspace_id, &doc_stars);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AuthMode, NoteFilter, WorkspaceKind};
    use crate::providers::outline::OutlineProvider;
    use serde_json::{json, Value};
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[derive(Clone)]
    struct MockDoc {
        id: String,
        title: String,
        icon: Option<String>,
        text: String,
        revision: i64,
        parent_id: Option<String>,
    }

    async fn spawn_mock_outline(initial: MockDoc) -> (String, Arc<Mutex<Vec<MockDoc>>>) {
        let state = Arc::new(Mutex::new(vec![initial]));
        let state_clone = state.clone();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 65536];
                let mut total = 0;
                let header_end = loop {
                    let n = match s.read(&mut buf[total..]).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => n,
                    };
                    total += n;
                    if let Some(pos) = buf[..total].windows(4).position(|w| w == b"\r\n\r\n") {
                        break pos + 4;
                    }
                };
                let hdr = String::from_utf8_lossy(&buf[..header_end]).to_string();
                let len = hdr
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("content-length:"))
                    .and_then(|l| l.split(':').nth(1))
                    .and_then(|v| v.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                while total < header_end + len {
                    let n = s.read(&mut buf[total..]).await.unwrap();
                    if n == 0 {
                        break;
                    }
                    total += n;
                }
                let path = hdr
                    .lines()
                    .next()
                    .unwrap()
                    .split_whitespace()
                    .nth(1)
                    .unwrap();
                let body: Value =
                    serde_json::from_slice(&buf[header_end..total]).unwrap_or(json!({}));

                let resp_json = match path {
                    "/api/collections.list" => json!({
                        "data": [{ "id": "col-1", "name": "Engineering" }],
                        "pagination": { "offset": 0, "limit": 100, "total": 1 }
                    }),
                    "/api/documents.list" => {
                        let docs = state_clone.lock().unwrap();
                        let data: Vec<Value> = docs
                            .iter()
                            .map(|d| {
                                json!({
                                    "id": d.id,
                                    "urlId": d.id,
                                    "collectionId": "col-1",
                                    "parentDocumentId": d.parent_id,
                                    "title": d.title,
                                    "icon": d.icon,
                                    "text": d.text,
                                    "revision": d.revision,
                                    "publishedAt": "2026-12-01T00:00:00Z",
                                    "updatedAt": "2026-12-01T00:00:00Z"
                                })
                            })
                            .collect();
                        json!({
                            "data": data,
                            "pagination": { "offset": 0, "limit": 100, "total": docs.len() }
                        })
                    }
                    "/api/documents.drafts" => json!({ "data": [] }),
                    "/api/documents.info" => {
                        let id = body["id"].as_str().unwrap();
                        let docs = state_clone.lock().unwrap();
                        let d = docs.iter().find(|x| x.id == id).unwrap();
                        json!({
                            "data": {
                                "id": d.id,
                                "urlId": d.id,
                                "collectionId": "col-1",
                                "title": d.title,
                                "icon": d.icon,
                                "text": d.text,
                                "revision": d.revision,
                                "publishedAt": "2026-12-01T00:00:00Z",
                                "updatedAt": "2026-12-01T00:00:00Z"
                            }
                        })
                    }
                    "/api/documents.create" => {
                        let mut docs = state_clone.lock().unwrap();
                        let new_id = format!("doc-new-{}", docs.len() + 1);
                        let new_doc = MockDoc {
                            id: new_id.clone(),
                            title: body["title"].as_str().unwrap_or("Untitled").to_string(),
                            icon: body["icon"].as_str().map(|s| s.to_string()),
                            text: body["text"].as_str().unwrap_or("").to_string(),
                            revision: 1,
                            parent_id: body["parentDocumentId"].as_str().map(|s| s.to_string()),
                        };
                        docs.push(new_doc.clone());
                        json!({
                            "data": {
                                "id": new_doc.id,
                                "urlId": new_doc.id,
                                "collectionId": "col-1",
                                "title": new_doc.title,
                                "icon": new_doc.icon,
                                "text": new_doc.text,
                                "revision": new_doc.revision,
                                "publishedAt": null,
                                "updatedAt": "2026-12-02T00:00:00Z"
                            }
                        })
                    }
                    "/api/documents.update" => {
                        let id = body["id"].as_str().unwrap();
                        let mut docs = state_clone.lock().unwrap();
                        let d = docs.iter_mut().find(|x| x.id == id).unwrap();
                        d.title = body["title"].as_str().unwrap().to_string();
                        d.text = body["text"].as_str().unwrap().to_string();
                        if body.get("icon").is_some() {
                            d.icon = body["icon"].as_str().map(|s| s.to_string());
                        }
                        d.revision += 1;
                        json!({
                            "data": {
                                "id": d.id,
                                "urlId": d.id,
                                "collectionId": "col-1",
                                "title": d.title,
                                "icon": d.icon,
                                "text": d.text,
                                "revision": d.revision,
                                "publishedAt": "2026-12-01T00:00:00Z",
                                "updatedAt": "2026-12-02T00:00:00Z"
                            }
                        })
                    }
                    _ => json!({ "data": {} }),
                };

                let body_bytes = resp_json.to_string().into_bytes();
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body_bytes.len()
                );
                let _ = s.write_all(resp.as_bytes()).await;
                let _ = s.write_all(&body_bytes).await;
            }
        });

        (format!("http://{addr}"), state)
    }

    #[tokio::test]
    async fn detects_revision_conflict_without_overwriting_remote() {
        let (url, state) = spawn_mock_outline(MockDoc {
            id: "doc-1".into(),
            title: "Runbook".into(),
            icon: Some("🚀".into()),
            text: "v1".into(),
            revision: 1,
            parent_id: None,
        })
        .await;
        let provider = OutlineProvider::with_api_token(&url, "tok").unwrap();
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some(&url),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();

        let r1 = SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        assert_eq!(r1.collections_synced, 1);
        assert_eq!(r1.notes_pulled, 1);
        assert_eq!(r1.conflicts, 0);

        let local_note = db.find_note_by_remote_id(&ws.id, "doc-1").unwrap().unwrap();
        // Local user edits offline...
        db.update_note_content(&local_note.id, "Runbook", "My offline edit")
            .unwrap();
        // ...while a teammate simultaneously saves revision 2 on the server!
        {
            let mut docs = state.lock().unwrap();
            docs[0].text = "Teammate v2".into();
            docs[0].revision = 2;
        }

        let r2 = SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        assert_eq!(r2.conflicts, 1);
        assert_eq!(r2.notes_pushed, 0);

        // Remote MUST NOT have been overwritten!
        assert_eq!(state.lock().unwrap()[0].text, "Teammate v2");
        let after = db.get_note(&local_note.id).unwrap();
        assert_eq!(after.conflict_remote_md.as_deref(), Some("Teammate v2"));
        assert_eq!(after.content_md, "My offline edit");

        // Resolve via KeepMine pushes local edit to rev 3
        let resolved = SyncEngine::resolve_conflict(
            &db,
            &local_note.id,
            ConflictResolution::KeepMine,
            &provider,
        )
        .await
        .unwrap();
        assert_eq!(resolved.remote_revision, 3);
        assert!(!resolved.local_dirty);
        assert!(resolved.conflict_remote_md.is_none());
        assert_eq!(state.lock().unwrap()[0].text, "My offline edit");
    }

    #[tokio::test]
    async fn resolve_conflict_use_remote_and_save_copy() {
        let (url, state) = spawn_mock_outline(MockDoc {
            id: "doc-2".into(),
            title: "Guide".into(),
            icon: None,
            text: "v1".into(),
            revision: 1,
            parent_id: None,
        })
        .await;
        let provider = OutlineProvider::with_api_token(&url, "tok").unwrap();
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some(&url),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();

        SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        let note = db.find_note_by_remote_id(&ws.id, "doc-2").unwrap().unwrap();
        db.update_note_content(&note.id, "Guide", "Local draft")
            .unwrap();
        {
            let mut docs = state.lock().unwrap();
            docs[0].text = "Remote v2".into();
            docs[0].revision = 2;
        }
        SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();

        let saved =
            SyncEngine::resolve_conflict(&db, &note.id, ConflictResolution::SaveCopy, &provider)
                .await
                .unwrap();
        assert_eq!(saved.content_md, "Remote v2");
        assert_eq!(db.list_notes(&NoteFilter::default()).unwrap().len(), 2);

        // Now test UseRemote on another conflict
        db.update_note_content(&note.id, "Guide", "Stale local")
            .unwrap();
        {
            let mut docs = state.lock().unwrap();
            docs[0].text = "Remote v3".into();
            docs[0].revision = 3;
        }
        SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        let accepted =
            SyncEngine::resolve_conflict(&db, &note.id, ConflictResolution::UseRemote, &provider)
                .await
                .unwrap();
        assert_eq!(accepted.content_md, "Remote v3");
        assert_eq!(accepted.remote_revision, 3);
    }

    #[test]
    fn sync_futures_and_database_are_send_sync() {
        fn assert_send_sync<T: Send + Sync>() {}
        fn assert_send_future<F: std::future::Future + Send>(_: &F) {}
        assert_send_sync::<Database>();
        let db = Database::open_in_memory().unwrap();
        let provider = OutlineProvider::with_api_token("https://wiki.example", "tok").unwrap();
        let f1 = SyncEngine::sync_workspace(&db, "ws", &provider);
        assert_send_future(&f1);
        let f2 = SyncEngine::resolve_conflict(&db, "n", ConflictResolution::UseRemote, &provider);
        assert_send_future(&f2);
    }

    #[tokio::test]
    async fn pushes_subnotes_after_parent_and_prunes_deleted_remote_docs() {
        let (url, state) = spawn_mock_outline(MockDoc {
            id: "doc-root".into(),
            title: "Root".into(),
            icon: None,
            text: "hello".into(),
            revision: 1,
            parent_id: None,
        })
        .await;
        let provider = OutlineProvider::with_api_token(&url, "tok").unwrap();
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some(&url),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();

        SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        let cols = db.list_collections(&ws.id).unwrap();

        // Create parent + child offline before syncing
        let parent = db
            .create_note(&ws.id, Some(&cols[0].id), None, "Parent", "body", false)
            .unwrap();
        let child = db
            .create_note(
                &ws.id,
                Some(&cols[0].id),
                Some(&parent.id),
                "Child",
                "sub body",
                false,
            )
            .unwrap();

        // Delete doc-root remotely
        state.lock().unwrap().clear();

        let res = SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        assert_eq!(res.notes_pushed, 2);

        // doc-root must have been pruned locally
        assert!(db
            .find_note_by_remote_id(&ws.id, "doc-root")
            .unwrap()
            .is_none());

        // Child must carry the pushed parent's remote_id
        let pushed_parent = db.get_note(&parent.id).unwrap();
        let pushed_child = db.get_note(&child.id).unwrap();
        assert!(pushed_parent.remote_id.is_some());
        assert!(pushed_child.remote_id.is_some());
        let docs = state.lock().unwrap();
        let remote_child = docs
            .iter()
            .find(|d| Some(d.id.as_str()) == pushed_child.remote_id.as_deref())
            .unwrap();
        assert_eq!(remote_child.parent_id, pushed_parent.remote_id);
    }

    #[tokio::test]
    async fn syncs_outline_document_emoji_icons_bidirectionally() {
        let (url, state) = spawn_mock_outline(MockDoc {
            id: "doc-emoji".into(),
            title: "Spec".into(),
            icon: Some("📋".into()),
            text: "Initial".into(),
            revision: 1,
            parent_id: None,
        })
        .await;
        let provider = OutlineProvider::with_api_token(&url, "tok").unwrap();
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some(&url),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();

        SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        let pulled = db
            .find_note_by_remote_id(&ws.id, "doc-emoji")
            .unwrap()
            .unwrap();
        assert_eq!(pulled.icon.as_deref(), Some("📋"));

        // Local icon change marks dirty and pushes cleanly on next sync
        db.set_note_icon(&pulled.id, Some("🚀"), true).unwrap();
        let res = SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        assert_eq!(res.notes_pushed, 1);
        assert_eq!(state.lock().unwrap()[0].icon.as_deref(), Some("🚀"));

        // Remote icon removal propagates on pull
        {
            let mut docs = state.lock().unwrap();
            docs[0].icon = None;
            docs[0].revision += 1;
        }
        let res2 = SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        assert_eq!(res2.notes_pulled, 1);
        let refreshed = db.get_note(&pulled.id).unwrap();
        assert!(refreshed.icon.is_none());
    }

    #[tokio::test]
    async fn syncs_remote_reparenting_and_unnesting_and_preserves_local_hierarchy() {
        // 1. Outline: remote reparent and remote un-nest both propagate cleanly
        let (url, state) = spawn_mock_outline(MockDoc {
            id: "doc-parent".into(),
            title: "Parent Doc".into(),
            icon: Some("📘".into()),
            text: "Parent body".into(),
            revision: 1,
            parent_id: None,
        })
        .await;
        state.lock().unwrap().push(MockDoc {
            id: "doc-child".into(),
            title: "Child Doc".into(),
            icon: Some("📄".into()),
            text: "Child body".into(),
            revision: 1,
            parent_id: Some("doc-parent".into()),
        });

        let provider = OutlineProvider::with_api_token(&url, "tok").unwrap();
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some(&url),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();

        SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        let parent = db
            .find_note_by_remote_id(&ws.id, "doc-parent")
            .unwrap()
            .unwrap();
        let child = db
            .find_note_by_remote_id(&ws.id, "doc-child")
            .unwrap()
            .unwrap();
        assert_eq!(child.parent_note_id.as_deref(), Some(parent.id.as_str()));
        assert_eq!(child.icon.as_deref(), Some("📄"));

        // Un-nest doc-child remotely without changing its content/revision
        {
            let mut docs = state.lock().unwrap();
            docs[1].parent_id = None;
        }
        SyncEngine::sync_workspace(&db, &ws.id, &provider)
            .await
            .unwrap();
        let unnested = db.get_note(&child.id).unwrap();
        assert!(unnested.parent_note_id.is_none());
        assert_eq!(unnested.icon.as_deref(), Some("📄"));

        // 2. LocalFolder: local SQLite sub-note hierarchy is preserved across syncs
        let dir = tempfile::tempdir().unwrap();
        let local_provider = crate::providers::local::LocalFolderProvider::new(dir.path()).unwrap();
        let local_ws = db
            .create_workspace(
                "Local",
                WorkspaceKind::LocalFolder,
                None,
                Some(dir.path().to_str().unwrap()),
                AuthMode::None,
            )
            .unwrap();
        std::fs::write(dir.path().join("parent.md"), "# Local Parent\n\nBody").unwrap();
        std::fs::write(dir.path().join("child.md"), "# Local Child\n\nSub").unwrap();

        SyncEngine::sync_workspace(&db, &local_ws.id, &local_provider)
            .await
            .unwrap();
        let lp = db
            .find_note_by_remote_id(&local_ws.id, "parent.md")
            .unwrap()
            .unwrap();
        let lc = db
            .find_note_by_remote_id(&local_ws.id, "child.md")
            .unwrap()
            .unwrap();

        // Reparent locally under lp
        db.move_note_local(&lc.id, lc.collection_id.as_deref(), Some(&lp.id), None)
            .unwrap();
        // Modify child.md on disk and re-sync
        std::fs::write(
            dir.path().join("child.md"),
            "# Local Child\n\nUpdated body on disk",
        )
        .unwrap();
        SyncEngine::sync_workspace(&db, &local_ws.id, &local_provider)
            .await
            .unwrap();
        let lc_after = db.get_note(&lc.id).unwrap();
        assert_eq!(lc_after.parent_note_id.as_deref(), Some(lp.id.as_str()));
        assert!(lc_after.content_md.contains("Updated body on disk"));
    }
}
