pub mod db;
pub mod error;
pub mod markdown;
pub mod models;
pub mod providers;
pub mod sync;

pub use db::Database;
pub use error::{OutNoteError, Result};
pub use models::*;
pub use providers::local::LocalFolderProvider;
pub use providers::outline::{
    OutlineAuth, OutlineAuthInfo, OutlineGroup, OutlineProvider, OutlineStar, OutlineUser,
};
pub use providers::todoist::{
    api_to_ui_priority, ui_to_api_priority, CreateTaskRequest, RemoteTaskCollaborator,
    RemoteTaskComment, RemoteTaskFilter, RemoteTaskFolder, RemoteTaskItem, RemoteTaskProject,
    RemoteTaskSection, RemoteTaskWorkspace, TaskProvider, TaskSyncSnapshot, TodoistProvider,
    TodoistUserInfo, UpdateTaskRequest,
};
pub use providers::{RemoteCollection, RemoteNote, UploadedAttachment, WorkspaceProvider};
pub use sync::{SyncEngine, SyncOutcome};
