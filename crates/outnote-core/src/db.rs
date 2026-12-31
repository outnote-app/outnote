use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension, Row};
use uuid::Uuid;

use crate::error::{OutNoteError, Result};
use crate::markdown::{
    count_note_tasks, extract_note_tasks, extract_tags, generate_excerpt_for_title,
    normalize_tag_name, rename_tag_in_markdown, update_linked_todoist_checkbox,
};
use crate::models::{
    AppSettings, AuthMode, CachedAttachment, Collection, ConflictInfo, ConflictResolution, Note,
    NoteFilter, NoteSummary, NoteTaskItem, SearchHit, TagCount, TaskAccount, TaskCollaborator,
    TaskComment, TaskFilter, TaskFolder, TaskItem, TaskProject, TaskSection, TaskWorkspaceData,
    WindowState, Workspace, WorkspaceGroup, WorkspaceKind, WorkspaceUser,
};
use crate::providers::todoist::{RemoteTaskComment, RemoteTaskItem, TaskSyncSnapshot};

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
                icon TEXT,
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

            CREATE TABLE IF NOT EXISTS task_accounts (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                name TEXT NOT NULL,
                remote_user_id TEXT,
                remote_user_name TEXT,
                remote_user_email TEXT,
                sync_token TEXT,
                last_synced_at TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS task_folders (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES task_accounts(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                workspace_id TEXT,
                workspace_name TEXT,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                UNIQUE(account_id, remote_id)
            );

            CREATE TABLE IF NOT EXISTS task_projects (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES task_accounts(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                folder_id TEXT,
                workspace_id TEXT,
                workspace_name TEXT,
                name TEXT NOT NULL,
                color TEXT,
                is_inbox INTEGER NOT NULL DEFAULT 0,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                is_shared INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                UNIQUE(account_id, remote_id)
            );

            CREATE TABLE IF NOT EXISTS task_sections (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES task_accounts(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                project_id TEXT NOT NULL,
                name TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                UNIQUE(account_id, remote_id)
            );

            CREATE TABLE IF NOT EXISTS task_collaborators (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES task_accounts(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                name TEXT NOT NULL,
                email TEXT,
                avatar_url TEXT,
                UNIQUE(account_id, remote_id)
            );

            CREATE TABLE IF NOT EXISTS task_filters (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES task_accounts(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                name TEXT NOT NULL,
                query TEXT NOT NULL,
                color TEXT,
                is_favorite INTEGER NOT NULL DEFAULT 0,
                sort_order INTEGER NOT NULL DEFAULT 0,
                UNIQUE(account_id, remote_id)
            );

            CREATE TABLE IF NOT EXISTS task_items (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES task_accounts(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                project_id TEXT,
                section_id TEXT,
                parent_task_id TEXT,
                title TEXT NOT NULL,
                description_md TEXT NOT NULL DEFAULT '',
                due_date TEXT,
                due_string TEXT,
                is_recurring INTEGER NOT NULL DEFAULT 0,
                deadline TEXT,
                priority INTEGER NOT NULL DEFAULT 4,
                assignee_id TEXT,
                labels_json TEXT NOT NULL DEFAULT '[]',
                comment_count INTEGER NOT NULL DEFAULT 0,
                completed INTEGER NOT NULL DEFAULT 0,
                remote_url TEXT,
                linked_note_id TEXT,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT,
                updated_at TEXT NOT NULL,
                UNIQUE(account_id, remote_id)
            );
            CREATE INDEX IF NOT EXISTS idx_task_items_account ON task_items(account_id);
            CREATE INDEX IF NOT EXISTS idx_task_items_project ON task_items(project_id);

            CREATE TABLE IF NOT EXISTS task_comments (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL REFERENCES task_accounts(id) ON DELETE CASCADE,
                remote_id TEXT NOT NULL,
                task_id TEXT NOT NULL,
                author_remote_id TEXT,
                author_name TEXT NOT NULL DEFAULT 'Teammate',
                content_md TEXT NOT NULL,
                posted_at TEXT,
                UNIQUE(account_id, remote_id)
            );
            CREATE INDEX IF NOT EXISTS idx_task_comments_task ON task_comments(task_id);
            "#,
        )?;
        let mut conn = self.conn()?;
        ensure_column(
            &conn,
            "notes",
            "remote_star_id",
            "ALTER TABLE notes ADD COLUMN remote_star_id TEXT",
        )?;
        ensure_column(
            &conn,
            "notes",
            "icon",
            "ALTER TABLE notes ADD COLUMN icon TEXT",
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
        reindex_all_note_tags_if_needed(&mut conn)?;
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
        self.upsert_remote_note_with_icon(
            workspace_id,
            collection_id,
            parent_note_id,
            remote_id,
            remote_url_id,
            title,
            content_md,
            is_draft,
            remote_revision,
            remote_updated_at,
            created_at,
            None,
        )
    }

    /// Upsert a note pulled from a remote provider.
    /// `icon_update`: `None` preserves any locally set icon; `Some(new_icon)` sets or clears the icon.
    #[allow(clippy::too_many_arguments)]
    pub fn upsert_remote_note_with_icon(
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
        icon_update: Option<Option<&str>>,
    ) -> Result<Note> {
        let now = Utc::now().to_rfc3339();
        let tags = extract_tags(content_md);
        let excerpt = generate_excerpt_for_title(content_md, Some(title), 160);
        let created = created_at.unwrap_or(&now);
        let updated = remote_updated_at.unwrap_or(&now);
        let should_update_icon = icon_update.is_some();
        let cleaned_icon = icon_update
            .flatten()
            .map(str::trim)
            .filter(|s| !s.is_empty());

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
            if should_update_icon {
                tx.execute(
                    "INSERT INTO notes (
                        id, workspace_id, collection_id, parent_note_id, remote_id, remote_url_id,
                        title, icon, content_md, excerpt, pinned, is_draft, remote_revision, remote_updated_at,
                        local_dirty, conflict_remote_md, conflict_remote_title, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?12, ?13, 0, NULL, NULL, ?14, ?15)
                     ON CONFLICT(id) DO UPDATE SET
                        collection_id = excluded.collection_id,
                        parent_note_id = excluded.parent_note_id,
                        remote_url_id = excluded.remote_url_id,
                        title = excluded.title,
                        icon = excluded.icon,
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
                        cleaned_icon,
                        content_md,
                        excerpt,
                        is_draft as i32,
                        remote_revision,
                        remote_updated_at,
                        created,
                        updated
                    ],
                )?;
            } else {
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
            }
            sync_note_indexes(&tx, &id, workspace_id, title, content_md, &tags)?;
            tx.commit()?;
            id
        };

        self.get_note(&id)
    }

    pub fn set_note_icon(&self, id: &str, icon: Option<&str>, mark_dirty: bool) -> Result<Note> {
        let cleaned = icon.map(str::trim).filter(|s| !s.is_empty());
        let now = Utc::now().to_rfc3339();
        if mark_dirty {
            self.conn()?.execute(
                "UPDATE notes SET icon = ?1, local_dirty = 1, updated_at = ?2 WHERE id = ?3",
                params![cleaned, now, id],
            )?;
        } else {
            self.conn()?.execute(
                "UPDATE notes SET icon = ?1 WHERE id = ?2",
                params![cleaned, id],
            )?;
        }
        self.get_note(id)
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
                    title, icon, excerpt, pinned, is_draft, remote_revision, local_dirty,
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
                    icon: r.get(7)?,
                    excerpt: r.get(8)?,
                    pinned: r.get::<_, i32>(9)? != 0,
                    is_draft: r.get::<_, i32>(10)? != 0,
                    remote_revision: r.get(11)?,
                    local_dirty: r.get::<_, i32>(12)? != 0,
                    has_conflict: r.get::<_, i32>(13)? != 0,
                    tags: Vec::new(),
                    tasks_total: 0,
                    tasks_completed: 0,
                    created_at: r.get(14)?,
                    updated_at: r.get(15)?,
                },
                r.get::<_, String>(16)?,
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
                let (completed, total) = count_note_tasks(&content_md);
                summary.tasks_completed = completed;
                summary.tasks_total = total;
                summary.tags = get_note_tags_with(&conn, &summary.id)?;
                matched.push(summary);
            }
        }
        Ok(matched)
    }

    fn list_descendant_note_ids_with(
        conn: &rusqlite::Connection,
        workspace_id: &str,
        root_id: &str,
    ) -> Result<Vec<String>> {
        let mut visited = std::collections::HashSet::new();
        visited.insert(root_id.to_string());
        let mut queue = std::collections::VecDeque::new();
        queue.push_back(root_id.to_string());
        let mut descendants = Vec::new();
        let mut stmt =
            conn.prepare("SELECT id FROM notes WHERE workspace_id = ?1 AND parent_note_id = ?2")?;
        while let Some(curr) = queue.pop_front() {
            let child_ids: Vec<String> = stmt
                .query_map(params![workspace_id, curr], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for cid in child_ids {
                if visited.insert(cid.clone()) {
                    descendants.push(cid.clone());
                    queue.push_back(cid);
                }
            }
        }
        Ok(descendants)
    }

    pub fn list_descendant_notes(&self, note_id: &str) -> Result<Vec<Note>> {
        let note = self.get_note(note_id)?;
        let ids = {
            let conn = self.conn()?;
            Self::list_descendant_note_ids_with(&conn, &note.workspace_id, note_id)?
        };
        let mut out = Vec::with_capacity(ids.len());
        for id in ids {
            out.push(self.get_note(&id)?);
        }
        Ok(out)
    }

    pub fn set_note_parent_local(&self, note_id: &str, parent_note_id: Option<&str>) -> Result<()> {
        self.conn()?.execute(
            "UPDATE notes SET parent_note_id = ?1 WHERE id = ?2",
            params![parent_note_id, note_id],
        )?;
        Ok(())
    }

    pub fn update_note_remote_id(&self, note_id: &str, new_remote_id: &str) -> Result<()> {
        self.conn()?.execute(
            "UPDATE notes SET remote_id = ?1 WHERE id = ?2",
            params![new_remote_id, note_id],
        )?;
        Ok(())
    }

    pub fn move_note_local(
        &self,
        note_id: &str,
        collection_id: Option<&str>,
        parent_note_id: Option<&str>,
        new_remote_id: Option<&str>,
    ) -> Result<Note> {
        let note = self.get_note(note_id)?;

        // Validate target collection belongs to the same workspace.
        if let Some(cid) = collection_id {
            let col_ws: Option<String> = self
                .conn()?
                .query_row(
                    "SELECT workspace_id FROM collections WHERE id = ?1",
                    params![cid],
                    |r| r.get(0),
                )
                .optional()?;
            match col_ws {
                None => {
                    return Err(OutNoteError::NotFound(format!(
                        "Target collection not found: {cid}"
                    )));
                }
                Some(ws_id) if ws_id != note.workspace_id => {
                    return Err(OutNoteError::InvalidConfig(
                        "Notes can only be moved between collections in the same workspace".into(),
                    ));
                }
                _ => {}
            }
        }

        // Validate parent note (same workspace, matching collection, and no self/cycle reparenting).
        let effective_collection_id: Option<String> = if let Some(pid) = parent_note_id {
            if pid == note_id {
                return Err(OutNoteError::InvalidConfig(
                    "A note cannot be nested under itself".into(),
                ));
            }
            let parent = self.get_note(pid)?;
            if parent.workspace_id != note.workspace_id {
                return Err(OutNoteError::InvalidConfig(
                    "Parent note must belong to the same workspace".into(),
                ));
            }
            if let Some(cid) = collection_id {
                if parent.collection_id.as_deref() != Some(cid) {
                    return Err(OutNoteError::InvalidConfig(
                        "Parent note must belong to the target collection".into(),
                    ));
                }
            }
            // Walk up parent's ancestor chain to ensure moving `note_id` under `pid` creates no cycle.
            let mut visited = std::collections::HashSet::new();
            visited.insert(parent.id.clone());
            let mut cursor = parent.parent_note_id.clone();
            while let Some(anc_id) = cursor {
                if anc_id == note_id {
                    return Err(OutNoteError::InvalidConfig(
                        "Cannot move a note under one of its own sub-notes".into(),
                    ));
                }
                if !visited.insert(anc_id.clone()) {
                    break;
                }
                cursor = self.get_note(&anc_id).ok().and_then(|n| n.parent_note_id);
            }
            collection_id
                .map(|c| c.to_string())
                .or(parent.collection_id)
        } else {
            collection_id.map(|c| c.to_string())
        };

        {
            let conn = self.conn()?;
            let descendants =
                Self::list_descendant_note_ids_with(&conn, &note.workspace_id, note_id)?;
            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "UPDATE notes SET
                    collection_id = ?1,
                    parent_note_id = ?2,
                    remote_id = COALESCE(?3, remote_id)
                 WHERE id = ?4",
                params![
                    effective_collection_id.as_deref(),
                    parent_note_id,
                    new_remote_id,
                    note_id
                ],
            )?;
            if effective_collection_id != note.collection_id {
                for desc_id in descendants {
                    tx.execute(
                        "UPDATE notes SET collection_id = ?1 WHERE id = ?2",
                        params![effective_collection_id.as_deref(), desc_id],
                    )?;
                }
            }
            tx.commit()?;
        }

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
                        title, icon, content_md, excerpt, pinned, is_draft, remote_revision,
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
                    n.remote_id, n.remote_url_id, n.title, n.icon, n.excerpt, n.pinned, n.is_draft,
                    n.remote_revision, n.local_dirty, (n.conflict_remote_md IS NOT NULL) AS has_conflict,
                    n.created_at, n.updated_at, n.content_md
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
                let content_md: String = r.get(16)?;
                let (tasks_completed, tasks_total) = count_note_tasks(&content_md);
                Ok(NoteSummary {
                    id: r.get(0)?,
                    workspace_id: r.get(1)?,
                    collection_id: r.get(2)?,
                    parent_note_id: r.get(3)?,
                    remote_id: r.get(4)?,
                    remote_url_id: r.get(5)?,
                    title: r.get(6)?,
                    icon: r.get(7)?,
                    excerpt: r.get(8)?,
                    pinned: r.get::<_, i32>(9)? != 0,
                    is_draft: r.get::<_, i32>(10)? != 0,
                    remote_revision: r.get(11)?,
                    local_dirty: r.get::<_, i32>(12)? != 0,
                    has_conflict: r.get::<_, i32>(13)? != 0,
                    tags: Vec::new(),
                    tasks_total,
                    tasks_completed,
                    created_at: r.get(14)?,
                    updated_at: r.get(15)?,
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
                "SELECT n.id, n.workspace_id, n.collection_id, n.title, n.icon,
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
                "SELECT n.id, n.workspace_id, n.collection_id, n.title, n.icon,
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
        let mut grouped: std::collections::BTreeMap<String, (i64, Vec<String>)> =
            std::collections::BTreeMap::new();
        if let Some(ws) = workspace_id.filter(|s| !s.is_empty()) {
            let mut stmt = conn.prepare(
                "SELECT nt.tag, n.workspace_id, COUNT(*) as cnt
                 FROM note_tags nt
                 INNER JOIN notes n ON n.id = nt.note_id
                 WHERE n.workspace_id = ?1
                 GROUP BY nt.tag, n.workspace_id
                 ORDER BY nt.tag ASC, n.workspace_id ASC",
            )?;
            let rows = stmt.query_map(params![ws], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })?;
            for row in rows {
                let (tag, ws_id, cnt) = row?;
                let entry = grouped.entry(tag).or_insert_with(|| (0, Vec::new()));
                entry.0 += cnt;
                if !entry.1.contains(&ws_id) {
                    entry.1.push(ws_id);
                }
            }
        } else {
            let mut stmt = conn.prepare(
                "SELECT nt.tag, n.workspace_id, COUNT(*) as cnt
                 FROM note_tags nt
                 INNER JOIN notes n ON n.id = nt.note_id
                 GROUP BY nt.tag, n.workspace_id
                 ORDER BY nt.tag ASC, n.workspace_id ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })?;
            for row in rows {
                let (tag, ws_id, cnt) = row?;
                let entry = grouped.entry(tag).or_insert_with(|| (0, Vec::new()));
                entry.0 += cnt;
                if !entry.1.contains(&ws_id) {
                    entry.1.push(ws_id);
                }
            }
        }
        Ok(grouped
            .into_iter()
            .map(|(tag, (count, workspace_ids))| TagCount {
                tag,
                count,
                workspace_ids,
            })
            .collect())
    }

    /// Rename or merge a `#tag` (and nested `#tag/...` descendants) across ALL workspaces.
    /// Marks every modified note `local_dirty = 1` so conflict-safe sync pushes edits cleanly.
    pub fn rename_tag(&self, old_tag: &str, new_tag: &str) -> Result<Vec<Note>> {
        let old_norm = normalize_tag_name(old_tag)
            .ok_or_else(|| OutNoteError::InvalidConfig("Invalid source tag name".into()))?;
        let new_norm = normalize_tag_name(new_tag)
            .ok_or_else(|| OutNoteError::InvalidConfig("Invalid target tag name".into()))?;
        if old_norm == new_norm {
            return Ok(Vec::new());
        }

        let now = Utc::now().to_rfc3339();
        let like_pattern = format!("{old_norm}/%");
        let updated_ids: Vec<String> = {
            let conn = self.conn()?;
            let candidates: Vec<(String, String, String, String)> = {
                let mut stmt = conn.prepare(
                    "SELECT DISTINCT n.id, n.workspace_id, n.title, n.content_md
                     FROM notes n
                     INNER JOIN note_tags nt ON nt.note_id = n.id
                     WHERE nt.tag = ?1 OR nt.tag LIKE ?2",
                )?;
                let rows = stmt.query_map(params![old_norm, like_pattern], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
            };

            let tx = conn.unchecked_transaction()?;
            let mut ids = Vec::new();
            for (note_id, workspace_id, title, content_md) in candidates {
                let next_md = rename_tag_in_markdown(&content_md, &old_norm, &new_norm);
                if next_md == content_md {
                    continue;
                }
                let tags = extract_tags(&next_md);
                let excerpt = generate_excerpt_for_title(&next_md, Some(&title), 160);
                tx.execute(
                    "UPDATE notes SET content_md = ?1, excerpt = ?2, local_dirty = 1, updated_at = ?3
                     WHERE id = ?4",
                    params![next_md, excerpt, now, note_id],
                )?;
                sync_note_indexes(&tx, &note_id, &workspace_id, &title, &next_md, &tags)?;
                ids.push(note_id);
            }
            tx.commit()?;
            ids
        };

        updated_ids
            .into_iter()
            .map(|id| self.get_note(&id))
            .collect()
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

    pub fn get_window_state(&self) -> Result<Option<WindowState>> {
        let raw: Option<String> = self
            .conn()?
            .query_row(
                "SELECT value FROM kv_settings WHERE key = 'window_state'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        Ok(raw.and_then(|json| serde_json::from_str(&json).ok()))
    }

    pub fn save_window_state(&self, state: &WindowState) -> Result<()> {
        let json = serde_json::to_string(state)?;
        self.conn()?.execute(
            "INSERT OR REPLACE INTO kv_settings (key, value) VALUES ('window_state', ?1)",
            params![json],
        )?;
        Ok(())
    }

    // ── Task Accounts & Sync ────────────────────────────────────────────────

    pub fn upsert_task_account(
        &self,
        provider: &str,
        name: &str,
        remote_user_id: Option<&str>,
        remote_user_name: Option<&str>,
        remote_user_email: Option<&str>,
    ) -> Result<TaskAccount> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn()?;
        let existing_id: Option<String> = if let Some(uid) = remote_user_id {
            conn.query_row(
                "SELECT id FROM task_accounts WHERE provider = ?1 AND remote_user_id = ?2",
                params![provider, uid],
                |r| r.get(0),
            )
            .optional()?
        } else {
            None
        };
        let id = existing_id.unwrap_or_else(|| Uuid::new_v4().to_string());
        conn.execute(
            "INSERT INTO task_accounts (id, provider, name, remote_user_id, remote_user_name, remote_user_email, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               remote_user_name = excluded.remote_user_name,
               remote_user_email = excluded.remote_user_email",
            params![
                id,
                provider,
                name.trim(),
                remote_user_id,
                remote_user_name,
                remote_user_email,
                now
            ],
        )?;
        drop(conn);
        self.get_task_account(&id)
    }

    pub fn list_task_accounts(&self) -> Result<Vec<TaskAccount>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, provider, name, remote_user_id, remote_user_name, remote_user_email, last_synced_at, created_at
             FROM task_accounts ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map([], row_to_task_account)?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn get_task_account(&self, id: &str) -> Result<TaskAccount> {
        self.conn()?
            .query_row(
                "SELECT id, provider, name, remote_user_id, remote_user_name, remote_user_email, last_synced_at, created_at
                 FROM task_accounts WHERE id = ?1",
                params![id],
                row_to_task_account,
            )
            .optional()?
            .ok_or_else(|| OutNoteError::NotFound(format!("task account {id}")))
    }

    pub fn delete_task_account(&self, id: &str) -> Result<()> {
        self.conn()?
            .execute("DELETE FROM task_accounts WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn apply_todoist_snapshot(
        &self,
        account_id: &str,
        snapshot: &TaskSyncSnapshot,
    ) -> Result<(usize, usize, usize)> {
        let now = Utc::now().to_rfc3339();
        let mut completed_remote_links: Vec<(String, String)> = Vec::new();
        let mut open_remote_links: Vec<(String, String)> = Vec::new();
        let project_id_for = |rid: &str| format!("{account_id}:p:{rid}");
        let section_id_for = |rid: &str| format!("{account_id}:s:{rid}");
        let task_id_for = |rid: &str| format!("{account_id}:t:{rid}");

        {
            let conn = self.conn()?;
            let mut existing_links: std::collections::HashMap<String, String> =
                std::collections::HashMap::new();
            {
                let mut stmt = conn.prepare(
                    "SELECT remote_id, linked_note_id FROM task_items
                     WHERE account_id = ?1 AND linked_note_id IS NOT NULL",
                )?;
                let rows = stmt.query_map(params![account_id], |r| {
                    Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                })?;
                for row in rows.flatten() {
                    existing_links.insert(row.0, row.1);
                }
            }

            let tx = conn.unchecked_transaction()?;
            tx.execute(
                "DELETE FROM task_folders WHERE account_id = ?1",
                params![account_id],
            )?;
            for f in &snapshot.folders {
                tx.execute(
                    "INSERT INTO task_folders (id, account_id, remote_id, workspace_id, workspace_name, name, sort_order)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    params![
                        format!("{account_id}:f:{}", f.remote_id),
                        account_id,
                        f.remote_id,
                        f.workspace_id,
                        f.workspace_name,
                        f.name,
                        f.sort_order
                    ],
                )?;
            }

            tx.execute(
                "DELETE FROM task_projects WHERE account_id = ?1",
                params![account_id],
            )?;
            for p in &snapshot.projects {
                tx.execute(
                    "INSERT INTO task_projects (
                        id, account_id, remote_id, folder_id, workspace_id, workspace_name,
                        name, color, is_inbox, is_favorite, is_shared, sort_order
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                    params![
                        project_id_for(&p.remote_id),
                        account_id,
                        p.remote_id,
                        p.folder_id,
                        p.workspace_id,
                        p.workspace_name,
                        p.name,
                        p.color,
                        p.is_inbox as i32,
                        p.is_favorite as i32,
                        p.is_shared as i32,
                        p.sort_order
                    ],
                )?;
            }

            tx.execute(
                "DELETE FROM task_sections WHERE account_id = ?1",
                params![account_id],
            )?;
            for s in &snapshot.sections {
                tx.execute(
                    "INSERT INTO task_sections (id, account_id, remote_id, project_id, name, sort_order)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        section_id_for(&s.remote_id),
                        account_id,
                        s.remote_id,
                        project_id_for(&s.project_remote_id),
                        s.name,
                        s.sort_order
                    ],
                )?;
            }

            tx.execute(
                "DELETE FROM task_collaborators WHERE account_id = ?1",
                params![account_id],
            )?;
            let mut author_names = std::collections::HashMap::new();
            for c in &snapshot.collaborators {
                author_names.insert(c.remote_id.clone(), c.name.clone());
                tx.execute(
                    "INSERT INTO task_collaborators (id, account_id, remote_id, name, email, avatar_url)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        format!("{account_id}:c:{}", c.remote_id),
                        account_id,
                        c.remote_id,
                        c.name,
                        c.email,
                        c.avatar_url
                    ],
                )?;
            }
            if let Some(u) = &snapshot.user {
                author_names.insert(u.id.clone(), u.name.clone());
            }

            tx.execute(
                "DELETE FROM task_filters WHERE account_id = ?1",
                params![account_id],
            )?;
            for flt in &snapshot.filters {
                tx.execute(
                    "INSERT INTO task_filters (id, account_id, remote_id, name, query, color, is_favorite, sort_order)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        format!("{account_id}:flt:{}", flt.remote_id),
                        account_id,
                        flt.remote_id,
                        flt.name,
                        flt.query,
                        flt.color,
                        flt.is_favorite as i32,
                        flt.sort_order
                    ],
                )?;
            }

            let present_remote_ids: std::collections::HashSet<&str> = snapshot
                .items
                .iter()
                .map(|i| i.remote_id.as_str())
                .collect();
            for (rid, note_id) in &existing_links {
                if !present_remote_ids.contains(rid.as_str()) {
                    // Task vanished from open sync snapshot => completed remotely in Todoist.
                    completed_remote_links.push((rid.clone(), note_id.clone()));
                }
            }

            tx.execute(
                "DELETE FROM task_items WHERE account_id = ?1",
                params![account_id],
            )?;
            for item in &snapshot.items {
                let linked_note = existing_links.get(&item.remote_id).cloned();
                if let Some(ref nid) = linked_note {
                    if item.completed {
                        completed_remote_links.push((item.remote_id.clone(), nid.clone()));
                    } else {
                        open_remote_links.push((item.remote_id.clone(), nid.clone()));
                    }
                }
                let labels_json =
                    serde_json::to_string(&item.labels).unwrap_or_else(|_| "[]".into());
                tx.execute(
                    "INSERT INTO task_items (
                        id, account_id, remote_id, project_id, section_id, parent_task_id,
                        title, description_md, due_date, due_string, is_recurring, deadline,
                        priority, assignee_id, labels_json, comment_count, completed,
                        remote_url, linked_note_id, sort_order, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)",
                    params![
                        task_id_for(&item.remote_id),
                        account_id,
                        item.remote_id,
                        item.project_remote_id.as_deref().map(project_id_for),
                        item.section_remote_id.as_deref().map(section_id_for),
                        item.parent_remote_id.as_deref().map(task_id_for),
                        item.title,
                        item.description_md,
                        item.due_date,
                        item.due_string,
                        item.is_recurring as i32,
                        item.deadline,
                        item.priority as i32,
                        item.assignee_remote_id,
                        labels_json,
                        item.comment_count,
                        item.completed as i32,
                        item.remote_url,
                        linked_note,
                        item.sort_order,
                        item.created_at,
                        now
                    ],
                )?;
            }

            tx.execute(
                "DELETE FROM task_comments WHERE account_id = ?1",
                params![account_id],
            )?;
            for c in &snapshot.comments {
                let author = c
                    .author_remote_id
                    .as_deref()
                    .and_then(|aid| author_names.get(aid))
                    .cloned()
                    .unwrap_or_else(|| "Teammate".into());
                tx.execute(
                    "INSERT INTO task_comments (
                        id, account_id, remote_id, task_id, author_remote_id, author_name, content_md, posted_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        format!("{account_id}:cm:{}", c.remote_id),
                        account_id,
                        c.remote_id,
                        task_id_for(&c.task_remote_id),
                        c.author_remote_id,
                        author,
                        c.content_md,
                        c.posted_at
                    ],
                )?;
            }

            tx.execute(
                "UPDATE task_accounts SET
                    remote_user_id = COALESCE(?1, remote_user_id),
                    remote_user_name = COALESCE(?2, remote_user_name),
                    remote_user_email = COALESCE(?3, remote_user_email),
                    sync_token = COALESCE(?4, sync_token),
                    last_synced_at = ?5
                 WHERE id = ?6",
                params![
                    snapshot.user.as_ref().map(|u| u.id.as_str()),
                    snapshot.user.as_ref().map(|u| u.name.as_str()),
                    snapshot.user.as_ref().and_then(|u| u.email.as_deref()),
                    snapshot.sync_token.as_deref(),
                    now,
                    account_id
                ],
            )?;
            tx.commit()?;
        }

        let mut notes_updated = 0;
        for (rid, note_id) in completed_remote_links {
            if let Ok(note) = self.get_note(&note_id) {
                let (new_md, changed) =
                    update_linked_todoist_checkbox(&note.content_md, &rid, true);
                if changed {
                    let _ = self.update_note_content(&note.id, &note.title, &new_md);
                    notes_updated += 1;
                }
            }
        }
        for (rid, note_id) in open_remote_links {
            if let Ok(note) = self.get_note(&note_id) {
                let (new_md, changed) =
                    update_linked_todoist_checkbox(&note.content_md, &rid, false);
                if changed {
                    let _ = self.update_note_content(&note.id, &note.title, &new_md);
                    notes_updated += 1;
                }
            }
        }

        Ok((snapshot.projects.len(), snapshot.items.len(), notes_updated))
    }

    pub fn upsert_task_item(
        &self,
        account_id: &str,
        item: &RemoteTaskItem,
        linked_note_id: Option<&str>,
    ) -> Result<TaskItem> {
        let now = Utc::now().to_rfc3339();
        let id = format!("{account_id}:t:{}", item.remote_id);
        let project_id = item
            .project_remote_id
            .as_deref()
            .map(|r| format!("{account_id}:p:{r}"));
        let section_id = item
            .section_remote_id
            .as_deref()
            .map(|r| format!("{account_id}:s:{r}"));
        let parent_task_id = item
            .parent_remote_id
            .as_deref()
            .map(|r| format!("{account_id}:t:{r}"));
        let labels_json = serde_json::to_string(&item.labels).unwrap_or_else(|_| "[]".into());
        self.conn()?.execute(
            "INSERT INTO task_items (
                id, account_id, remote_id, project_id, section_id, parent_task_id,
                title, description_md, due_date, due_string, is_recurring, deadline,
                priority, assignee_id, labels_json, comment_count, completed,
                remote_url, linked_note_id, sort_order, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)
             ON CONFLICT(account_id, remote_id) DO UPDATE SET
                project_id = COALESCE(excluded.project_id, task_items.project_id),
                section_id = COALESCE(excluded.section_id, task_items.section_id),
                parent_task_id = COALESCE(excluded.parent_task_id, task_items.parent_task_id),
                title = excluded.title,
                description_md = excluded.description_md,
                due_date = excluded.due_date,
                due_string = excluded.due_string,
                is_recurring = excluded.is_recurring,
                deadline = excluded.deadline,
                priority = excluded.priority,
                assignee_id = excluded.assignee_id,
                labels_json = excluded.labels_json,
                comment_count = excluded.comment_count,
                completed = excluded.completed,
                remote_url = COALESCE(excluded.remote_url, task_items.remote_url),
                linked_note_id = COALESCE(excluded.linked_note_id, task_items.linked_note_id),
                updated_at = excluded.updated_at",
            params![
                id,
                account_id,
                item.remote_id,
                project_id,
                section_id,
                parent_task_id,
                item.title,
                item.description_md,
                item.due_date,
                item.due_string,
                item.is_recurring as i32,
                item.deadline,
                item.priority as i32,
                item.assignee_remote_id,
                labels_json,
                item.comment_count,
                item.completed as i32,
                item.remote_url,
                linked_note_id,
                item.sort_order,
                item.created_at,
                now
            ],
        )?;
        self.get_task_item(&id)
    }

    pub fn get_task_item(&self, task_id: &str) -> Result<TaskItem> {
        self.conn()?
            .query_row(
                "SELECT id, account_id, remote_id, project_id, section_id, parent_task_id,
                        title, description_md, due_date, due_string, is_recurring, deadline,
                        priority, assignee_id, labels_json, comment_count, completed,
                        remote_url, linked_note_id, sort_order, created_at, updated_at
                 FROM task_items WHERE id = ?1",
                params![task_id],
                row_to_task_item,
            )
            .optional()?
            .ok_or_else(|| OutNoteError::NotFound(format!("task {task_id}")))
    }

    pub fn find_task_item_by_remote_id(&self, remote_id: &str) -> Result<Option<TaskItem>> {
        Ok(self
            .conn()?
            .query_row(
                "SELECT id, account_id, remote_id, project_id, section_id, parent_task_id,
                        title, description_md, due_date, due_string, is_recurring, deadline,
                        priority, assignee_id, labels_json, comment_count, completed,
                        remote_url, linked_note_id, sort_order, created_at, updated_at
                 FROM task_items WHERE remote_id = ?1 LIMIT 1",
                params![remote_id],
                row_to_task_item,
            )
            .optional()?)
    }

    pub fn get_task_project(&self, project_id: &str) -> Result<TaskProject> {
        self.conn()?
            .query_row(
                "SELECT id, account_id, remote_id, folder_id, workspace_id, workspace_name,
                        name, color, is_inbox, is_favorite, is_shared, sort_order
                 FROM task_projects WHERE id = ?1",
                params![project_id],
                row_to_task_project,
            )
            .optional()?
            .ok_or_else(|| OutNoteError::NotFound(format!("task project {project_id}")))
    }

    pub fn get_task_section(&self, section_id: &str) -> Result<TaskSection> {
        self.conn()?
            .query_row(
                "SELECT id, account_id, remote_id, project_id, name, sort_order
                 FROM task_sections WHERE id = ?1",
                params![section_id],
                row_to_task_section,
            )
            .optional()?
            .ok_or_else(|| OutNoteError::NotFound(format!("task section {section_id}")))
    }

    pub fn set_task_item_completed(&self, task_id: &str, completed: bool) -> Result<TaskItem> {
        let now = Utc::now().to_rfc3339();
        self.conn()?.execute(
            "UPDATE task_items SET completed = ?1, updated_at = ?2 WHERE id = ?3",
            params![completed as i32, now, task_id],
        )?;
        self.get_task_item(task_id)
    }

    pub fn set_task_linked_note(&self, task_id: &str, note_id: Option<&str>) -> Result<TaskItem> {
        let now = Utc::now().to_rfc3339();
        self.conn()?.execute(
            "UPDATE task_items SET linked_note_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![note_id, now, task_id],
        )?;
        self.get_task_item(task_id)
    }

    pub fn delete_task_item(&self, task_id: &str) -> Result<()> {
        let conn = self.conn()?;
        conn.execute(
            "DELETE FROM task_comments WHERE task_id = ?1",
            params![task_id],
        )?;
        conn.execute("DELETE FROM task_items WHERE id = ?1", params![task_id])?;
        Ok(())
    }

    pub fn replace_task_comments(
        &self,
        account_id: &str,
        task_id: &str,
        comments: &[RemoteTaskComment],
    ) -> Result<Vec<TaskComment>> {
        let conn = self.conn()?;
        let mut names = std::collections::HashMap::new();
        {
            let mut stmt = conn
                .prepare("SELECT remote_id, name FROM task_collaborators WHERE account_id = ?1")?;
            let rows = stmt.query_map(params![account_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })?;
            for row in rows.flatten() {
                names.insert(row.0, row.1);
            }
        }
        if let Ok(Some((Some(uid), Some(uname)))) = conn
            .query_row(
                "SELECT remote_user_id, remote_user_name FROM task_accounts WHERE id = ?1",
                params![account_id],
                |r| {
                    Ok((
                        r.get::<_, Option<String>>(0)?,
                        r.get::<_, Option<String>>(1)?,
                    ))
                },
            )
            .optional()
        {
            names.insert(uid, uname);
        }

        let tx = conn.unchecked_transaction()?;
        tx.execute(
            "DELETE FROM task_comments WHERE task_id = ?1",
            params![task_id],
        )?;
        for c in comments {
            let author = c
                .author_remote_id
                .as_deref()
                .and_then(|aid| names.get(aid))
                .cloned()
                .unwrap_or_else(|| "Teammate".into());
            tx.execute(
                "INSERT INTO task_comments (
                    id, account_id, remote_id, task_id, author_remote_id, author_name, content_md, posted_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    format!("{account_id}:cm:{}", c.remote_id),
                    account_id,
                    c.remote_id,
                    task_id,
                    c.author_remote_id,
                    author,
                    c.content_md,
                    c.posted_at
                ],
            )?;
        }
        tx.execute(
            "UPDATE task_items SET comment_count = ?1 WHERE id = ?2",
            params![comments.len() as i64, task_id],
        )?;
        tx.commit()?;
        drop(conn);
        self.list_task_comments(task_id)
    }

    pub fn list_task_comments(&self, task_id: &str) -> Result<Vec<TaskComment>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, account_id, remote_id, task_id, author_remote_id, author_name, content_md, posted_at
             FROM task_comments WHERE task_id = ?1 ORDER BY posted_at ASC, id ASC",
        )?;
        let rows = stmt.query_map(params![task_id], |r| {
            Ok(TaskComment {
                id: r.get(0)?,
                account_id: r.get(1)?,
                remote_id: r.get(2)?,
                task_id: r.get(3)?,
                author_remote_id: r.get(4)?,
                author_name: r.get(5)?,
                content_md: r.get(6)?,
                posted_at: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
    }

    pub fn add_task_comment(
        &self,
        account_id: &str,
        task_id: &str,
        comment: &RemoteTaskComment,
        author_name: &str,
    ) -> Result<TaskComment> {
        let id = format!("{account_id}:cm:{}", comment.remote_id);
        let conn = self.conn()?;
        conn.execute(
            "INSERT INTO task_comments (
                id, account_id, remote_id, task_id, author_remote_id, author_name, content_md, posted_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(account_id, remote_id) DO UPDATE SET content_md = excluded.content_md",
            params![
                id,
                account_id,
                comment.remote_id,
                task_id,
                comment.author_remote_id,
                author_name,
                comment.content_md,
                comment.posted_at
            ],
        )?;
        conn.execute(
            "UPDATE task_items SET comment_count = (SELECT COUNT(*) FROM task_comments WHERE task_id = ?1) WHERE id = ?1",
            params![task_id],
        )?;
        Ok(TaskComment {
            id,
            account_id: account_id.to_string(),
            remote_id: comment.remote_id.clone(),
            task_id: task_id.to_string(),
            author_remote_id: comment.author_remote_id.clone(),
            author_name: author_name.to_string(),
            content_md: comment.content_md.clone(),
            posted_at: comment.posted_at.clone(),
        })
    }

    pub fn list_note_tasks(&self) -> Result<Vec<NoteTaskItem>> {
        let conn = self.conn()?;
        let mut stmt = conn.prepare(
            "SELECT id, workspace_id, title, content_md FROM notes ORDER BY updated_at DESC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })?;
        let mut items = Vec::new();
        for row in rows {
            let (note_id, workspace_id, note_title, content_md) = row?;
            for t in extract_note_tasks(&content_md) {
                items.push(NoteTaskItem {
                    note_id: note_id.clone(),
                    note_title: note_title.clone(),
                    workspace_id: workspace_id.clone(),
                    line_index: t.line_index,
                    text: t.text,
                    checked: t.checked,
                    mentioned_user_ids: t.mentioned_user_ids,
                    mentioned_names: t.mentioned_names,
                    linked_todoist_remote_id: t.linked_todoist_remote_id,
                });
            }
        }
        Ok(items)
    }

    pub fn get_tasks_workspace_data(&self, account_id: Option<&str>) -> Result<TaskWorkspaceData> {
        let accounts = self.list_task_accounts()?;
        let active_id = account_id
            .map(|s| s.to_string())
            .or_else(|| accounts.first().map(|a| a.id.clone()));
        let note_tasks = self.list_note_tasks()?;
        let Some(aid) = active_id else {
            return Ok(TaskWorkspaceData {
                accounts,
                note_tasks,
                ..Default::default()
            });
        };
        let conn = self.conn()?;
        let folders = {
            let mut stmt = conn.prepare(
                "SELECT id, account_id, remote_id, workspace_id, workspace_name, name, sort_order
                 FROM task_folders WHERE account_id = ?1 ORDER BY sort_order ASC, LOWER(name) ASC",
            )?;
            let rows = stmt.query_map(params![aid], |r| {
                Ok(TaskFolder {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    remote_id: r.get(2)?,
                    workspace_id: r.get(3)?,
                    workspace_name: r.get(4)?,
                    name: r.get(5)?,
                    sort_order: r.get(6)?,
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let projects = {
            let mut stmt = conn.prepare(
                "SELECT id, account_id, remote_id, folder_id, workspace_id, workspace_name,
                        name, color, is_inbox, is_favorite, is_shared, sort_order
                 FROM task_projects WHERE account_id = ?1 ORDER BY sort_order ASC, LOWER(name) ASC",
            )?;
            let rows = stmt.query_map(params![aid], row_to_task_project)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let sections = {
            let mut stmt = conn.prepare(
                "SELECT id, account_id, remote_id, project_id, name, sort_order
                 FROM task_sections WHERE account_id = ?1 ORDER BY sort_order ASC, LOWER(name) ASC",
            )?;
            let rows = stmt.query_map(params![aid], row_to_task_section)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let collaborators = {
            let mut stmt = conn.prepare(
                "SELECT id, account_id, remote_id, name, email, avatar_url
                 FROM task_collaborators WHERE account_id = ?1 ORDER BY LOWER(name) ASC",
            )?;
            let rows = stmt.query_map(params![aid], |r| {
                Ok(TaskCollaborator {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    remote_id: r.get(2)?,
                    name: r.get(3)?,
                    email: r.get(4)?,
                    avatar_url: r.get(5)?,
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let filters = {
            let mut stmt = conn.prepare(
                "SELECT id, account_id, remote_id, name, query, color, is_favorite, sort_order
                 FROM task_filters WHERE account_id = ?1 ORDER BY sort_order ASC, LOWER(name) ASC",
            )?;
            let rows = stmt.query_map(params![aid], |r| {
                Ok(TaskFilter {
                    id: r.get(0)?,
                    account_id: r.get(1)?,
                    remote_id: r.get(2)?,
                    name: r.get(3)?,
                    query: r.get(4)?,
                    color: r.get(5)?,
                    is_favorite: r.get::<_, i32>(6)? != 0,
                    sort_order: r.get(7)?,
                })
            })?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        let tasks = {
            let mut stmt = conn.prepare(
                "SELECT id, account_id, remote_id, project_id, section_id, parent_task_id,
                        title, description_md, due_date, due_string, is_recurring, deadline,
                        priority, assignee_id, labels_json, comment_count, completed,
                        remote_url, linked_note_id, sort_order, created_at, updated_at
                 FROM task_items WHERE account_id = ?1 ORDER BY sort_order ASC, created_at ASC",
            )?;
            let rows = stmt.query_map(params![aid], row_to_task_item)?;
            rows.collect::<rusqlite::Result<Vec<_>>>()?
        };
        Ok(TaskWorkspaceData {
            accounts,
            folders,
            projects,
            sections,
            collaborators,
            filters,
            tasks,
            note_tasks,
        })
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

fn reindex_all_note_tags_if_needed(conn: &mut Connection) -> Result<()> {
    const TARGET_VERSION: &str = "2";
    let curr: Option<String> = conn
        .query_row(
            "SELECT value FROM kv_settings WHERE key = 'tags_index_version'",
            [],
            |r| r.get(0),
        )
        .optional()?;
    if curr.as_deref() == Some(TARGET_VERSION) {
        return Ok(());
    }

    let tx = conn.transaction()?;
    let rows: Vec<(String, String, String, String)> = {
        let mut stmt = tx.prepare("SELECT id, workspace_id, title, content_md FROM notes")?;
        let mapped = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?;
        mapped.collect::<rusqlite::Result<Vec<_>>>()?
    };
    for (id, workspace_id, title, content_md) in rows {
        let tags = extract_tags(&content_md);
        sync_note_indexes(&tx, &id, &workspace_id, &title, &content_md, &tags)?;
    }
    tx.execute(
        "INSERT OR REPLACE INTO kv_settings (key, value) VALUES ('tags_index_version', ?1)",
        params![TARGET_VERSION],
    )?;
    tx.commit()?;
    Ok(())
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
        icon: r.get(7)?,
        content_md: r.get(8)?,
        excerpt: r.get(9)?,
        pinned: r.get::<_, i32>(10)? != 0,
        is_draft: r.get::<_, i32>(11)? != 0,
        remote_revision: r.get(12)?,
        remote_updated_at: r.get(13)?,
        local_dirty: r.get::<_, i32>(14)? != 0,
        conflict_remote_md: r.get(15)?,
        conflict_remote_title: r.get(16)?,
        tags: Vec::new(),
        created_at: r.get(17)?,
        updated_at: r.get(18)?,
    })
}

fn row_to_search_hit(r: &Row<'_>) -> rusqlite::Result<SearchHit> {
    Ok(SearchHit {
        note_id: r.get(0)?,
        workspace_id: r.get(1)?,
        collection_id: r.get(2)?,
        title: r.get(3)?,
        icon: r.get(4)?,
        snippet: r.get(5)?,
        updated_at: r.get(6)?,
        rank: r.get(7)?,
    })
}

fn row_to_task_account(r: &Row<'_>) -> rusqlite::Result<TaskAccount> {
    Ok(TaskAccount {
        id: r.get(0)?,
        provider: r.get(1)?,
        name: r.get(2)?,
        remote_user_id: r.get(3)?,
        remote_user_name: r.get(4)?,
        remote_user_email: r.get(5)?,
        last_synced_at: r.get(6)?,
        created_at: r.get(7)?,
    })
}

fn row_to_task_project(r: &Row<'_>) -> rusqlite::Result<TaskProject> {
    Ok(TaskProject {
        id: r.get(0)?,
        account_id: r.get(1)?,
        remote_id: r.get(2)?,
        folder_id: r.get(3)?,
        workspace_id: r.get(4)?,
        workspace_name: r.get(5)?,
        name: r.get(6)?,
        color: r.get(7)?,
        is_inbox: r.get::<_, i32>(8)? != 0,
        is_favorite: r.get::<_, i32>(9)? != 0,
        is_shared: r.get::<_, i32>(10)? != 0,
        sort_order: r.get(11)?,
    })
}

fn row_to_task_section(r: &Row<'_>) -> rusqlite::Result<TaskSection> {
    Ok(TaskSection {
        id: r.get(0)?,
        account_id: r.get(1)?,
        remote_id: r.get(2)?,
        project_id: r.get(3)?,
        name: r.get(4)?,
        sort_order: r.get(5)?,
    })
}

fn row_to_task_item(r: &Row<'_>) -> rusqlite::Result<TaskItem> {
    let labels_raw: String = r.get(14)?;
    let labels: Vec<String> = serde_json::from_str(&labels_raw).unwrap_or_default();
    Ok(TaskItem {
        id: r.get(0)?,
        account_id: r.get(1)?,
        remote_id: r.get(2)?,
        project_id: r.get(3)?,
        section_id: r.get(4)?,
        parent_task_id: r.get(5)?,
        title: r.get(6)?,
        description_md: r.get(7)?,
        due_date: r.get(8)?,
        due_string: r.get(9)?,
        is_recurring: r.get::<_, i32>(10)? != 0,
        deadline: r.get(11)?,
        priority: r.get::<_, i32>(12)? as u8,
        assignee_id: r.get(13)?,
        labels,
        comment_count: r.get(15)?,
        completed: r.get::<_, i32>(16)? != 0,
        remote_url: r.get(17)?,
        linked_note_id: r.get(18)?,
        sort_order: r.get(19)?,
        created_at: r.get(20)?,
        updated_at: r.get(21)?,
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

    #[test]
    fn todoist_snapshot_preserves_links_and_flips_note_checkbox() {
        use crate::providers::todoist::{
            RemoteTaskCollaborator, RemoteTaskComment, RemoteTaskFilter, RemoteTaskFolder,
            RemoteTaskProject, RemoteTaskSection, TodoistUserInfo,
        };

        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Personal",
                WorkspaceKind::LocalFolder,
                None,
                Some("/tmp"),
                AuthMode::None,
            )
            .unwrap();
        let note = db
            .create_note(
                &ws.id,
                None,
                None,
                "Runbook",
                "- [ ] Rotate API key [✓ Ops](todoist://task/t-1)",
                false,
            )
            .unwrap();
        let acc = db
            .upsert_task_account(
                "todoist",
                "Todoist",
                Some("u-me"),
                Some("Alex Rivera"),
                Some("alex@example.org"),
            )
            .unwrap();
        let snap1 = TaskSyncSnapshot {
            user: Some(TodoistUserInfo {
                id: "u-me".into(),
                name: "Alex Rivera".into(),
                email: Some("alex@example.org".into()),
            }),
            folders: vec![RemoteTaskFolder {
                remote_id: "f-ops".into(),
                workspace_id: Some("tw-1".into()),
                workspace_name: Some("Team".into()),
                name: "Operations".into(),
                sort_order: 1,
            }],
            projects: vec![RemoteTaskProject {
                remote_id: "p-ops".into(),
                folder_id: Some("f-ops".into()),
                workspace_id: Some("tw-1".into()),
                workspace_name: Some("Team".into()),
                name: "Ops".into(),
                color: None,
                is_inbox: false,
                is_favorite: false,
                is_shared: true,
                sort_order: 1,
            }],
            sections: vec![RemoteTaskSection {
                remote_id: "s-1".into(),
                project_remote_id: "p-ops".into(),
                name: "Security".into(),
                sort_order: 1,
            }],
            collaborators: vec![RemoteTaskCollaborator {
                remote_id: "u-me".into(),
                name: "Alex Rivera".into(),
                email: Some("alex@example.org".into()),
                avatar_url: None,
            }],
            filters: vec![RemoteTaskFilter {
                remote_id: "flt-1".into(),
                name: "Urgent".into(),
                query: "p1".into(),
                color: None,
                is_favorite: true,
                sort_order: 1,
            }],
            items: vec![RemoteTaskItem {
                remote_id: "t-1".into(),
                project_remote_id: Some("p-ops".into()),
                section_remote_id: Some("s-1".into()),
                parent_remote_id: None,
                title: "Rotate API key".into(),
                description_md: "Quarterly rotation".into(),
                due_date: Some("2026-12-29".into()),
                due_string: Some("today".into()),
                is_recurring: false,
                deadline: None,
                priority: 1,
                assignee_remote_id: Some("u-me".into()),
                labels: vec!["security".into()],
                comment_count: 1,
                completed: false,
                remote_url: Some("https://app.todoist.com/app/task/t-1".into()),
                sort_order: 1,
                created_at: Some("2026-12-28T00:00:00Z".into()),
            }],
            comments: vec![RemoteTaskComment {
                remote_id: "cm-1".into(),
                task_remote_id: "t-1".into(),
                author_remote_id: Some("u-me".into()),
                content_md: "Queued for today".into(),
                posted_at: Some("2026-12-28T01:00:00Z".into()),
            }],
            ..Default::default()
        };
        let (pc, tc, _) = db.apply_todoist_snapshot(&acc.id, &snap1).unwrap();
        assert_eq!((pc, tc), (1, 1));
        db.upsert_task_item(&acc.id, &snap1.items[0], Some(&note.id))
            .unwrap();

        let data = db.get_tasks_workspace_data(Some(&acc.id)).unwrap();
        assert_eq!(data.tasks.len(), 1);
        assert_eq!(
            data.tasks[0].linked_note_id.as_deref(),
            Some(note.id.as_str())
        );
        assert_eq!(data.note_tasks.len(), 1);
        assert_eq!(
            data.note_tasks[0].linked_todoist_remote_id.as_deref(),
            Some("t-1")
        );

        // Next sync drops t-1 => completed remotely => linked note checkbox flips!
        let mut snap2 = snap1.clone();
        snap2.items.clear();
        let (_, _, updated_notes) = db.apply_todoist_snapshot(&acc.id, &snap2).unwrap();
        assert_eq!(updated_notes, 1);
        assert!(db
            .get_note(&note.id)
            .unwrap()
            .content_md
            .contains("- [x] Rotate API key"));
    }

    #[test]
    fn set_task_linked_note_and_sticky_project_settings_round_trip() {
        let db = Database::open_in_memory().unwrap();
        let ws = db
            .create_workspace(
                "Personal",
                WorkspaceKind::LocalFolder,
                None,
                Some("/tmp"),
                AuthMode::None,
            )
            .unwrap();
        let note = db
            .create_note(&ws.id, None, None, "Plan", "Details", false)
            .unwrap();
        let acc = db
            .upsert_task_account("todoist", "Todoist", Some("u-1"), Some("Alex"), None)
            .unwrap();
        let task = db
            .upsert_task_item(
                &acc.id,
                &RemoteTaskItem {
                    remote_id: "t-link".into(),
                    project_remote_id: None,
                    section_remote_id: None,
                    parent_remote_id: None,
                    title: "Draft plan".into(),
                    description_md: "".into(),
                    due_date: None,
                    due_string: None,
                    is_recurring: false,
                    deadline: None,
                    priority: 4,
                    assignee_remote_id: None,
                    labels: vec![],
                    comment_count: 0,
                    completed: false,
                    remote_url: None,
                    sort_order: 0,
                    created_at: None,
                },
                None,
            )
            .unwrap();
        assert!(task.linked_note_id.is_none());
        let linked = db.set_task_linked_note(&task.id, Some(&note.id)).unwrap();
        assert_eq!(linked.linked_note_id.as_deref(), Some(note.id.as_str()));
        let unlinked = db.set_task_linked_note(&task.id, None).unwrap();
        assert!(unlinked.linked_note_id.is_none());

        let mut s = db.get_settings().unwrap();
        s.note_task_projects.insert(note.id.clone(), "tp-1".into());
        s.collection_task_projects
            .insert("col-1".into(), "tp-2".into());
        db.save_settings(&s).unwrap();
        let reloaded = db.get_settings().unwrap();
        assert_eq!(
            reloaded
                .note_task_projects
                .get(&note.id)
                .map(String::as_str),
            Some("tp-1")
        );
        assert_eq!(
            reloaded
                .collection_task_projects
                .get("col-1")
                .map(String::as_str),
            Some("tp-2")
        );
        assert!(!reloaded.paragraph_spotlight);
        assert!(reloaded.show_tasks_sidebar);
        assert_eq!(reloaded.task_font_size, None);
        assert_eq!(reloaded.task_density, "cozy");
        assert_eq!(reloaded.task_width, "comfortable");
        assert!(reloaded.collapsed_task_folders.is_empty());
        assert!(reloaded.collapsed_workspaces.is_empty());
        let mut s2 = reloaded;
        s2.paragraph_spotlight = true;
        s2.show_tasks_sidebar = false;
        s2.task_font_size = Some(13);
        s2.task_density = "compact".into();
        s2.task_width = "wide".into();
        s2.collapsed_task_folders = vec!["ta-1:f:f-ops".into()];
        s2.collapsed_workspaces = vec!["ws-1".into()];
        db.save_settings(&s2).unwrap();
        let saved = db.get_settings().unwrap();
        assert!(saved.paragraph_spotlight);
        assert!(!saved.show_tasks_sidebar);
        assert_eq!(saved.task_font_size, Some(13));
        assert_eq!(saved.task_density, "compact");
        assert_eq!(saved.task_width, "wide");
        assert_eq!(saved.collapsed_task_folders, vec!["ta-1:f:f-ops"]);
        assert_eq!(saved.collapsed_workspaces, vec!["ws-1"]);

        let with_tasks = db
            .create_note(
                &ws.id,
                None,
                None,
                "Checklist",
                "- [x] One\n- [ ] Two\n- [x] Three\n",
                false,
            )
            .unwrap();
        let listed = db.list_notes(&NoteFilter::default()).unwrap();
        let summary = listed.iter().find(|n| n.id == with_tasks.id).unwrap();
        assert_eq!(summary.tasks_completed, 2);
        assert_eq!(summary.tasks_total, 3);
    }

    #[test]
    fn document_emoji_icons_and_cross_workspace_tag_unification() {
        let db = Database::open_in_memory().unwrap();
        let ws_local = db
            .create_workspace(
                "Personal",
                WorkspaceKind::LocalFolder,
                None,
                Some("/tmp/personal"),
                AuthMode::None,
            )
            .unwrap();
        let ws_outline = db
            .create_workspace(
                "Team Wiki",
                WorkspaceKind::Outline,
                Some("https://wiki.example.org"),
                None,
                AuthMode::ApiToken,
            )
            .unwrap();

        let n_local = db
            .create_note(
                &ws_local.id,
                None,
                None,
                "Personal Spec",
                "Working notes #ops/releases #design",
                false,
            )
            .unwrap();
        let n_local = db.set_note_icon(&n_local.id, Some("🧭"), false).unwrap();
        assert_eq!(n_local.icon.as_deref(), Some("🧭"));

        // Local folder sync (icon_update = None) must preserve local emoji icon
        let n_local_synced = db
            .upsert_remote_note_with_icon(
                &ws_local.id,
                None,
                None,
                "spec.md",
                None,
                "Personal Spec",
                "Working notes #ops/releases #design",
                false,
                1,
                None,
                None,
                None,
            )
            .unwrap();
        assert_eq!(n_local_synced.icon, None); // New remote_id created a second row
        db.delete_note(&n_local_synced.id).unwrap();
        db.mark_note_synced(&n_local.id, "spec.md", None, 1, None)
            .unwrap();
        let preserved = db
            .upsert_remote_note_with_icon(
                &ws_local.id,
                None,
                None,
                "spec.md",
                None,
                "Personal Spec",
                "Working notes #ops/releases #design",
                false,
                2,
                None,
                None,
                None,
            )
            .unwrap();
        assert_eq!(preserved.icon.as_deref(), Some("🧭"));

        // Outline note pulled with remote icon + shared #ops/releases tag
        let n_outline = db
            .upsert_remote_note_with_icon(
                &ws_outline.id,
                None,
                None,
                "doc-1",
                Some("d1"),
                "Release Guide",
                "Checklist #ops/releases #ops",
                false,
                1,
                None,
                None,
                Some(Some("🚀")),
            )
            .unwrap();
        assert_eq!(n_outline.icon.as_deref(), Some("🚀"));

        // Search hit & summary include icon
        let hits = db.search_notes(None, "Release", 10).unwrap();
        assert_eq!(hits[0].icon.as_deref(), Some("🚀"));

        // Cross-workspace tags report both workspace IDs
        let tags = db.list_tags(None).unwrap();
        let rel_tag = tags.iter().find(|t| t.tag == "ops/releases").unwrap();
        assert_eq!(rel_tag.count, 2);
        assert_eq!(rel_tag.workspace_ids.len(), 2);
        assert!(rel_tag.workspace_ids.contains(&ws_local.id));
        assert!(rel_tag.workspace_ids.contains(&ws_outline.id));

        // Rename #ops -> #shipping unifies both workspaces and nested subtags
        let renamed = db.rename_tag("ops", "shipping").unwrap();
        assert_eq!(renamed.len(), 2);
        assert!(renamed.iter().all(|n| n.local_dirty));

        let updated_tags = db.list_tags(None).unwrap();
        assert!(!updated_tags.iter().any(|t| t.tag.starts_with("ops")));
        let ship_rel = updated_tags
            .iter()
            .find(|t| t.tag == "shipping/releases")
            .unwrap();
        assert_eq!(ship_rel.count, 2);
        assert_eq!(ship_rel.workspace_ids.len(), 2);

        // Outline remote icon clearing (Some(None)) clears stored icon
        let cleared = db
            .upsert_remote_note_with_icon(
                &ws_outline.id,
                None,
                None,
                "doc-1",
                Some("d1"),
                "Release Guide",
                "Checklist #shipping/releases #shipping",
                false,
                2,
                None,
                None,
                Some(None),
            )
            .unwrap();
        assert!(cleared.icon.is_none());
    }

    #[test]
    fn reindexes_legacy_note_tags_on_open() {
        let dir = std::env::temp_dir().join(format!("outnote-reindex-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("test.db");

        {
            let db = Database::open(&db_path).unwrap();
            let ws = db
                .create_workspace(
                    "Personal",
                    WorkspaceKind::LocalFolder,
                    None,
                    None,
                    AuthMode::None,
                )
                .unwrap();
            let note = db
                .create_note(
                    &ws.id,
                    None,
                    None,
                    "Colors",
                    "Brand red #b80404 and white #ffffff and real #ops plus #b2b",
                    false,
                )
                .unwrap();
            // Simulate legacy DB before tags_index_version=2 with bogus hex tag rows
            let conn = db.conn().unwrap();
            conn.execute(
                "INSERT OR IGNORE INTO note_tags (note_id, tag) VALUES (?1, 'b80404'), (?1, 'ffffff')",
                params![note.id],
            )
            .unwrap();
            conn.execute(
                "DELETE FROM kv_settings WHERE key = 'tags_index_version'",
                [],
            )
            .unwrap();
        }

        let reopened = Database::open(&db_path).unwrap();
        let tags: Vec<String> = reopened
            .list_tags(None)
            .unwrap()
            .into_iter()
            .map(|t| t.tag)
            .collect();
        assert_eq!(tags, vec!["b2b", "ops"]);

        let version: Option<String> = reopened
            .conn()
            .unwrap()
            .query_row(
                "SELECT value FROM kv_settings WHERE key = 'tags_index_version'",
                [],
                |r| r.get(0),
            )
            .optional()
            .unwrap();
        assert_eq!(version.as_deref(), Some("2"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn window_state_and_tag_settings_round_trip_with_legacy_defaults() {
        let db = Database::open_in_memory().unwrap();
        assert!(db.get_window_state().unwrap().is_none());

        let ws = WindowState {
            x: 140,
            y: 90,
            width: 1360,
            height: 860,
            maximized: true,
        };
        db.save_window_state(&ws).unwrap();
        assert_eq!(db.get_window_state().unwrap(), Some(ws));

        // Legacy settings JSON without new tag/section keys deserializes safely
        let legacy: AppSettings = serde_json::from_value(serde_json::json!({
            "theme": "warm-sepia"
        }))
        .unwrap();
        assert!(!legacy.tags_collapsed);
        assert_eq!(legacy.tag_sort_by, "name");
        assert_eq!(legacy.tag_min_count, 1);
        assert!(legacy.pinned_tags.is_empty());
        assert!(legacy.hidden_tags.is_empty());
        assert!(legacy.collapsed_task_sections.is_empty());

        let mut s = db.get_settings().unwrap();
        s.tags_collapsed = true;
        s.tag_sort_by = "count".into();
        s.tag_min_count = 3;
        s.pinned_tags = vec!["ops".into()];
        s.hidden_tags = vec!["announcements".into()];
        s.collapsed_task_sections = vec!["favorites".into(), "personal".into()];
        db.save_settings(&s).unwrap();

        let loaded = db.get_settings().unwrap();
        assert!(loaded.tags_collapsed);
        assert_eq!(loaded.tag_sort_by, "count");
        assert_eq!(loaded.tag_min_count, 3);
        assert_eq!(loaded.pinned_tags, vec!["ops"]);
        assert_eq!(loaded.hidden_tags, vec!["announcements"]);
        assert_eq!(
            loaded.collapsed_task_sections,
            vec!["favorites", "personal"]
        );
    }

    #[test]
    fn move_note_local_moves_subtrees_reparents_and_blocks_cycles_or_cross_workspace() {
        let db = Database::open_in_memory().unwrap();
        let ws1 = db
            .create_workspace(
                "Work",
                WorkspaceKind::Outline,
                None,
                None,
                AuthMode::ApiToken,
            )
            .unwrap();
        let ws2 = db
            .create_workspace(
                "Local",
                WorkspaceKind::LocalFolder,
                None,
                Some("/tmp"),
                AuthMode::None,
            )
            .unwrap();
        let col_a = db
            .upsert_collection(&ws1.id, Some("ra"), "Engineering", None, None, None, 0)
            .unwrap();
        let col_b = db
            .upsert_collection(&ws1.id, Some("rb"), "Architecture", None, None, None, 1)
            .unwrap();
        let col_other_ws = db
            .upsert_collection(&ws2.id, Some("ro"), "Personal", None, None, None, 0)
            .unwrap();

        let root = db
            .create_note(&ws1.id, Some(&col_a.id), None, "Runbook", "body", false)
            .unwrap();
        let child = db
            .create_note(
                &ws1.id,
                Some(&col_a.id),
                Some(&root.id),
                "Rollback",
                "steps",
                false,
            )
            .unwrap();
        let grandchild = db
            .create_note(
                &ws1.id,
                Some(&col_a.id),
                Some(&child.id),
                "Checklist",
                "items",
                false,
            )
            .unwrap();
        let sibling = db
            .create_note(&ws1.id, Some(&col_b.id), None, "ADR", "arch", false)
            .unwrap();

        // Self-parenting and direct/transitive cycle parenting must fail.
        assert!(db
            .move_note_local(&root.id, Some(&col_a.id), Some(&root.id), None)
            .is_err());
        assert!(db
            .move_note_local(&root.id, Some(&col_a.id), Some(&child.id), None)
            .is_err());
        assert!(db
            .move_note_local(&root.id, Some(&col_a.id), Some(&grandchild.id), None)
            .is_err());

        // Cross-workspace move or mismatched parent collection must fail.
        assert!(db
            .move_note_local(&root.id, Some(&col_other_ws.id), None, None)
            .is_err());
        assert!(db
            .move_note_local(&root.id, Some(&col_a.id), Some(&sibling.id), None)
            .is_err());

        // Moving root into Architecture (nested under ADR) moves the entire subtree's collection.
        let moved_root = db
            .move_note_local(&root.id, Some(&col_b.id), Some(&sibling.id), None)
            .unwrap();
        assert_eq!(moved_root.collection_id.as_deref(), Some(col_b.id.as_str()));
        assert_eq!(
            moved_root.parent_note_id.as_deref(),
            Some(sibling.id.as_str())
        );

        let moved_child = db.get_note(&child.id).unwrap();
        let moved_grandchild = db.get_note(&grandchild.id).unwrap();
        assert_eq!(
            moved_child.collection_id.as_deref(),
            Some(col_b.id.as_str())
        );
        assert_eq!(
            moved_child.parent_note_id.as_deref(),
            Some(root.id.as_str())
        );
        assert_eq!(
            moved_grandchild.collection_id.as_deref(),
            Some(col_b.id.as_str())
        );
        assert_eq!(
            moved_grandchild.parent_note_id.as_deref(),
            Some(child.id.as_str())
        );

        let descendants = db.list_descendant_notes(&root.id).unwrap();
        let desc_ids: Vec<&str> = descendants.iter().map(|n| n.id.as_str()).collect();
        assert_eq!(desc_ids, vec![child.id.as_str(), grandchild.id.as_str()]);

        // Un-nesting grandchild back to top-level in Architecture clears parent_note_id.
        let unnested = db
            .move_note_local(&grandchild.id, Some(&col_b.id), None, None)
            .unwrap();
        assert!(unnested.parent_note_id.is_none());
        assert_eq!(unnested.collection_id.as_deref(), Some(col_b.id.as_str()));
    }
}
