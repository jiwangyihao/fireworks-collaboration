use std::{path::Path, sync::atomic::AtomicBool};

use crate::core::git::transport::{ensure_registered, maybe_rewrite_https_to_custom};
// adaptive_tls_rollout 事件在任务注册层发射；此处不直接发射以便获取真实 task id。
// (helpers module handles SNI decision and config loading when needed)

use super::{
    errors::{ErrorCategory, GitError},
    service::{GitService, ProgressPayload},
};

pub mod add;
pub mod branch;
pub mod checkout;
pub mod commit;
pub mod diff;
pub mod helpers; // made public for test visibility of map_git2_error (i18n classification)
pub mod init;
pub mod log;
pub mod ops; // Made public for GitRunner access
pub mod opts;
pub mod patch;
pub mod push;
pub mod refname;
pub mod remote;
pub mod reset; // Git reset (hard reset for pull operations)
pub mod revert;
pub mod tag; // P2.2a: depth/filter/strategyOverride parsing placeholder // Git diff command

use crate::core::git::runner::{Git2Runner, GitRunner};
use std::sync::Arc;

pub struct DefaultGitService {
    runner: Arc<dyn GitRunner + Send + Sync>,
}

impl Default for DefaultGitService {
    fn default() -> Self {
        Self::new(Arc::new(Git2Runner::new()))
    }
}

impl DefaultGitService {
    pub fn new(runner: Arc<dyn GitRunner + Send + Sync>) -> Self {
        Self { runner }
    }
}

impl GitService for DefaultGitService {
    fn clone_blocking<F: FnMut(ProgressPayload)>(
        &self,
        repo: &str,
        dest: &Path,
        depth: Option<u32>,
        should_interrupt: &AtomicBool,
        mut on_progress: F,
    ) -> Result<(), GitError> {
        // 预发与取消检查
        helpers::preflight_generic("GitClone", should_interrupt, &mut on_progress)?;
        // 若 repo 看起来是本地路径，则进行快速存在性校验，避免阻塞在底层 clone 过程
        // 判定规则：绝对路径，或以 ./ ../ 开头，或包含反斜杠（Windows 常见），统一按路径处理
        let repo_trim = repo.trim();
        // 判定规则：本地路径、HTTP(S)、或 SCP-like 语法
        let source_type = identify_repo_source(repo_trim);
        match source_type {
            RepoSourceType::LocalPath => {
                let p = std::path::Path::new(repo_trim);
                if !p.exists() {
                    return Err(GitError::new(
                        ErrorCategory::Internal,
                        format!("source path does not exist: {repo_trim}"),
                    ));
                }
            }
            RepoSourceType::Http => {
                if let Ok(parsed) = url::Url::parse(repo_trim) {
                    let scheme_ok = matches!(parsed.scheme(), "http" | "https");
                    if !scheme_ok {
                        return Err(GitError::new(
                            ErrorCategory::Internal,
                            format!("unsupported url scheme: {}", parsed.scheme()),
                        ));
                    }
                } else {
                    return Err(GitError::new(
                        ErrorCategory::Internal,
                        "invalid repository url format",
                    ));
                }
            }
            RepoSourceType::ScpLike => {} // accepted
            RepoSourceType::Invalid => {
                return Err(GitError::new(
                    ErrorCategory::Internal,
                    "invalid repository path or url",
                ));
            }
        }
        let looks_like_path = matches!(source_type, RepoSourceType::LocalPath);
        // SNI 状态
        helpers::emit_sni_status("GitClone", Some(repo), &mut on_progress);
        // 注册与改写
        let cfg = crate::core::config::loader::load_or_init()
            .map_err(|e| GitError::new(ErrorCategory::Internal, format!("load config: {e}")))?;
        if let Err(e) = ensure_registered(&cfg) {
            return Err(GitError::new(
                ErrorCategory::Internal,
                format!("register custom transport: {}", e.message()),
            ));
        }
        let rewritten = maybe_rewrite_https_to_custom(&cfg, repo);
        let adaptive_used = rewritten.is_some();
        let repo_url_final = rewritten.unwrap_or_else(|| repo.to_string());
        // 若是本地路径克隆，git2/libgit2 不支持 depth 参数；忽略之以保持兼容（后续可发回退事件）。
        let effective_depth = if looks_like_path { None } else { depth };
        // Call runner directly
        let r = self.runner.clone_repo(
            repo_url_final.as_str(),
            dest,
            effective_depth,
            should_interrupt,
            &mut on_progress,
        );
        if adaptive_used {
            tracing::debug!(
                target = "git.clone",
                adaptive_tls_rollout = true,
                percent = cfg.http.fake_sni_rollout_percent,
                "adaptive tls applied for clone"
            );
        }
        r
    }

    fn fetch_blocking<F: FnMut(ProgressPayload)>(
        &self,
        repo_url: &str,
        dest: &Path,
        depth: Option<u32>,
        should_interrupt: &AtomicBool,
        mut on_progress: F,
    ) -> Result<(), GitError> {
        // 校验目标路径
        if !dest.join(".git").exists() {
            return Err(GitError::new(
                ErrorCategory::Internal,
                "dest is not a git repository (missing .git)",
            ));
        }
        // 预发与取消检查
        helpers::preflight_generic("GitFetch", should_interrupt, &mut on_progress)?;
        // SNI 状态
        let repo_url_trimmed = repo_url.trim();
        if !repo_url_trimmed.is_empty() {
            helpers::emit_sni_status("GitFetch", Some(repo_url_trimmed), &mut on_progress);
        } else {
            helpers::emit_sni_status("GitFetch", None, &mut on_progress);
        }
        // 注册与改写准备
        let cfg = crate::core::config::loader::load_or_init()
            .map_err(|e| GitError::new(ErrorCategory::Internal, format!("load config: {e}")))?;
        if let Err(e) = ensure_registered(&cfg) {
            return Err(GitError::new(
                ErrorCategory::Internal,
                format!("register custom transport: {}", e.message()),
            ));
        }
        // Bridge to dedicated module (P2.0). Internals currently delegate to ops.rs.
        // 若 repo_url 为空表示使用已配置远程；depth 在本地 fetch 上仍可生效（libgit2 支持针对远端协商）。
        // 本地路径（通过 repo_url 指向本地目录且非空）不应应用 depth（与 clone 行为一致），避免误解含义。
        let looks_like_local_input = if repo_url_trimmed.is_empty() {
            false
        } else {
            helpers::is_local_path_candidate(repo_url_trimmed)
        };
        // 如果输入不是显式本地路径，也可能通过 remote 名称指向本地路径（例如 origin -> C:/path）。尝试解析远程 URL。
        let mut looks_like_local_remote = false;
        if depth.is_some() {
            // 仅在需要时执行开销
            if let Ok(repo) = git2::Repository::open(dest) {
                // 优先使用 repo_url_trimmed 作为远程名；为空则尝试 origin
                let candidate_name = if repo_url_trimmed.is_empty() {
                    "origin"
                } else {
                    repo_url_trimmed
                };
                if let Ok(r) = repo.find_remote(candidate_name) {
                    if let Some(u) = r.url() {
                        if helpers::is_local_path_candidate(u) {
                            looks_like_local_remote = true;
                        }
                    }
                }
            }
        }
        let effective_depth = if looks_like_local_input || looks_like_local_remote {
            None
        } else {
            depth
        };
        // Call runner directly
        self.runner.fetch_repo(
            dest,
            repo_url,
            effective_depth,
            should_interrupt,
            &mut on_progress,
        )
    }

    fn push_blocking<F: FnMut(ProgressPayload)>(
        &self,
        dest: &Path,
        remote: Option<&str>,
        refspecs: Option<&[&str]>,
        creds: Option<(&str, &str)>,
        should_interrupt: &AtomicBool,
        mut on_progress: F,
    ) -> Result<(), GitError> {
        // Call runner directly
        self.runner.push_repo(
            dest,
            remote,
            refspecs,
            creds,
            should_interrupt,
            &mut on_progress,
        )
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum RepoSourceType {
    LocalPath,
    Http,
    ScpLike,
    Invalid,
}

pub fn identify_repo_source(s: &str) -> RepoSourceType {
    let t = s.trim();
    if helpers::is_local_path_candidate(t) {
        RepoSourceType::LocalPath
    } else if t.contains("://") {
        RepoSourceType::Http
    } else if t.contains('@') && t.contains(':') {
        RepoSourceType::ScpLike
    } else {
        RepoSourceType::Invalid
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_identify_repo_source() {
        assert_eq!(identify_repo_source("C:\\path"), RepoSourceType::LocalPath);
        assert_eq!(identify_repo_source("./local"), RepoSourceType::LocalPath);
        assert_eq!(
            identify_repo_source("https://github.com/foo"),
            RepoSourceType::Http
        );
        assert_eq!(
            identify_repo_source("git@github.com:foo/bar"),
            RepoSourceType::ScpLike
        );
        assert_eq!(
            identify_repo_source("just-a-string"),
            RepoSourceType::Invalid
        );
        assert_eq!(
            identify_repo_source("  https://github.com/foo  "),
            RepoSourceType::Http
        );
    }
}
