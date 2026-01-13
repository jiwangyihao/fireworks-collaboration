use crate::core::git::errors::{ErrorCategory, GitError};
use std::process::Command;

/// Normalize a patch by ensuring consistent line endings.
/// Git apply expects patches with LF line endings.
fn normalize_patch(patch: &str) -> String {
    // Ensure LF line endings
    patch.replace("\r\n", "\n").replace('\r', "\n")
}

/// Apply a patch to the index (staging area).
pub fn git_apply_patch(repo_path: &str, patch: &str) -> Result<(), GitError> {
    let normalized = normalize_patch(patch);

    let mut child = Command::new("git")
        .current_dir(repo_path)
        .arg("apply")
        .arg("--cached")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to spawn git apply: {}", e),
            )
        })?;

    {
        use std::io::Write;
        let stdin = child.stdin.as_mut().ok_or_else(|| {
            GitError::new(
                ErrorCategory::Internal,
                "Failed to capture stdin".to_string(),
            )
        })?;
        stdin.write_all(normalized.as_bytes()).map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to write to stdin: {}", e),
            )
        })?;
    }

    let output = child.wait_with_output().map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to wait for git apply: {}", e),
        )
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(GitError::new(
            ErrorCategory::Internal,
            format!("git apply failed: {}", stderr),
        ));
    }

    Ok(())
}

/// Unstage a file from the index (staging area).
/// Equivalent to `git reset HEAD -- <path>`
pub fn git_unstage(repo_path: &str, path: &str) -> Result<(), GitError> {
    let output = Command::new("git")
        .current_dir(repo_path)
        .arg("reset")
        .arg("HEAD")
        .arg("--")
        .arg(path)
        .output()
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to run git reset: {}", e),
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(GitError::new(
            ErrorCategory::Internal,
            format!("git reset failed: {}", stderr),
        ));
    }

    Ok(())
}

/// Discard a hunk (revert changes in the working tree).
/// Uses `git apply` with the patch provided from frontend.
pub fn git_discard_hunk(repo_path: &str, patch: &str) -> Result<(), GitError> {
    let normalized = normalize_patch(patch);

    let mut child = Command::new("git")
        .current_dir(repo_path)
        .arg("apply")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to spawn git apply: {}", e),
            )
        })?;

    {
        use std::io::Write;
        let stdin = child.stdin.as_mut().ok_or_else(|| {
            GitError::new(
                ErrorCategory::Internal,
                "Failed to capture stdin".to_string(),
            )
        })?;
        stdin.write_all(normalized.as_bytes()).map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to write to stdin: {}", e),
            )
        })?;
    }

    let output = child.wait_with_output().map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("Failed to wait for git apply: {}", e),
        )
    })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(GitError::new(
            ErrorCategory::Internal,
            format!("git apply failed: {}", stderr),
        ));
    }

    Ok(())
}

pub fn git_discard_file(repo_path: &str, path: &str) -> Result<(), GitError> {
    // First, try `git checkout HEAD -- <path>` for tracked files
    let output = Command::new("git")
        .current_dir(repo_path)
        .arg("checkout")
        .arg("HEAD")
        .arg("--")
        .arg(path)
        .output()
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to execute git checkout HEAD: {}", e),
            )
        })?;

    if output.status.success() {
        return Ok(());
    }

    // If checkout failed, the file might be untracked. Try to remove it.
    // Check if it's an untracked file by looking at `git status --porcelain`
    let status_output = Command::new("git")
        .current_dir(repo_path)
        .arg("status")
        .arg("--porcelain")
        .arg("--")
        .arg(path)
        .output()
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("Failed to check file status: {}", e),
            )
        })?;

    let status_str = String::from_utf8_lossy(&status_output.stdout);

    // If status starts with "??" or "A ", it's an untracked or newly added file
    if status_str.starts_with("??") || status_str.starts_with("A ") || status_str.starts_with(" A")
    {
        // For untracked files, just delete them
        let file_path = std::path::Path::new(repo_path).join(path);
        if file_path.exists() {
            std::fs::remove_file(&file_path).map_err(|e| {
                GitError::new(
                    ErrorCategory::Internal,
                    format!("Failed to remove untracked file: {}", e),
                )
            })?;
        }
        return Ok(());
    }

    // Otherwise, return the original error
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(GitError::new(
        ErrorCategory::Internal,
        format!("git checkout HEAD failed: {}", stderr),
    ))
}
