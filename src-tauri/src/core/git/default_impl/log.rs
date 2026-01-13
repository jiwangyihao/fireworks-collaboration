use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use crate::core::git::errors::{ErrorCategory, GitError};
use serde::Serialize;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CommitInfo {
    pub hash: String,
    pub short_hash: String,
    pub message: String,
    pub author: String,
    pub email: String,
    pub date: String,
    pub parents: Vec<String>,
}

pub fn git_log<F>(
    path: &Path,
    rev: Option<&str>,
    max_count: Option<u32>,
    should_interrupt: &AtomicBool,
    _on_progress: F,
) -> Result<Vec<CommitInfo>, GitError>
where
    F: FnMut(crate::core::git::service::ProgressPayload),
{
    let repo = git2::Repository::discover(path).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to open repo at '{}': {}", path.display(), e),
        )
    })?;

    if should_interrupt.load(Ordering::Relaxed) {
        return Err(GitError::new(ErrorCategory::Cancel, "Operation cancelled"));
    }

    let mut walk = repo.revwalk().map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to create revwalk: {}", e),
        )
    })?;

    if let Some(r) = rev {
        if r == "HEAD" {
            walk.push_head().map_err(|e| {
                GitError::new(
                    ErrorCategory::Internal,
                    format!("Failed to push HEAD: {}", e),
                )
            })?;
        } else if r != "WORKTREE" {
            walk.push_ref(r)
                .or_else(|_| walk.push_head())
                .map_err(|e| {
                    GitError::new(
                        ErrorCategory::Internal,
                        format!("Failed to push ref {}: {}", r, e),
                    )
                })?;
        } else {
            // WORKTREE case, just push HEAD for log? Or maybe invalid for log?
            // Usually users want HEAD history even if viewing worktree files.
            walk.push_head().map_err(|e| {
                GitError::new(
                    ErrorCategory::Internal,
                    format!("Failed to push HEAD: {}", e),
                )
            })?;
        }
    } else {
        walk.push_head().map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to push HEAD: {}", e),
            )
        })?;
    }

    walk.set_sorting(git2::Sort::TIME).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to set sorting: {}", e),
        )
    })?;

    let mut commits = Vec::new();
    let limit = max_count.unwrap_or(50);

    for (i, oid) in walk.enumerate() {
        if i as u32 >= limit {
            break;
        }
        if should_interrupt.load(Ordering::Relaxed) {
            return Err(GitError::new(ErrorCategory::Cancel, "Operation cancelled"));
        }

        let oid = oid.map_err(|e| {
            GitError::new(ErrorCategory::Internal, format!("Failed to get oid: {}", e))
        })?;

        let commit = repo.find_commit(oid).map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to find commit {}: {}", oid, e),
            )
        })?;

        let short_hash = commit
            .as_object()
            .short_id()
            .map(|buf| buf.as_str().unwrap_or("").to_string())
            .unwrap_or_else(|_| oid.to_string()[..7].to_string());

        let time = commit.time();
        // Use simplified time to avoid unused warnings
        let date_str = format!("{}", time.seconds());

        commits.push(CommitInfo {
            hash: oid.to_string(),
            short_hash,
            message: commit.message().unwrap_or("").to_string(),
            author: commit.author().name().unwrap_or("").to_string(),
            email: commit.author().email().unwrap_or("").to_string(),
            date: date_str,
            parents: commit.parent_ids().map(|p| p.to_string()).collect(),
        });
    }

    Ok(commits)
}
