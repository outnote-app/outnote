use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use uuid::Uuid;

use crate::error::{OutNoteError, Result};
use crate::markdown::{extract_first_h1, slugify};
use crate::providers::{RemoteCollection, RemoteNote, UploadedAttachment, WorkspaceProvider};

const DEFAULT_COLLECTION_ID: &str = "__root__";
const DEFAULT_COLLECTION_NAME: &str = "Notes";
const ASSETS_DIR: &str = "_assets";

/// Local filesystem Markdown folder provider.
///
/// Layout:
/// - `<root>/*.md` live in the default "Notes" collection.
/// - `<root>/<Folder>/**/*.md` map to a Collection named `<Folder>`.
/// - `<root>/_assets/*` stores pasted/dropped images.
pub struct LocalFolderProvider {
    root: PathBuf,
}

impl LocalFolderProvider {
    pub fn new(root: impl Into<PathBuf>) -> Result<Self> {
        let root = root.into();
        if root.as_os_str().is_empty() {
            return Err(OutNoteError::InvalidConfig(
                "Local folder path cannot be empty".into(),
            ));
        }
        std::fs::create_dir_all(&root)?;
        Ok(Self { root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn resolve_relative_md(&self, remote_id: &str) -> Result<PathBuf> {
        let rel = Path::new(remote_id);
        if rel.is_absolute()
            || rel
                .components()
                .any(|c| matches!(c, std::path::Component::ParentDir))
        {
            return Err(OutNoteError::InvalidConfig(format!(
                "Invalid note path: {remote_id}"
            )));
        }
        Ok(self.root.join(rel))
    }

    fn write_atomic(&self, path: &Path, content: &str) -> Result<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let tmp_name = format!(
            ".{}.tmp-{}",
            path.file_name().and_then(|n| n.to_str()).unwrap_or("note"),
            Uuid::new_v4()
        );
        let tmp_path = path.with_file_name(tmp_name);
        std::fs::write(&tmp_path, content.as_bytes())?;
        std::fs::rename(&tmp_path, path)?;
        Ok(())
    }

    fn collect_md_files(
        &self,
        dir: &Path,
        collection_id: &str,
        out: &mut Vec<RemoteNote>,
    ) -> Result<()> {
        let entries = std::fs::read_dir(dir)?;
        for entry in entries {
            let entry = entry?;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name == ASSETS_DIR {
                continue;
            }
            if path.is_dir() {
                self.collect_md_files(&path, collection_id, out)?;
            } else if path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false)
            {
                if let Ok(note) = self.read_note_file(&path, collection_id) {
                    out.push(note);
                }
            }
        }
        Ok(())
    }

    fn read_note_file(&self, path: &Path, collection_id: &str) -> Result<RemoteNote> {
        let content_md = std::fs::read_to_string(path)?;
        let meta = std::fs::metadata(path)?;
        let rel = path
            .strip_prefix(&self.root)
            .map_err(|_| OutNoteError::InvalidConfig("path outside workspace root".into()))?;
        let remote_id = rel.to_string_lossy().replace('\\', "/");

        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Untitled")
            .to_string();
        let title = extract_first_h1(&content_md).unwrap_or(stem);

        let modified_secs = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let updated_at = meta.modified().ok().map(|t| {
            let dt: DateTime<Utc> = t.into();
            dt.to_rfc3339()
        });
        let created_at = meta.created().ok().map(|t| {
            let dt: DateTime<Utc> = t.into();
            dt.to_rfc3339()
        });

        Ok(RemoteNote {
            remote_id,
            remote_url_id: None,
            collection_remote_id: Some(collection_id.to_string()),
            parent_remote_id: None,
            title,
            icon: None,
            content_md,
            is_draft: false,
            // Use mtime epoch seconds as a monotonic-ish revision marker for local files.
            revision: modified_secs,
            created_at,
            updated_at,
        })
    }

    fn unique_path_for_title(&self, collection_remote_id: Option<&str>, title: &str) -> PathBuf {
        let base_dir = match collection_remote_id {
            Some(cid) if cid != DEFAULT_COLLECTION_ID && !cid.trim().is_empty() => {
                self.root.join(cid)
            }
            _ => self.root.clone(),
        };
        let slug = slugify(title);
        let mut candidate = base_dir.join(format!("{slug}.md"));
        let mut n = 2usize;
        while candidate.exists() {
            candidate = base_dir.join(format!("{slug}-{n}.md"));
            n += 1;
        }
        candidate
    }

    pub fn resolve_asset_path(&self, rel_path: &str) -> Result<PathBuf> {
        let full = self.resolve_relative_md(rel_path)?;
        if !full.exists() {
            return Err(OutNoteError::NotFound(rel_path.to_string()));
        }
        Ok(full)
    }

    pub fn read_asset(&self, rel_path: &str) -> Result<(Vec<u8>, String)> {
        let full = self.resolve_asset_path(rel_path)?;
        let bytes = std::fs::read(&full)?;
        let ext = full
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        let ct = match ext.as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "pdf" => "application/pdf",
            "txt" => "text/plain",
            "md" => "text/markdown",
            "csv" => "text/csv",
            "json" => "application/json",
            "zip" => "application/zip",
            "doc" => "application/msword",
            "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "xls" => "application/vnd.ms-excel",
            "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "ppt" => "application/vnd.ms-powerpoint",
            "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "mp3" => "audio/mpeg",
            "mp4" => "video/mp4",
            _ => "application/octet-stream",
        };
        Ok((bytes, ct.to_string()))
    }
}

impl WorkspaceProvider for LocalFolderProvider {
    async fn list_collections(&self) -> Result<Vec<RemoteCollection>> {
        let mut cols = vec![RemoteCollection {
            remote_id: DEFAULT_COLLECTION_ID.to_string(),
            name: DEFAULT_COLLECTION_NAME.to_string(),
            description: Some("Root Markdown notes".into()),
            icon: None,
            color: None,
            sort_order: 0,
        }];

        let mut folders = Vec::new();
        for entry in std::fs::read_dir(&self.root)? {
            let entry = entry?;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if path.is_dir() && !name.starts_with('.') && name != ASSETS_DIR {
                folders.push(name);
            }
        }
        folders.sort_by_key(|a| a.to_lowercase());
        for (idx, name) in folders.into_iter().enumerate() {
            cols.push(RemoteCollection {
                remote_id: name.clone(),
                name,
                description: None,
                icon: None,
                color: None,
                sort_order: (idx as i64) + 1,
            });
        }
        Ok(cols)
    }

    async fn create_collection(&self, name: &str) -> Result<RemoteCollection> {
        let cleaned: String = name
            .trim()
            .chars()
            .filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
            .collect();
        let cleaned = cleaned.trim().trim_matches('.').to_string();
        if cleaned.is_empty() || cleaned == ASSETS_DIR || cleaned == DEFAULT_COLLECTION_ID {
            return Err(OutNoteError::InvalidConfig(
                "Invalid folder/collection name".into(),
            ));
        }
        let dir = self.root.join(&cleaned);
        std::fs::create_dir_all(&dir)?;
        let count = self.list_collections().await?.len() as i64;
        Ok(RemoteCollection {
            remote_id: cleaned.clone(),
            name: cleaned,
            description: None,
            icon: None,
            color: None,
            sort_order: count,
        })
    }

    async fn list_notes(&self) -> Result<Vec<RemoteNote>> {
        let mut notes = Vec::new();
        for entry in std::fs::read_dir(&self.root)? {
            let entry = entry?;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with('.') || name == ASSETS_DIR {
                continue;
            }
            if path.is_dir() {
                self.collect_md_files(&path, &name, &mut notes)?;
            } else if path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false)
            {
                if let Ok(note) = self.read_note_file(&path, DEFAULT_COLLECTION_ID) {
                    notes.push(note);
                }
            }
        }
        Ok(notes)
    }

    async fn get_note(&self, remote_id: &str) -> Result<RemoteNote> {
        let full = self.resolve_relative_md(remote_id)?;
        if !full.exists() {
            return Err(OutNoteError::NotFound(remote_id.to_string()));
        }
        let col_id = Path::new(remote_id)
            .components()
            .count()
            .checked_sub(1)
            .filter(|&c| c > 0)
            .and_then(|_| {
                Path::new(remote_id)
                    .components()
                    .next()
                    .map(|c| c.as_os_str().to_string_lossy().to_string())
            })
            .unwrap_or_else(|| DEFAULT_COLLECTION_ID.to_string());
        self.read_note_file(&full, &col_id)
    }

    async fn create_note(
        &self,
        collection_remote_id: Option<&str>,
        _parent_remote_id: Option<&str>,
        title: &str,
        content_md: &str,
        _is_draft: bool,
    ) -> Result<RemoteNote> {
        let target = self.unique_path_for_title(collection_remote_id, title);
        let body = if content_md.is_empty() {
            format!("# {title}\n\n")
        } else {
            content_md.to_string()
        };
        self.write_atomic(&target, &body)?;
        let col_id = collection_remote_id.unwrap_or(DEFAULT_COLLECTION_ID);
        self.read_note_file(&target, col_id)
    }

    async fn update_note(
        &self,
        remote_id: &str,
        _title: &str,
        content_md: &str,
    ) -> Result<RemoteNote> {
        let full = self.resolve_relative_md(remote_id)?;
        self.write_atomic(&full, content_md)?;
        self.get_note(remote_id).await
    }

    async fn move_note(
        &self,
        remote_id: &str,
        collection_remote_id: &str,
        _parent_remote_id: Option<&str>,
    ) -> Result<RemoteNote> {
        let src = self.resolve_relative_md(remote_id)?;
        if !src.exists() {
            return Err(OutNoteError::NotFound(remote_id.to_string()));
        }
        let target_dir = if collection_remote_id == DEFAULT_COLLECTION_ID
            || collection_remote_id.trim().is_empty()
        {
            self.root.clone()
        } else {
            self.resolve_relative_md(collection_remote_id)?
        };
        std::fs::create_dir_all(&target_dir)?;

        let file_name = src
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("note.md")
            .to_string();
        let stem = Path::new(&file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("note")
            .to_string();
        let mut dest = target_dir.join(&file_name);
        if dest != src {
            let mut n = 2usize;
            while dest.exists() {
                dest = target_dir.join(format!("{stem}-{n}.md"));
                n += 1;
            }
            std::fs::rename(&src, &dest)?;
        }

        let col_id = if collection_remote_id.trim().is_empty() {
            DEFAULT_COLLECTION_ID
        } else {
            collection_remote_id
        };
        self.read_note_file(&dest, col_id)
    }

    async fn delete_note(&self, remote_id: &str) -> Result<()> {
        let full = self.resolve_relative_md(remote_id)?;
        if full.exists() {
            std::fs::remove_file(full)?;
        }
        Ok(())
    }

    async fn upload_attachment(
        &self,
        _note_remote_id: Option<&str>,
        filename: &str,
        content_type: &str,
        bytes: Vec<u8>,
    ) -> Result<UploadedAttachment> {
        let assets_dir = self.root.join(ASSETS_DIR);
        std::fs::create_dir_all(&assets_dir)?;

        let ext = Path::new(filename)
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_lowercase())
            .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric()))
            .unwrap_or_else(|| match content_type {
                "image/png" => "png".into(),
                "image/jpeg" => "jpg".into(),
                "image/gif" => "gif".into(),
                "image/webp" => "webp".into(),
                "image/svg+xml" => "svg".into(),
                "application/pdf" => "pdf".into(),
                "text/plain" => "txt".into(),
                "text/csv" => "csv".into(),
                "application/json" => "json".into(),
                "application/zip" => "zip".into(),
                _ => "bin".into(),
            });

        let stored_name = format!("{}.{ext}", Uuid::new_v4());
        let stored_path = assets_dir.join(&stored_name);
        std::fs::write(&stored_path, bytes)?;

        Ok(UploadedAttachment {
            url: format!("{ASSETS_DIR}/{stored_name}"),
            name: filename.to_string(),
            content_type: content_type.to_string(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[tokio::test]
    async fn local_provider_crud_and_assets_round_trip() {
        let dir = tempdir().unwrap();
        let provider = LocalFolderProvider::new(dir.path()).unwrap();

        let created = provider
            .create_note(
                Some("Projects"),
                None,
                "Launch Plan",
                "# Launch Plan\n\nShip v0.1 #ops",
                false,
            )
            .await
            .unwrap();
        assert!(created.remote_id.starts_with("Projects/"));

        let cols = provider.list_collections().await.unwrap();
        assert_eq!(cols.len(), 2);
        assert_eq!(cols[1].name, "Projects");

        let notes = provider.list_notes().await.unwrap();
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].title, "Launch Plan");

        let updated = provider
            .update_note(
                &created.remote_id,
                "Launch Plan",
                "# Launch Plan\n\nUpdated body!",
            )
            .await
            .unwrap();
        assert!(updated.content_md.contains("Updated body!"));

        let uploaded = provider
            .upload_attachment(
                Some(&created.remote_id),
                "shot.png",
                "image/png",
                vec![1, 2, 3, 4],
            )
            .await
            .unwrap();
        assert!(uploaded.url.starts_with("_assets/"));
        let (bytes, ct) = provider.read_asset(&uploaded.url).unwrap();
        assert_eq!(bytes, vec![1, 2, 3, 4]);
        assert_eq!(ct, "image/png");

        provider.delete_note(&created.remote_id).await.unwrap();
        assert!(provider.list_notes().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn local_provider_creates_collection_and_moves_note() {
        let dir = tempdir().unwrap();
        let provider = LocalFolderProvider::new(dir.path()).unwrap();

        let col = provider.create_collection("Archive").await.unwrap();
        assert_eq!(col.remote_id, "Archive");
        assert!(dir.path().join("Archive").is_dir());

        let created = provider
            .create_note(None, None, "Quick Note", "# Quick Note\n\nBody", false)
            .await
            .unwrap();
        assert!(!created.remote_id.contains('/'));

        let moved = provider
            .move_note(&created.remote_id, "Archive", None)
            .await
            .unwrap();
        assert!(moved.remote_id.starts_with("Archive/"));
        assert!(moved.content_md.contains("Body"));
        assert_eq!(provider.list_notes().await.unwrap().len(), 1);

        assert!(provider.create_collection("_assets").await.is_err());
    }

    #[test]
    fn local_provider_blocks_path_traversal() {
        let dir = tempdir().unwrap();
        let provider = LocalFolderProvider::new(dir.path()).unwrap();
        assert!(provider.resolve_relative_md("../secret.md").is_err());
    }
}
