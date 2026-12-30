use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::error::{OutNoteError, Result};
use crate::markdown::{extract_tags, generate_excerpt_for_title};
use crate::models::{
    AppSettings, AuthMode, CachedAttachment, Collection, ConflictInfo, ConflictResolution, Note,
    NoteFilter, NoteSummary, SearchHit, TagCount, Workspace, WorkspaceGroup, WorkspaceKind,
    WorkspaceUser,
};

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init()?;
        Ok(db)
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init()?;
        Ok(db)
    }

    fn conn(&self) -> Result<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|e| OutNoteError::Provider(format!("database mutex poisoned: {e}")))
    }

    fn init(&self) -> Result<()> {
        self.conn()?.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS workspaces (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                kind TEXT NOT NULL,
                base_url TEXT,
                local_path TEXT,
                auth_mode TEXT NOT NULL DEFAULT 'none',
                last_synced_at TEXT,
                remote_user_id TEXT,
                remote_user_name TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS workspace_users (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                name TEXT NOT NULL,
                email TEXT,
                avatar_url TEXT,
                color TEXT,
                UNIQUE(workspace_id, remote_id)
            );
            CREATE INDEX IF NOT EXISTS idx_ws_users_ws ON workspace_users(workspace_id);

            CREATE TABLE IF NOT EXISTS workspace_groups (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                name TEXT NOT NULL,
                member_count INTEGER NOT NULL DEFAULT 0,
                UNIQUE(workspace_id, remote_id)
            );
            CREATE INDEX IF NOT EXISTS idx_ws_groups_ws ON workspace_groups(workspace_id);

            CREATE TABLE IF NOT EXISTS collections (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                remote_id TEXT,
                name TEXT NOT NULL,
                description TEXT,
                icon TEXT,
                color TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_collections_ws ON collections(workspace_id);

            CREATE TABLE IF NOT EXISTS notes (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL,
                parent_note_id TEXT,
                remote_id TEXT,
                remote_url_id TEXT,
                title TEXT NOT NULL,
                content_md TEXT NOT NULL,
                excerpt TEXT NOT NULL DEFAULT '',
                pinned INTEGER NOT NULL DEFAULT 0,
                remote_star_id TEXT,
                is_draft INTEGER NOT NULL DEFAULT 0,
                remote_revision INTEGER NOT NULL DEFAULT 0,
                remote_updated_at TEXT,
                local_dirty INTEGER NOT NULL DEFAULT 0,
                conflict_remote_md TEXT,
                conflict_remote_title TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_notes_ws ON notes(workspace_id);
            CREATE INDEX IF NOT EXISTS idx_notes_col ON notes(collection_id);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_notes_ws_remote
                ON notes(workspace_id, remote_id) WHERE remote_id IS NOT NULL;

            CREATE TABLE IF NOT EXISTS note_tags (
                note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
                tag TEXT NOT NULL,
                PRIMARY KEY (note_id, tag)
            );
            CREATE INDEX IF NOT EXISTS idx_note_tags_tag ON note_tags(tag);

            CREATE TABLE IF NOT EXISTS attachments_cache (
                cache_key TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                remote_url TEXT NOT NULL,
                local_path TEXT NOT NULL,
                content_type TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS kv_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
                note_id UNINDEXED,
                workspace_id UNINDEXED,
                title,
                content_md,
                tags,
                tokenize = 'unicode61'
            );
            "#,
        )?;
        let conn = self.conn()?;
        ensure_column(
            &conn,
            "notes",
            "remote_star_id",
            "ALTER TABLE notes ADD COLUMN remote_star_id TEXT",
        )?;
        ensure_column(
            &conn,
            "workspaces",
            "remote_user_id",
            "ALTER TABLE workspaces ADD COLUMN remote_user_id TEXT",
        )?;
        ensure_column(
            &conn,
            "workspaces",
            "remote_user_name",
            "ALTER TABLE workspaces ADD COLUMN remote_user_name TEXT",
        )?;
        Ok(())
    }

    // ── Workspaces ──────────────────────────────────────────────────────────

    pub fn create_workspace(
        &self,
        name: &str,
        kind: WorkspaceKind,
        base_url: Option<&str>,
        local_path: Option<&str>,
        auth_mode: AuthMode,
    ) -> Result<Workspace> {
        let now = Utc::now().to_rfc3339();
        let ws = Workspace {
            id: Uuid::new_v4().to_string(),
            name: name.trim().to_string(),
            kind,
            base_url: base_url.map(|s| s.trim_end_matches('/').to_string()),
            local_path: local_path.map(|s| s.to_string()),
            auth_mode,
            last_synced_at: None,
            remote_user_id: None,
            remote_user_name: None,
            created_at: now,
        };
        self.conn()?.execute(
            "INSERT INTO workspaces (id, name, kind, base_url, local_path, auth_mode, last_synced_at, remote_user_id, remote_user_name, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                ws.id,
                ws.name,
                ws.kind.as_str(),
                ws.base_url,
                ws.local_path,
                ws.auth_mode.as_str(),
                ws.last_synced_at,
                ws.remote_user_id,
                ws.remote_user_name,
                ws.created_at
            ],
        )?;
        Ok(ws)
    }

    pub fn list_workspaces(&self) -> Result<Vec<Workspace>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, name, kind, base_url, local_path, auth_mode, last_synced_at, remote_user_id, remote_user_name, created_at
             FROM workspaces ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], row_to_workspace)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn get_workspace(&self, id: &str) -> Result<Workspace> {
        self.conn()?
            .query_row(
                "SELECT id, name, kind, base_url, local_path, auth_mode, last_synced_at, remote_user_id, remote_user_name, created_at
                 FROM workspaces WHERE id = ?1",
                params![id],
                row_to_workspace,
            )
            .optional()?
            .ok_or_else(|| OutNoteError::NotFound(format!("workspace {id}")))
    }

    pub fn update_workspace_identity(
        &self,
        workspace_id: &str,
        user_id: &str,
        user_name: &str,
    ) -> Result<()> {
        self.conn()?.execute(
            "UPDATE workspaces SET remote_user_id = ?1, remote_user_name = ?2 WHERE id = ?3",
            params![user_id, user_name, workspace_id],
        )?;
        Ok(())
    }

    #[allow(clippy::type_complexity)]
    pub fn replace_workspace_users(
        &self,
        workspace_id: &str,
        users: &[(
            String,
            String,
            Option<String>,
            Option<String>,
            Option<String>,
        )],
    ) -> Result<()> {
        let conn = self.conn()?;
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM workspace_users WHERE workspace_id = ?1",
            params![workspace_id],
        )?;
        for (remote_id, name, email, avatar_url, color) in users {
            tx.execute(
                "INSERT INTO workspace_users (id, workspace_id, remote_id, name, email, avatar_url, color)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![
                    Uuid::new_v4().to_string(),
                    workspace_id,
                    remote_id,
                    name,
                    email,
                    avatar_url,
                    color
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_workspace_users(&self, workspace_id: &str) -> Result<Vec<WorkspaceUser>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, workspace_id, remote_id, name, email, avatar_url, color
             FROM workspace_users
             WHERE workspace_id = ?1
             ORDER BY LOWER(name) ASC",
        )?;
        let rows = stmt.query_map(params![workspace_id], |r| {
            Ok(WorkspaceUser {
                id: r.get(0)?,
                workspace_id: r.get(1)?,
                remote_id: r.get(2)?,
                name: r.get(3)?,
                email: r.get(4)?,
                avatar_url: r.get(5)?,
                color: r.get(6)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn replace_workspace_groups(
        &self,
        workspace_id: &str,
        groups: &[(String, String, i64)],
    ) -> Result<()> {
        let conn = self.conn()?;
        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM workspace_groups WHERE workspace_id = ?1",
            params![workspace_id],
        )?;
        for (remote_id, name, member_count) in groups {
            tx.execute(
                "INSERT INTO workspace_groups (id, workspace_id, remote_id, name, member_count)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    Uuid::new_v4().to_string(),
                    workspace_id,
                    remote_id,
                    name,
                    member_count
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_workspace_groups(&self, workspace_id: &str) -> Result<Vec<WorkspaceGroup>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, workspace_id, remote_id, name, member_count
             FROM workspace_groups
             WHERE workspace_id = ?1
             ORDER BY LOWER(name) ASC",
        )?;
        let rows = stmt.query_map(params![workspace_id], |r| {
            Ok(WorkspaceGroup {
                id: r.get(0)?,
                workspace_id: r.get(1)?,
                remote_id: r.get(2)?,
                name: r.get(3)?,
                member_count: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn update_workspace_sync_time(&self, id: &str, synced_at: &str) -> Result<()> {
        self.conn()?.execute(
            "UPDATE workspaces SET last_synced_at = ?1 WHERE id = ?2",
            params![synced_at, id],
        )?;
        Ok(())
    }

    pub fn update_workspace_auth_mode(&self, id: &str, auth_mode: AuthMode) -> Result<()> {
        self.conn()?.execute(
            "UPDATE workspaces SET auth_mode = ?1 WHERE id = ?2",
            params![auth_mode.as_str(), id],
        )?;
        Ok(())
    }

    pub fn delete_workspace(&self, id: &str) -> Result<()> {
        let conn = self.conn()?;
        let note_ids: Vec<String> = {
            let mut stmt = conn.prepare("SELECT id FROM notes WHERE workspace_id = ?1")?;
            let rows = stmt.query_map(params![id], |r| r.get(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        for note_id in note_ids {
            conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![note_id])?;
        }
        conn.execute("DELETE FROM workspaces WHERE id = ?1", params![id])?;
        Ok(())
    }

    // ── Collections ─────────────────────────────────────────────────────────

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_collection(
        &self,
        workspace_id: &str,
        remote_id: Option<&str>,
        name: &str,
        description: Option<&str>,
        icon: Option<&str>,
        color: Option<&str>,
        sort_order: i64,
    ) -> Result<Collection> {
        let conn = self.conn()?;
        let existing_id: Option<String> = if let Some(rid) = remote_id {
            conn.query_row(
                "SELECT id FROM collections WHERE workspace_id = ?1 AND remote_id = ?2",
                params![workspace_id, rid],
                |r| r.get(0),
            )
            .optional()?
        } else {
            conn.query_row(
                "SELECT id FROM collections WHERE workspace_id = ?1 AND remote_id IS NULL AND name = ?2",
                params![workspace_id, name],
                |r| r.get(0),
            )
            .optional()?
        };

        let id = existing_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        conn.execute(
            "INSERT INTO collections (id, workspace_id, remote_id, name, description, icon, color, sort_order)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               description = excluded.description,
               icon = excluded.icon,
               color = excluded.color,
               sort_order = excluded.sort_order",
            params![
                id,
                workspace_id,
                remote_id,
                name,
                description,
                icon,
                color,
                sort_order
            ],
        )?;
        Ok(Collection {
            id,
            workspace_id: workspace_id.to_string(),
            remote_id: remote_id.map(|s| s.to_string()),
            name: name.to_string(),
            description: description.map(|s| s.to_string()),
            icon: icon.map(|s| s.to_string()),
            color: color.map(|s| s.to_string()),
            sort_order,
        })
    }

    pub fn list_collections(&self, workspace_id: &str) -> Result<Vec<Collection>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, workspace_id, remote_id, name, description, icon, color, sort_order
             FROM collections WHERE workspace_id = ?1 ORDER BY sort_order ASC, name ASC",
        )?;
        let rows = stmt.query_map(params![workspace_id], row_to_collection)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn list_all_collections(&self) -> Result<Vec<Collection>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT c.id, c.workspace_id, c.remote_id, c.name, c.description, c.icon, c.color, c.sort_order
             FROM collections c
             INNER JOIN workspaces w ON w.id = c.workspace_id
             ORDER BY w.created_at ASC, c.sort_order ASC, c.name ASC",
        )?;
        let rows = stmt.query_map([], row_to_collection)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn find_collection_by_remote_id(
        &self,
        workspace_id: &str,
        remote_id: &str,
    ) -> Result<Option<Collection>> {
        Ok(self
            .conn()?
            .query_row(
                "SELECT id, workspace_id, remote_id, name, description, icon, color, sort_order
                 FROM collections WHERE workspace_id = ?1 AND remote_id = ?2",
                params![workspace_id, remote_id],
                row_to_collection,
            )
            .optional()?)
    }

    // ── Notes ───────────────────────────────────────────────────────────────

    pub fn create_note(
        &self,
        workspace_id: &str,
        collection_id: Option<&str>,
        parent_note_id: Option<&str>,
        title: &str,
        content_md: &str,
        is_draft: bool,
    ) -> Result<Note> {
        let now = Utc::now().to_rfc3339();
        let id = Uuid::new_v4().to_string();
        let tags = extract_tags(content_md);
        let excerpt = generate_excerpt_for_title(content_md, Some(title), 160);

        {
            let conn = self.conn()?;
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "INSERT INTO notes (
                    id, workspace_id, collection_id, parent_note_id, remote_id, remote_url_id,
                    title, content_md, excerpt, pinned, is_draft, remote_revision, remote_updated_at,
                    local_dirty, conflict_remote_md, conflict_remote_title, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, NULL, NULL, ?5, ?6, ?7, 0, ?8, 0, NULL, 1, NULL, NULL, ?9, ?10)",
                params![
                    id,
                    workspace_id,
                    collection_id,
                    parent_note_id,
                    title,
                    content_md,
                    excerpt,
                    is_draft as i32,
                    now,
                    now
                ],
            )?;
            sync_note_indexes(&tx, &id, workspace_id, title, content_md, &tags)?;
            tx.commit()?;
        }

        self.get_note(&id)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn upsert_remote_note(
        &self,
        workspace_id: &str,
        collection_id: Option<&str>,
        parent_note_id: Option<&str>,
        remote_id: &str,
        remote_url_id: Option<&str>,
        title: &str,
        content_md: &str,
        is_draft: bool,
        remote_revision: i64,
        remote_updated_at: Option<&str>,
        created_at: Option<&str>,
    ) -> Result<Note> {
        let now = Utc::now().to_rfc3339();
        let tags = extract_tags(content_md);
        let excerpt = generate_excerpt_for_title(content_md, Some(title), 160);
        let created = created_at.unwrap_or(&now);
        let updated = remote_updated_at.unwrap_or(&now);

        let id = {
            let conn = self.conn()?;
            let existing_id: Option<String> = conn
                .query_row(
                    "SELECT id FROM notes WHERE workspace_id = ?1 AND remote_id = ?2",
                    params![workspace_id, remote_id],
                    |r| r.get(0),
                )
                .optional()?;

            let id = existing_id.unwrap_or_else(|| Uuid::new_v4().to_string());
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "INSERT INTO notes (
                    id, workspace_id, collection_id, parent_note_id, remote_id, remote_url_id,
                    title, content_md, excerpt, pinned, is_draft, remote_revision, remote_updated_at,
                    local_dirty, conflict_remote_md, conflict_remote_title, created_at, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 0, ?10, ?11, ?12, 0, NULL, NULL, ?13, ?14)
                 ON CONFLICT(id) DO UPDATE SET
                    collection_id = excluded.collection_id,
                    parent_note_id = excluded.parent_note_id,
                    remote_url_id = excluded.remote_url_id,
                    title = excluded.title,
                    content_md = excluded.content_md,
                    excerpt = excluded.excerpt,
                    is_draft = excluded.is_draft,
                    remote_revision = excluded.remote_revision,
                    remote_updated_at = excluded.remote_updated_at,
                    local_dirty = 0,
                    conflict_remote_md = NULL,
                    conflict_remote_title = NULL,
                    updated_at = excluded.updated_at",
                params![
                    id,
                    workspace_id,
                    collection_id,
                    parent_note_id,
                    remote_id,
                    remote_url_id,
                    title,
                    content_md,
                    excerpt,
                    is_draft as i32,
                    remote_revision,
                    remote_updated_at,
                    created,
                    updated
                ],
            )?;
            sync_note_indexes(&tx, &id, workspace_id, title, content_md, &tags)?;
            tx.commit()?;
            id
        };

        self.get_note(&id)
    }

    pub fn update_note_content(&self, id: &str, title: &str, content_md: &str) -> Result<Note> {
        let existing = self.get_note(id)?;
        let now = Utc::now().to_rfc3339();
        let tags = extract_tags(content_md);
        let excerpt = generate_excerpt_for_title(content_md, Some(title), 160);

        {
            let conn = self.conn()?;
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "UPDATE notes SET title = ?1, content_md = ?2, excerpt = ?3, local_dirty = 1, updated_at = ?4
                 WHERE id = ?5",
                params![title, content_md, excerpt, now, id],
            )?;
            sync_note_indexes(&tx, id, &existing.workspace_id, title, content_md, &tags)?;
            tx.commit()?;
        }

        self.get_note(id)
    }

    pub fn mark_note_synced(
        &self,
        id: &str,
        remote_id: &str,
        remote_url_id: Option<&str>,
        remote_revision: i64,
        remote_updated_at: Option<&str>,
    ) -> Result<Note> {
        self.conn()?.execute(
            "UPDATE notes SET
                remote_id = ?1,
                remote_url_id = COALESCE(?2, remote_url_id),
                remote_revision = ?3,
                remote_updated_at = COALESCE(?4, remote_updated_at),
                local_dirty = 0,
                conflict_remote_md = NULL,
                conflict_remote_title = NULL
             WHERE id = ?5",
            params![
                remote_id,
                remote_url_id,
                remote_revision,
                remote_updated_at,
                id
            ],
        )?;
        self.get_note(id)
    }

    pub fn set_note_conflict(&self, id: &str, remote_title: &str, remote_md: &str) -> Result<Note> {
        self.conn()?.execute(
            "UPDATE notes SET conflict_remote_title = ?1, conflict_remote_md = ?2 WHERE id = ?3",
            params![remote_title, remote_md, id],
        )?;
        self.get_note(id)
    }

    pub fn get_conflict(&self, note_id: &str) -> Result<ConflictInfo> {
        let note = self.get_note(note_id)?;
        let remote_md = note
            .conflict_remote_md
            .ok_or_else(|| OutNoteError::NotFound(format!("conflict for note {note_id}")))?;
        let remote_title = note
            .conflict_remote_title
            .unwrap_or_else(|| note.title.clone());
        Ok(ConflictInfo {
            note_id: note.id,
            local_title: note.title,
            local_md: note.content_md,
            remote_title,
            remote_md,
            base_revision: note.remote_revision,
        })
    }

    pub fn apply_conflict_resolution_local(
        &self,
        note_id: &str,
        resolution: ConflictResolution,
        new_remote_revision: Option<i64>,
        new_remote_updated_at: Option<&str>,
    ) -> Result<Note> {
        let note = self.get_note(note_id)?;
        match resolution {
            ConflictResolution::KeepMine => {
                self.conn()?.execute(
                    "UPDATE notes SET
                        remote_revision = COALESCE(?1, remote_revision),
                        remote_updated_at = COALESCE(?2, remote_updated_at),
                        local_dirty = 0,
                        conflict_remote_md = NULL,
                        conflict_remote_title = NULL
                     WHERE id = ?3",
                    params![new_remote_revision, new_remote_updated_at, note_id],
                )?;
                self.get_note(note_id)
            }
            ConflictResolution::UseRemote => {
                let remote_md = note
                    .conflict_remote_md
                    .clone()
                    .ok_or_else(|| OutNoteError::NotFound("no conflict on note".into()))?;
                let remote_title = note
                    .conflict_remote_title
                    .clone()
                    .unwrap_or_else(|| note.title.clone());
                let tags = extract_tags(&remote_md);
                let excerpt = generate_excerpt_for_title(&remote_md, Some(&remote_title), 160);
                let now = Utc::now().to_rfc3339();
                let updated = new_remote_updated_at.unwrap_or(&now);

                {
                    let conn = self.conn()?;
                    let tx = conn.unchecked_transaction()?;
                    tx.execute(
                        "UPDATE notes SET
                            title = ?1,
                            content_md = ?2,
                            excerpt = ?3,
                            remote_revision = COALESCE(?4, remote_revision),
                            remote_updated_at = COALESCE(?5, remote_updated_at),
                            local_dirty = 0,
                            conflict_remote_md = NULL,
                            conflict_remote_title = NULL,
                            updated_at = ?6
                         WHERE id = ?7",
                        params![
                            remote_title,
                            remote_md,
                            excerpt,
                            new_remote_revision,
                            new_remote_updated_at,
                            updated,
                            note_id
                        ],
                    )?;
                    sync_note_indexes(
                        &tx,
                        note_id,
                        &note.workspace_id,
                        &remote_title,
                        &remote_md,
                        &tags,
                    )?;
                    tx.commit()?;
                }
                self.get_note(note_id)
            }
            ConflictResolution::SaveCopy => {
                // Save local copy as a new draft note
                let copy_title = format!("{} (Local Copy)", note.title);
                self.create_note(
                    &note.workspace_id,
                    note.collection_id.as_deref(),
                    note.parent_note_id.as_deref(),
                    &copy_title,
                    &note.content_md,
                    true,
                )?;
                // Accept remote on the original note
                self.apply_conflict_resolution_local(
                    note_id,
                    ConflictResolution::UseRemote,
                    new_remote_revision,
                    new_remote_updated_at,
                )
            }
        }
    }

    pub fn set_note_pinned(&self, id: &str, pinned: bool) -> Result<Note> {
        self.conn()?.execute(
            "UPDATE notes SET pinned = ?1 WHERE id = ?2",
            params![pinned as i32, id],
        )?;
        self.get_note(id)
    }

    pub fn get_note_remote_star_id(&self, id: &str) -> Result<Option<String>> {
        Ok(self
            .conn()?
            .query_row(
                "SELECT remote_star_id FROM notes WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?
            .flatten())
    }

    pub fn set_note_pinned_with_star(
        &self,
        id: &str,
        pinned: bool,
        remote_star_id: Option<&str>,
    ) -> Result<Note> {
        self.conn()?.execute(
            "UPDATE notes SET pinned = ?1, remote_star_id = ?2 WHERE id = ?3",
            params![pinned as i32, remote_star_id, id],
        )?;
        self.get_note(id)
    }

    pub fn sync_remote_stars(&self, workspace_id: &str, stars: &[(String, String)]) -> Result<()> {
        let conn = self.conn()?;
        let tx = conn.unchecked_transaction()?;
        for (doc_remote_id, star_id) in stars {
            tx.execute(
                "UPDATE notes SET pinned = 1, remote_star_id = ?1
                 WHERE workspace_id = ?2 AND remote_id = ?3",
                params![star_id, workspace_id, doc_remote_id],
            )?;
        }
        if stars.is_empty() {
            tx.execute(
                "UPDATE notes SET pinned = 0, remote_star_id = NULL
                 WHERE workspace_id = ?1 AND remote_id IS NOT NULL",
                params![workspace_id],
            )?;
        } else {
            let placeholders = std::iter::repeat_n("?", stars.len())
                .collect::<Vec<_>>()
                .join(", ");
            let sql = format!(
                "UPDATE notes SET pinned = 0, remote_star_id = NULL
                 WHERE workspace_id = ? AND remote_id IS NOT NULL AND remote_id NOT IN ({placeholders})"
            );
            let mut vals: Vec<Box<dyn rusqlite::ToSql>> = Vec::with_capacity(stars.len() + 1);
            vals.push(Box::new(workspace_id.to_string()));
            for (doc_remote_id, _) in stars {
                vals.push(Box::new(doc_remote_id.clone()));
            }
            let refs: Vec<&dyn rusqlite::ToSql> = vals.iter().map(|b| b.as_ref()).collect();
            tx.execute(&sql, refs.as_slice())?;
        }
        tx.commit()?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn set_note_draft_state(
        &self,
        id: &str,
        is_draft: bool,
        collection_id: Option<&str>,
        remote_id: Option<&str>,
        remote_url_id: Option<&str>,
        remote_revision: Option<i64>,
        remote_updated_at: Option<&str>,
        mark_clean: bool,
    ) -> Result<Note> {
        let conn = self.conn()?;
        if mark_clean {
            conn.execute(
                "UPDATE notes SET
                    is_draft = ?1,
                    collection_id = COALESCE(?2, collection_id),
                    remote_id = COALESCE(?3, remote_id),
                    remote_url_id = COALESCE(?4, remote_url_id),
                    remote_revision = COALESCE(?5, remote_revision),
                    remote_updated_at = COALESCE(?6, remote_updated_at),
                    local_dirty = 0,
                    conflict_remote_md = NULL,
                    conflict_remote_title = NULL
                 WHERE id = ?7",
                params![
                    is_draft as i32,
                    collection_id,
                    remote_id,
                    remote_url_id,
                    remote_revision,
                    remote_updated_at,
                    id
                ],
            )?;
        } else {
            conn.execute(
                "UPDATE notes SET
                    is_draft = ?1,
                    collection_id = COALESCE(?2, collection_id),
                    remote_id = COALESCE(?3, remote_id),
                    remote_url_id = COALESCE(?4, remote_url_id),
                    remote_revision = COALESCE(?5, remote_revision),
                    remote_updated_at = COALESCE(?6, remote_updated_at)
                 WHERE id = ?7",
                params![
                    is_draft as i32,
                    collection_id,
                    remote_id,
                    remote_url_id,
                    remote_revision,
                    remote_updated_at,
                    id
                ],
            )?;
        }
        drop(conn);
        self.get_note(id)
    }

    pub fn list_backlinks(
        &self,
        note_id: &str,
        extra_remote_doc_ids: &[String],
    ) -> Result<Vec<NoteSummary>> {
        let target = self.get_note(note_id)?;
        let extra_set: std::collections::HashSet<&str> =
            extra_remote_doc_ids.iter().map(String::as_str).collect();
        let mut needles: Vec<String> = Vec::new();
        needles.push(format!("/doc/{}", target.id).to_lowercase());
        if let Some(rid) = target.remote_id.as_deref().filter(|s| !s.is_empty()) {
            needles.push(format!("/doc/{rid}").to_lowercase());
        }
        if let Some(uid) = target.remote_url_id.as_deref().filter(|s| !s.is_empty()) {
            needles.push(format!("/doc/{uid}").to_lowercase());
        }
        let wiki_needle = {
            let trimmed = target.title.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(format!("[[{}]]", trimmed.to_lowercase()))
            }
        };

        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, workspace_id, collection_id, parent_note_id, remote_id, remote_url_id,
                    title, excerpt, pinned, is_draft, remote_revision, local_dirty,
                    (conflict_remote_md IS NOT NULL) AS has_conflict,
                    created_at, updated_at, content_md
             FROM notes
             WHERE workspace_id = ?1 AND id != ?2
             ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map(params![target.workspace_id, target.id], |r| {
            Ok((
                NoteSummary {
                    id: r.get(0)?,
                    workspace_id: r.get(1)?,
                    collection_id: r.get(2)?,
                    parent_note_id: r.get(3)?,
                    remote_id: r.get(4)?,
                    remote_url_id: r.get(5)?,
                    title: r.get(6)?,
                    excerpt: r.get(7)?,
                    pinned: r.get::<_, i32>(8)? != 0,
                    is_draft: r.get::<_, i32>(9)? != 0,
                    remote_revision: r.get(10)?,
                    local_dirty: r.get::<_, i32>(11)? != 0,
                    has_conflict: r.get::<_, i32>(12)? != 0,
                    tags: Vec::new(),
                    created_at: r.get(13)?,
                    updated_at: r.get(14)?,
                },
                r.get::<_, String>(15)?,
            ))
        })?;

        let mut matched = Vec::new();
        for item in rows {
            let (mut summary, content_md) = item?;
            let remote_hit = summary
                .remote_id
                .as_deref()
                .map(|rid| extra_set.contains(rid))
                .unwrap_or(false);
            let content_lower = content_md.to_lowercase();
            let doc_link_hit = needles.iter().any(|n| content_lower.contains(n));
            let wiki_hit = wiki_needle
                .as_deref()
                .map(|w| content_lower.contains(w))
                .unwrap_or(false);
            if remote_hit || doc_link_hit || wiki_hit {
                summary.tags = get_note_tags_with(&conn, &summary.id)?;
                matched.push(summary);
            }
        }
        Ok(matched)
    }

    pub fn move_note_local(
        &self,
        note_id: &str,
        collection_id: Option<&str>,
        parent_note_id: Option<&str>,
        new_remote_id: Option<&str>,
    ) -> Result<Note> {
        self.conn()?.execute(
            "UPDATE notes SET
                collection_id = ?1,
                parent_note_id = ?2,
                remote_id = COALESCE(?3, remote_id)
             WHERE id = ?4",
            params![collection_id, parent_note_id, new_remote_id, note_id],
        )?;
        self.get_note(note_id)
    }

    pub fn list_clean_remote_note_ids(
        &self,
        workspace_id: &str,
    ) -> Result<Vec<(String, String, bool)>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, remote_id, is_draft FROM notes
             WHERE workspace_id = ?1 AND remote_id IS NOT NULL AND local_dirty = 0",
        )?;
        let rows = stmt.query_map(params![workspace_id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i32>(2)? != 0,
            ))
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn delete_note(&self, id: &str) -> Result<()> {
        let conn = self.conn()?;
        let tx = conn.unchecked_transaction()?;
        tx.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![id])?;
        tx.execute("DELETE FROM note_tags WHERE note_id = ?1", params![id])?;
        tx.execute("DELETE FROM notes WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(())
    }

    pub fn get_note(&self, id: &str) -> Result<Note> {
        let conn = self.conn()?;
        let mut note = conn
            .query_row(
                "SELECT id, workspace_id, collection_id, parent_note_id, remote_id, remote_url_id,
                        title, content_md, excerpt, pinned, is_draft, remote_revision,
                        remote_updated_at, local_dirty, conflict_remote_md, conflict_remote_title,
                        created_at, updated_at
                 FROM notes WHERE id = ?1",
                params![id],
                row_to_note,
            )
            .optional()?
            .ok_or_else(|| OutNoteError::NotFound(format!("note {id}")))?;
        note.tags = get_note_tags_with(&conn, id)?;
        Ok(note)
    }

    pub fn find_note_by_remote_id(
        &self,
        workspace_id: &str,
        remote_id: &str,
    ) -> Result<Option<Note>> {
        let id: Option<String> = self
            .conn()?
            .query_row(
                "SELECT id FROM notes WHERE workspace_id = ?1 AND remote_id = ?2",
                params![workspace_id, remote_id],
                |r| r.get(0),
            )
            .optional()?;
        match id {
            Some(nid) => Ok(Some(self.get_note(&nid)?)),
            None => Ok(None),
        }
    }

    pub fn list_dirty_notes(&self, workspace_id: &str) -> Result<Vec<Note>> {
        let ids: Vec<String> = {
            let conn = self.conn()?;
            let mut stmt =
                conn.prepare("SELECT id FROM notes WHERE workspace_id = ?1 AND local_dirty = 1")?;
            let rows = stmt.query_map(params![workspace_id], |r| r.get(0))?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        ids.into_iter().map(|id| self.get_note(&id)).collect()
    }

    pub fn list_notes(&self, filter: &NoteFilter) -> Result<Vec<NoteSummary>> {
        let mut sql = String::from(
            "SELECT DISTINCT n.id, n.workspace_id, n.collection_id, n.parent_note_id,
                    n.remote_id, n.remote_url_id, n.title, n.excerpt, n.pinned, n.is_draft,
                    n.remote_revision, n.local_dirty, (n.conflict_remote_md IS NOT NULL) AS has_conflict,
                    n.created_at, n.updated_at
             FROM notes n ",
        );

        let mut joins = Vec::new();
        let mut conds = Vec::new();
        let mut bind_vals: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

        if let Some(tag) = filter.tag.as_ref().filter(|t| !t.trim().is_empty()) {
            let normalized = tag.trim().trim_start_matches('#').to_lowercase();
            joins.push("INNER JOIN note_tags nt ON nt.note_id = n.id");
            conds.push("(nt.tag = ? OR nt.tag LIKE ?)");
            bind_vals.push(Box::new(normalized.clone()));
            bind_vals.push(Box::new(format!("{normalized}/%")));
        }

        if let Some(ws) = filter.workspace_id.as_ref().filter(|s| !s.is_empty()) {
            conds.push("n.workspace_id = ?");
            bind_vals.push(Box::new(ws.clone()));
        }

        if let Some(col) = filter.collection_id.as_ref().filter(|s| !s.is_empty()) {
            conds.push("n.collection_id = ?");
            bind_vals.push(Box::new(col.clone()));
        }

        if filter.pinned_only {
            conds.push("n.pinned = 1");
        }
        if filter.drafts_only {
            conds.push("n.is_draft = 1");
        }
        if filter.conflicts_only {
            conds.push("n.conflict_remote_md IS NOT NULL");
        }

        let mut fts_query_opt: Option<String> = None;
        if let Some(q) = filter
            .query
            .as_ref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            if let Some(sanitized) = sanitize_fts_query(q) {
                joins.push("INNER JOIN notes_fts fts ON fts.note_id = n.id");
                conds.push("notes_fts MATCH ?");
                fts_query_opt = Some(sanitized);
            }
        }
        if let Some(fq) = fts_query_opt {
            bind_vals.push(Box::new(fq));
        }

        for j in joins {
            sql.push_str(j);
            sql.push(' ');
        }
        if !conds.is_empty() {
            sql.push_str("WHERE ");
            sql.push_str(&conds.join(" AND "));
            sql.push(' ');
        }

        let order = match filter.sort_by.as_deref() {
            Some("title") => "ORDER BY n.pinned DESC, lower(n.title) ASC",
            Some("created") => "ORDER BY n.pinned DESC, n.created_at DESC",
            _ => "ORDER BY n.pinned DESC, n.updated_at DESC",
        };
        sql.push_str(order);

        let params_refs: Vec<&dyn rusqlite::ToSql> = bind_vals.iter().map(|b| b.as_ref()).collect();
        let conn = self.conn()?;
        let mut stmt = conn.prepare(&sql)?;
        let mut summaries = stmt
            .query_map(params_refs.as_slice(), |r| {
                Ok(NoteSummary {
                    id: r.get(0)?,
                    workspace_id: r.get(1)?,
                    collection_id: r.get(2)?,
                    parent_note_id: r.get(3)?,
                    remote_id: r.get(4)?,
                    remote_url_id: r.get(5)?,
                    title: r.get(6)?,
                    excerpt: r.get(7)?,
                    pinned: r.get::<_, i32>(8)? != 0,
                    is_draft: r.get::<_, i32>(9)? != 0,
                    remote_revision: r.get(10)?,
                    local_dirty: r.get::<_, i32>(11)? != 0,
                    has_conflict: r.get::<_, i32>(12)? != 0,
                    tags: Vec::new(),
                    created_at: r.get(13)?,
                    updated_at: r.get(14)?,
                })
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;

        for s in &mut summaries {
            s.tags = get_note_tags_with(&conn, &s.id)?;
        }
        Ok(summaries)
    }

    pub fn search_notes(
        &self,
        workspace_id: Option<&str>,
        query: &str,
        limit: usize,
    ) -> Result<Vec<SearchHit>> {
        let Some(sanitized) = sanitize_fts_query(query) else {
            return Ok(Vec::new());
        };
        let lim = limit.clamp(1, 200) as i64;
        let conn = self.conn()?;

        if let Some(ws) = workspace_id.filter(|s| !s.is_empty()) {
            let mut stmt = conn.prepare(
                "SELECT n.id, n.workspace_id, n.collection_id, n.title,
                        snippet(notes_fts, 3, '<mark>', '</mark>', '…', 20),
                        n.updated_at, bm25(notes_fts, 0.0, 0.0, 10.0, 1.0, 5.0) AS rank
                 FROM notes_fts
                 INNER JOIN notes n ON n.id = notes_fts.note_id
                 WHERE notes_fts MATCH ?1 AND n.workspace_id = ?2
                 ORDER BY rank ASC
                 LIMIT ?3",
            )?;
            let rows = stmt.query_map(params![sanitized, ws, lim], row_to_search_hit)?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        } else {
            let mut stmt = conn.prepare(
                "SELECT n.id, n.workspace_id, n.collection_id, n.title,
                        snippet(notes_fts, 3, '<mark>', '</mark>', '…', 20),
                        n.updated_at, bm25(notes_fts, 0.0, 0.0, 10.0, 1.0, 5.0) AS rank
                 FROM notes_fts
                 INNER JOIN notes n ON n.id = notes_fts.note_id
                 WHERE notes_fts MATCH ?1
                 ORDER BY rank ASC
                 LIMIT ?2",
            )?;
            let rows = stmt.query_map(params![sanitized, lim], row_to_search_hit)?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        }
    }

    pub fn list_tags(&self, workspace_id: Option<&str>) -> Result<Vec<TagCount>> {
        let conn = self.conn()?;
        if let Some(ws) = workspace_id.filter(|s| !s.is_empty()) {
            let mut stmt = conn.prepare(
                "SELECT nt.tag, COUNT(*) as cnt
                 FROM note_tags nt
                 INNER JOIN notes n ON n.id = nt.note_id
                 WHERE n.workspace_id = ?1
                 GROUP BY nt.tag
                 ORDER BY nt.tag ASC",
            )?;
            let rows = stmt.query_map(params![ws], |r| {
                Ok(TagCount {
                    tag: r.get(0)?,
                    count: r.get(1)?,
                })
            })?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        } else {
            let mut stmt = conn.prepare(
                "SELECT tag, COUNT(*) as cnt FROM note_tags GROUP BY tag ORDER BY tag ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok(TagCount {
                    tag: r.get(0)?,
                    count: r.get(1)?,
                })
            })?;
            Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
        }
    }

    // ── Attachments Cache ───────────────────────────────────────────────────

    pub fn put_cached_attachment(&self, item: &CachedAttachment) -> Result<()> {
        self.conn()?.execute(
            "INSERT INTO attachments_cache (cache_key, workspace_id, remote_url, local_path, content_type, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(cache_key) DO UPDATE SET
               local_path = excluded.local_path,
               content_type = excluded.content_type,
               updated_at = excluded.updated_at",
            params![
                item.cache_key,
                item.workspace_id,
                item.remote_url,
                item.local_path,
                item.content_type,
                item.updated_at
            ],
        )?;
        Ok(())
    }

    pub fn get_cached_attachment(
        &self,
        workspace_id: &str,
        remote_url: &str,
    ) -> Result<Option<CachedAttachment>> {
        Ok(self
            .conn()?
            .query_row(
                "SELECT cache_key, workspace_id, remote_url, local_path, content_type, updated_at
                 FROM attachments_cache WHERE workspace_id = ?1 AND remote_url = ?2",
                params![workspace_id, remote_url],
                |r| {
                    Ok(CachedAttachment {
                        cache_key: r.get(0)?,
                        workspace_id: r.get(1)?,
                        remote_url: r.get(2)?,
                        local_path: r.get(3)?,
                        content_type: r.get(4)?,
                        updated_at: r.get(5)?,
                    })
                },
            )
            .optional()?)
    }

    // ── Settings ────────────────────────────────────────────────────────────

    pub fn get_settings(&self) -> Result<AppSettings> {
        let raw: Option<String> = self
            .conn()?
            .query_row(
                "SELECT value FROM kv_settings WHERE key = 'app_settings'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        match raw {
            Some(json) => Ok(serde_json::from_str(&json).unwrap_or_default()),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        let json = serde_json::to_string(settings)?;
        self.conn()?.execute(
            "INSERT INTO kv_settings (key, value) VALUES ('app_settings', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )?;
        Ok(())
    }
}

fn get_note_tags_with(conn: &Connection, note_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT tag FROM note_tags WHERE note_id = ?1 ORDER BY tag ASC")?;
    let rows = stmt.query_map(params![note_id], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

fn sync_note_indexes(
    conn: &Connection,
    note_id: &str,
    workspace_id: &str,
    title: &str,
    content_md: &str,
    tags: &[String],
) -> Result<()> {
    conn.execute("DELETE FROM note_tags WHERE note_id = ?1", params![note_id])?;
    for tag in tags {
        conn.execute(
            "INSERT OR IGNORE INTO note_tags (note_id, tag) VALUES (?1, ?2)",
            params![note_id, tag],
        )?;
    }

    let tags_joined = tags.join(" ");
    conn.execute("DELETE FROM notes_fts WHERE note_id = ?1", params![note_id])?;
    conn.execute(
        "INSERT INTO notes_fts (note_id, workspace_id, title, content_md, tags)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![note_id, workspace_id, title, content_md, tags_joined],
    )?;
    Ok(())
}

/// Safely quote user search tokens for FTS5 prefix queries so punctuation (e.g. `foo-bar`, `C++`, `"`) never errors.
pub fn sanitize_fts_query(raw: &str) -> Option<String> {
    let mut terms = Vec::new();
    for token in raw.split_whitespace() {
        let cleaned = token.replace('"', "\"\"");
        if !cleaned.is_empty() {
            terms.push(format!("\"{cleaned}\"*"));
        }
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" AND "))
    }
}

fn ensure_column(conn: &Connection, table: &str, column: &str, alter_sql: &str) -> Result<()> {
    let pragma = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&pragma)?;
    let exists = stmt
        .query_map([], |r| r.get::<_, String>(1))?
        .filter_map(|r| r.ok())
        .any(|name| name == column);
    drop(stmt);
    if !exists {
        conn.execute(alter_sql, [])?;
    }
    Ok(())
}

fn row_to_workspace(r: &Row<'_>) -> rusqlite::Result<Workspace> {
    let kind_s: String = r.get(2)?;
    let auth_s: String = r.get(5)?;
    Ok(Workspace {
        id: r.get(0)?,
        name: r.get(1)?,
        kind: WorkspaceKind::parse(&kind_s),
        base_url: r.get(3)?,
        local_path: r.get(4)?,
        auth_mode: AuthMode::parse(&auth_s),
        last_synced_at: r.get(6)?,
        remote_user_id: r.get(7)?,
        remote_user_name: r.get(8)?,
        created_at: r.get(9)?,
    })
}

fn row_to_collection(r: &Row<'_>) -> rusqlite::Result<Collection> {
    Ok(Collection {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        remote_id: r.get(2)?,
        name: r.get(3)?,
        description: r.get(4)?,
        icon: r.get(5)?,
        color: r.get(6)?,
        sort_order: r.get(7)?,
    })
}

fn row_to_note(r: &Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: r.get(0)?,
        workspace_id: r.get(1)?,
        collection_id: r.get(2)?,
        parent_note_id: r.get(3)?,
        remote_id: r.get(4)?,
        remote_url_id: r.get(5)?,
        title: r.get(6)?,
        content_md: r.get(7)?,
        excerpt: r.get(8)?,
        pinned: r.get::<_, i32>(9)? != 0,
        is_draft: r.get::<_, i32>(10)? != 0,
        remote_revision: r.get(11)?,
        remote_updated_at: r.get(12)?,
        local_dirty: r.get::<_, i32>(13)? != 0,
        conflict_remote_md: r.get(14)?,
        conflict_remote_title: r.get(15)?,
        tags: Vec::new(),
        created_at: r.get(16)?,
        updated_at: r.get(17)?,
    })
}

fn row_to_search_hit(r: &Row<'_>) -> rusqlite::Result<SearchHit> {
    Ok(SearchHit {
        note_id: r.get(0)?,
        workspace_id: r.get(1)?,
        collection_id: r.get(2)?,
        title: r.get(3)?,
        snippet: r.get(4)?,
        updated_at: r.get(5)?,
        rank: r.get(6)?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ActiveScope;

    #[test]
    fn fts_search_handles_punctuation_and_ranks_title_higher() {
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Personal",
                WorkspaceKind::LocalFolder,
                None,
                Some("/tmp/notes"),
                AuthMode::None,
            )
            .unwrap();

        let n1 = db
            .create_note(
                &ws.id,
                None,
                None,
                "Migration Runbook",
                "Steps for C++ service foo-bar rollback #ops/infra",
                false,
            )
            .unwrap();
        db.create_note(
            &ws.id,
            None,
            None,
            "Meeting Notes",
            "Mentioned the migration briefly while discussing coffee #team",
            false,
        )
        .unwrap();

        let hits = db.search_notes(Some(&ws.id), "migration", 10).unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].note_id, n1.id);

        // Punctuation must never cause FTS5 syntax errors
        let punct_hits = db.search_notes(Some(&ws.id), "foo-bar C++", 10).unwrap();
        assert_eq!(punct_hits.len(), 1);
        assert_eq!(punct_hits[0].note_id, n1.id);

        let quote_hits = db.search_notes(Some(&ws.id), "\"unclosed", 10).unwrap();
        assert!(quote_hits.is_empty());
    }

    #[test]
    fn tag_aggregation_and_nested_filter() {
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Work",
                WorkspaceKind::Outline,
                Some("https://wiki.example"),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();

        db.create_note(&ws.id, None, None, "A", "Notes #work/q4 #design", false)
            .unwrap();
        db.create_note(&ws.id, None, None, "B", "Notes #work/q1", false)
            .unwrap();

        let tags = db.list_tags(Some(&ws.id)).unwrap();
        assert_eq!(tags.len(), 3);

        let filtered = db
            .list_notes(&NoteFilter {
                workspace_id: Some(ws.id.clone()),
                tag: Some("#work".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(filtered.len(), 2);
    }

    #[test]
    fn conflict_save_copy_preserves_both_versions() {
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some("https://wiki.example"),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();
        let note = db
            .upsert_remote_note(
                &ws.id,
                None,
                None,
                "remote-1",
                Some("abc"),
                "Spec",
                "Original",
                false,
                1,
                None,
                None,
            )
            .unwrap();
        db.update_note_content(&note.id, "Spec", "My Local Edit")
            .unwrap();
        db.set_note_conflict(&note.id, "Spec (Remote)", "Teammate Edit")
            .unwrap();

        let resolved = db
            .apply_conflict_resolution_local(&note.id, ConflictResolution::SaveCopy, Some(2), None)
            .unwrap();
        assert_eq!(resolved.title, "Spec (Remote)");
        assert_eq!(resolved.content_md, "Teammate Edit");
        assert!(!resolved.local_dirty);
        assert_eq!(resolved.remote_revision, 2);

        let all = db.list_notes(&NoteFilter::default()).unwrap();
        assert_eq!(all.len(), 2);
        let copy = all.iter().find(|n| n.id != note.id).unwrap();
        let copy_full = db.get_note(&copy.id).unwrap();
        assert_eq!(copy_full.content_md, "My Local Edit");
        assert!(copy_full.is_draft);
        assert!(copy_full.local_dirty);
    }

    #[test]
    fn settings_round_trip() {
        let db = Database::open_in_memory().unwrap();
        let mut s = db.get_settings().unwrap();
        assert_eq!(s.theme, "paper-light");
        s.theme = "dark-graphite".into();
        s.font_family = "serif".into();
        db.save_settings(&s).unwrap();
        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.theme, "dark-graphite");
        assert_eq!(loaded.font_family, "serif");
    }

    #[test]
    fn partial_note_filter_deserializes_with_defaults() {
        let filter: NoteFilter =
            serde_json::from_value(serde_json::json!({ "sortBy": "updated" })).unwrap();
        assert!(!filter.pinned_only);
        assert!(!filter.drafts_only);
        assert!(!filter.conflicts_only);
        assert_eq!(filter.sort_by.as_deref(), Some("updated"));
    }

    #[test]
    fn settings_round_trip_preserves_scope_and_sort() {
        let db = Database::open_in_memory().unwrap();
        let mut s = db.get_settings().unwrap();
        assert!(s.last_scope.is_none());
        assert_eq!(s.sort_by, "updated");

        let col_scope = ActiveScope::Collection {
            workspace_id: "ws-1".into(),
            collection_id: "col-personal".into(),
        };
        assert_eq!(
            serde_json::to_value(&col_scope).unwrap(),
            serde_json::json!({
                "kind": "collection",
                "workspaceId": "ws-1",
                "collectionId": "col-personal"
            })
        );
        s.last_scope = Some(col_scope.clone());
        s.sort_by = "title".into();
        db.save_settings(&s).unwrap();
        let loaded = db.get_settings().unwrap();
        assert_eq!(loaded.last_scope, Some(col_scope));
        assert_eq!(loaded.sort_by, "title");

        let tag_scope = ActiveScope::Tag {
            tag: "work/q4".into(),
        };
        assert_eq!(
            serde_json::to_value(&tag_scope).unwrap(),
            serde_json::json!({
                "kind": "tag",
                "tag": "work/q4"
            })
        );
        let mut s2 = loaded;
        s2.last_scope = Some(tag_scope.clone());
        db.save_settings(&s2).unwrap();
        assert_eq!(db.get_settings().unwrap().last_scope, Some(tag_scope));
    }

    #[test]
    fn legacy_settings_deserialize_with_new_defaults() {
        let s: AppSettings = serde_json::from_value(serde_json::json!({
            "theme": "warm-sepia",
            "fontFamily": "serif",
            "editorWidth": "narrow",
            "autoSync": true,
            "syncIntervalSecs": 60,
            "spellcheck": true,
            "showSidebar": true,
            "showNoteList": false
        }))
        .unwrap();
        assert_eq!(s.theme, "warm-sepia");
        assert_eq!(s.font_size, 15);
        assert!((s.line_height - 1.65).abs() < 0.001);
        assert!((s.zoom_level - 1.0).abs() < 0.001);
        assert!(!s.typewriter_mode);
        assert!(!s.show_word_count);
        assert!(!s.show_calculator);
        assert!(s.last_scope.is_none());
        assert_eq!(s.sort_by, "updated");
    }

    #[test]
    fn legacy_db_schema_migrates_new_columns_safely() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("legacy.db");
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(
                r#"
                CREATE TABLE workspaces (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    base_url TEXT,
                    local_path TEXT,
                    auth_mode TEXT NOT NULL DEFAULT 'none',
                    last_synced_at TEXT,
                    created_at TEXT NOT NULL
                );
                CREATE TABLE notes (
                    id TEXT PRIMARY KEY,
                    workspace_id TEXT NOT NULL,
                    collection_id TEXT,
                    parent_note_id TEXT,
                    remote_id TEXT,
                    remote_url_id TEXT,
                    title TEXT NOT NULL,
                    content_md TEXT NOT NULL,
                    excerpt TEXT NOT NULL DEFAULT '',
                    pinned INTEGER NOT NULL DEFAULT 0,
                    is_draft INTEGER NOT NULL DEFAULT 0,
                    remote_revision INTEGER NOT NULL DEFAULT 0,
                    remote_updated_at TEXT,
                    local_dirty INTEGER NOT NULL DEFAULT 0,
                    conflict_remote_md TEXT,
                    conflict_remote_title TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                "#,
            )
            .unwrap();
        }
        let db = Database::open(&path).unwrap();
        let ws = db
            .create_workspace(
                "Migrated",
                WorkspaceKind::Outline,
                Some("https://wiki.example"),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();
        db.update_workspace_identity(&ws.id, "u-1", "Alex").unwrap();
        let reloaded = db.get_workspace(&ws.id).unwrap();
        assert_eq!(reloaded.remote_user_id.as_deref(), Some("u-1"));
        assert_eq!(reloaded.remote_user_name.as_deref(), Some("Alex"));
    }

    #[test]
    fn workspace_users_and_groups_round_trip() {
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some("https://wiki.example"),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();
        db.replace_workspace_users(
            &ws.id,
            &[
                (
                    "u-2".into(),
                    "Priya Nair".into(),
                    Some("priya@example.org".into()),
                    None,
                    Some("#4e7ab5".into()),
                ),
                (
                    "u-1".into(),
                    "Alex Rivera".into(),
                    None,
                    None,
                    Some("#d44d49".into()),
                ),
            ],
        )
        .unwrap();
        db.replace_workspace_groups(&ws.id, &[("g-1".into(), "Engineering".into(), 6)])
            .unwrap();

        let users = db.list_workspace_users(&ws.id).unwrap();
        assert_eq!(users.len(), 2);
        assert_eq!(users[0].name, "Alex Rivera");
        assert_eq!(users[1].name, "Priya Nair");
        assert_eq!(users[1].color.as_deref(), Some("#4e7ab5"));

        let groups = db.list_workspace_groups(&ws.id).unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].name, "Engineering");
        assert_eq!(groups[0].member_count, 6);
    }

    #[test]
    fn sync_remote_stars_updates_pins_and_clears_unstarred() {
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some("https://wiki.example"),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();
        let n1 = db
            .upsert_remote_note(
                &ws.id,
                None,
                None,
                "doc-1",
                Some("d1"),
                "One",
                "Body",
                false,
                1,
                None,
                None,
            )
            .unwrap();
        let n2 = db
            .upsert_remote_note(
                &ws.id,
                None,
                None,
                "doc-2",
                Some("d2"),
                "Two",
                "Body",
                false,
                1,
                None,
                None,
            )
            .unwrap();
        let local_only = db
            .create_note(&ws.id, None, None, "Local Draft", "Keep my pin", true)
            .unwrap();
        db.set_note_pinned(&local_only.id, true).unwrap();
        db.set_note_pinned_with_star(&n2.id, true, Some("star-old"))
            .unwrap();

        db.sync_remote_stars(&ws.id, &[("doc-1".into(), "star-1".into())])
            .unwrap();

        assert!(db.get_note(&n1.id).unwrap().pinned);
        assert_eq!(
            db.get_note_remote_star_id(&n1.id).unwrap().as_deref(),
            Some("star-1")
        );
        assert!(!db.get_note(&n2.id).unwrap().pinned);
        assert!(db.get_note_remote_star_id(&n2.id).unwrap().is_none());
        // Local-only note without remote_id preserves its local pin
        assert!(db.get_note(&local_only.id).unwrap().pinned);
    }

    #[test]
    fn list_backlinks_finds_doc_links_and_wikilinks() {
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Wiki",
                WorkspaceKind::Outline,
                Some("https://wiki.example"),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();
        let target = db
            .upsert_remote_note(
                &ws.id,
                None,
                None,
                "doc-runbook",
                Some("runbook-abc"),
                "Deployment Runbook",
                "Main doc",
                false,
                1,
                None,
                None,
            )
            .unwrap();
        let by_doc_link = db
            .upsert_remote_note(
                &ws.id,
                None,
                None,
                "doc-rollback",
                None,
                "Rollback",
                "See [Runbook](/doc/doc-runbook) for details.",
                false,
                1,
                None,
                None,
            )
            .unwrap();
        let by_wiki = db
            .create_note(
                &ws.id,
                None,
                None,
                "Checklist",
                "Follow [[deployment runbook]] before release.",
                false,
            )
            .unwrap();
        let by_remote_extra = db
            .upsert_remote_note(
                &ws.id,
                None,
                None,
                "doc-remote-ref",
                None,
                "Remote Ref",
                "No literal path locally",
                false,
                1,
                None,
                None,
            )
            .unwrap();
        let _unrelated = db
            .create_note(&ws.id, None, None, "Unrelated", "Nothing here", false)
            .unwrap();

        let links = db
            .list_backlinks(&target.id, &["doc-remote-ref".to_string()])
            .unwrap();
        let ids: Vec<String> = links.into_iter().map(|n| n.id).collect();
        assert_eq!(ids.len(), 3);
        assert!(ids.contains(&by_doc_link.id));
        assert!(ids.contains(&by_wiki.id));
        assert!(ids.contains(&by_remote_extra.id));
    }
}
