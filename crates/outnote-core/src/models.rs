use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkspaceKind {
    LocalFolder,
    Outline,
}

impl WorkspaceKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            WorkspaceKind::LocalFolder => "local_folder",
            WorkspaceKind::Outline => "outline",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "outline" => WorkspaceKind::Outline,
            _ => WorkspaceKind::LocalFolder,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthMode {
    None,
    ApiToken,
    SessionCookies,
}

impl AuthMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            AuthMode::None => "none",
            AuthMode::ApiToken => "api_token",
            AuthMode::SessionCookies => "session_cookies",
        }
    }

    pub fn parse(s: &str) -> Self {
        match s {
            "api_token" => AuthMode::ApiToken,
            "session_cookies" => AuthMode::SessionCookies,
            _ => AuthMode::None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub id: String,
    pub name: String,
    pub kind: WorkspaceKind,
    pub base_url: Option<String>,
    pub local_path: Option<String>,
    pub auth_mode: AuthMode,
    pub last_synced_at: Option<String>,
    #[serde(default)]
    pub remote_user_id: Option<String>,
    #[serde(default)]
    pub remote_user_name: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceUser {
    pub id: String,
    pub workspace_id: String,
    pub remote_id: String,
    pub name: String,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceGroup {
    pub id: String,
    pub workspace_id: String,
    pub remote_id: String,
    pub name: String,
    pub member_count: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommentReaction {
    pub emoji: String,
    pub user_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineComment {
    pub id: String,
    pub document_id: String,
    pub parent_comment_id: Option<String>,
    pub text: String,
    pub anchor_text: Option<String>,
    pub created_by_id: String,
    pub created_by_name: String,
    pub created_by_color: Option<String>,
    pub resolved_at: Option<String>,
    pub resolved_by_name: Option<String>,
    pub reactions: Vec<CommentReaction>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineNotification {
    pub id: String,
    pub event: String,
    pub viewed_at: Option<String>,
    pub created_at: String,
    pub actor_name: Option<String>,
    pub actor_color: Option<String>,
    pub document_id: Option<String>,
    pub document_title: Option<String>,
    pub comment_text: Option<String>,
    pub group_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineNotificationsPage {
    pub notifications: Vec<OutlineNotification>,
    pub unseen: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineTemplate {
    pub id: String,
    pub title: String,
    pub collection_id: Option<String>,
    pub text: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineRevision {
    pub id: String,
    pub document_id: String,
    pub title: String,
    pub text: Option<String>,
    pub created_by_name: String,
    pub created_by_color: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineShare {
    pub id: String,
    pub document_id: Option<String>,
    pub published: bool,
    pub url: String,
    pub include_child_documents: bool,
    pub views: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineCollaborator {
    pub membership_id: String,
    pub target_id: String,
    pub kind: String,
    pub name: String,
    pub email: Option<String>,
    pub color: Option<String>,
    pub permission: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivedRemoteDoc {
    pub remote_id: String,
    pub title: String,
    pub collection_remote_id: Option<String>,
    pub archived_at: Option<String>,
    pub deleted_at: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchivedAndDeletedDocs {
    pub archived: Vec<ArchivedRemoteDoc>,
    pub deleted: Vec<ArchivedRemoteDoc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Collection {
    pub id: String,
    pub workspace_id: String,
    pub remote_id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub sort_order: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub id: String,
    pub workspace_id: String,
    pub collection_id: Option<String>,
    pub parent_note_id: Option<String>,
    pub remote_id: Option<String>,
    pub remote_url_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub icon: Option<String>,
    pub content_md: String,
    pub excerpt: String,
    pub pinned: bool,
    pub is_draft: bool,
    pub remote_revision: i64,
    pub remote_updated_at: Option<String>,
    pub local_dirty: bool,
    pub conflict_remote_md: Option<String>,
    pub conflict_remote_title: Option<String>,
    pub tags: Vec<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSummary {
    pub id: String,
    pub workspace_id: String,
    pub collection_id: Option<String>,
    pub parent_note_id: Option<String>,
    pub remote_id: Option<String>,
    pub remote_url_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub icon: Option<String>,
    pub excerpt: String,
    pub pinned: bool,
    pub is_draft: bool,
    pub remote_revision: i64,
    pub local_dirty: bool,
    pub has_conflict: bool,
    pub tags: Vec<String>,
    #[serde(default)]
    pub tasks_total: usize,
    #[serde(default)]
    pub tasks_completed: usize,
    pub created_at: String,
    pub updated_at: String,
}

impl From<&Note> for NoteSummary {
    fn from(n: &Note) -> Self {
        let (tasks_completed, tasks_total) = crate::markdown::count_note_tasks(&n.content_md);
        Self {
            id: n.id.clone(),
            workspace_id: n.workspace_id.clone(),
            collection_id: n.collection_id.clone(),
            parent_note_id: n.parent_note_id.clone(),
            remote_id: n.remote_id.clone(),
            remote_url_id: n.remote_url_id.clone(),
            title: n.title.clone(),
            icon: n.icon.clone(),
            excerpt: n.excerpt.clone(),
            pinned: n.pinned,
            is_draft: n.is_draft,
            remote_revision: n.remote_revision,
            local_dirty: n.local_dirty,
            has_conflict: n.conflict_remote_md.is_some(),
            tags: n.tags.clone(),
            tasks_total,
            tasks_completed,
            created_at: n.created_at.clone(),
            updated_at: n.updated_at.clone(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NoteFilter {
    pub workspace_id: Option<String>,
    pub collection_id: Option<String>,
    pub tag: Option<String>,
    pub pinned_only: bool,
    pub drafts_only: bool,
    pub conflicts_only: bool,
    pub query: Option<String>,
    pub sort_by: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub note_id: String,
    pub workspace_id: String,
    pub collection_id: Option<String>,
    pub title: String,
    #[serde(default)]
    pub icon: Option<String>,
    pub snippet: String,
    pub updated_at: String,
    pub rank: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagCount {
    pub tag: String,
    pub count: i64,
    #[serde(default)]
    pub workspace_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConflictInfo {
    pub note_id: String,
    pub local_title: String,
    pub local_md: String,
    pub remote_title: String,
    pub remote_md: String,
    pub base_revision: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictResolution {
    KeepMine,
    UseRemote,
    SaveCopy,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub workspace_id: String,
    pub collections_synced: usize,
    pub notes_pulled: usize,
    pub notes_pushed: usize,
    pub conflicts: usize,
    pub auth_expired: bool,
    pub message: Option<String>,
    pub synced_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedAttachment {
    pub cache_key: String,
    pub workspace_id: String,
    pub remote_url: String,
    pub local_path: String,
    pub content_type: String,
    pub updated_at: String,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ActiveScope {
    All,
    Pinned,
    Drafts,
    Conflicts,
    Collection {
        #[serde(rename = "workspaceId")]
        workspace_id: String,
        #[serde(rename = "collectionId")]
        collection_id: String,
    },
    Tag {
        tag: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_font")]
    pub font_family: String,
    #[serde(default = "default_font_size")]
    pub font_size: u8,
    #[serde(default = "default_line_height")]
    pub line_height: f32,
    #[serde(default = "default_zoom_level")]
    pub zoom_level: f32,
    #[serde(default = "default_width")]
    pub editor_width: String,
    #[serde(default)]
    pub typewriter_mode: bool,
    #[serde(default)]
    pub show_word_count: bool,
    #[serde(default)]
    pub show_calculator: bool,
    #[serde(default = "default_true")]
    pub auto_sync: bool,
    #[serde(default = "default_sync_interval")]
    pub sync_interval_secs: u64,
    #[serde(default = "default_true")]
    pub spellcheck: bool,
    #[serde(default = "default_true")]
    pub show_sidebar: bool,
    #[serde(default = "default_true")]
    pub show_tasks_sidebar: bool,
    #[serde(default = "default_true")]
    pub show_note_list: bool,
    #[serde(default)]
    pub last_workspace_id: Option<String>,
    #[serde(default)]
    pub last_note_id: Option<String>,
    #[serde(default)]
    pub last_scope: Option<ActiveScope>,
    #[serde(default = "default_sort_by")]
    pub sort_by: String,
    #[serde(default)]
    pub last_app_mode: Option<String>,
    #[serde(default)]
    pub last_task_scope: Option<TaskScope>,
    #[serde(default)]
    pub show_today_drawer: bool,
    #[serde(default)]
    pub note_task_projects: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub collection_task_projects: std::collections::HashMap<String, String>,
    #[serde(default)]
    pub paragraph_spotlight: bool,
    #[serde(default)]
    pub task_font_size: Option<u8>,
    #[serde(default = "default_task_density")]
    pub task_density: String,
    #[serde(default = "default_width")]
    pub task_width: String,
    #[serde(default)]
    pub collapsed_task_folders: Vec<String>,
    #[serde(default)]
    pub collapsed_workspaces: Vec<String>,
    #[serde(default)]
    pub tags_collapsed: bool,
    #[serde(default = "default_tag_sort_by")]
    pub tag_sort_by: String,
    #[serde(default = "default_tag_min_count")]
    pub tag_min_count: u32,
    #[serde(default)]
    pub pinned_tags: Vec<String>,
    #[serde(default)]
    pub hidden_tags: Vec<String>,
    #[serde(default)]
    pub collapsed_task_sections: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RestoredWindowGeometry {
    pub position: Option<(i32, i32)>,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// Validates and clamps a persisted `WindowState` against currently connected monitors.
/// Returns `None` if dimensions are implausibly small, and returns `position: None` when
/// the window would otherwise open off-screen (e.g., Windows `-32000` minimized sentinel
/// or disconnected external display) so the caller can center it safely.
pub fn resolve_restored_window_state(
    saved: &WindowState,
    monitors: &[MonitorRect],
) -> Option<RestoredWindowGeometry> {
    const MIN_W: u32 = 840;
    const MIN_H: u32 = 540;

    if saved.width < 400 || saved.height < 300 {
        return None;
    }

    let is_sentinel = saved.x <= -30_000 || saved.y <= -30_000;

    if monitors.is_empty() {
        return Some(RestoredWindowGeometry {
            position: if is_sentinel {
                None
            } else {
                Some((saved.x, saved.y))
            },
            width: saved.width.max(MIN_W),
            height: saved.height.max(MIN_H),
            maximized: saved.maximized,
        });
    }

    let intersect = |ax1: i64, ay1: i64, ax2: i64, ay2: i64, m: &MonitorRect| -> (i64, i64) {
        let bx1 = m.x as i64;
        let by1 = m.y as i64;
        let bx2 = bx1 + m.width as i64;
        let by2 = by1 + m.height as i64;
        let w = (ax2.min(bx2) - ax1.max(bx1)).max(0);
        let h = (ay2.min(by2) - ay1.max(by1)).max(0);
        (w, h)
    };

    if !is_sentinel {
        let sx1 = saved.x as i64;
        let sy1 = saved.y as i64;
        let sx2 = sx1 + saved.width as i64;
        let sy2 = sy1 + saved.height as i64;
        let grab_y2 = sy1 + 80;

        let best = monitors
            .iter()
            .filter_map(|m| {
                let (gw, gh) = intersect(sx1, sy1, sx2, grab_y2, m);
                if gw >= 100 && gh >= 24 {
                    let (fw, fh) = intersect(sx1, sy1, sx2, sy2, m);
                    Some((fw * fh, *m))
                } else {
                    None
                }
            })
            .max_by_key(|(area, _)| *area)
            .map(|(_, m)| m);

        if let Some(m) = best {
            let width = saved.width.clamp(MIN_W.min(m.width), m.width);
            let height = saved.height.clamp(MIN_H.min(m.height), m.height);

            let min_x = m.x as i64 - width as i64 + 120;
            let max_x = m.x as i64 + m.width as i64 - 120;
            let x = if min_x <= max_x {
                (saved.x as i64).clamp(min_x, max_x) as i32
            } else {
                m.x
            };

            let min_y = m.y as i64;
            let max_y = m.y as i64 + m.height as i64 - 60;
            let y = if min_y <= max_y {
                (saved.y as i64).clamp(min_y, max_y) as i32
            } else {
                m.y
            };

            return Some(RestoredWindowGeometry {
                position: Some((x, y)),
                width,
                height,
                maximized: saved.maximized,
            });
        }
    }

    let primary = monitors[0];
    let width = saved.width.clamp(MIN_W.min(primary.width), primary.width);
    let height = saved
        .height
        .clamp(MIN_H.min(primary.height), primary.height);
    Some(RestoredWindowGeometry {
        position: None,
        width,
        height,
        maximized: saved.maximized,
    })
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PromoteTaskOptions {
    pub title_override: Option<String>,
    pub due_string: Option<String>,
    pub due_date: Option<String>,
    pub priority: Option<u8>,
    pub assignee_remote_id: Option<String>,
    pub labels: Vec<String>,
    pub badge_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TaskScope {
    Today,
    Upcoming,
    Inbox,
    Assigned,
    FromNotes,
    Project {
        #[serde(rename = "projectId")]
        project_id: String,
    },
    Filter {
        #[serde(rename = "filterId")]
        filter_id: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskAccount {
    pub id: String,
    pub provider: String,
    pub name: String,
    pub remote_user_id: Option<String>,
    pub remote_user_name: Option<String>,
    pub remote_user_email: Option<String>,
    pub last_synced_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskFolder {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub workspace_id: Option<String>,
    pub workspace_name: Option<String>,
    pub name: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskProject {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub folder_id: Option<String>,
    pub workspace_id: Option<String>,
    pub workspace_name: Option<String>,
    pub name: String,
    pub color: Option<String>,
    pub is_inbox: bool,
    pub is_favorite: bool,
    pub is_shared: bool,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSection {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub project_id: String,
    pub name: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskCollaborator {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub name: String,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskFilter {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub name: String,
    pub query: String,
    pub color: Option<String>,
    pub is_favorite: bool,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskItem {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub project_id: Option<String>,
    pub section_id: Option<String>,
    pub parent_task_id: Option<String>,
    pub title: String,
    pub description_md: String,
    pub due_date: Option<String>,
    pub due_string: Option<String>,
    pub is_recurring: bool,
    pub deadline: Option<String>,
    pub priority: u8,
    pub assignee_id: Option<String>,
    pub labels: Vec<String>,
    pub comment_count: i64,
    pub completed: bool,
    pub remote_url: Option<String>,
    pub linked_note_id: Option<String>,
    pub sort_order: i64,
    pub created_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskComment {
    pub id: String,
    pub account_id: String,
    pub remote_id: String,
    pub task_id: String,
    pub author_remote_id: Option<String>,
    pub author_name: String,
    pub content_md: String,
    pub posted_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteTaskItem {
    pub note_id: String,
    pub note_title: String,
    pub workspace_id: String,
    pub line_index: usize,
    pub text: String,
    pub checked: bool,
    pub mentioned_user_ids: Vec<String>,
    pub mentioned_names: Vec<String>,
    pub linked_todoist_remote_id: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskWorkspaceData {
    pub accounts: Vec<TaskAccount>,
    pub folders: Vec<TaskFolder>,
    pub projects: Vec<TaskProject>,
    pub sections: Vec<TaskSection>,
    pub collaborators: Vec<TaskCollaborator>,
    pub filters: Vec<TaskFilter>,
    pub tasks: Vec<TaskItem>,
    pub note_tasks: Vec<NoteTaskItem>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSyncResult {
    pub account_id: String,
    pub projects_synced: usize,
    pub tasks_synced: usize,
    pub notes_updated: usize,
    pub auth_expired: bool,
    pub message: Option<String>,
    pub synced_at: String,
}

fn default_sort_by() -> String {
    "updated".to_string()
}

fn default_theme() -> String {
    "paper-light".to_string()
}

fn default_font() -> String {
    "sans".to_string()
}

fn default_font_size() -> u8 {
    15
}

fn default_line_height() -> f32 {
    1.65
}

fn default_zoom_level() -> f32 {
    1.0
}

fn default_width() -> String {
    "comfortable".to_string()
}

fn default_task_density() -> String {
    "cozy".to_string()
}

fn default_sync_interval() -> u64 {
    60
}

fn default_tag_sort_by() -> String {
    "name".to_string()
}

fn default_tag_min_count() -> u32 {
    1
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            font_family: default_font(),
            font_size: default_font_size(),
            line_height: default_line_height(),
            zoom_level: default_zoom_level(),
            editor_width: default_width(),
            typewriter_mode: false,
            show_word_count: false,
            show_calculator: false,
            auto_sync: true,
            sync_interval_secs: default_sync_interval(),
            spellcheck: true,
            show_sidebar: true,
            show_tasks_sidebar: true,
            show_note_list: true,
            last_workspace_id: None,
            last_note_id: None,
            last_scope: None,
            sort_by: default_sort_by(),
            last_app_mode: None,
            last_task_scope: None,
            show_today_drawer: false,
            note_task_projects: std::collections::HashMap::new(),
            collection_task_projects: std::collections::HashMap::new(),
            paragraph_spotlight: false,
            task_font_size: None,
            task_density: default_task_density(),
            task_width: default_width(),
            collapsed_task_folders: Vec::new(),
            collapsed_workspaces: Vec::new(),
            tags_collapsed: false,
            tag_sort_by: default_tag_sort_by(),
            tag_min_count: default_tag_min_count(),
            pinned_tags: Vec::new(),
            hidden_tags: Vec::new(),
            collapsed_task_sections: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_restored_window_state_handles_monitors_sentinels_and_clamping() {
        let primary = MonitorRect {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
        };
        let secondary = MonitorRect {
            x: 1920,
            y: 0,
            width: 2560,
            height: 1440,
        };

        // Valid primary window
        let saved = WindowState {
            x: 120,
            y: 80,
            width: 1400,
            height: 900,
            maximized: false,
        };
        assert_eq!(
            resolve_restored_window_state(&saved, &[primary, secondary]),
            Some(RestoredWindowGeometry {
                position: Some((120, 80)),
                width: 1400,
                height: 900,
                maximized: false,
            })
        );

        // Valid secondary monitor window
        let saved_sec = WindowState {
            x: 2100,
            y: 120,
            width: 1500,
            height: 1000,
            maximized: true,
        };
        assert_eq!(
            resolve_restored_window_state(&saved_sec, &[primary, secondary]),
            Some(RestoredWindowGeometry {
                position: Some((2100, 120)),
                width: 1500,
                height: 1000,
                maximized: true,
            })
        );

        // Disconnected external monitor falls back to centered on primary
        assert_eq!(
            resolve_restored_window_state(&saved_sec, &[primary]),
            Some(RestoredWindowGeometry {
                position: None,
                width: 1500,
                height: 1000,
                maximized: true,
            })
        );

        // Windows minimized sentinel (-32000, -32000) centers safely
        let sentinel = WindowState {
            x: -32_000,
            y: -32_000,
            width: 1280,
            height: 820,
            maximized: false,
        };
        assert_eq!(
            resolve_restored_window_state(&sentinel, &[primary]),
            Some(RestoredWindowGeometry {
                position: None,
                width: 1280,
                height: 820,
                maximized: false,
            })
        );

        // Oversized dimensions clamp to target monitor
        let oversized = WindowState {
            x: 50,
            y: 40,
            width: 3200,
            height: 1800,
            maximized: false,
        };
        assert_eq!(
            resolve_restored_window_state(&oversized, &[primary]),
            Some(RestoredWindowGeometry {
                position: Some((50, 40)),
                width: 1920,
                height: 1080,
                maximized: false,
            })
        );

        // Implausibly small saved window rejected
        let tiny = WindowState {
            x: 10,
            y: 10,
            width: 160,
            height: 40,
            maximized: false,
        };
        assert_eq!(resolve_restored_window_state(&tiny, &[primary]), None);
    }
}
