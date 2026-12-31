use std::sync::RwLock;
use std::time::Duration;

use reqwest::header::{
    HeaderMap, AUTHORIZATION, CONTENT_TYPE, COOKIE, LOCATION, ORIGIN, REFERER, SET_COOKIE,
};
use reqwest::multipart::{Form, Part};
use reqwest::{redirect::Policy, Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use url::Url;

use crate::error::{OutNoteError, Result};
use crate::models::{
    ArchivedRemoteDoc, CommentReaction, OutlineCollaborator, OutlineComment, OutlineNotification,
    OutlineNotificationsPage, OutlineRevision, OutlineShare, OutlineTemplate,
};
use crate::providers::{
    DownloadedAttachment, RemoteCollection, RemoteNote, UploadedAttachment, WorkspaceProvider,
};

#[derive(Debug, Clone)]
pub enum OutlineAuth {
    ApiToken(String),
    SessionCookies(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlineAuthInfo {
    pub user_id: String,
    pub user_name: String,
    pub user_email: Option<String>,
    pub team_id: String,
    pub team_name: String,
    pub team_url: Option<String>,
}

/// Client for Outline Wiki's RPC API (`/api/*`).
///
/// Works seamlessly with:
/// - Standard Outline API tokens (`Authorization: Bearer <token>`)
/// - Browser SSO session cookies (`Cookie: ...`), including deployments behind
///   reverse-proxy auth gates (Google Cloud IAP, Cloudflare Access, Authentik, Okta, etc.)
///
/// Disables automatic redirects on RPC calls so any proxy login redirect (`301`/`302`/`303`/`307`)
/// surfaces immediately as `OutNoteError::AuthExpired`.
pub struct OutlineProvider {
    base_url: Url,
    auth: OutlineAuth,
    client: Client,
    csrf_override: RwLock<Option<(String, String)>>,
}

#[derive(Debug, Clone)]
pub struct OutlineUser {
    pub id: String,
    pub name: String,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub color: Option<String>,
}

#[derive(Debug, Clone)]
pub struct OutlineGroup {
    pub id: String,
    pub name: String,
    pub member_count: i64,
}

#[derive(Debug, Clone)]
pub struct OutlineStar {
    pub id: String,
    pub document_id: Option<String>,
    pub collection_id: Option<String>,
}

fn is_mutating_method(method: &str) -> bool {
    !matches!(
        method,
        "auth.info"
            | "collections.list"
            | "documents.list"
            | "documents.drafts"
            | "documents.info"
            | "documents.memberships"
            | "documents.group_memberships"
            | "documents.archived"
            | "documents.deleted"
            | "users.list"
            | "groups.list"
            | "stars.list"
            | "comments.list"
            | "notifications.list"
            | "templates.list"
            | "revisions.list"
            | "revisions.info"
            | "shares.info"
            | "shares.list"
    )
}

fn preferred_csrf_names(is_https: bool) -> [&'static str; 2] {
    if is_https {
        ["__Host-csrfToken", "csrfToken"]
    } else {
        ["csrfToken", "__Host-csrfToken"]
    }
}

fn extract_csrf_token(cookies: &str, is_https: bool) -> Option<(String, String)> {
    let mut found: Vec<(String, String)> = Vec::new();
    for pair in cookies.split(';') {
        let pair = pair.trim();
        let Some((k, v)) = pair.split_once('=') else {
            continue;
        };
        let name = k.trim();
        let val = v.trim();
        if !val.is_empty() && (name == "__Host-csrfToken" || name == "csrfToken") {
            found.push((name.to_string(), val.to_string()));
        }
    }
    for wanted in preferred_csrf_names(is_https) {
        if let Some(hit) = found.iter().find(|(k, _)| k == wanted) {
            return Some(hit.clone());
        }
    }
    None
}

fn merge_cookie_header(base: &str, name: &str, value: &str) -> String {
    let mut parts: Vec<String> = base
        .split(';')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .filter(|p| p.split_once('=').map(|(k, _)| k.trim()) != Some(name))
        .map(str::to_string)
        .collect();
    parts.push(format!("{name}={value}"));
    parts.join("; ")
}

fn extract_csrf_from_set_cookie(headers: &HeaderMap, is_https: bool) -> Option<(String, String)> {
    let mut found: Vec<(String, String)> = Vec::new();
    for val in headers.get_all(SET_COOKIE) {
        let Ok(raw) = val.to_str() else {
            continue;
        };
        let Some(first) = raw.split(';').next() else {
            continue;
        };
        let Some((k, v)) = first.trim().split_once('=') else {
            continue;
        };
        let name = k.trim();
        let token = v.trim();
        if !token.is_empty() && (name == "__Host-csrfToken" || name == "csrfToken") {
            found.push((name.to_string(), token.to_string()));
        }
    }
    for wanted in preferred_csrf_names(is_https) {
        if let Some(hit) = found.iter().find(|(k, _)| k == wanted) {
            return Some(hit.clone());
        }
    }
    None
}

impl OutlineProvider {
    pub fn new(base_url: &str, auth: OutlineAuth) -> Result<Self> {
        let trimmed = base_url.trim().trim_end_matches('/');
        let parsed = Url::parse(trimmed)?;
        if !matches!(parsed.scheme(), "https" | "http") {
            return Err(OutNoteError::InvalidConfig(
                "Outline server URL must start with https:// or http://".into(),
            ));
        }
        let client = Client::builder()
            .redirect(Policy::none())
            .timeout(Duration::from_secs(30))
            .user_agent("OutNote/1.7.8")
            .build()?;
        Ok(Self {
            base_url: parsed,
            auth,
            client,
            csrf_override: RwLock::new(None),
        })
    }

    pub fn with_api_token(base_url: &str, token: impl Into<String>) -> Result<Self> {
        Self::new(base_url, OutlineAuth::ApiToken(token.into()))
    }

    pub fn with_cookies(base_url: &str, cookies: impl Into<String>) -> Result<Self> {
        Self::new(base_url, OutlineAuth::SessionCookies(cookies.into()))
    }

    pub fn base_url(&self) -> &Url {
        &self.base_url
    }

    fn is_same_origin(&self, url: &Url) -> bool {
        url.scheme() == self.base_url.scheme()
            && url.host_str() == self.base_url.host_str()
            && url.port_or_known_default() == self.base_url.port_or_known_default()
    }

    fn is_https(&self) -> bool {
        self.base_url.scheme() == "https"
    }

    fn effective_cookie_and_csrf(&self, base_cookies: &str) -> (String, Option<String>) {
        let override_csrf = self.csrf_override.read().ok().and_then(|g| g.clone());
        if let Some((name, val)) = override_csrf {
            return (merge_cookie_header(base_cookies, &name, &val), Some(val));
        }
        let csrf = extract_csrf_token(base_cookies, self.is_https()).map(|(_, val)| val);
        (base_cookies.to_string(), csrf)
    }

    fn has_csrf_token(&self) -> bool {
        match &self.auth {
            OutlineAuth::ApiToken(_) => true,
            OutlineAuth::SessionCookies(cookies) => {
                self.effective_cookie_and_csrf(cookies).1.is_some()
            }
        }
    }

    fn apply_auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match &self.auth {
            OutlineAuth::ApiToken(token) => req.header(AUTHORIZATION, format!("Bearer {token}")),
            OutlineAuth::SessionCookies(cookies) => {
                let (cookie_header, csrf_token) = self.effective_cookie_and_csrf(cookies);
                let origin = self.base_url.origin().ascii_serialization();
                let referer = format!("{}/", self.base_url.as_str().trim_end_matches('/'));
                let mut builder = req
                    .header(COOKIE, cookie_header)
                    .header(ORIGIN, origin)
                    .header(REFERER, referer);
                if let Some(token) = csrf_token {
                    builder = builder.header("x-csrf-token", token);
                }
                builder
            }
        }
    }

    async fn refresh_csrf_token(&self) -> Result<bool> {
        if !matches!(self.auth, OutlineAuth::SessionCookies(_)) {
            return Ok(false);
        }
        let mut current = Url::parse(&format!(
            "{}/",
            self.base_url.as_str().trim_end_matches('/')
        ))?;
        let is_https = self.is_https();

        for _ in 0..3 {
            let resp = self
                .apply_auth(self.client.get(current.clone()))
                .send()
                .await?;
            let status = resp.status();
            if status == StatusCode::UNAUTHORIZED {
                return Err(OutNoteError::AuthExpired(
                    "Session expired while refreshing CSRF token".into(),
                ));
            }
            if let Some((name, val)) = extract_csrf_from_set_cookie(resp.headers(), is_https) {
                if let Ok(mut guard) = self.csrf_override.write() {
                    *guard = Some((name, val));
                }
                return Ok(true);
            }
            if status.is_redirection() {
                let Some(loc) = resp.headers().get(LOCATION).and_then(|v| v.to_str().ok()) else {
                    return Err(OutNoteError::AuthExpired(
                        "Redirected without Location while refreshing CSRF token".into(),
                    ));
                };
                let next = current.join(loc)?;
                if !self.is_same_origin(&next) {
                    return Err(OutNoteError::AuthExpired(format!(
                        "Redirected ({status}) to {next}"
                    )));
                }
                current = next;
                continue;
            }
            break;
        }
        Ok(false)
    }

    fn api_url(&self, method: &str) -> Result<Url> {
        let base_str = self.base_url.as_str().trim_end_matches('/');
        Ok(Url::parse(&format!("{base_str}/api/{method}"))?)
    }

    async fn rpc(&self, method: &str, body: Value) -> Result<Value> {
        let url = self.api_url(method)?;
        if matches!(self.auth, OutlineAuth::SessionCookies(_))
            && is_mutating_method(method)
            && !self.has_csrf_token()
        {
            let _ = self.refresh_csrf_token().await;
        }

        for attempt in 0..2 {
            let req = self.apply_auth(self.client.post(url.clone()).json(&body));
            let resp = req.send().await?;
            let status = resp.status();

            if status.is_redirection() {
                let loc = resp
                    .headers()
                    .get(LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("sign-in page");
                return Err(OutNoteError::AuthExpired(format!(
                    "Redirected ({status}) to {loc}"
                )));
            }
            if status == StatusCode::UNAUTHORIZED {
                return Err(OutNoteError::AuthExpired(format!(
                    "HTTP {status} from /api/{method}"
                )));
            }

            let content_type = resp
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_lowercase();
            let text = resp.text().await?;

            if content_type.contains("text/html") || text.trim_start().starts_with("<!DOCTYPE html")
            {
                return Err(OutNoteError::AuthExpired(
                    "Server returned an HTML sign-in page instead of JSON".into(),
                ));
            }

            if status == StatusCode::FORBIDDEN {
                let parsed = serde_json::from_str::<Value>(&text).ok();
                let err_code = parsed
                    .as_ref()
                    .and_then(|j| j.get("error"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_lowercase();
                let msg = parsed
                    .as_ref()
                    .and_then(|j| j.get("message").or_else(|| j.get("error")))
                    .and_then(|v| v.as_str())
                    .unwrap_or(&text)
                    .to_string();
                let msg_lower = msg.to_lowercase();

                if err_code == "csrf_error" || msg_lower.contains("csrf") {
                    if attempt == 0 && matches!(self.auth, OutlineAuth::SessionCookies(_)) {
                        let _ = self.refresh_csrf_token().await?;
                        continue;
                    }
                    return Err(OutNoteError::AuthExpired(
                        "CSRF verification failed — please sign in again".into(),
                    ));
                }
                if matches!(
                    err_code.as_str(),
                    "authentication_required"
                        | "token_expired"
                        | "invalid_token"
                        | "authentication_error"
                ) {
                    return Err(OutNoteError::AuthExpired(format!(
                        "HTTP {status} from /api/{method}: {msg}"
                    )));
                }
                return Err(OutNoteError::Provider(format!(
                    "Outline API /api/{method} forbidden ({status}): {}",
                    msg.chars().take(300).collect::<String>()
                )));
            }

            if !status.is_success() {
                return Err(OutNoteError::Provider(format!(
                    "Outline API /api/{method} failed with HTTP {status}: {}",
                    text.chars().take(300).collect::<String>()
                )));
            }

            let json: Value = serde_json::from_str(&text)?;
            if json.get("ok") == Some(&Value::Bool(false)) {
                let msg = json
                    .get("message")
                    .or_else(|| json.get("error"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("Unknown Outline error");
                return Err(OutNoteError::Provider(msg.to_string()));
            }
            return Ok(json);
        }

        Err(OutNoteError::AuthExpired(
            "CSRF verification failed — please sign in again".into(),
        ))
    }

    pub async fn auth_info(&self) -> Result<OutlineAuthInfo> {
        let val = self.rpc("auth.info", json!({})).await?;
        let data = val
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in auth.info".into()))?;
        let user = data.get("user").cloned().unwrap_or(Value::Null);
        let team = data.get("team").cloned().unwrap_or(Value::Null);
        Ok(OutlineAuthInfo {
            user_id: user
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            user_name: user
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("User")
                .to_string(),
            user_email: user
                .get("email")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            team_id: team
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            team_name: team
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("Outline")
                .to_string(),
            team_url: team
                .get("url")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
        })
    }

    /// Download an Outline attachment URL, forwarding auth credentials ONLY on same-origin hops.
    /// This prevents leaking Outline cookies or API tokens to presigned S3/GCS URLs.
    pub async fn list_users(&self) -> Result<Vec<OutlineUser>> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 100usize;
        loop {
            let resp = self
                .rpc("users.list", json!({ "offset": offset, "limit": limit }))
                .await?;
            let items = resp
                .get("data")
                .and_then(|d| d.as_array())
                .cloned()
                .unwrap_or_default();
            let count = items.len();
            for item in &items {
                if item
                    .get("isSuspended")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
                {
                    continue;
                }
                let (Some(id), Some(name)) = (
                    item.get("id").and_then(|v| v.as_str()),
                    item.get("name").and_then(|v| v.as_str()),
                ) else {
                    continue;
                };
                all.push(OutlineUser {
                    id: id.to_string(),
                    name: name.to_string(),
                    email: item
                        .get("email")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    avatar_url: item
                        .get("avatarUrl")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    color: item
                        .get("color")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                });
            }
            let total = resp
                .get("pagination")
                .and_then(|p| p.get("total"))
                .and_then(|t| t.as_u64())
                .map(|t| t as usize);
            offset += count;
            if count < limit || total.map(|t| offset >= t).unwrap_or(false) {
                break;
            }
        }
        Ok(all)
    }

    pub async fn list_groups(&self) -> Result<Vec<OutlineGroup>> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 100usize;
        loop {
            let resp = self
                .rpc("groups.list", json!({ "offset": offset, "limit": limit }))
                .await?;
            let items = resp
                .get("data")
                .and_then(|d| {
                    d.get("groups")
                        .and_then(|g| g.as_array())
                        .or_else(|| d.as_array())
                })
                .cloned()
                .unwrap_or_default();
            let count = items.len();
            for item in &items {
                if item
                    .get("disableMentions")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
                {
                    continue;
                }
                let (Some(id), Some(name)) = (
                    item.get("id").and_then(|v| v.as_str()),
                    item.get("name").and_then(|v| v.as_str()),
                ) else {
                    continue;
                };
                all.push(OutlineGroup {
                    id: id.to_string(),
                    name: name.to_string(),
                    member_count: item
                        .get("memberCount")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0),
                });
            }
            let total = resp
                .get("pagination")
                .and_then(|p| p.get("total"))
                .and_then(|t| t.as_u64())
                .map(|t| t as usize);
            offset += count;
            if count < limit || total.map(|t| offset >= t).unwrap_or(false) {
                break;
            }
        }
        Ok(all)
    }

    pub async fn list_stars(&self) -> Result<Vec<OutlineStar>> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 100usize;
        loop {
            let resp = self
                .rpc("stars.list", json!({ "offset": offset, "limit": limit }))
                .await?;
            let items = resp
                .get("data")
                .and_then(|d| {
                    d.get("stars")
                        .and_then(|s| s.as_array())
                        .or_else(|| d.as_array())
                })
                .cloned()
                .unwrap_or_default();
            let count = items.len();
            for item in &items {
                let Some(id) = item.get("id").and_then(|v| v.as_str()) else {
                    continue;
                };
                all.push(OutlineStar {
                    id: id.to_string(),
                    document_id: item
                        .get("documentId")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                    collection_id: item
                        .get("collectionId")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                });
            }
            let total = resp
                .get("pagination")
                .and_then(|p| p.get("total"))
                .and_then(|t| t.as_u64())
                .map(|t| t as usize);
            offset += count;
            if count < limit || total.map(|t| offset >= t).unwrap_or(false) {
                break;
            }
        }
        Ok(all)
    }

    pub async fn create_star(&self, document_id: &str) -> Result<OutlineStar> {
        let resp = self
            .rpc("stars.create", json!({ "documentId": document_id }))
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in stars.create".into()))?;
        let id = data
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| OutNoteError::Provider("Missing id in stars.create".into()))?;
        Ok(OutlineStar {
            id: id.to_string(),
            document_id: data
                .get("documentId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
            collection_id: data
                .get("collectionId")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string()),
        })
    }

    pub async fn delete_star(&self, star_id: &str) -> Result<()> {
        self.rpc("stars.delete", json!({ "id": star_id })).await?;
        Ok(())
    }

    pub async fn update_note_icon(
        &self,
        remote_id: &str,
        icon: Option<&str>,
    ) -> Result<RemoteNote> {
        let icon_val = match icon.map(str::trim).filter(|s| !s.is_empty()) {
            Some(s) => Value::String(s.to_string()),
            None => Value::Null,
        };
        let resp = self
            .rpc(
                "documents.update",
                json!({
                    "id": remote_id,
                    "icon": icon_val,
                }),
            )
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.update".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    pub async fn publish_note(
        &self,
        remote_id: &str,
        collection_remote_id: Option<&str>,
        title: &str,
        content_md: &str,
    ) -> Result<RemoteNote> {
        let mut payload = json!({
            "id": remote_id,
            "title": title,
            "text": content_md,
            "publish": true,
        });
        if let Some(cid) = collection_remote_id {
            payload["collectionId"] = json!(cid);
        }
        let resp = self.rpc("documents.update", payload).await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.update".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    pub async fn unpublish_note(&self, remote_id: &str) -> Result<RemoteNote> {
        let resp = self
            .rpc("documents.unpublish", json!({ "id": remote_id }))
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.unpublish".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    pub async fn list_backlink_document_ids(&self, remote_id: &str) -> Result<Vec<String>> {
        let resp = self
            .rpc(
                "documents.list",
                json!({ "backlinkDocumentId": remote_id, "limit": 100 }),
            )
            .await?;
        let ids = resp
            .get("data")
            .and_then(|d| d.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.get("id").and_then(|v| v.as_str()).map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        Ok(ids)
    }

    // ── Comments & Reactions ────────────────────────────────────────────────

    pub async fn list_comments(&self, document_id: &str) -> Result<Vec<OutlineComment>> {
        let resp = self
            .rpc(
                "comments.list",
                json!({ "documentId": document_id, "includeAnchorText": true, "limit": 100 }),
            )
            .await?;
        let items = resp
            .get("data")
            .and_then(|d| d.as_array())
            .cloned()
            .unwrap_or_default();
        Ok(items.iter().filter_map(parse_comment).collect())
    }

    pub async fn create_comment(
        &self,
        document_id: &str,
        text: &str,
        parent_comment_id: Option<&str>,
    ) -> Result<OutlineComment> {
        let trimmed = text.trim();
        let mut payload = json!({
            "documentId": document_id,
            "text": trimmed,
        });
        if let Some(pid) = parent_comment_id.filter(|s| !s.is_empty()) {
            payload["parentCommentId"] = json!(pid);
        }
        let resp = match self.rpc("comments.create", payload).await {
            Ok(val) => val,
            Err(OutNoteError::Provider(msg)) if msg.contains("400") => {
                // Fallback for older Outline versions requiring ProseMirror JSON `data`
                let mut pm_payload = json!({
                    "documentId": document_id,
                    "data": {
                        "type": "doc",
                        "content": trimmed.split('\n').map(|line| {
                            json!({
                                "type": "paragraph",
                                "content": if line.is_empty() { json!([]) } else { json!([{ "type": "text", "text": line }]) }
                            })
                        }).collect::<Vec<_>>()
                    }
                });
                if let Some(pid) = parent_comment_id.filter(|s| !s.is_empty()) {
                    pm_payload["parentCommentId"] = json!(pid);
                }
                self.rpc("comments.create", pm_payload).await?
            }
            Err(e) => return Err(e),
        };
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in comments.create".into()))?;
        parse_comment(data).ok_or_else(|| OutNoteError::Provider("Invalid comment payload".into()))
    }

    pub async fn resolve_comment(
        &self,
        comment_id: &str,
        resolved: bool,
    ) -> Result<OutlineComment> {
        let method = if resolved {
            "comments.resolve"
        } else {
            "comments.unresolve"
        };
        let resp = self.rpc(method, json!({ "id": comment_id })).await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider(format!("Missing data in {method}")))?;
        parse_comment(data).ok_or_else(|| OutNoteError::Provider("Invalid comment payload".into()))
    }

    pub async fn delete_comment(&self, comment_id: &str) -> Result<()> {
        self.rpc("comments.delete", json!({ "id": comment_id }))
            .await?;
        Ok(())
    }

    pub async fn toggle_comment_reaction(
        &self,
        comment_id: &str,
        emoji: &str,
        add: bool,
    ) -> Result<()> {
        let method = if add {
            "comments.add_reaction"
        } else {
            "comments.remove_reaction"
        };
        self.rpc(method, json!({ "id": comment_id, "emoji": emoji }))
            .await?;
        Ok(())
    }

    // ── Notifications ───────────────────────────────────────────────────────

    pub async fn list_notifications(&self) -> Result<OutlineNotificationsPage> {
        let resp = self
            .rpc(
                "notifications.list",
                json!({ "archived": false, "limit": 40 }),
            )
            .await?;
        let data = resp.get("data").cloned().unwrap_or(Value::Null);
        let raw_list = data
            .get("notifications")
            .and_then(|v| v.as_array())
            .or_else(|| data.as_array())
            .cloned()
            .unwrap_or_default();
        let notifications: Vec<OutlineNotification> =
            raw_list.iter().filter_map(parse_notification).collect();
        let unseen = data
            .get("unseen")
            .and_then(|v| v.as_u64())
            .map(|u| u as usize)
            .unwrap_or_else(|| {
                notifications
                    .iter()
                    .filter(|n| n.viewed_at.is_none())
                    .count()
            });
        Ok(OutlineNotificationsPage {
            notifications,
            unseen,
        })
    }

    pub async fn mark_notification_viewed(&self, notification_id: &str) -> Result<()> {
        self.rpc(
            "notifications.update",
            json!({
                "id": notification_id,
                "viewedAt": chrono::Utc::now().to_rfc3339(),
            }),
        )
        .await?;
        Ok(())
    }

    pub async fn mark_all_notifications_viewed(&self) -> Result<()> {
        self.rpc(
            "notifications.update_all",
            json!({ "viewedAt": chrono::Utc::now().to_rfc3339() }),
        )
        .await?;
        Ok(())
    }

    // ── Templates ───────────────────────────────────────────────────────────

    pub async fn list_templates(&self) -> Result<Vec<OutlineTemplate>> {
        let resp = match self.rpc("templates.list", json!({ "limit": 100 })).await {
            Ok(v) => v,
            Err(_) => {
                self.rpc("documents.list", json!({ "template": true, "limit": 100 }))
                    .await?
            }
        };
        let items = resp
            .get("data")
            .and_then(|d| d.as_array())
            .cloned()
            .unwrap_or_default();
        Ok(items.iter().filter_map(parse_template).collect())
    }

    pub async fn create_note_from_template(
        &self,
        template_id: &str,
        collection_remote_id: Option<&str>,
        title: Option<&str>,
    ) -> Result<RemoteNote> {
        let mut payload = json!({
            "templateId": template_id,
            "publish": true,
        });
        if let Some(cid) = collection_remote_id.filter(|s| !s.is_empty()) {
            payload["collectionId"] = json!(cid);
        }
        if let Some(t) = title.filter(|s| !s.trim().is_empty()) {
            payload["title"] = json!(t.trim());
        }
        let resp = self.rpc("documents.create", payload).await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.create".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    pub async fn templatize_note(&self, document_id: &str) -> Result<OutlineTemplate> {
        let resp = self
            .rpc("documents.templatize", json!({ "id": document_id }))
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.templatize".into()))?;
        parse_template(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid template payload".into()))
    }

    // ── Revisions ───────────────────────────────────────────────────────────

    pub async fn list_revisions(&self, document_id: &str) -> Result<Vec<OutlineRevision>> {
        let resp = self
            .rpc(
                "revisions.list",
                json!({ "documentId": document_id, "limit": 40 }),
            )
            .await?;
        let items = resp
            .get("data")
            .and_then(|d| d.as_array())
            .cloned()
            .unwrap_or_default();
        Ok(items.iter().filter_map(parse_revision).collect())
    }

    pub async fn get_revision(&self, revision_id: &str) -> Result<OutlineRevision> {
        let resp = self
            .rpc("revisions.info", json!({ "id": revision_id }))
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in revisions.info".into()))?;
        parse_revision(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid revision payload".into()))
    }

    // ── Shares & Collaborators ──────────────────────────────────────────────

    pub async fn get_document_share(&self, document_id: &str) -> Result<Option<OutlineShare>> {
        if let Ok(resp) = self
            .rpc("shares.info", json!({ "documentId": document_id }))
            .await
        {
            if let Some(share) = resp.get("data").and_then(parse_share) {
                return Ok(Some(share));
            }
        }
        let resp = self.rpc("shares.list", json!({ "limit": 100 })).await?;
        let found = resp
            .get("data")
            .and_then(|d| d.as_array())
            .and_then(|arr| {
                arr.iter().find(|item| {
                    item.get("documentId").and_then(|v| v.as_str()) == Some(document_id)
                })
            })
            .and_then(parse_share);
        Ok(found)
    }

    pub async fn upsert_document_share(
        &self,
        document_id: &str,
        published: bool,
        include_child_documents: bool,
    ) -> Result<OutlineShare> {
        let existing = self.get_document_share(document_id).await.ok().flatten();
        let share_id = if let Some(s) = existing {
            s.id
        } else {
            let created = self
                .rpc("shares.create", json!({ "documentId": document_id }))
                .await?;
            created
                .get("data")
                .and_then(|d| d.get("id"))
                .and_then(|v| v.as_str())
                .ok_or_else(|| OutNoteError::Provider("Missing share id in shares.create".into()))?
                .to_string()
        };
        let updated = self
            .rpc(
                "shares.update",
                json!({
                    "id": share_id,
                    "published": published,
                    "includeChildDocuments": include_child_documents,
                }),
            )
            .await?;
        let data = updated
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in shares.update".into()))?;
        parse_share(data).ok_or_else(|| OutNoteError::Provider("Invalid share payload".into()))
    }

    pub async fn revoke_share(&self, share_id: &str) -> Result<()> {
        self.rpc("shares.revoke", json!({ "id": share_id })).await?;
        Ok(())
    }

    pub async fn list_document_collaborators(
        &self,
        document_id: &str,
    ) -> Result<Vec<OutlineCollaborator>> {
        let mut out = Vec::new();
        if let Ok(resp) = self
            .rpc(
                "documents.memberships",
                json!({ "id": document_id, "limit": 100 }),
            )
            .await
        {
            let data = resp.get("data").cloned().unwrap_or(Value::Null);
            let users_map: std::collections::HashMap<String, &Value> = data
                .get("users")
                .and_then(|u| u.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|u| {
                            u.get("id")
                                .and_then(|v| v.as_str())
                                .map(|id| (id.to_string(), u))
                        })
                        .collect()
                })
                .unwrap_or_default();
            let memberships = data
                .get("memberships")
                .and_then(|m| m.as_array())
                .or_else(|| data.as_array())
                .cloned()
                .unwrap_or_default();
            for m in memberships {
                let Some(mid) = m.get("id").and_then(|v| v.as_str()) else {
                    continue;
                };
                let user_obj = m.get("user").or_else(|| {
                    m.get("userId")
                        .and_then(|v| v.as_str())
                        .and_then(|id| users_map.get(id).copied())
                });
                let Some(uid) = m
                    .get("userId")
                    .and_then(|v| v.as_str())
                    .or_else(|| user_obj.and_then(|u| u.get("id").and_then(|v| v.as_str())))
                else {
                    continue;
                };
                let name = user_obj
                    .and_then(|u| u.get("name").and_then(|v| v.as_str()))
                    .unwrap_or("User")
                    .to_string();
                out.push(OutlineCollaborator {
                    membership_id: mid.to_string(),
                    target_id: uid.to_string(),
                    kind: "user".to_string(),
                    name,
                    email: user_obj
                        .and_then(|u| u.get("email").and_then(|v| v.as_str()))
                        .map(str::to_string),
                    color: user_obj
                        .and_then(|u| u.get("color").and_then(|v| v.as_str()))
                        .map(str::to_string),
                    permission: m
                        .get("permission")
                        .and_then(|v| v.as_str())
                        .unwrap_or("read")
                        .to_string(),
                });
            }
        }
        if let Ok(resp) = self
            .rpc(
                "documents.group_memberships",
                json!({ "id": document_id, "limit": 100 }),
            )
            .await
        {
            let data = resp.get("data").cloned().unwrap_or(Value::Null);
            let groups_map: std::collections::HashMap<String, &Value> = data
                .get("groups")
                .and_then(|g| g.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|g| {
                            g.get("id")
                                .and_then(|v| v.as_str())
                                .map(|id| (id.to_string(), g))
                        })
                        .collect()
                })
                .unwrap_or_default();
            let memberships = data
                .get("groupMemberships")
                .and_then(|m| m.as_array())
                .or_else(|| data.as_array())
                .cloned()
                .unwrap_or_default();
            for m in memberships {
                let Some(mid) = m.get("id").and_then(|v| v.as_str()) else {
                    continue;
                };
                let grp_obj = m.get("group").or_else(|| {
                    m.get("groupId")
                        .and_then(|v| v.as_str())
                        .and_then(|id| groups_map.get(id).copied())
                });
                let Some(gid) = m
                    .get("groupId")
                    .and_then(|v| v.as_str())
                    .or_else(|| grp_obj.and_then(|g| g.get("id").and_then(|v| v.as_str())))
                else {
                    continue;
                };
                let name = grp_obj
                    .and_then(|g| g.get("name").and_then(|v| v.as_str()))
                    .unwrap_or("Group")
                    .to_string();
                out.push(OutlineCollaborator {
                    membership_id: mid.to_string(),
                    target_id: gid.to_string(),
                    kind: "group".to_string(),
                    name,
                    email: None,
                    color: None,
                    permission: m
                        .get("permission")
                        .and_then(|v| v.as_str())
                        .unwrap_or("read")
                        .to_string(),
                });
            }
        }
        Ok(out)
    }

    pub async fn add_document_collaborator(
        &self,
        document_id: &str,
        kind: &str,
        target_id: &str,
        permission: &str,
    ) -> Result<()> {
        if kind == "group" {
            self.rpc(
                "documents.add_group",
                json!({ "id": document_id, "groupId": target_id, "permission": permission }),
            )
            .await?;
        } else {
            self.rpc(
                "documents.add_user",
                json!({ "id": document_id, "userId": target_id, "permission": permission }),
            )
            .await?;
        }
        Ok(())
    }

    pub async fn remove_document_collaborator(
        &self,
        document_id: &str,
        kind: &str,
        target_id: &str,
    ) -> Result<()> {
        if kind == "group" {
            self.rpc(
                "documents.remove_group",
                json!({ "id": document_id, "groupId": target_id }),
            )
            .await?;
        } else {
            self.rpc(
                "documents.remove_user",
                json!({ "id": document_id, "userId": target_id }),
            )
            .await?;
        }
        Ok(())
    }

    // ── Archive & Trash ─────────────────────────────────────────────────────

    pub async fn archive_note(&self, document_id: &str) -> Result<()> {
        self.rpc("documents.archive", json!({ "id": document_id }))
            .await?;
        Ok(())
    }

    pub async fn list_archived_notes(&self) -> Result<Vec<ArchivedRemoteDoc>> {
        let resp = self
            .rpc("documents.archived", json!({ "offset": 0, "limit": 100 }))
            .await?;
        let items = resp
            .get("data")
            .and_then(|d| d.as_array())
            .cloned()
            .unwrap_or_default();
        Ok(items.iter().filter_map(parse_archived_doc).collect())
    }

    pub async fn list_deleted_notes(&self) -> Result<Vec<ArchivedRemoteDoc>> {
        let resp = self
            .rpc("documents.deleted", json!({ "offset": 0, "limit": 100 }))
            .await?;
        let items = resp
            .get("data")
            .and_then(|d| d.as_array())
            .cloned()
            .unwrap_or_default();
        Ok(items.iter().filter_map(parse_archived_doc).collect())
    }

    pub async fn restore_note(&self, document_id: &str) -> Result<RemoteNote> {
        let resp = self
            .rpc("documents.restore", json!({ "id": document_id }))
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.restore".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    pub async fn download_attachment(&self, url_or_path: &str) -> Result<DownloadedAttachment> {
        let mut current =
            if url_or_path.starts_with("http://") || url_or_path.starts_with("https://") {
                Url::parse(url_or_path)?
            } else {
                self.base_url.join(url_or_path)?
            };

        for _ in 0..6 {
            let mut req = self.client.get(current.clone());
            if self.is_same_origin(&current) {
                req = self.apply_auth(req);
            }
            let resp = req.send().await?;
            let status = resp.status();

            if status.is_redirection() {
                let loc = resp
                    .headers()
                    .get(LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .ok_or_else(|| {
                        OutNoteError::Network("Redirect missing Location header".into())
                    })?;
                current = current.join(loc)?;
                continue;
            }
            if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
                return Err(OutNoteError::AuthExpired(format!(
                    "Attachment fetch returned HTTP {status}"
                )));
            }
            if !status.is_success() {
                return Err(OutNoteError::Network(format!(
                    "Attachment download failed with HTTP {status}"
                )));
            }
            let content_type = resp
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("application/octet-stream")
                .split(';')
                .next()
                .unwrap_or("application/octet-stream")
                .trim()
                .to_string();
            let bytes = resp.bytes().await?.to_vec();
            return Ok(DownloadedAttachment {
                bytes,
                content_type,
            });
        }

        Err(OutNoteError::Network(
            "Too many redirects fetching attachment".into(),
        ))
    }
}

fn parse_collection(v: &Value, sort_order: i64) -> Option<RemoteCollection> {
    let id = v.get("id")?.as_str()?.to_string();
    let name = v.get("name")?.as_str()?.to_string();
    Some(RemoteCollection {
        remote_id: id,
        name,
        description: v
            .get("description")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
        icon: v
            .get("icon")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
        color: v
            .get("color")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
        sort_order,
    })
}

fn parse_document(v: &Value) -> Option<RemoteNote> {
    let id = v.get("id")?.as_str()?.to_string();
    let title = v
        .get("title")
        .and_then(|x| x.as_str())
        .unwrap_or("Untitled")
        .to_string();
    let text = v
        .get("text")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let is_draft = v
        .get("publishedAt")
        .map(|x| x.is_null())
        .unwrap_or_else(|| !v.get("publish").and_then(|x| x.as_bool()).unwrap_or(true));
    let revision = v.get("revision").and_then(|x| x.as_i64()).unwrap_or(0);

    Some(RemoteNote {
        remote_id: id,
        remote_url_id: v
            .get("urlId")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
        collection_remote_id: v
            .get("collectionId")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
        parent_remote_id: v
            .get("parentDocumentId")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
        title,
        icon: v
            .get("icon")
            .and_then(|x| x.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        content_md: text,
        is_draft,
        revision,
        created_at: v
            .get("createdAt")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
        updated_at: v
            .get("updatedAt")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string()),
    })
}

impl WorkspaceProvider for OutlineProvider {
    async fn list_collections(&self) -> Result<Vec<RemoteCollection>> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 100usize;

        loop {
            let resp = self
                .rpc(
                    "collections.list",
                    json!({ "offset": offset, "limit": limit }),
                )
                .await?;
            let items = resp
                .get("data")
                .and_then(|d| d.as_array())
                .cloned()
                .unwrap_or_default();
            let count = items.len();
            for item in &items {
                if let Some(col) = parse_collection(item, all.len() as i64) {
                    all.push(col);
                }
            }
            let total = resp
                .get("pagination")
                .and_then(|p| p.get("total"))
                .and_then(|t| t.as_u64())
                .map(|t| t as usize);
            offset += count;
            if count < limit || total.map(|t| offset >= t).unwrap_or(false) {
                break;
            }
        }
        Ok(all)
    }

    async fn create_collection(&self, name: &str) -> Result<RemoteCollection> {
        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err(OutNoteError::InvalidConfig(
                "Collection name cannot be empty".into(),
            ));
        }
        let resp = self
            .rpc("collections.create", json!({ "name": trimmed }))
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in collections.create".into()))?;
        parse_collection(data, 999)
            .ok_or_else(|| OutNoteError::Provider("Invalid collection payload".into()))
    }

    async fn list_notes(&self) -> Result<Vec<RemoteNote>> {
        let mut all = Vec::new();
        let mut offset = 0usize;
        let limit = 100usize;

        loop {
            let resp = self
                .rpc(
                    "documents.list",
                    json!({ "offset": offset, "limit": limit }),
                )
                .await?;
            let items = resp
                .get("data")
                .and_then(|d| d.as_array())
                .cloned()
                .unwrap_or_default();
            let count = items.len();
            for item in &items {
                if let Some(doc) = parse_document(item) {
                    all.push(doc);
                }
            }
            let total = resp
                .get("pagination")
                .and_then(|p| p.get("total"))
                .and_then(|t| t.as_u64())
                .map(|t| t as usize);
            offset += count;
            if count < limit || total.map(|t| offset >= t).unwrap_or(false) {
                break;
            }
        }

        // Best-effort fetch of user drafts (not all Outline versions/tokens permit it).
        if let Ok(resp) = self
            .rpc("documents.drafts", json!({ "offset": 0, "limit": 100 }))
            .await
        {
            if let Some(items) = resp.get("data").and_then(|d| d.as_array()) {
                for item in items {
                    if let Some(mut doc) = parse_document(item) {
                        doc.is_draft = true;
                        if !all.iter().any(|n| n.remote_id == doc.remote_id) {
                            all.push(doc);
                        }
                    }
                }
            }
        }

        Ok(all)
    }

    async fn get_note(&self, remote_id: &str) -> Result<RemoteNote> {
        let resp = self
            .rpc("documents.info", json!({ "id": remote_id }))
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.info".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    fn supports_remote_icons(&self) -> bool {
        true
    }

    fn supports_remote_hierarchy(&self) -> bool {
        true
    }

    async fn create_note(
        &self,
        collection_remote_id: Option<&str>,
        parent_remote_id: Option<&str>,
        title: &str,
        content_md: &str,
        is_draft: bool,
    ) -> Result<RemoteNote> {
        self.create_note_with_icon(
            collection_remote_id,
            parent_remote_id,
            title,
            content_md,
            is_draft,
            None,
        )
        .await
    }

    async fn create_note_with_icon(
        &self,
        collection_remote_id: Option<&str>,
        parent_remote_id: Option<&str>,
        title: &str,
        content_md: &str,
        is_draft: bool,
        icon: Option<&str>,
    ) -> Result<RemoteNote> {
        let mut payload = json!({
            "title": title,
            "text": content_md,
            "publish": !is_draft,
        });
        if let Some(cid) = collection_remote_id {
            payload["collectionId"] = json!(cid);
        }
        if let Some(pid) = parent_remote_id {
            payload["parentDocumentId"] = json!(pid);
        }
        if let Some(ic) = icon.map(str::trim).filter(|s| !s.is_empty()) {
            payload["icon"] = json!(ic);
        }
        let resp = self.rpc("documents.create", payload).await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.create".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    async fn update_note(
        &self,
        remote_id: &str,
        title: &str,
        content_md: &str,
    ) -> Result<RemoteNote> {
        let resp = self
            .rpc(
                "documents.update",
                json!({
                    "id": remote_id,
                    "title": title,
                    "text": content_md,
                }),
            )
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.update".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    async fn update_note_with_icon(
        &self,
        remote_id: &str,
        title: &str,
        content_md: &str,
        icon: Option<&str>,
    ) -> Result<RemoteNote> {
        let icon_val = match icon.map(str::trim).filter(|s| !s.is_empty()) {
            Some(s) => Value::String(s.to_string()),
            None => Value::Null,
        };
        let resp = self
            .rpc(
                "documents.update",
                json!({
                    "id": remote_id,
                    "title": title,
                    "text": content_md,
                    "icon": icon_val,
                }),
            )
            .await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in documents.update".into()))?;
        parse_document(data)
            .ok_or_else(|| OutNoteError::Provider("Invalid document payload".into()))
    }

    async fn move_note(
        &self,
        remote_id: &str,
        collection_remote_id: &str,
        parent_remote_id: Option<&str>,
    ) -> Result<RemoteNote> {
        let mut payload = json!({
            "id": remote_id,
            "collectionId": collection_remote_id,
        });
        if let Some(pid) = parent_remote_id {
            payload["parentDocumentId"] = json!(pid);
        } else {
            payload["parentDocumentId"] = Value::Null;
        }
        let resp = self.rpc("documents.move", payload).await?;
        if let Some(doc) = resp
            .get("data")
            .and_then(|d| d.get("documents"))
            .and_then(|a| a.as_array())
            .and_then(|arr| {
                arr.iter()
                    .find(|v| v.get("id").and_then(|x| x.as_str()) == Some(remote_id))
            })
            .and_then(parse_document)
        {
            return Ok(doc);
        }
        self.get_note(remote_id).await
    }

    async fn delete_note(&self, remote_id: &str) -> Result<()> {
        self.rpc("documents.delete", json!({ "id": remote_id }))
            .await?;
        Ok(())
    }

    async fn upload_attachment(
        &self,
        note_remote_id: Option<&str>,
        filename: &str,
        content_type: &str,
        bytes: Vec<u8>,
    ) -> Result<UploadedAttachment> {
        let mut payload = json!({
            "name": filename,
            "contentType": content_type,
            "size": bytes.len(),
        });
        if let Some(doc_id) = note_remote_id {
            payload["documentId"] = json!(doc_id);
        }
        let resp = self.rpc("attachments.create", payload).await?;
        let data = resp
            .get("data")
            .ok_or_else(|| OutNoteError::Provider("Missing data in attachments.create".into()))?;
        let upload_url_raw = data
            .get("uploadUrl")
            .and_then(|v| v.as_str())
            .ok_or_else(|| OutNoteError::Provider("Missing uploadUrl".into()))?;
        let upload_url =
            if upload_url_raw.starts_with("http://") || upload_url_raw.starts_with("https://") {
                Url::parse(upload_url_raw)?
            } else {
                self.base_url.join(upload_url_raw)?
            };

        let mut form = Form::new();
        if let Some(fields) = data.get("form").and_then(|v| v.as_object()) {
            for (k, v) in fields {
                if let Some(s) = v.as_str() {
                    form = form.text(k.clone(), s.to_string());
                }
            }
        }
        let file_part = Part::bytes(bytes)
            .file_name(filename.to_string())
            .mime_str(content_type)
            .map_err(|e| OutNoteError::Provider(format!("Invalid MIME type: {e}")))?;
        form = form.part("file", file_part);

        let mut req = self.client.post(upload_url.clone()).multipart(form);
        // Never leak Outline cookies or API tokens to cross-origin presigned S3/GCS storage URLs.
        if self.is_same_origin(&upload_url) {
            req = self.apply_auth(req);
        }
        let upload_resp = req.send().await?;
        if !upload_resp.status().is_success() {
            return Err(OutNoteError::Provider(format!(
                "Attachment upload failed with HTTP {}",
                upload_resp.status()
            )));
        }

        let attachment_url = data
            .get("attachment")
            .and_then(|a| a.get("url"))
            .and_then(|u| u.as_str())
            .ok_or_else(|| OutNoteError::Provider("Missing attachment.url in response".into()))?
            .to_string();

        Ok(UploadedAttachment {
            url: attachment_url,
            name: filename.to_string(),
            content_type: content_type.to_string(),
        })
    }
}

pub fn prosemirror_to_text(node: &Value) -> String {
    let mut out = String::new();
    render_pm_node(node, &mut out);
    out.trim().to_string()
}

fn render_pm_node(node: &Value, out: &mut String) {
    let ty = node.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match ty {
        "text" => {
            if let Some(t) = node.get("text").and_then(|v| v.as_str()) {
                out.push_str(t);
            }
        }
        "mention" => {
            let label = node
                .get("attrs")
                .and_then(|a| a.get("label"))
                .and_then(|v| v.as_str())
                .unwrap_or("someone");
            out.push('@');
            out.push_str(label);
        }
        "hard_break" => out.push('\n'),
        "paragraph" | "heading" => {
            if !out.is_empty()
                && !out.ends_with('\n')
                && !out.ends_with("- ")
                && !out.ends_with("- [ ] ")
            {
                out.push('\n');
            }
            if let Some(children) = node.get("content").and_then(|c| c.as_array()) {
                for ch in children {
                    render_pm_node(ch, out);
                }
            }
        }
        "bullet_list" | "ordered_list" | "checkbox_list" => {
            if let Some(children) = node.get("content").and_then(|c| c.as_array()) {
                for ch in children {
                    if !out.is_empty() && !out.ends_with('\n') {
                        out.push('\n');
                    }
                    out.push_str(if ty == "checkbox_list" {
                        "- [ ] "
                    } else {
                        "- "
                    });
                    if let Some(inner) = ch.get("content").and_then(|c| c.as_array()) {
                        for item_child in inner {
                            render_pm_node(item_child, out);
                        }
                    }
                }
            }
        }
        "code_block" | "code_fence" => {
            if !out.is_empty() && !out.ends_with('\n') {
                out.push('\n');
            }
            out.push('`');
            if let Some(children) = node.get("content").and_then(|c| c.as_array()) {
                for ch in children {
                    render_pm_node(ch, out);
                }
            }
            out.push('`');
        }
        _ => {
            if let Some(children) = node.get("content").and_then(|c| c.as_array()) {
                for ch in children {
                    render_pm_node(ch, out);
                }
            }
        }
    }
}

fn parse_comment(v: &Value) -> Option<OutlineComment> {
    let id = v.get("id")?.as_str()?.to_string();
    let document_id = v
        .get("documentId")
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string();
    let text = v
        .get("text")
        .and_then(|x| x.as_str())
        .map(str::to_string)
        .or_else(|| v.get("data").map(prosemirror_to_text))
        .unwrap_or_default();
    let created_by = v.get("createdBy");
    let reactions = v
        .get("reactions")
        .and_then(|r| r.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| {
                    let emoji = item.get("emoji")?.as_str()?.to_string();
                    let user_ids = item
                        .get("userIds")
                        .and_then(|u| u.as_array())
                        .map(|ua| {
                            ua.iter()
                                .filter_map(|x| x.as_str().map(str::to_string))
                                .collect()
                        })
                        .unwrap_or_default();
                    Some(CommentReaction { emoji, user_ids })
                })
                .collect()
        })
        .unwrap_or_default();
    Some(OutlineComment {
        id,
        document_id,
        parent_comment_id: v
            .get("parentCommentId")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        text,
        anchor_text: v
            .get("anchorText")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        created_by_id: v
            .get("createdById")
            .and_then(|x| x.as_str())
            .or_else(|| created_by.and_then(|u| u.get("id").and_then(|x| x.as_str())))
            .unwrap_or("")
            .to_string(),
        created_by_name: created_by
            .and_then(|u| u.get("name").and_then(|x| x.as_str()))
            .unwrap_or("Teammate")
            .to_string(),
        created_by_color: created_by
            .and_then(|u| u.get("color").and_then(|x| x.as_str()))
            .map(str::to_string),
        resolved_at: v
            .get("resolvedAt")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        resolved_by_name: v
            .get("resolvedBy")
            .and_then(|u| u.get("name").and_then(|x| x.as_str()))
            .map(str::to_string),
        reactions,
        created_at: v
            .get("createdAt")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        updated_at: v
            .get("updatedAt")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
    })
}

fn parse_notification(v: &Value) -> Option<OutlineNotification> {
    let id = v.get("id")?.as_str()?.to_string();
    let actor = v.get("actor");
    let doc = v.get("document");
    let comment = v.get("comment");
    let group = v.get("group");
    Some(OutlineNotification {
        id,
        event: v
            .get("event")
            .and_then(|x| x.as_str())
            .unwrap_or("documents.update")
            .to_string(),
        viewed_at: v
            .get("viewedAt")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        created_at: v
            .get("createdAt")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        actor_name: actor
            .and_then(|a| a.get("name").and_then(|x| x.as_str()))
            .map(str::to_string),
        actor_color: actor
            .and_then(|a| a.get("color").and_then(|x| x.as_str()))
            .map(str::to_string),
        document_id: v
            .get("documentId")
            .and_then(|x| x.as_str())
            .or_else(|| doc.and_then(|d| d.get("id").and_then(|x| x.as_str())))
            .map(str::to_string),
        document_title: doc
            .and_then(|d| d.get("title").and_then(|x| x.as_str()))
            .map(str::to_string),
        comment_text: comment
            .and_then(|c| c.get("data").map(prosemirror_to_text))
            .filter(|s| !s.is_empty()),
        group_name: group
            .and_then(|g| g.get("name").and_then(|x| x.as_str()))
            .map(str::to_string),
    })
}

fn parse_template(v: &Value) -> Option<OutlineTemplate> {
    let id = v.get("id")?.as_str()?.to_string();
    let title = v
        .get("title")
        .and_then(|x| x.as_str())
        .unwrap_or("Untitled template")
        .to_string();
    let text = v
        .get("text")
        .and_then(|x| x.as_str())
        .map(str::to_string)
        .or_else(|| v.get("data").map(prosemirror_to_text))
        .unwrap_or_default();
    Some(OutlineTemplate {
        id,
        title,
        collection_id: v
            .get("collectionId")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        text,
        updated_at: v
            .get("updatedAt")
            .and_then(|x| x.as_str())
            .map(str::to_string),
    })
}

fn parse_revision(v: &Value) -> Option<OutlineRevision> {
    let id = v.get("id")?.as_str()?.to_string();
    let created_by = v.get("createdBy");
    Some(OutlineRevision {
        id,
        document_id: v
            .get("documentId")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
        title: v
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("Untitled")
            .to_string(),
        text: v.get("text").and_then(|x| x.as_str()).map(str::to_string),
        created_by_name: created_by
            .and_then(|u| u.get("name").and_then(|x| x.as_str()))
            .unwrap_or("Teammate")
            .to_string(),
        created_by_color: created_by
            .and_then(|u| u.get("color").and_then(|x| x.as_str()))
            .map(str::to_string),
        created_at: v
            .get("createdAt")
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .to_string(),
    })
}

fn parse_share(v: &Value) -> Option<OutlineShare> {
    let id = v.get("id")?.as_str()?.to_string();
    let url = v.get("url")?.as_str()?.to_string();
    Some(OutlineShare {
        id,
        document_id: v
            .get("documentId")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        published: v
            .get("published")
            .and_then(|x| x.as_bool())
            .unwrap_or(false),
        url,
        include_child_documents: v
            .get("includeChildDocuments")
            .and_then(|x| x.as_bool())
            .unwrap_or(false),
        views: v.get("views").and_then(|x| x.as_i64()).unwrap_or(0),
    })
}

fn parse_archived_doc(v: &Value) -> Option<ArchivedRemoteDoc> {
    let remote_id = v.get("id")?.as_str()?.to_string();
    Some(ArchivedRemoteDoc {
        remote_id,
        title: v
            .get("title")
            .and_then(|x| x.as_str())
            .unwrap_or("Untitled")
            .to_string(),
        collection_remote_id: v
            .get("collectionId")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        archived_at: v
            .get("archivedAt")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        deleted_at: v
            .get("deletedAt")
            .and_then(|x| x.as_str())
            .map(str::to_string),
        updated_at: v
            .get("updatedAt")
            .and_then(|x| x.as_str())
            .map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn read_http_request(
        stream: &mut tokio::net::TcpStream,
    ) -> (String, String, String, String) {
        let mut buf = vec![0u8; 65536];
        let mut total = 0usize;
        let header_end;
        loop {
            let n = stream.read(&mut buf[total..]).await.unwrap();
            if n == 0 {
                break;
            }
            total += n;
            if let Some(pos) = buf[..total].windows(4).position(|w| w == b"\r\n\r\n") {
                header_end = pos + 4;
                let header_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
                let content_len = header_str
                    .lines()
                    .find(|l| l.to_ascii_lowercase().starts_with("content-length:"))
                    .and_then(|l| l.split(':').nth(1))
                    .and_then(|v| v.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                while total < header_end + content_len {
                    let n2 = stream.read(&mut buf[total..]).await.unwrap();
                    if n2 == 0 {
                        break;
                    }
                    total += n2;
                }
                let mut lines = header_str.lines();
                let req_line = lines.next().unwrap_or("");
                let mut parts = req_line.split_whitespace();
                let method = parts.next().unwrap_or("").to_string();
                let path = parts.next().unwrap_or("").to_string();
                let body = String::from_utf8_lossy(&buf[header_end..total]).to_string();
                return (method, path, header_str, body);
            }
        }
        (String::new(), String::new(), String::new(), String::new())
    }

    async fn write_http_response(
        stream: &mut tokio::net::TcpStream,
        status: &str,
        content_type: &str,
        extra_headers: &[(&str, &str)],
        body: &[u8],
    ) {
        let mut hdr = format!(
            "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n",
            body.len()
        );
        for (k, v) in extra_headers {
            hdr.push_str(&format!("{k}: {v}\r\n"));
        }
        hdr.push_str("\r\n");
        stream.write_all(hdr.as_bytes()).await.unwrap();
        stream.write_all(body).await.unwrap();
    }

    #[tokio::test]
    async fn redirect_and_html_return_auth_expired() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            let (mut s1, _) = listener.accept().await.unwrap();
            let _ = read_http_request(&mut s1).await;
            write_http_response(
                &mut s1,
                "302 Found",
                "text/plain",
                &[("Location", "https://sso.example/login")],
                b"",
            )
            .await;

            let (mut s2, _) = listener.accept().await.unwrap();
            let _ = read_http_request(&mut s2).await;
            write_http_response(
                &mut s2,
                "200 OK",
                "text/html; charset=utf-8",
                &[],
                b"<!DOCTYPE html><html>Sign in</html>",
            )
            .await;
        });

        let provider = OutlineProvider::with_cookies(&format!("http://{addr}"), "sid=abc").unwrap();
        let err1 = provider.auth_info().await.unwrap_err();
        assert!(matches!(err1, OutNoteError::AuthExpired(_)));

        let err2 = provider.auth_info().await.unwrap_err();
        assert!(matches!(err2, OutNoteError::AuthExpired(_)));
    }

    #[tokio::test]
    async fn paginates_collections_and_sends_api_token_header() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            let mut count = 0;
            while let Ok((mut s, _)) = listener.accept().await {
                let (_m, path, headers, body) = read_http_request(&mut s).await;
                assert!(headers
                    .to_ascii_lowercase()
                    .contains("authorization: bearer secret-tok"));
                assert_eq!(path, "/api/collections.list");
                let parsed: Value = serde_json::from_str(&body).unwrap();
                let offset = parsed["offset"].as_u64().unwrap();
                let payload = if offset == 0 {
                    let data: Vec<Value> = (0..100)
                        .map(|i| json!({ "id": format!("c-{i}"), "name": format!("Col {i}") }))
                        .collect();
                    json!({ "data": data, "pagination": { "offset": 0, "limit": 100, "total": 101 } })
                } else {
                    json!({
                        "data": [{ "id": "c-100", "name": "Col 100" }],
                        "pagination": { "offset": 100, "limit": 100, "total": 101 }
                    })
                };
                write_http_response(
                    &mut s,
                    "200 OK",
                    "application/json",
                    &[],
                    payload.to_string().as_bytes(),
                )
                .await;
                count += 1;
                if count >= 2 {
                    break;
                }
            }
        });

        let provider =
            OutlineProvider::with_api_token(&format!("http://{addr}"), "secret-tok").unwrap();
        let cols = provider.list_collections().await.unwrap();
        assert_eq!(cols.len(), 101);
        assert_eq!(cols[100].remote_id, "c-100");
    }

    #[tokio::test]
    async fn download_attachment_strips_auth_on_cross_origin_redirect() {
        let storage_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let storage_addr = storage_listener.local_addr().unwrap();
        let storage_task = tokio::spawn(async move {
            let (mut s, _) = storage_listener.accept().await.unwrap();
            let (_m, _p, headers, _b) = read_http_request(&mut s).await;
            assert!(!headers.to_ascii_lowercase().contains("authorization:"));
            assert!(!headers.to_ascii_lowercase().contains("cookie:"));
            write_http_response(&mut s, "200 OK", "image/png", &[], b"PNGDATA").await;
        });

        let api_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api_addr = api_listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut s, _) = api_listener.accept().await.unwrap();
            let (_m, path, headers, _b) = read_http_request(&mut s).await;
            assert_eq!(path, "/api/attachments.redirect?id=1");
            assert!(headers.to_ascii_lowercase().contains("cookie: sid=xyz"));
            let loc = format!("http://{storage_addr}/signed-file.png");
            write_http_response(
                &mut s,
                "302 Found",
                "text/plain",
                &[("Location", &loc)],
                b"",
            )
            .await;
        });

        let provider =
            OutlineProvider::with_cookies(&format!("http://{api_addr}"), "sid=xyz").unwrap();
        let dl = provider
            .download_attachment("/api/attachments.redirect?id=1")
            .await
            .unwrap();
        assert_eq!(dl.bytes, b"PNGDATA");
        assert_eq!(dl.content_type, "image/png");
        storage_task.await.unwrap();
    }

    #[test]
    fn extract_and_merge_csrf_tokens_work_for_https_and_http() {
        let cookies = "accessToken=tok; csrfToken=plain.sig; __Host-csrfToken=host.sig";
        assert_eq!(
            extract_csrf_token(cookies, true),
            Some(("__Host-csrfToken".into(), "host.sig".into()))
        );
        assert_eq!(
            extract_csrf_token(cookies, false),
            Some(("csrfToken".into(), "plain.sig".into()))
        );
        let merged = merge_cookie_header("accessToken=tok; csrfToken=old", "csrfToken", "new.sig");
        assert!(merged.contains("accessToken=tok"));
        assert!(merged.contains("csrfToken=new.sig"));
        assert!(!merged.contains("csrfToken=old"));
    }

    #[tokio::test]
    async fn cookie_auth_sends_csrf_header_and_bootstraps_on_403_csrf_error() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            // 1. Proactive GET / returns 200 without cookie (simulating missing pre-seed)
            let (mut s0, _) = listener.accept().await.unwrap();
            let (m0, p0, _, _) = read_http_request(&mut s0).await;
            assert_eq!(m0, "GET");
            assert_eq!(p0, "/");
            write_http_response(&mut s0, "200 OK", "text/html", &[], b"ok").await;

            // 2. First POST /api/documents.update has no x-csrf-token -> 403 csrf_error
            let (mut s1, _) = listener.accept().await.unwrap();
            let (m1, p1, h1, _) = read_http_request(&mut s1).await;
            assert_eq!(m1, "POST");
            assert_eq!(p1, "/api/documents.update");
            assert!(!h1.to_ascii_lowercase().contains("x-csrf-token:"));
            write_http_response(
                &mut s1,
                "403 Forbidden",
                "application/json",
                &[],
                br#"{"ok":false,"error":"csrf_error","message":"CSRF token missing from request"}"#,
            )
            .await;

            // 3. Recovery GET / returns 302 same-origin with Set-Cookie: csrfToken=abc.def
            let (mut s2, _) = listener.accept().await.unwrap();
            let (m2, p2, _, _) = read_http_request(&mut s2).await;
            assert_eq!(m2, "GET");
            assert_eq!(p2, "/");
            write_http_response(
                &mut s2,
                "302 Found",
                "text/plain",
                &[
                    ("Location", "/home"),
                    ("Set-Cookie", "csrfToken=abc.def; Path=/; SameSite=Lax"),
                ],
                b"",
            )
            .await;

            // 4. Retried POST /api/documents.update includes both cookie and x-csrf-token
            let (mut s3, _) = listener.accept().await.unwrap();
            let (m3, p3, h3, _) = read_http_request(&mut s3).await;
            assert_eq!(m3, "POST");
            assert_eq!(p3, "/api/documents.update");
            let h3_lower = h3.to_ascii_lowercase();
            assert!(h3_lower.contains("x-csrf-token: abc.def"));
            assert!(h3_lower.contains("csrftoken=abc.def"));
            assert!(h3_lower.contains("access_token=sid1"));
            let ok_body = json!({
                "ok": true,
                "data": {
                    "id": "doc-1",
                    "urlId": "doc-1",
                    "title": "Test",
                    "text": "Updated",
                    "revision": 2
                }
            });
            write_http_response(
                &mut s3,
                "200 OK",
                "application/json",
                &[],
                ok_body.to_string().as_bytes(),
            )
            .await;
        });

        let provider =
            OutlineProvider::with_cookies(&format!("http://{addr}"), "access_token=sid1").unwrap();
        let note = provider
            .update_note("doc-1", "Test", "Updated")
            .await
            .unwrap();
        assert_eq!(note.revision, 2);
        assert_eq!(note.content_md, "Updated");
    }

    #[tokio::test]
    async fn forbidden_authorization_error_is_provider_error_not_auth_expired() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            let (mut s, _) = listener.accept().await.unwrap();
            let _ = read_http_request(&mut s).await;
            write_http_response(
                &mut s,
                "403 Forbidden",
                "application/json",
                &[],
                br#"{"ok":false,"error":"authorization_error","message":"You do not have permission"}"#,
            )
            .await;
        });

        let provider = OutlineProvider::with_api_token(&format!("http://{addr}"), "tok-1").unwrap();
        let err = provider
            .update_note("doc-1", "T", "Body")
            .await
            .unwrap_err();
        assert!(matches!(err, OutNoteError::Provider(_)));
    }

    #[tokio::test]
    async fn lists_users_groups_and_stars_with_upstream_response_shapes() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..3 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (_m, path, _headers, _body) = read_http_request(&mut s).await;
                let body = match path.as_str() {
                    "/api/users.list" => json!({
                        "data": [
                            { "id": "u-1", "name": "Alex Rivera", "email": "alex@example.org", "color": "#d44d49", "isSuspended": false },
                            { "id": "u-2", "name": "Former User", "isSuspended": true }
                        ],
                        "pagination": { "offset": 0, "limit": 100, "total": 2 }
                    }),
                    "/api/groups.list" => json!({
                        "data": {
                            "groups": [
                                { "id": "g-1", "name": "Engineering", "memberCount": 5, "disableMentions": false },
                                { "id": "g-2", "name": "Muted", "memberCount": 2, "disableMentions": true }
                            ]
                        },
                        "pagination": { "offset": 0, "limit": 100, "total": 2 }
                    }),
                    "/api/stars.list" => json!({
                        "data": {
                            "stars": [
                                { "id": "s-1", "documentId": "doc-1", "collectionId": null }
                            ]
                        },
                        "pagination": { "offset": 0, "limit": 100 }
                    }),
                    _ => json!({ "data": [] }),
                };
                write_http_response(
                    &mut s,
                    "200 OK",
                    "application/json",
                    &[],
                    body.to_string().as_bytes(),
                )
                .await;
            }
        });

        let provider = OutlineProvider::with_api_token(&format!("http://{addr}"), "tok-1").unwrap();
        let users = provider.list_users().await.unwrap();
        assert_eq!(users.len(), 1);
        assert_eq!(users[0].name, "Alex Rivera");

        let groups = provider.list_groups().await.unwrap();
        assert_eq!(groups.len(), 1);
        assert_eq!(groups[0].name, "Engineering");
        assert_eq!(groups[0].member_count, 5);

        let stars = provider.list_stars().await.unwrap();
        assert_eq!(stars.len(), 1);
        assert_eq!(stars[0].document_id.as_deref(), Some("doc-1"));
    }

    #[tokio::test]
    async fn creates_and_deletes_stars_and_publishes_unpublishes_docs() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..4 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (_m, path, _headers, req_body) = read_http_request(&mut s).await;
                let parsed: Value = serde_json::from_str(&req_body).unwrap_or(Value::Null);
                let body = match path.as_str() {
                    "/api/stars.create" => {
                        assert_eq!(parsed["documentId"], "doc-1");
                        json!({ "data": { "id": "star-9", "documentId": "doc-1" } })
                    }
                    "/api/stars.delete" => {
                        assert_eq!(parsed["id"], "star-9");
                        json!({ "success": true })
                    }
                    "/api/documents.update" => {
                        assert_eq!(parsed["publish"], true);
                        assert_eq!(parsed["collectionId"], "col-1");
                        json!({ "data": { "id": "doc-1", "urlId": "d1", "title": "Draft", "text": "Ready", "revision": 3, "publishedAt": "2026-12-29T00:00:00Z" } })
                    }
                    "/api/documents.unpublish" => {
                        assert_eq!(parsed["id"], "doc-1");
                        json!({ "data": { "id": "doc-1", "urlId": "d1", "title": "Draft", "text": "Ready", "revision": 3, "publishedAt": null } })
                    }
                    _ => json!({}),
                };
                write_http_response(
                    &mut s,
                    "200 OK",
                    "application/json",
                    &[],
                    body.to_string().as_bytes(),
                )
                .await;
            }
        });

        let provider = OutlineProvider::with_api_token(&format!("http://{addr}"), "tok-1").unwrap();
        let star = provider.create_star("doc-1").await.unwrap();
        assert_eq!(star.id, "star-9");
        provider.delete_star(&star.id).await.unwrap();

        let published = provider
            .publish_note("doc-1", Some("col-1"), "Draft", "Ready")
            .await
            .unwrap();
        assert!(!published.is_draft);

        let unpublished = provider.unpublish_note("doc-1").await.unwrap();
        assert!(unpublished.is_draft);
    }

    #[test]
    fn prosemirror_to_text_renders_paragraphs_mentions_and_lists() {
        let doc = json!({
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        { "type": "text", "text": "Hey " },
                        { "type": "mention", "attrs": { "label": "Priya Nair" } },
                        { "type": "text", "text": " check this." }
                    ]
                },
                {
                    "type": "bullet_list",
                    "content": [
                        { "type": "list_item", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Step one" }] }] }
                    ]
                }
            ]
        });
        assert_eq!(
            prosemirror_to_text(&doc),
            "Hey @Priya Nair check this.\n- Step one"
        );
    }

    #[tokio::test]
    async fn wave2_comments_notifications_templates_revisions_shares_archive() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..8 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (_m, path, _headers, _body) = read_http_request(&mut s).await;
                let body = match path.as_str() {
                    "/api/comments.list" => json!({
                        "data": [{
                            "id": "c-1",
                            "documentId": "doc-1",
                            "parentCommentId": null,
                            "data": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Looks sharp!" }] }] },
                            "anchorText": "Rollout",
                            "createdBy": { "id": "u-1", "name": "Alex Rivera", "color": "#d44d49" },
                            "createdById": "u-1",
                            "reactions": [{ "emoji": "👍", "userIds": ["u-1"] }],
                            "createdAt": "2026-12-29T00:00:00Z",
                            "updatedAt": "2026-12-29T00:00:00Z"
                        }]
                    }),
                    "/api/comments.resolve" => json!({
                        "data": {
                            "id": "c-1",
                            "documentId": "doc-1",
                            "data": { "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Looks sharp!" }] }] },
                            "createdBy": { "id": "u-1", "name": "Alex Rivera" },
                            "createdById": "u-1",
                            "resolvedAt": "2026-12-29T01:00:00Z",
                            "resolvedBy": { "id": "u-1", "name": "Alex Rivera" },
                            "reactions": [],
                            "createdAt": "2026-12-29T00:00:00Z",
                            "updatedAt": "2026-12-29T01:00:00Z"
                        }
                    }),
                    "/api/notifications.list" => json!({
                        "data": {
                            "unseen": 1,
                            "notifications": [{
                                "id": "n-1",
                                "event": "documents.mention",
                                "viewedAt": null,
                                "createdAt": "2026-12-29T00:00:00Z",
                                "actor": { "id": "u-2", "name": "Priya Nair", "color": "#4e7ab5" },
                                "document": { "id": "doc-1", "title": "Deployment Runbook" }
                            }]
                        }
                    }),
                    "/api/templates.list" => json!({
                        "data": [{ "id": "tpl-1", "title": "Weekly Sync", "text": "## Agenda\n- ", "collectionId": "col-1" }]
                    }),
                    "/api/revisions.list" => json!({
                        "data": [{ "id": "rev-1", "documentId": "doc-1", "title": "Deployment Runbook", "createdBy": { "id": "u-1", "name": "Alex Rivera" }, "createdAt": "2026-12-29T00:00:00Z" }]
                    }),
                    "/api/revisions.info" => json!({
                        "data": { "id": "rev-1", "documentId": "doc-1", "title": "Deployment Runbook", "text": "Old content", "createdBy": { "id": "u-1", "name": "Alex Rivera" }, "createdAt": "2026-12-29T00:00:00Z" }
                    }),
                    "/api/documents.archived" => json!({
                        "data": [{ "id": "doc-old", "title": "Legacy Spec", "archivedAt": "2026-12-20T00:00:00Z" }]
                    }),
                    "/api/documents.restore" => json!({
                        "data": { "id": "doc-old", "urlId": "old", "title": "Legacy Spec", "text": "Back!", "revision": 2, "publishedAt": "2026-12-20T00:00:00Z" }
                    }),
                    _ => json!({ "data": {} }),
                };
                write_http_response(
                    &mut s,
                    "200 OK",
                    "application/json",
                    &[],
                    body.to_string().as_bytes(),
                )
                .await;
            }
        });

        let provider = OutlineProvider::with_api_token(&format!("http://{addr}"), "tok-1").unwrap();
        let comments = provider.list_comments("doc-1").await.unwrap();
        assert_eq!(comments.len(), 1);
        assert_eq!(comments[0].text, "Looks sharp!");
        assert_eq!(comments[0].reactions[0].emoji, "👍");

        let resolved = provider.resolve_comment("c-1", true).await.unwrap();
        assert!(resolved.resolved_at.is_some());

        let page = provider.list_notifications().await.unwrap();
        assert_eq!(page.unseen, 1);
        assert_eq!(
            page.notifications[0].document_title.as_deref(),
            Some("Deployment Runbook")
        );

        let templates = provider.list_templates().await.unwrap();
        assert_eq!(templates[0].title, "Weekly Sync");

        let revs = provider.list_revisions("doc-1").await.unwrap();
        assert_eq!(revs[0].id, "rev-1");
        let full_rev = provider.get_revision("rev-1").await.unwrap();
        assert_eq!(full_rev.text.as_deref(), Some("Old content"));

        let archived = provider.list_archived_notes().await.unwrap();
        assert_eq!(archived[0].title, "Legacy Spec");
        let restored = provider.restore_note("doc-old").await.unwrap();
        assert_eq!(restored.content_md, "Back!");
    }

    #[tokio::test]
    async fn wave3_document_emoji_icon_parse_update_and_clear() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..2 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (_m, _path, _headers, raw_body) = read_http_request(&mut s).await;
                let parsed: Value = serde_json::from_str(&raw_body).unwrap_or(json!({}));
                let icon = parsed.get("icon").cloned().unwrap_or(Value::Null);
                let resp = json!({
                    "data": {
                        "id": "doc-icon",
                        "urlId": "icon-1",
                        "title": "Launch Checklist",
                        "icon": icon,
                        "text": "Ready",
                        "revision": 2,
                        "publishedAt": "2026-12-30T00:00:00Z",
                        "updatedAt": "2026-12-30T00:00:00Z"
                    }
                });
                write_http_response(
                    &mut s,
                    "200 OK",
                    "application/json",
                    &[],
                    resp.to_string().as_bytes(),
                )
                .await;
            }
        });

        let provider = OutlineProvider::with_api_token(&format!("http://{addr}"), "tok-1").unwrap();
        let with_icon = provider
            .update_note_icon("doc-icon", Some("🚀"))
            .await
            .unwrap();
        assert_eq!(with_icon.icon.as_deref(), Some("🚀"));

        let cleared = provider.update_note_icon("doc-icon", None).await.unwrap();
        assert!(cleared.icon.is_none());
    }

    #[tokio::test]
    async fn outline_move_note_sends_reparent_and_unnest_payloads() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();

        tokio::spawn(async move {
            for _ in 0..2 {
                let (mut s, _) = listener.accept().await.unwrap();
                let (_m, path, _headers, raw_body) = read_http_request(&mut s).await;
                assert_eq!(path, "/api/documents.move");
                let parsed: Value = serde_json::from_str(&raw_body).unwrap_or(json!({}));
                let doc_id = parsed["id"].as_str().unwrap().to_string();
                let col_id = parsed["collectionId"].as_str().unwrap().to_string();
                let parent_val = parsed
                    .get("parentDocumentId")
                    .cloned()
                    .unwrap_or(Value::Null);
                let resp = json!({
                    "data": {
                        "documents": [{
                            "id": doc_id,
                            "urlId": "moved-1",
                            "collectionId": col_id,
                            "parentDocumentId": parent_val,
                            "title": "Rollback Procedure",
                            "text": "Steps",
                            "revision": 3,
                            "publishedAt": "2026-12-30T00:00:00Z",
                            "updatedAt": "2026-12-30T00:00:00Z"
                        }]
                    }
                });
                write_http_response(
                    &mut s,
                    "200 OK",
                    "application/json",
                    &[],
                    resp.to_string().as_bytes(),
                )
                .await;
            }
        });

        let provider = OutlineProvider::with_api_token(&format!("http://{addr}"), "tok-1").unwrap();

        // Reparent under another document in another collection
        let nested = provider
            .move_note("doc-child", "col-2", Some("doc-parent"))
            .await
            .unwrap();
        assert_eq!(nested.collection_remote_id.as_deref(), Some("col-2"));
        assert_eq!(nested.parent_remote_id.as_deref(), Some("doc-parent"));

        // Un-nest back to collection root (parentDocumentId: null)
        let unnested = provider
            .move_note("doc-child", "col-2", None)
            .await
            .unwrap();
        assert_eq!(unnested.collection_remote_id.as_deref(), Some("col-2"));
        assert!(unnested.parent_remote_id.is_none());
    }
}
