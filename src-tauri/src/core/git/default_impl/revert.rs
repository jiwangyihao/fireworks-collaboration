use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

use super::super::{
    errors::{ErrorCategory, GitError},
    service::ProgressPayload,
};

/// Revert a specific commit.
/// This creates a new commit that undoes the changes from the specified commit.
///
/// # Parameters
/// - `dest`: Repository path
/// - `commit_hash`: The SHA of the commit to revert
/// - `auto_commit`: Whether to automatically create the revert commit (true) or just stage changes (false)
pub fn git_revert<F: FnMut(ProgressPayload)>(
    dest: &Path,
    commit_hash: &str,
    auto_commit: bool,
    should_interrupt: &AtomicBool,
    mut on_progress: F,
) -> Result<(), GitError> {
    if should_interrupt.load(Ordering::Relaxed) {
        return Err(GitError::new(ErrorCategory::Cancel, "user canceled"));
    }

    let repo = git2::Repository::open(dest).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("open repo: {}", e.message()),
        )
    })?;

    let oid = git2::Oid::from_str(commit_hash).map_err(|e| {
        GitError::new(
            ErrorCategory::Protocol,
            format!("invalid commit hash: {}", e.message()),
        )
    })?;

    let commit = repo.find_commit(oid).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("find commit: {}", e.message()),
        )
    })?;

    on_progress(ProgressPayload {
        task_id: uuid::Uuid::nil(),
        kind: "GitRevert".into(),
        phase: "Reverting".into(),
        percent: 10,
        objects: None,
        bytes: None,
        total_hint: None,
    });

    // Perform the revert operation
    // This merges the reverse of the commit into the working directory and index
    let mut revert_opts = git2::RevertOptions::new();
    repo.revert(&commit, Some(&mut revert_opts)).map_err(|e| {
        GitError::new(
            ErrorCategory::Internal,
            format!("revert failed: {}", e.message()),
        )
    })?;

    if should_interrupt.load(Ordering::Relaxed) {
        return Err(GitError::new(ErrorCategory::Cancel, "user canceled"));
    }

    // If auto_commit is true, we need to create the commit
    if auto_commit {
        // TODO: This part is tricky because we need to handle potential conflicts.
        // If conflicts exist, we cannot auto-commit.
        // For now, let's check index for conflicts.
        let mut index = repo
            .index()
            .map_err(|e| GitError::new(ErrorCategory::Internal, e.message()))?;
        if index.has_conflicts() {
            return Err(GitError::new(
                ErrorCategory::Internal,
                "Revert resulted in conflicts. Please resolve them manually.",
            ));
        }

        // Committing logic would go here, effectively "git commit -m 'Revert ...'"
        // However, git2 revert doesn't automatically commit.
        // We might want to defer the commit to the user if conflicts happen,
        // or if we want to allow message editing.
        // For simplicity in this first iteration, we might just leave it staged (like auto_commit=false)
        // OR implement a basic commit.

        // Let's implement the basic commit reusing existing commit logic if possible,
        // or constructing the commit here.

        let signature = repo.signature().map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("failed to get signature: {}", e),
            )
        })?;
        let tree_id = index
            .write_tree()
            .map_err(|e| GitError::new(ErrorCategory::Internal, format!("write tree: {}", e)))?;
        let tree = repo
            .find_tree(tree_id)
            .map_err(|e| GitError::new(ErrorCategory::Internal, format!("find tree: {}", e)))?;

        let head = repo
            .head()
            .map_err(|e| GitError::new(ErrorCategory::Internal, format!("get head: {}", e)))?;
        let parent = head
            .peel_to_commit()
            .map_err(|e| GitError::new(ErrorCategory::Internal, format!("peel head: {}", e)))?;

        let msg = format!(
            "Revert \"{}\"",
            commit.summary().unwrap_or("unknown commit")
        );

        repo.commit(
            Some("HEAD"),
            &signature,
            &signature,
            &msg,
            &tree,
            &[&parent],
        )
        .map_err(|e| {
            GitError::new(
                ErrorCategory::Internal,
                format!("failed to create revert commit: {}", e),
            )
        })?;
    }

    on_progress(ProgressPayload {
        task_id: uuid::Uuid::nil(),
        kind: "GitRevert".into(),
        phase: "Completed".into(),
        percent: 100,
        objects: None,
        bytes: None,
        total_hint: None,
    });

    Ok(())
}
