use thiserror::Error;

pub type Result<T> = std::result::Result<T, OutNoteError>;

#[derive(Debug, Error)]
pub enum OutNoteError {
    #[error("Authentication expired or required: {0}")]
    AuthExpired(String),

    #[error("Sync conflict detected for note {note_id}: remote revision {remote_revision} > local base revision {local_revision}")]
    Conflict {
        note_id: String,
        local_revision: i64,
        remote_revision: i64,
    },

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Invalid configuration: {0}")]
    InvalidConfig(String),

    #[error("Network error: {0}")]
    Network(String),

    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("URL error: {0}")]
    Url(#[from] url::ParseError),

    #[error("Provider error: {0}")]
    Provider(String),
}

impl From<reqwest::Error> for OutNoteError {
    fn from(err: reqwest::Error) -> Self {
        OutNoteError::Network(err.to_string())
    }
}

impl OutNoteError {
    pub fn code(&self) -> &'static str {
        match self {
            OutNoteError::AuthExpired(_) => "auth_expired",
            OutNoteError::Conflict { .. } => "conflict",
            OutNoteError::NotFound(_) => "not_found",
            OutNoteError::InvalidConfig(_) => "invalid_config",
            OutNoteError::Network(_) => "network",
            OutNoteError::Db(_) => "db",
            OutNoteError::Io(_) => "io",
            OutNoteError::Json(_) => "json",
            OutNoteError::Url(_) => "url",
            OutNoteError::Provider(_) => "provider",
        }
    }
}
