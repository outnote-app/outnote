pub mod local;
pub mod outline;
pub mod todoist;

use crate::error::Result;

#[derive(Debug, Clone)]
pub struct RemoteCollection {
    pub remote_id: String,
    pub name: String,
    pub description: Option<String>,
    pub icon: Option<String>,
    pub color: Option<String>,
    pub sort_order: i64,
}

#[derive(Debug, Clone)]
pub struct RemoteNote {
    pub remote_id: String,
    pub remote_url_id: Option<String>,
    pub collection_remote_id: Option<String>,
    pub parent_remote_id: Option<String>,
    pub title: String,
    pub icon: Option<String>,
    pub content_md: String,
    pub is_draft: bool,
    pub revision: i64,
    pub created_at: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct UploadedAttachment {
    pub url: String,
    pub name: String,
    pub content_type: String,
}

#[derive(Debug, Clone)]
pub struct DownloadedAttachment {
    pub bytes: Vec<u8>,
    pub content_type: String,
}

/// Abstract sync backend implemented by LocalFolderProvider and OutlineProvider.
#[allow(async_fn_in_trait)]
pub trait WorkspaceProvider: Send + Sync {
    async fn list_collections(&self) -> Result<Vec<RemoteCollection>>;
    async fn create_collection(&self, name: &str) -> Result<RemoteCollection>;
    async fn list_notes(&self) -> Result<Vec<RemoteNote>>;
    async fn get_note(&self, remote_id: &str) -> Result<RemoteNote>;
    async fn create_note(
        &self,
        collection_remote_id: Option<&str>,
        parent_remote_id: Option<&str>,
        title: &str,
        content_md: &str,
        is_draft: bool,
    ) -> Result<RemoteNote>;
    async fn update_note(
        &self,
        remote_id: &str,
        title: &str,
        content_md: &str,
    ) -> Result<RemoteNote>;
    fn supports_remote_icons(&self) -> bool {
        false
    }
    fn supports_remote_hierarchy(&self) -> bool {
        false
    }
    async fn create_note_with_icon(
        &self,
        collection_remote_id: Option<&str>,
        parent_remote_id: Option<&str>,
        title: &str,
        content_md: &str,
        is_draft: bool,
        _icon: Option<&str>,
    ) -> Result<RemoteNote> {
        self.create_note(
            collection_remote_id,
            parent_remote_id,
            title,
            content_md,
            is_draft,
        )
        .await
    }
    async fn update_note_with_icon(
        &self,
        remote_id: &str,
        title: &str,
        content_md: &str,
        _icon: Option<&str>,
    ) -> Result<RemoteNote> {
        self.update_note(remote_id, title, content_md).await
    }
    async fn move_note(
        &self,
        remote_id: &str,
        collection_remote_id: &str,
        parent_remote_id: Option<&str>,
    ) -> Result<RemoteNote>;
    async fn delete_note(&self, remote_id: &str) -> Result<()>;
    async fn upload_attachment(
        &self,
        note_remote_id: Option<&str>,
        filename: &str,
        content_type: &str,
        bytes: Vec<u8>,
    ) -> Result<UploadedAttachment>;
}
