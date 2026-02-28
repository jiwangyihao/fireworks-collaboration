use crate::core::git::errors::{ErrorCategory, GitError};
use std::path::Path;

/// Generate a diff for the repository.
///
/// # Arguments
/// * `repo_path` - Path to the repository root
/// * `path` - Optional specific path (file or directory) to diff
/// * `staged` - If true, diffs HEAD vs Index (staged changes). If false, diffs Index vs Workdir (unstaged changes).
pub fn git_diff(repo_path: &str, path: Option<String>, staged: bool) -> Result<String, GitError> {
    let repo = git2::Repository::open(Path::new(repo_path)).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to open repository: {}", e),
        )
    })?;

    let mut diff_opts = git2::DiffOptions::new();
    diff_opts.include_untracked(false); // Standard git diff behavior
    if let Some(p) = path {
        diff_opts.pathspec(p);
    }

    let diff = if staged {
        let head = repo.head().map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to get HEAD: {}", e),
            )
        })?;
        let tree = head.peel_to_tree().map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to peel HEAD to tree: {}", e),
            )
        })?;
        repo.diff_tree_to_index(Some(&tree), None, Some(&mut diff_opts))
    } else {
        repo.diff_index_to_workdir(None, Some(&mut diff_opts))
    }
    .map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to calculate diff: {}", e),
        )
    })?;

    let mut diff_output = Vec::new();
    diff.print(git2::DiffFormat::Patch, |_delta, _hunk, line| {
        let origin = line.origin();
        match origin {
            '+' | '-' | ' ' => {
                diff_output.push(origin as u8);
                diff_output.extend_from_slice(line.content());
            }
            'H' => {
                // Hunk header — 输出原始内容（已包含 @@ 标记）
                diff_output.extend_from_slice(line.content());
            }
            _ => {}
        }
        true
    })
    .map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to format diff: {}", e),
        )
    })?;

    String::from_utf8(diff_output).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Invalid UTF-8 in diff output: {}", e),
        )
    })
}

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub status: String, // "modified", "added", "deleted", "renamed"
}

/// Get files changed in a commit (comparing to parent).
pub fn git_commit_files(repo_path: &str, hash: &str) -> Result<Vec<GitFileChange>, GitError> {
    let repo = git2::Repository::open(Path::new(repo_path)).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to open repo: {}", e),
        )
    })?;

    let commit_oid = git2::Oid::from_str(hash).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Invalid commit hash: {}", e),
        )
    })?;
    let commit = repo.find_commit(commit_oid).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to find commit: {}", e),
        )
    })?;

    let tree = commit.tree().map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to get commit tree: {}", e),
        )
    })?;

    let parent_tree = if commit.parent_count() > 0 {
        let parent = commit.parent(0).map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to get parent: {}", e),
            )
        })?;
        Some(parent.tree().map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to get parent tree: {}", e),
            )
        })?)
    } else {
        None
    };

    let diff = repo
        .diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), None)
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to diff tree: {}", e),
            )
        })?;

    let mut changes = Vec::new();
    diff.foreach(
        &mut |delta, _| {
            let path = delta.new_file().path().or_else(|| delta.old_file().path());
            if let Some(p) = path {
                let status = match delta.status() {
                    git2::Delta::Added => "added",
                    git2::Delta::Deleted => "deleted",
                    git2::Delta::Modified => "modified",
                    git2::Delta::Renamed => "renamed",
                    git2::Delta::Copied => "copied",
                    _ => "unknown",
                };
                changes.push(GitFileChange {
                    path: p.to_string_lossy().to_string(),
                    status: status.to_string(),
                });
            }
            true
        },
        None,
        None,
        None,
    )
    .map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to iterate diff: {}", e),
        )
    })?;

    Ok(changes)
}

/// Get diff for a specific file in a commit.
pub fn git_diff_commit(repo_path: &str, hash: &str, path: &str) -> Result<String, GitError> {
    let repo = git2::Repository::open(Path::new(repo_path)).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to open repo: {}", e),
        )
    })?;

    let commit_oid = git2::Oid::from_str(hash).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Invalid commit hash: {}", e),
        )
    })?;
    let commit = repo.find_commit(commit_oid).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to find commit: {}", e),
        )
    })?;

    let tree = commit.tree().map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to get commit tree: {}", e),
        )
    })?;

    let parent_tree = if commit.parent_count() > 0 {
        let parent = commit.parent(0).map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to get parent: {}", e),
            )
        })?;
        Some(parent.tree().map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to get parent tree: {}", e),
            )
        })?)
    } else {
        None
    };

    let mut opts = git2::DiffOptions::new();
    opts.pathspec(path);

    let diff = repo
        .diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut opts))
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to diff tree: {}", e),
            )
        })?;

    let mut diff_output = Vec::new();
    diff.print(git2::DiffFormat::Patch, |_delta, _hunk, line| {
        let origin = line.origin();
        match origin {
            '+' | '-' | ' ' => {
                diff_output.push(origin as u8);
                diff_output.extend_from_slice(line.content());
            }
            'H' => {
                // Hunk header — 输出原始内容（已包含 @@ 标记）
                diff_output.extend_from_slice(line.content());
            }
            _ => {}
        }
        true
    })
    .map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to format diff: {}", e),
        )
    })?;

    String::from_utf8(diff_output).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Invalid UTF-8 in diff output: {}", e),
        )
    })
}
