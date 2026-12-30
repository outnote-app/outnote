use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use outnote_core::{AuthMode, OutlineAuth};

const SERVICE_NAME: &str = "com.outnote.app";

/// Stores workspace credentials in the native OS keyring (Windows Credential Manager /
/// macOS Keychain) when available, with a `0600` local JSON fallback for headless/Linux systems.
pub struct SecretStore {
    fallback_path: PathBuf,
    fallback_lock: Mutex<()>,
}

impl SecretStore {
    pub fn new(fallback_path: PathBuf) -> Self {
        Self {
            fallback_path,
            fallback_lock: Mutex::new(()),
        }
    }

    fn entry_key(workspace_id: &str, suffix: &str) -> String {
        format!("{workspace_id}:{suffix}")
    }

    pub fn set_secret(
        &self,
        workspace_id: &str,
        auth_mode: AuthMode,
        value: &str,
    ) -> Result<(), String> {
        let key = Self::entry_key(workspace_id, auth_mode.as_str());
        if self.set_os_keyring(&key, value).is_ok() {
            let _ = self.delete_fallback(&key);
            return Ok(());
        }
        // Delete any older OS keyring entry so it cannot shadow fresh fallback cookies
        // (for example when SSO cookies exceed Windows Credential Manager's 2560-byte limit).
        let _ = self.delete_os_keyring(&key);
        self.set_fallback(&key, value)
    }

    pub fn get_outline_auth(
        &self,
        workspace_id: &str,
        auth_mode: AuthMode,
    ) -> Result<OutlineAuth, String> {
        let key = Self::entry_key(workspace_id, auth_mode.as_str());
        let secret = self
            .get_os_keyring(&key)
            .ok()
            .flatten()
            .or_else(|| self.get_fallback(&key).ok().flatten())
            .ok_or_else(|| {
                "Missing credentials for workspace — please sign in again".to_string()
            })?;

        match auth_mode {
            AuthMode::ApiToken => Ok(OutlineAuth::ApiToken(secret)),
            AuthMode::SessionCookies => Ok(OutlineAuth::SessionCookies(secret)),
            AuthMode::None => Err("Workspace has no authentication mode configured".to_string()),
        }
    }

    pub fn delete_workspace_secrets(&self, workspace_id: &str) {
        for mode in [AuthMode::ApiToken, AuthMode::SessionCookies] {
            let key = Self::entry_key(workspace_id, mode.as_str());
            let _ = self.delete_os_keyring(&key);
            let _ = self.delete_fallback(&key);
        }
    }

    pub fn set_named_secret(&self, namespace: &str, id: &str, value: &str) -> Result<(), String> {
        let key = format!("{namespace}:{id}");
        if self.set_os_keyring(&key, value).is_ok() {
            let _ = self.delete_fallback(&key);
            return Ok(());
        }
        let _ = self.delete_os_keyring(&key);
        self.set_fallback(&key, value)
    }

    pub fn get_named_secret(&self, namespace: &str, id: &str) -> Result<String, String> {
        let key = format!("{namespace}:{id}");
        self.get_os_keyring(&key)
            .ok()
            .flatten()
            .or_else(|| self.get_fallback(&key).ok().flatten())
            .ok_or_else(|| "Missing credentials for task account — reconnect Todoist".to_string())
    }

    pub fn delete_named_secret(&self, namespace: &str, id: &str) {
        let key = format!("{namespace}:{id}");
        let _ = self.delete_os_keyring(&key);
        let _ = self.delete_fallback(&key);
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    fn set_os_keyring(&self, key: &str, value: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(SERVICE_NAME, key).map_err(|e| e.to_string())?;
        entry.set_password(value).map_err(|e| e.to_string())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    fn set_os_keyring(&self, _key: &str, _value: &str) -> Result<(), String> {
        Err("OS keyring disabled on this build target".to_string())
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    fn get_os_keyring(&self, key: &str) -> Result<Option<String>, String> {
        let entry = keyring::Entry::new(SERVICE_NAME, key).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(pw) => Ok(Some(pw)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    fn get_os_keyring(&self, _key: &str) -> Result<Option<String>, String> {
        Ok(None)
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    fn delete_os_keyring(&self, key: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(SERVICE_NAME, key).map_err(|e| e.to_string())?;
        let _ = entry.delete_credential();
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    fn delete_os_keyring(&self, _key: &str) -> Result<(), String> {
        Ok(())
    }

    fn read_fallback_map(&self) -> HashMap<String, String> {
        let Ok(raw) = std::fs::read_to_string(&self.fallback_path) else {
            return HashMap::new();
        };
        serde_json::from_str(&raw).unwrap_or_default()
    }

    fn write_fallback_map(&self, map: &HashMap<String, String>) -> Result<(), String> {
        if let Some(parent) = self.fallback_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let json = serde_json::to_string(map).map_err(|e| e.to_string())?;
        std::fs::write(&self.fallback_path, json).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(
                &self.fallback_path,
                std::fs::Permissions::from_mode(0o600),
            );
        }
        Ok(())
    }

    fn set_fallback(&self, key: &str, value: &str) -> Result<(), String> {
        let _guard = self.fallback_lock.lock().map_err(|e| e.to_string())?;
        let mut map = self.read_fallback_map();
        map.insert(key.to_string(), value.to_string());
        self.write_fallback_map(&map)
    }

    fn get_fallback(&self, key: &str) -> Result<Option<String>, String> {
        let _guard = self.fallback_lock.lock().map_err(|e| e.to_string())?;
        Ok(self.read_fallback_map().get(key).cloned())
    }

    fn delete_fallback(&self, key: &str) -> Result<(), String> {
        let _guard = self.fallback_lock.lock().map_err(|e| e.to_string())?;
        let mut map = self.read_fallback_map();
        map.remove(key);
        self.write_fallback_map(&map)
    }
}
