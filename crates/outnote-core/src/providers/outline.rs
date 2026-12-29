use std::time::Duration;

use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, COOKIE, LOCATION};
use reqwest::multipart::{Form, Part};
use reqwest::{redirect::Policy, Client, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use url::Url;

use crate::error::{OutNoteError, Result};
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
            .user_agent("OutNote/1.0.0")
            .build()?;
        Ok(Self {
            base_url: parsed,
            auth,
            client,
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

    fn apply_auth(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        match &self.auth {
            OutlineAuth::ApiToken(token) => req.header(AUTHORIZATION, format!("Bearer {token}")),
            OutlineAuth::SessionCookies(cookies) => req.header(COOKIE, cookies),
        }
    }

    fn api_url(&self, method: &str) -> Result<Url> {
        let base_str = self.base_url.as_str().trim_end_matches('/');
        Ok(Url::parse(&format!("{base_str}/api/{method}"))?)
    }

    async fn rpc(&self, method: &str, body: Value) -> Result<Value> {
        let url = self.api_url(method)?;
        let req = self.apply_auth(self.client.post(url).json(&body));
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
        if status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN {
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

        if content_type.contains("text/html") || text.trim_start().starts_with("<!DOCTYPE html") {
            return Err(OutNoteError::AuthExpired(
                "Server returned an HTML sign-in page instead of JSON".into(),
            ));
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
        Ok(json)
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

    async fn create_note(
        &self,
        collection_remote_id: Option<&str>,
        parent_remote_id: Option<&str>,
        title: &str,
        content_md: &str,
        is_draft: bool,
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
}
