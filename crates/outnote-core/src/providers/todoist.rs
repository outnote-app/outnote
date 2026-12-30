use std::time::Duration;

use reqwest::header::AUTHORIZATION;
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::error::{OutNoteError, Result};

pub const DEFAULT_TODOIST_API_BASE: &str = "https://api.todoist.com/api/v1";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoistUserInfo {
    pub id: String,
    pub name: String,
    pub email: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskWorkspace {
    pub remote_id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskFolder {
    pub remote_id: String,
    pub workspace_id: Option<String>,
    pub workspace_name: Option<String>,
    pub name: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskProject {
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskSection {
    pub remote_id: String,
    pub project_remote_id: String,
    pub name: String,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskCollaborator {
    pub remote_id: String,
    pub name: String,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskFilter {
    pub remote_id: String,
    pub name: String,
    pub query: String,
    pub color: Option<String>,
    pub is_favorite: bool,
    pub sort_order: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskItem {
    pub remote_id: String,
    pub project_remote_id: Option<String>,
    pub section_remote_id: Option<String>,
    pub parent_remote_id: Option<String>,
    pub title: String,
    pub description_md: String,
    pub due_date: Option<String>,
    pub due_string: Option<String>,
    pub is_recurring: bool,
    pub deadline: Option<String>,
    /// Normalized UI priority: 1 = urgent (P1), 4 = normal (P4).
    pub priority: u8,
    pub assignee_remote_id: Option<String>,
    pub labels: Vec<String>,
    pub comment_count: i64,
    pub completed: bool,
    pub remote_url: Option<String>,
    pub sort_order: i64,
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteTaskComment {
    pub remote_id: String,
    pub task_remote_id: String,
    pub author_remote_id: Option<String>,
    pub content_md: String,
    pub posted_at: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct TaskSyncSnapshot {
    pub user: Option<TodoistUserInfo>,
    pub workspaces: Vec<RemoteTaskWorkspace>,
    pub folders: Vec<RemoteTaskFolder>,
    pub projects: Vec<RemoteTaskProject>,
    pub sections: Vec<RemoteTaskSection>,
    pub collaborators: Vec<RemoteTaskCollaborator>,
    pub filters: Vec<RemoteTaskFilter>,
    pub items: Vec<RemoteTaskItem>,
    pub comments: Vec<RemoteTaskComment>,
    pub sync_token: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTaskRequest {
    pub title: String,
    pub description_md: Option<String>,
    pub project_remote_id: Option<String>,
    pub section_remote_id: Option<String>,
    pub parent_remote_id: Option<String>,
    pub due_date: Option<String>,
    pub due_string: Option<String>,
    pub deadline: Option<String>,
    /// UI priority scale (1 = urgent, 4 = normal).
    pub priority: Option<u8>,
    pub assignee_remote_id: Option<String>,
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTaskRequest {
    pub title: Option<String>,
    pub description_md: Option<String>,
    pub project_remote_id: Option<String>,
    pub section_remote_id: Option<String>,
    pub due_date: Option<String>,
    pub due_string: Option<String>,
    pub clear_due: Option<bool>,
    pub deadline: Option<String>,
    pub priority: Option<u8>,
    pub assignee_remote_id: Option<String>,
    pub clear_assignee: Option<bool>,
    pub labels: Option<Vec<String>>,
}

/// Provider-agnostic task backend (Todoist first; Linear, GitHub Issues, CalDAV next).
#[allow(async_fn_in_trait)]
pub trait TaskProvider: Send + Sync {
    async fn verify_token(&self) -> Result<TodoistUserInfo>;
    async fn full_sync(&self) -> Result<TaskSyncSnapshot>;
    async fn create_task(&self, input: &CreateTaskRequest) -> Result<RemoteTaskItem>;
    async fn quick_add_task(&self, text: &str) -> Result<RemoteTaskItem>;
    async fn update_task(
        &self,
        remote_id: &str,
        patch: &UpdateTaskRequest,
    ) -> Result<RemoteTaskItem>;
    async fn set_task_completed(&self, remote_id: &str, completed: bool) -> Result<()>;
    async fn delete_task(&self, remote_id: &str) -> Result<()>;
    async fn list_comments(&self, task_remote_id: &str) -> Result<Vec<RemoteTaskComment>>;
    async fn create_comment(
        &self,
        task_remote_id: &str,
        content: &str,
    ) -> Result<RemoteTaskComment>;
}

/// Maps Todoist API priority (`4 = urgent`..`1 = normal`) to UI priority (`1 = P1`..`4 = P4`).
pub fn api_to_ui_priority(api_p: i64) -> u8 {
    match api_p {
        4 => 1,
        3 => 2,
        2 => 3,
        _ => 4,
    }
}

/// Maps UI priority (`1 = P1`..`4 = P4`) to Todoist API priority (`4 = urgent`..`1 = normal`).
pub fn ui_to_api_priority(ui_p: u8) -> u8 {
    match ui_p {
        1 => 4,
        2 => 3,
        3 => 2,
        _ => 1,
    }
}

pub struct TodoistProvider {
    base_url: String,
    token: String,
    client: Client,
}

impl TodoistProvider {
    pub fn new(api_token: impl Into<String>) -> Result<Self> {
        Self::with_base_url(DEFAULT_TODOIST_API_BASE, api_token)
    }

    pub fn with_base_url(
        base_url: impl Into<String>,
        api_token: impl Into<String>,
    ) -> Result<Self> {
        let token = api_token.into().trim().to_string();
        if token.is_empty() {
            return Err(OutNoteError::InvalidConfig(
                "Todoist API token cannot be empty".into(),
            ));
        }
        let client = Client::builder()
            .timeout(Duration::from_secs(30))
            .user_agent("OutNote/1.7.2")
            .build()?;
        Ok(Self {
            base_url: base_url.into().trim_end_matches('/').to_string(),
            token,
            client,
        })
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    async fn send_json(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
    ) -> Result<Value> {
        let mut req = self
            .client
            .request(method, self.url(path))
            .header(AUTHORIZATION, format!("Bearer {}", self.token));
        if let Some(payload) = body {
            req = req.json(&payload);
        }
        let resp = req.send().await?;
        let status = resp.status();
        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
            return Err(OutNoteError::AuthExpired(format!(
                "Todoist authentication failed (HTTP {status}) — check your API token"
            )));
        }
        let text = resp.text().await?;
        if !status.is_success() {
            return Err(OutNoteError::Provider(format!(
                "Todoist API error ({status}) on {path}: {text}"
            )));
        }
        if text.trim().is_empty() {
            return Ok(json!({}));
        }
        Ok(serde_json::from_str(&text)?)
    }

    async fn list_workspaces_best_effort(&self) -> Vec<RemoteTaskWorkspace> {
        let Ok(val) = self
            .send_json(reqwest::Method::GET, "/workspaces", None)
            .await
        else {
            return Vec::new();
        };
        extract_array_for_key(&val, "workspaces")
            .iter()
            .filter_map(parse_workspace)
            .collect()
    }

    async fn list_folders_for_workspace(
        &self,
        workspace_id: &str,
        ws_names: &std::collections::HashMap<String, String>,
    ) -> Vec<RemoteTaskFolder> {
        let mut folders = Vec::new();
        let mut cursor: Option<String> = None;
        for page in 0..10 {
            let ws_enc: String =
                url::form_urlencoded::byte_serialize(workspace_id.as_bytes()).collect();
            let path = match cursor.as_deref() {
                Some(c) => format!(
                    "/folders?workspace_id={ws_enc}&limit=200&cursor={}",
                    url::form_urlencoded::byte_serialize(c.as_bytes()).collect::<String>()
                ),
                None => format!("/folders?workspace_id={ws_enc}&limit=200"),
            };
            let val = match self.send_json(reqwest::Method::GET, &path, None).await {
                Ok(v) => v,
                Err(_) if page == 0 && cursor.is_none() => {
                    let fallback = format!("/folders?workspace_id={ws_enc}");
                    match self.send_json(reqwest::Method::GET, &fallback, None).await {
                        Ok(v) => v,
                        Err(_) => break,
                    }
                }
                Err(_) => break,
            };
            for f in extract_array_for_key(&val, "folders") {
                if val_as_bool(f.get("is_deleted")) {
                    continue;
                }
                if let Some(parsed) = parse_folder(&f, ws_names) {
                    folders.push(parsed);
                }
            }
            match val
                .get("next_cursor")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
            {
                Some(next) => cursor = Some(next.to_string()),
                None => break,
            }
        }
        folders
    }

    async fn list_folders_best_effort(
        &self,
        ws_names: &std::collections::HashMap<String, String>,
    ) -> Vec<RemoteTaskFolder> {
        let Ok(val) = self.send_json(reqwest::Method::GET, "/folders", None).await else {
            return Vec::new();
        };
        extract_array_for_key(&val, "folders")
            .iter()
            .filter(|f| !val_as_bool(f.get("is_deleted")))
            .filter_map(|f| parse_folder(f, ws_names))
            .collect()
    }
}

impl TaskProvider for TodoistProvider {
    async fn verify_token(&self) -> Result<TodoistUserInfo> {
        let val = self
            .send_json(
                reqwest::Method::POST,
                "/sync",
                Some(json!({
                    "sync_token": "*",
                    "resource_types": ["user"],
                })),
            )
            .await?;
        let user = val.get("user").ok_or_else(|| {
            OutNoteError::Provider("Missing user in Todoist sync response".into())
        })?;
        Ok(TodoistUserInfo {
            id: id_to_string(user.get("id")).ok_or_else(|| {
                OutNoteError::Provider("Missing user id in Todoist response".into())
            })?,
            name: user
                .get("full_name")
                .or_else(|| user.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("Todoist User")
                .to_string(),
            email: user
                .get("email")
                .and_then(|v| v.as_str())
                .map(str::to_string),
        })
    }

    async fn full_sync(&self) -> Result<TaskSyncSnapshot> {
        // Use ["all"] first: Todoist API v1 accepts "all" (and "workspaces"/"workspace_filters")
        // whereas passing "folders" as a named resource type returns HTTP 400.
        let attempts: Vec<Vec<&str>> = vec![
            vec!["all"],
            vec![
                "user",
                "workspaces",
                "workspace_filters",
                "projects",
                "sections",
                "items",
                "notes",
                "collaborators",
                "filters",
            ],
            vec![
                "user",
                "projects",
                "sections",
                "items",
                "notes",
                "collaborators",
                "filters",
            ],
        ];
        let mut last_err = None;
        let mut sync_val = None;
        for types in attempts {
            match self
                .send_json(
                    reqwest::Method::POST,
                    "/sync",
                    Some(json!({
                        "sync_token": "*",
                        "resource_types": types,
                    })),
                )
                .await
            {
                Ok(v) => {
                    sync_val = Some(v);
                    break;
                }
                Err(OutNoteError::AuthExpired(msg)) => return Err(OutNoteError::AuthExpired(msg)),
                Err(e) => last_err = Some(e),
            }
        }
        let val = match sync_val {
            Some(v) => v,
            None => return Err(last_err.unwrap()),
        };

        let user = val.get("user").and_then(|u| {
            Some(TodoistUserInfo {
                id: id_to_string(u.get("id"))?,
                name: u
                    .get("full_name")
                    .or_else(|| u.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("Todoist User")
                    .to_string(),
                email: u.get("email").and_then(|v| v.as_str()).map(str::to_string),
            })
        });

        let mut workspaces: Vec<RemoteTaskWorkspace> = val
            .get("workspaces")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter(|w| !val_as_bool(w.get("is_deleted")))
                    .filter_map(parse_workspace)
                    .collect()
            })
            .unwrap_or_default();
        let mut seen_ws: std::collections::HashSet<String> =
            workspaces.iter().map(|w| w.remote_id.clone()).collect();
        for w in self.list_workspaces_best_effort().await {
            if seen_ws.insert(w.remote_id.clone()) {
                workspaces.push(w);
            }
        }
        let ws_names: std::collections::HashMap<String, String> = workspaces
            .iter()
            .map(|w| (w.remote_id.clone(), w.name.clone()))
            .collect();

        let projects: Vec<RemoteTaskProject> = val
            .get("projects")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter(|p| {
                        !val_as_bool(p.get("is_deleted")) && !val_as_bool(p.get("is_archived"))
                    })
                    .filter_map(|p| parse_project(p, &ws_names))
                    .collect()
            })
            .unwrap_or_default();

        let mut all_ws_ids: Vec<String> = Vec::new();
        let mut all_ws_seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for w in &workspaces {
            if all_ws_seen.insert(w.remote_id.clone()) {
                all_ws_ids.push(w.remote_id.clone());
            }
        }
        for p in &projects {
            if let Some(ws_id) = p.workspace_id.as_ref() {
                if all_ws_seen.insert(ws_id.clone()) {
                    all_ws_ids.push(ws_id.clone());
                }
            }
        }

        let mut folders: Vec<RemoteTaskFolder> = val
            .get("folders")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter(|f| !val_as_bool(f.get("is_deleted")))
                    .filter_map(|f| parse_folder(f, &ws_names))
                    .collect()
            })
            .unwrap_or_default();
        let mut seen_folders: std::collections::HashSet<String> =
            folders.iter().map(|f| f.remote_id.clone()).collect();
        let ws_with_folders: std::collections::HashSet<String> = folders
            .iter()
            .filter_map(|f| f.workspace_id.clone())
            .collect();
        for ws_id in &all_ws_ids {
            if ws_with_folders.contains(ws_id) {
                continue;
            }
            for f in self.list_folders_for_workspace(ws_id, &ws_names).await {
                if seen_folders.insert(f.remote_id.clone()) {
                    folders.push(f);
                }
            }
        }
        if all_ws_ids.is_empty() && folders.is_empty() {
            for f in self.list_folders_best_effort(&ws_names).await {
                if seen_folders.insert(f.remote_id.clone()) {
                    folders.push(f);
                }
            }
        }
        for f in &mut folders {
            if f.workspace_id.is_none() {
                f.workspace_id = projects
                    .iter()
                    .find(|p| p.folder_id.as_deref() == Some(f.remote_id.as_str()))
                    .and_then(|p| p.workspace_id.clone());
            }
            if f.workspace_name.is_none() {
                f.workspace_name = f
                    .workspace_id
                    .as_ref()
                    .and_then(|id| ws_names.get(id).cloned());
            }
        }

        let sections = val
            .get("sections")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter(|s| {
                        !val_as_bool(s.get("is_deleted")) && !val_as_bool(s.get("is_archived"))
                    })
                    .filter_map(parse_section)
                    .collect()
            })
            .unwrap_or_default();

        let collaborators = val
            .get("collaborators")
            .and_then(|v| v.as_array())
            .map(|arr| arr.iter().filter_map(parse_collaborator).collect())
            .unwrap_or_default();

        let mut filters: Vec<RemoteTaskFilter> = Vec::new();
        let mut seen_filters: std::collections::HashSet<String> = std::collections::HashSet::new();
        for key in ["filters", "workspace_filters"] {
            if let Some(arr) = val.get(key).and_then(|v| v.as_array()) {
                for f in arr {
                    if val_as_bool(f.get("is_deleted")) {
                        continue;
                    }
                    if let Some(parsed) = parse_filter(f) {
                        if seen_filters.insert(parsed.remote_id.clone()) {
                            filters.push(parsed);
                        }
                    }
                }
            }
        }

        let comments: Vec<RemoteTaskComment> = val
            .get("notes")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter(|n| !val_as_bool(n.get("is_deleted")))
                    .filter_map(parse_comment)
                    .collect()
            })
            .unwrap_or_default();

        let mut comment_counts: std::collections::HashMap<String, i64> =
            std::collections::HashMap::new();
        for c in &comments {
            *comment_counts.entry(c.task_remote_id.clone()).or_insert(0) += 1;
        }

        let items = val
            .get("items")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter(|i| !val_as_bool(i.get("is_deleted")) && !val_as_bool(i.get("checked")))
                    .filter_map(|i| parse_task(i, &comment_counts))
                    .collect()
            })
            .unwrap_or_default();

        Ok(TaskSyncSnapshot {
            user,
            workspaces,
            folders,
            projects,
            sections,
            collaborators,
            filters,
            items,
            comments,
            sync_token: val
                .get("sync_token")
                .and_then(|v| v.as_str())
                .map(str::to_string),
        })
    }

    async fn create_task(&self, input: &CreateTaskRequest) -> Result<RemoteTaskItem> {
        let mut payload = json!({
            "content": input.title.trim(),
        });
        if let Some(desc) = input.description_md.as_deref() {
            payload["description"] = json!(desc);
        }
        if let Some(pid) = input.project_remote_id.as_deref().filter(|s| !s.is_empty()) {
            payload["project_id"] = json!(pid);
        }
        if let Some(sid) = input.section_remote_id.as_deref().filter(|s| !s.is_empty()) {
            payload["section_id"] = json!(sid);
        }
        if let Some(parent) = input.parent_remote_id.as_deref().filter(|s| !s.is_empty()) {
            payload["parent_id"] = json!(parent);
        }
        if let Some(p) = input.priority {
            payload["priority"] = json!(ui_to_api_priority(p));
        }
        if let Some(ds) = input.due_string.as_deref().filter(|s| !s.trim().is_empty()) {
            payload["due_string"] = json!(ds.trim());
        } else if let Some(dd) = input.due_date.as_deref().filter(|s| !s.trim().is_empty()) {
            payload["due_date"] = json!(dd.trim());
        }
        if let Some(dl) = input.deadline.as_deref().filter(|s| !s.trim().is_empty()) {
            payload["deadline_date"] = json!(dl.trim());
        }
        if let Some(aid) = input
            .assignee_remote_id
            .as_deref()
            .filter(|s| !s.is_empty())
        {
            payload["assignee_id"] = json!(aid);
        }
        if !input.labels.is_empty() {
            payload["labels"] = json!(input.labels);
        }
        let val = self
            .send_json(reqwest::Method::POST, "/tasks", Some(payload))
            .await?;
        parse_task(&val, &std::collections::HashMap::new())
            .ok_or_else(|| OutNoteError::Provider("Invalid task returned by Todoist".into()))
    }

    async fn quick_add_task(&self, text: &str) -> Result<RemoteTaskItem> {
        let val = self
            .send_json(
                reqwest::Method::POST,
                "/tasks/quick",
                Some(json!({ "text": text.trim(), "auto_reminder": true })),
            )
            .await?;
        parse_task(&val, &std::collections::HashMap::new())
            .ok_or_else(|| OutNoteError::Provider("Invalid quick-add task payload".into()))
    }

    async fn update_task(
        &self,
        remote_id: &str,
        patch: &UpdateTaskRequest,
    ) -> Result<RemoteTaskItem> {
        let mut payload = json!({});
        if let Some(t) = patch.title.as_deref() {
            payload["content"] = json!(t.trim());
        }
        if let Some(d) = patch.description_md.as_deref() {
            payload["description"] = json!(d);
        }
        if let Some(p) = patch.priority {
            payload["priority"] = json!(ui_to_api_priority(p));
        }
        if patch.clear_due.unwrap_or(false) {
            payload["due_string"] = json!("no date");
        } else if let Some(ds) = patch.due_string.as_deref().filter(|s| !s.trim().is_empty()) {
            payload["due_string"] = json!(ds.trim());
        } else if let Some(dd) = patch.due_date.as_deref().filter(|s| !s.trim().is_empty()) {
            payload["due_date"] = json!(dd.trim());
        }
        if let Some(dl) = patch.deadline.as_deref().filter(|s| !s.trim().is_empty()) {
            payload["deadline_date"] = json!(dl.trim());
        }
        if patch.clear_assignee.unwrap_or(false) {
            payload["assignee_id"] = Value::Null;
        } else if let Some(aid) = patch.assignee_remote_id.as_deref() {
            payload["assignee_id"] = json!(aid);
        }
        if let Some(labels) = patch.labels.as_ref() {
            payload["labels"] = json!(labels);
        }
        let has_field_updates = payload.as_object().map(|m| !m.is_empty()).unwrap_or(false);
        let mut val = if has_field_updates {
            self.send_json(
                reqwest::Method::POST,
                &format!("/tasks/{remote_id}"),
                Some(payload),
            )
            .await?
        } else {
            Value::Null
        };

        if patch.project_remote_id.is_some() || patch.section_remote_id.is_some() {
            let mut move_payload = json!({});
            if let Some(pid) = patch.project_remote_id.as_deref().filter(|s| !s.is_empty()) {
                move_payload["project_id"] = json!(pid);
            }
            if let Some(sid) = patch.section_remote_id.as_deref().filter(|s| !s.is_empty()) {
                move_payload["section_id"] = json!(sid);
            }
            let moved = self
                .send_json(
                    reqwest::Method::POST,
                    &format!("/tasks/{remote_id}/move"),
                    Some(move_payload),
                )
                .await?;
            if moved.get("id").is_some() || val.is_null() {
                val = moved;
            }
        }

        parse_task(&val, &std::collections::HashMap::new())
            .ok_or_else(|| OutNoteError::Provider("Invalid updated task payload".into()))
    }

    async fn set_task_completed(&self, remote_id: &str, completed: bool) -> Result<()> {
        let action = if completed { "close" } else { "reopen" };
        self.send_json(
            reqwest::Method::POST,
            &format!("/tasks/{remote_id}/{action}"),
            None,
        )
        .await?;
        Ok(())
    }

    async fn delete_task(&self, remote_id: &str) -> Result<()> {
        self.send_json(
            reqwest::Method::DELETE,
            &format!("/tasks/{remote_id}"),
            None,
        )
        .await?;
        Ok(())
    }

    async fn list_comments(&self, task_remote_id: &str) -> Result<Vec<RemoteTaskComment>> {
        let val = self
            .send_json(
                reqwest::Method::GET,
                &format!("/comments?task_id={task_remote_id}"),
                None,
            )
            .await?;
        Ok(extract_results_array(&val)
            .iter()
            .filter_map(parse_comment)
            .collect())
    }

    async fn create_comment(
        &self,
        task_remote_id: &str,
        content: &str,
    ) -> Result<RemoteTaskComment> {
        let val = self
            .send_json(
                reqwest::Method::POST,
                "/comments",
                Some(json!({
                    "task_id": task_remote_id,
                    "content": content.trim(),
                })),
            )
            .await?;
        parse_comment(&val).ok_or_else(|| OutNoteError::Provider("Invalid comment payload".into()))
    }
}

fn val_as_bool(v: Option<&Value>) -> bool {
    match v {
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_i64().map(|i| i != 0).unwrap_or(false),
        _ => false,
    }
}

fn id_to_string(v: Option<&Value>) -> Option<String> {
    let val = v?;
    if let Some(s) = val.as_str() {
        return if s.is_empty() {
            None
        } else {
            Some(s.to_string())
        };
    }
    if let Some(n) = val.as_i64() {
        return Some(n.to_string());
    }
    if let Some(n) = val.as_u64() {
        return Some(n.to_string());
    }
    None
}

fn extract_results_array(val: &Value) -> Vec<Value> {
    if let Some(arr) = val.get("results").and_then(|v| v.as_array()) {
        return arr.clone();
    }
    if let Some(arr) = val.as_array() {
        return arr.clone();
    }
    Vec::new()
}

fn extract_array_for_key(val: &Value, key: &str) -> Vec<Value> {
    if let Some(arr) = val.get(key).and_then(|v| v.as_array()) {
        return arr.clone();
    }
    extract_results_array(val)
}

fn parse_workspace(w: &Value) -> Option<RemoteTaskWorkspace> {
    let remote_id = id_to_string(w.get("id"))?;
    let name = w.get("name")?.as_str()?.to_string();
    Some(RemoteTaskWorkspace { remote_id, name })
}

fn parse_folder(
    f: &Value,
    ws_names: &std::collections::HashMap<String, String>,
) -> Option<RemoteTaskFolder> {
    let remote_id = id_to_string(f.get("id"))?;
    let ws_id = id_to_string(f.get("workspace_id"));
    let ws_name = ws_id.as_ref().and_then(|id| ws_names.get(id).cloned());
    Some(RemoteTaskFolder {
        remote_id,
        workspace_id: ws_id,
        workspace_name: ws_name,
        name: f.get("name")?.as_str()?.to_string(),
        sort_order: f
            .get("child_order")
            .or_else(|| f.get("default_order"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0),
    })
}

fn parse_project(
    p: &Value,
    ws_names: &std::collections::HashMap<String, String>,
) -> Option<RemoteTaskProject> {
    let remote_id = id_to_string(p.get("id"))?;
    let ws_id = id_to_string(p.get("workspace_id"));
    let ws_name = ws_id.as_ref().and_then(|id| ws_names.get(id).cloned());
    Some(RemoteTaskProject {
        remote_id,
        folder_id: id_to_string(p.get("folder_id")),
        workspace_id: ws_id,
        workspace_name: ws_name,
        name: p.get("name")?.as_str()?.to_string(),
        color: p.get("color").and_then(|v| v.as_str()).map(str::to_string),
        is_inbox: val_as_bool(p.get("inbox_project").or_else(|| p.get("is_inbox_project"))),
        is_favorite: val_as_bool(p.get("is_favorite")),
        is_shared: val_as_bool(p.get("shared").or_else(|| p.get("is_shared"))),
        sort_order: p
            .get("child_order")
            .or_else(|| p.get("order"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0),
    })
}

fn parse_section(s: &Value) -> Option<RemoteTaskSection> {
    Some(RemoteTaskSection {
        remote_id: id_to_string(s.get("id"))?,
        project_remote_id: id_to_string(s.get("project_id"))?,
        name: s.get("name")?.as_str()?.to_string(),
        sort_order: s
            .get("section_order")
            .or_else(|| s.get("order"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0),
    })
}

fn parse_collaborator(c: &Value) -> Option<RemoteTaskCollaborator> {
    Some(RemoteTaskCollaborator {
        remote_id: id_to_string(c.get("id"))?,
        name: c
            .get("full_name")
            .or_else(|| c.get("name"))
            .and_then(|v| v.as_str())?
            .to_string(),
        email: c.get("email").and_then(|v| v.as_str()).map(str::to_string),
        avatar_url: c
            .get("avatar_small")
            .or_else(|| c.get("avatar_url"))
            .and_then(|v| v.as_str())
            .map(str::to_string),
    })
}

fn parse_filter(f: &Value) -> Option<RemoteTaskFilter> {
    Some(RemoteTaskFilter {
        remote_id: id_to_string(f.get("id"))?,
        name: f.get("name")?.as_str()?.to_string(),
        query: f.get("query")?.as_str()?.to_string(),
        color: f.get("color").and_then(|v| v.as_str()).map(str::to_string),
        is_favorite: val_as_bool(f.get("is_favorite")),
        sort_order: f.get("item_order").and_then(|v| v.as_i64()).unwrap_or(0),
    })
}

fn parse_task(
    i: &Value,
    comment_counts: &std::collections::HashMap<String, i64>,
) -> Option<RemoteTaskItem> {
    let remote_id = id_to_string(i.get("id"))?;
    let due = i.get("due");
    let due_date = due
        .and_then(|d| d.get("date"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let due_string = due
        .and_then(|d| d.get("string"))
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let is_recurring = val_as_bool(due.and_then(|d| d.get("is_recurring")));
    let deadline = i
        .get("deadline")
        .and_then(|d| {
            d.get("date")
                .and_then(|v| v.as_str())
                .or_else(|| d.as_str())
        })
        .map(str::to_string);
    let api_p = i.get("priority").and_then(|v| v.as_i64()).unwrap_or(1);
    let labels = i
        .get("labels")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let comment_count = i
        .get("note_count")
        .or_else(|| i.get("comment_count"))
        .and_then(|v| v.as_i64())
        .unwrap_or_else(|| *comment_counts.get(&remote_id).unwrap_or(&0));

    Some(RemoteTaskItem {
        remote_id: remote_id.clone(),
        project_remote_id: id_to_string(i.get("project_id")),
        section_remote_id: id_to_string(i.get("section_id")),
        parent_remote_id: id_to_string(i.get("parent_id")),
        title: i.get("content")?.as_str()?.to_string(),
        description_md: i
            .get("description")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        due_date,
        due_string,
        is_recurring,
        deadline,
        priority: api_to_ui_priority(api_p),
        assignee_remote_id: id_to_string(i.get("responsible_uid").or_else(|| i.get("assignee_id"))),
        labels,
        comment_count,
        completed: val_as_bool(i.get("checked").or_else(|| i.get("is_completed"))),
        remote_url: i
            .get("url")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .or_else(|| Some(format!("https://app.todoist.com/app/task/{remote_id}"))),
        sort_order: i
            .get("child_order")
            .or_else(|| i.get("order"))
            .and_then(|v| v.as_i64())
            .unwrap_or(0),
        created_at: i
            .get("added_at")
            .or_else(|| i.get("created_at"))
            .and_then(|v| v.as_str())
            .map(str::to_string),
    })
}

fn parse_comment(c: &Value) -> Option<RemoteTaskComment> {
    let remote_id = id_to_string(c.get("id"))?;
    let task_remote_id = id_to_string(c.get("item_id").or_else(|| c.get("task_id")))?;
    Some(RemoteTaskComment {
        remote_id,
        task_remote_id,
        author_remote_id: id_to_string(c.get("posted_uid")),
        content_md: c.get("content")?.as_str()?.to_string(),
        posted_at: c
            .get("posted_at")
            .and_then(|v| v.as_str())
            .map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn read_req(s: &mut tokio::net::TcpStream) -> (String, String, String) {
        let mut buf = vec![0u8; 65536];
        let mut total = 0;
        let hdr_end = loop {
            let n = s.read(&mut buf[total..]).await.unwrap();
            total += n;
            if let Some(pos) = buf[..total].windows(4).position(|w| w == b"\r\n\r\n") {
                break pos + 4;
            }
        };
        let hdr = String::from_utf8_lossy(&buf[..hdr_end]).to_string();
        let len = hdr
            .lines()
            .find(|l| l.to_ascii_lowercase().starts_with("content-length:"))
            .and_then(|l| l.split(':').nth(1))
            .and_then(|v| v.trim().parse::<usize>().ok())
            .unwrap_or(0);
        while total < hdr_end + len {
            let n = s.read(&mut buf[total..]).await.unwrap();
            if n == 0 {
                break;
            }
            total += n;
        }
        let mut first = hdr.lines().next().unwrap().split_whitespace();
        let method = first.next().unwrap().to_string();
        let path = first.next().unwrap().to_string();
        let body = String::from_utf8_lossy(&buf[hdr_end..total]).to_string();
        (method, path, body)
    }

    async fn write_resp(s: &mut tokio::net::TcpStream, status: &str, body: &Value) {
        let bytes = body.to_string().into_bytes();
        let hdr = format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            bytes.len()
        );
        s.write_all(hdr.as_bytes()).await.unwrap();
        s.write_all(&bytes).await.unwrap();
    }

    #[test]
    fn maps_todoist_inverted_priorities() {
        assert_eq!(api_to_ui_priority(4), 1);
        assert_eq!(api_to_ui_priority(3), 2);
        assert_eq!(api_to_ui_priority(2), 3);
        assert_eq!(api_to_ui_priority(1), 4);
        assert_eq!(ui_to_api_priority(1), 4);
        assert_eq!(ui_to_api_priority(4), 1);
    }

    #[tokio::test]
    async fn full_sync_and_task_crud_against_todoist_api_v1() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..8 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (method, path, body) = read_req(&mut s).await;
                let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                let resp = match (method.as_str(), path.as_str()) {
                    ("POST", "/sync") => json!({
                        "sync_token": "tok-sync-1",
                        "user": { "id": "u-1", "full_name": "Alex Rivera", "email": "alex@example.org" },
                        "projects": [
                            { "id": "p-inbox", "name": "Inbox", "inbox_project": true, "child_order": 0 },
                            { "id": "p-ops", "name": "Auction Ops", "workspace_id": "ws-1", "folder_id": "f-1", "shared": true, "child_order": 1 }
                        ],
                        "sections": [
                            { "id": "sec-1", "project_id": "p-ops", "name": "Cataloging", "section_order": 0 }
                        ],
                        "collaborators": [
                            { "id": "u-2", "full_name": "Priya Nair", "email": "priya@example.org" }
                        ],
                        "filters": [
                            { "id": "flt-1", "name": "Team Assignments", "query": "assigned to: others", "is_favorite": true }
                        ],
                        "items": [
                            {
                                "id": "t-1",
                                "project_id": "p-ops",
                                "section_id": "sec-1",
                                "content": "Review staging lot",
                                "description": "Check lighting",
                                "priority": 4,
                                "due": { "date": "2026-12-30", "string": "every Tue", "is_recurring": true },
                                "responsible_uid": "u-2",
                                "labels": ["ops"],
                                "checked": false
                            }
                        ],
                        "notes": [
                            { "id": "c-1", "item_id": "t-1", "posted_uid": "u-2", "content": "On it!", "posted_at": "2026-12-29T10:00:00Z" }
                        ]
                    }),
                    ("GET", "/workspaces") => {
                        json!({ "results": [{ "id": "ws-1", "name": "Company" }] })
                    }
                    ("GET", "/folders?workspace_id=ws-1&limit=200") => {
                        json!({ "results": [{ "id": "f-1", "workspace_id": "ws-1", "name": "Operations", "child_order": 0 }] })
                    }
                    ("GET", "/folders") => {
                        json!({ "results": [{ "id": "f-1", "workspace_id": "ws-1", "name": "Operations", "child_order": 0 }] })
                    }
                    ("POST", "/tasks") => {
                        assert_eq!(parsed["priority"], 4);
                        json!({ "id": "t-2", "project_id": "p-ops", "content": parsed["content"], "priority": 4 })
                    }
                    ("POST", "/tasks/quick") => {
                        json!({ "id": "t-3", "project_id": "p-inbox", "content": "Call vendor", "priority": 3 })
                    }
                    ("POST", "/tasks/t-2/move") => {
                        assert_eq!(parsed["project_id"], "p-ops");
                        json!({ "id": "t-2", "project_id": "p-ops", "content": "Ship v1.3", "priority": 4 })
                    }
                    ("POST", "/tasks/t-2/close") => json!({}),
                    ("POST", "/comments") => {
                        json!({ "id": "c-2", "task_id": "t-2", "content": parsed["content"] })
                    }
                    _ => json!({}),
                };
                write_resp(&mut s, "200 OK", &resp).await;
            }
        });

        let p = TodoistProvider::with_base_url(format!("http://{addr}"), "secret").unwrap();
        let snap = p.full_sync().await.unwrap();
        assert_eq!(snap.user.unwrap().name, "Alex Rivera");
        assert_eq!(snap.workspaces.len(), 1);
        assert_eq!(snap.folders[0].name, "Operations");
        assert_eq!(snap.projects.len(), 2);
        assert_eq!(snap.items[0].priority, 1);
        assert!(snap.items[0].is_recurring);
        assert_eq!(snap.items[0].comment_count, 1);
        assert_eq!(snap.filters[0].name, "Team Assignments");

        let created = p
            .create_task(&CreateTaskRequest {
                title: "Ship v1.3".into(),
                priority: Some(1),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(created.remote_id, "t-2");

        let qa = p.quick_add_task("Call vendor tomorrow p2").await.unwrap();
        assert_eq!(qa.title, "Call vendor");
        assert_eq!(qa.priority, 2);

        let moved = p
            .update_task(
                "t-2",
                &UpdateTaskRequest {
                    project_remote_id: Some("p-ops".into()),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(moved.project_remote_id.as_deref(), Some("p-ops"));

        p.set_task_completed("t-2", true).await.unwrap();
        let c = p.create_comment("t-2", "Done!").await.unwrap();
        assert_eq!(c.content_md, "Done!");
    }

    #[tokio::test]
    async fn full_sync_paginates_workspace_folders_when_sync_omits_them() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..4 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (method, path, _) = read_req(&mut s).await;
                let resp = match (method.as_str(), path.as_str()) {
                    ("POST", "/sync") => json!({
                        "sync_token": "tok-pag",
                        "user": { "id": 100, "full_name": "Alex Rivera" },
                        "projects": [
                            { "id": "p-1", "name": "Auction Ops", "workspace_id": "ws-9", "folder_id": "f-a" },
                            { "id": "p-2", "name": "Month End", "workspace_id": "ws-9", "folder_id": "f-b" }
                        ],
                        "sections": [],
                        "collaborators": [],
                        "filters": [],
                        "items": [],
                        "notes": []
                    }),
                    ("GET", "/workspaces") => {
                        json!({ "workspaces": [{ "id": "ws-9", "name": "Team Workspace" }] })
                    }
                    ("GET", "/folders?workspace_id=ws-9&limit=200") => {
                        json!({
                            "results": [{ "id": "f-a", "workspace_id": "ws-9", "name": "Operations", "child_order": 0 }],
                            "next_cursor": "cur-2"
                        })
                    }
                    ("GET", "/folders?workspace_id=ws-9&limit=200&cursor=cur-2") => {
                        json!({
                            "results": [{ "id": "f-b", "workspace_id": "ws-9", "name": "Finance", "child_order": 1 }],
                            "next_cursor": null
                        })
                    }
                    _ => panic!("Unexpected request: {method} {path}"),
                };
                write_resp(&mut s, "200 OK", &resp).await;
            }
        });

        let p = TodoistProvider::with_base_url(format!("http://{addr}"), "secret").unwrap();
        let snap = p.full_sync().await.unwrap();
        assert_eq!(snap.workspaces.len(), 1);
        assert_eq!(snap.workspaces[0].name, "Team Workspace");
        assert_eq!(snap.folders.len(), 2);
        assert_eq!(snap.folders[0].name, "Operations");
        assert_eq!(snap.folders[1].name, "Finance");
        assert_eq!(
            snap.folders[1].workspace_name.as_deref(),
            Some("Team Workspace")
        );
    }

    #[tokio::test]
    async fn full_sync_parses_numeric_ids_and_integer_flags_directly_from_sync() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..2 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (method, path, body) = read_req(&mut s).await;
                let resp = match (method.as_str(), path.as_str()) {
                    ("POST", "/sync") => {
                        let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
                        assert_eq!(parsed["resource_types"], json!(["all"]));
                        json!({
                            "sync_token": "tok-num",
                            "user": { "id": 42, "full_name": "Alex Rivera" },
                            "workspaces": [{ "id": 77, "name": "Operations Hub" }],
                            "folders": [
                                { "id": 88, "workspace_id": 77, "name": "Logistics", "default_order": 1 },
                                { "id": 89, "name": "Inferred Folder", "default_order": 2 }
                            ],
                            "projects": [
                                { "id": 99, "workspace_id": 77, "folder_id": 88, "name": "Shipping", "shared": 1, "is_favorite": 1 },
                                { "id": 100, "workspace_id": 77, "folder_id": 89, "name": "Inventory", "shared": 1 }
                            ],
                            "sections": [],
                            "collaborators": [],
                            "filters": [{ "id": 55, "name": "Urgent", "query": "p1", "is_favorite": 1 }],
                            "workspace_filters": [{ "id": 56, "name": "Team Queue", "query": "assigned to: others", "is_favorite": true }],
                            "items": [],
                            "notes": []
                        })
                    }
                    ("GET", "/workspaces") => json!({ "results": [] }),
                    _ => json!({}),
                };
                write_resp(&mut s, "200 OK", &resp).await;
            }
        });

        let p = TodoistProvider::with_base_url(format!("http://{addr}"), "secret").unwrap();
        let snap = p.full_sync().await.unwrap();
        assert_eq!(snap.workspaces[0].remote_id, "77");
        assert_eq!(snap.workspaces[0].name, "Operations Hub");
        assert_eq!(snap.folders.len(), 2);
        assert_eq!(snap.folders[0].remote_id, "88");
        assert_eq!(
            snap.folders[0].workspace_name.as_deref(),
            Some("Operations Hub")
        );
        assert_eq!(snap.folders[1].workspace_id.as_deref(), Some("77"));
        assert_eq!(
            snap.folders[1].workspace_name.as_deref(),
            Some("Operations Hub")
        );
        assert!(snap.projects[0].is_shared);
        assert!(snap.projects[0].is_favorite);
        assert_eq!(snap.filters.len(), 2);
        assert!(snap.filters[0].is_favorite);
        assert_eq!(snap.filters[1].name, "Team Queue");
    }
}
