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
            }
            _ => {}
        }
        diff_output.extend_from_slice(line.content());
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
