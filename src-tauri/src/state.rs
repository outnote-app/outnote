use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use std::sync::Mutex;

use outnote_core::{Database, WindowState};

use crate::secrets::SecretStore;

pub struct PendingSsoSession {
    pub base_url: String,
    pub cookies: String,
    pub team_name: String,
    pub user_name: String,
}

pub struct AppState {
    pub db: Mutex<Database>,
    pub db_path: PathBuf,
    pub data_dir: PathBuf,
    pub secrets: SecretStore,
    pub pending_sso: Mutex<HashMap<String, PendingSsoSession>>,
    pub window_state: Mutex<Option<WindowState>>,
    pub window_save_gen: AtomicU64,
}

impl AppState {
    pub fn new(db: Database, db_path: PathBuf, data_dir: PathBuf, secrets: SecretStore) -> Self {
        Self {
            db: Mutex::new(db),
            db_path,
            data_dir,
            secrets,
            pending_sso: Mutex::new(HashMap::new()),
            window_state: Mutex::new(None),
            window_save_gen: AtomicU64::new(0),
        }
    }

    pub fn open_sync_db(&self) -> Result<Database, String> {
        Database::open(&self.db_path).map_err(|e| e.to_string())
    }

    pub fn attachments_dir(&self) -> PathBuf {
        self.data_dir.join("attachments")
    }
}
