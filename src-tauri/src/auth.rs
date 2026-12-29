use std::time::Duration;

use outnote_core::{AuthMode, OutlineProvider};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use url::Url;

use crate::state::{AppState, PendingSsoSession};

pub const SSO_WINDOW_LABEL: &str = "outline-sso";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SsoReadyPayload {
    pub base_url: String,
    pub team_name: String,
    pub user_name: String,
    pub workspace_id: Option<String>,
    pub cookies_captured: bool,
}

pub fn normalize_server_url(raw: &str) -> Result<(String, Url), String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    let host = parsed.host_str().unwrap_or("");
    let is_local = host == "localhost" || host == "127.0.0.1";
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && is_local) {
        return Err(
            "Outline server URL must use https:// (http:// allowed only for localhost)".into(),
        );
    }
    let normalized = format!(
        "{}://{}{}",
        parsed.scheme(),
        host,
        parsed.port().map(|p| format!(":{p}")).unwrap_or_default()
    );
    Ok((normalized, parsed))
}

fn format_cookie_header(cookies: &[tauri::webview::Cookie<'static>]) -> String {
    cookies
        .iter()
        .map(|c| format!("{}={}", c.name(), c.value()))
        .collect::<Vec<_>>()
        .join("; ")
}

async fn try_capture_from_window(
    app: &AppHandle,
    normalized_url: &str,
    parsed_url: &Url,
    last_cookie_header: &mut String,
) -> Result<Option<SsoReadyPayload>, String> {
    let Some(win) = app.get_webview_window(SSO_WINDOW_LABEL) else {
        return Err("SSO window closed".into());
    };
    let cookies = win
        .cookies_for_url(parsed_url.clone())
        .map_err(|e| e.to_string())?;
    let header = format_cookie_header(&cookies);
    if header.is_empty() || header == *last_cookie_header {
        return Ok(None);
    }
    *last_cookie_header = header.clone();

    let provider =
        OutlineProvider::with_cookies(normalized_url, header.clone()).map_err(|e| e.to_string())?;
    match provider.auth_info().await {
        Ok(info) => {
            let state = app.state::<AppState>();
            if let Ok(mut pending) = state.pending_sso.lock() {
                pending.insert(
                    normalized_url.to_string(),
                    PendingSsoSession {
                        base_url: normalized_url.to_string(),
                        cookies: header,
                        team_name: info.team_name.clone(),
                        user_name: info.user_name.clone(),
                    },
                );
            }
            Ok(Some(SsoReadyPayload {
                base_url: normalized_url.to_string(),
                team_name: info.team_name,
                user_name: info.user_name,
                workspace_id: None,
                cookies_captured: true,
            }))
        }
        Err(_) => Ok(None),
    }
}

pub async fn open_sso_window(
    app: AppHandle,
    raw_url: String,
    workspace_id: Option<String>,
) -> Result<(), String> {
    let (normalized, parsed) = normalize_server_url(&raw_url)?;

    if let Some(existing) = app.get_webview_window(SSO_WINDOW_LABEL) {
        let _ = existing.close();
        tokio::time::sleep(Duration::from_millis(150)).await;
    }

    WebviewWindowBuilder::new(&app, SSO_WINDOW_LABEL, WebviewUrl::External(parsed.clone()))
        .title("Sign in to Outline — OutNote")
        .inner_size(980.0, 720.0)
        .center()
        .build()
        .map_err(|e| e.to_string())?;

    let app_bg = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut last_header = String::new();
        // Poll up to 5 minutes (200 * 1.5s) while the user completes SSO/MFA.
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(1500)).await;
            match try_capture_from_window(&app_bg, &normalized, &parsed, &mut last_header).await {
                Ok(Some(mut payload)) => {
                    payload.workspace_id = workspace_id.clone();
                    if let Some(ref ws_id) = workspace_id {
                        let state = app_bg.state::<AppState>();
                        let cookies_opt = state
                            .pending_sso
                            .lock()
                            .ok()
                            .and_then(|mut m| m.remove(&normalized))
                            .map(|s| s.cookies);
                        if let Some(cookies) = cookies_opt {
                            if let Err(e) =
                                state
                                    .secrets
                                    .set_secret(ws_id, AuthMode::SessionCookies, &cookies)
                            {
                                eprintln!("Failed to persist SSO cookies for {ws_id}: {e}");
                            }
                            if let Ok(db) = state.db.lock() {
                                if let Err(e) =
                                    db.update_workspace_auth_mode(ws_id, AuthMode::SessionCookies)
                                {
                                    eprintln!("Failed to update auth mode for {ws_id}: {e}");
                                }
                            }
                        }
                    }
                    let _ = app_bg.emit("outline-sso-ready", payload);
                    if let Some(win) = app_bg.get_webview_window(SSO_WINDOW_LABEL) {
                        let _ = win.close();
                    }
                    break;
                }
                Ok(None) => continue,
                Err(_) => break,
            }
        }
    });

    Ok(())
}

pub async fn complete_sso_now(
    app: AppHandle,
    raw_url: String,
    workspace_id: Option<String>,
) -> Result<SsoReadyPayload, String> {
    let (normalized, parsed) = normalize_server_url(&raw_url)?;
    let mut last_header = String::new();
    let Some(mut payload) =
        try_capture_from_window(&app, &normalized, &parsed, &mut last_header).await?
    else {
        return Err(
            "Sign-in session is not ready yet — finish signing in inside the SSO window first."
                .into(),
        );
    };
    payload.workspace_id = workspace_id.clone();

    if let Some(ref ws_id) = workspace_id {
        let state = app.state::<AppState>();
        let cookies_opt = state
            .pending_sso
            .lock()
            .ok()
            .and_then(|mut m| m.remove(&normalized))
            .map(|s| s.cookies);
        if let Some(cookies) = cookies_opt {
            state
                .secrets
                .set_secret(ws_id, AuthMode::SessionCookies, &cookies)?;
            if let Ok(db) = state.db.lock() {
                db.update_workspace_auth_mode(ws_id, AuthMode::SessionCookies)
                    .map_err(|e| e.to_string())?;
            }
        }
    }

    let _ = app.emit("outline-sso-ready", payload.clone());
    if let Some(win) = app.get_webview_window(SSO_WINDOW_LABEL) {
        let _ = win.close();
    }
    Ok(payload)
}
