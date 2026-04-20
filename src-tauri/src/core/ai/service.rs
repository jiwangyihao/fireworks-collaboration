use std::collections::HashMap;
use std::future::Future;
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::app::commands::{
    ai::{GenerateCommitMessageInput, GeneratePrDescriptionInput},
    credential::SharedCredentialFactory,
};
use crate::core::ai::runtime::{
    SharedAiProviderPreset, SharedAiReason, SharedAiRuntime, SHARED_AI_INTERNAL_HOST,
    SHARED_AI_INTERNAL_USERNAME,
};
use crate::core::{
    config::model::AppConfig,
    credential::Credential,
    http::{client::HttpClient, types::HttpRequestInput},
};

const SHARED_AI_DIFF_MAX_CHARS: usize = 12_000;
const SHARED_AI_DIFF_TRUNCATION_MARKER: &str = "\n...[diff truncated by shared ai runtime]\n";
const SHARED_AI_FILE_LIST_MAX_CHARS: usize = 2_000;
const SHARED_AI_FILE_LIST_TRUNCATION_MARKER: &str =
    "\n...[file list truncated by shared ai runtime]\n";
const SHARED_AI_PR_COMMITS_MAX_CHARS: usize = 2_000;
const SHARED_AI_PR_COMMITS_TRUNCATION_MARKER: &str =
    "\n...[commit list truncated by shared ai runtime]\n";
const SHARED_AI_PR_CONTEXT_MAX_CHARS: usize = 1_500;
const SHARED_AI_PR_CONTEXT_TRUNCATION_MARKER: &str =
    "\n...[context truncated by shared ai runtime]\n";
const SHARED_AI_MAX_COMPLETION_TOKENS: u32 = 800;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiUsage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StructuredCommitMessageResponse {
    pub r#type: String,
    #[serde(default)]
    pub scope: String,
    pub subject: String,
    #[serde(default)]
    pub details: Vec<String>,
    #[serde(default)]
    pub usage: AiUsage,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrDescriptionResponse {
    pub title: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub usage: AiUsage,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiUsage {
    #[serde(default)]
    pub prompt_tokens: Option<u32>,
    #[serde(default)]
    pub completion_tokens: Option<u32>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiMessage {
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiChoice {
    pub message: OpenAiMessage,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiChatResponse {
    #[serde(default)]
    pub choices: Vec<OpenAiChoice>,
    pub usage: Option<OpenAiUsage>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
struct OpenAiChatMessageRequest {
    role: &'static str,
    content: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
struct OpenAiReasoningConfig {
    effort: &'static str,
    summary: &'static str,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
struct OpenAiChatCompletionRequest {
    model: String,
    messages: Vec<OpenAiChatMessageRequest>,
    temperature: f32,
    stream: bool,
    max_tokens: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    service_tier: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning: Option<OpenAiReasoningConfig>,
    #[serde(skip_serializing_if = "Option::is_none")]
    include: Option<Vec<&'static str>>,
}

pub fn compact_diff_for_prompt(diff: &str, max_chars: usize) -> String {
    if diff.chars().count() <= max_chars {
        return diff.to_string();
    }

    let marker_chars = SHARED_AI_DIFF_TRUNCATION_MARKER.chars().count();
    if max_chars <= marker_chars {
        return SHARED_AI_DIFF_TRUNCATION_MARKER
            .chars()
            .take(max_chars)
            .collect();
    }

    let keep_chars = max_chars.saturating_sub(marker_chars);
    let prefix: String = diff.chars().take(keep_chars).collect();
    format!("{}{}", prefix.trim_end(), SHARED_AI_DIFF_TRUNCATION_MARKER)
}

pub fn parse_usage(raw: Option<OpenAiUsage>, model: &str) -> AiUsage {
    AiUsage {
        prompt_tokens: raw
            .as_ref()
            .and_then(|usage| usage.prompt_tokens)
            .unwrap_or(0),
        completion_tokens: raw
            .as_ref()
            .and_then(|usage| usage.completion_tokens)
            .unwrap_or(0),
        model: model.to_string(),
    }
}

pub fn map_ai_request_error(message: &str) -> &'static str {
    let lowered = message.to_ascii_lowercase();
    if lowered.contains("timeout") || lowered.contains("timed out") {
        "shared_ai_upstream_timeout"
    } else {
        "shared_ai_upstream_failed"
    }
}

fn map_ai_http_status_error(status: u16) -> &'static str {
    match status {
        408 | 504 | 524 => "shared_ai_upstream_timeout",
        _ => "shared_ai_upstream_failed",
    }
}

pub fn map_ai_contract_error(kind: &str) -> &'static str {
    match kind {
        "missing_credential" | "store_unavailable" => "unavailable_sync_failed",
        "invalid_json" | "missing_choice" => "shared_ai_invalid_response",
        _ => "shared_ai_upstream_failed",
    }
}

pub fn map_shared_ai_reason(reason: SharedAiReason) -> &'static str {
    match reason {
        SharedAiReason::DisabledNoEmbeddedSeed => "disabled_no_embedded_seed",
        SharedAiReason::DisabledRequiresNonInteractiveStore => {
            "disabled_requires_non_interactive_store"
        }
        SharedAiReason::UnavailableSyncFailed => "unavailable_sync_failed",
    }
}

fn extract_changed_files(diff: &str) -> Vec<String> {
    let mut files = Vec::new();

    for line in diff.lines() {
        let Some(rest) = line.strip_prefix("diff --git ") else {
            continue;
        };

        let mut parts = rest.split_whitespace();
        let _old_path = parts.next();
        let Some(new_path) = parts.next() else {
            continue;
        };
        let path = new_path.trim_start_matches("b/").to_string();
        if !files.contains(&path) {
            files.push(path);
        }
    }

    files
}

fn truncate_with_marker(content: &str, max_chars: usize, marker: &str) -> String {
    if content.chars().count() <= max_chars {
        return content.to_string();
    }

    let marker_chars = marker.chars().count();
    if max_chars <= marker_chars {
        return marker.chars().take(max_chars).collect();
    }

    let keep_chars = max_chars.saturating_sub(marker_chars);
    let prefix: String = content.chars().take(keep_chars).collect();
    format!("{}{}", prefix.trim_end(), marker)
}

fn format_changed_files(diff: &str, max_chars: usize) -> String {
    let formatted = if extract_changed_files(diff).is_empty() {
        "- (未识别到文件路径)".to_string()
    } else {
        extract_changed_files(diff)
            .into_iter()
            .map(|path| format!("- {path}"))
            .collect::<Vec<_>>()
            .join("\n")
    };

    truncate_with_marker(&formatted, max_chars, SHARED_AI_FILE_LIST_TRUNCATION_MARKER)
}

fn format_pr_commits(commits: &[String], max_chars: usize) -> String {
    let formatted = if commits.is_empty() {
        "- (未提供提交记录)".to_string()
    } else {
        commits
            .iter()
            .map(|commit| format!("- {commit}"))
            .collect::<Vec<_>>()
            .join("\n")
    };

    truncate_with_marker(
        &formatted,
        max_chars,
        SHARED_AI_PR_COMMITS_TRUNCATION_MARKER,
    )
}

fn format_pr_context(context: Option<&str>, max_chars: usize) -> String {
    let Some(context) = context.map(str::trim).filter(|value| !value.is_empty()) else {
        return String::new();
    };

    let bounded = truncate_with_marker(context, max_chars, SHARED_AI_PR_CONTEXT_TRUNCATION_MARKER);
    format!("\n\n额外上下文：\n{bounded}")
}

fn extract_first_json_object(payload: &str) -> Option<String> {
    let mut start = None;
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    for (index, ch) in payload.char_indices() {
        if let Some(start_index) = start {
            if in_string {
                if escaped {
                    escaped = false;
                    continue;
                }

                match ch {
                    '\\' => escaped = true,
                    '"' => in_string = false,
                    _ => {}
                }
                continue;
            }

            match ch {
                '"' => in_string = true,
                '{' => depth += 1,
                '}' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        return Some(payload[start_index..=index].to_string());
                    }
                }
                _ => {}
            }
        } else if ch == '{' {
            start = Some(index);
            depth = 1;
        }
    }

    None
}

fn normalize_model_payload(payload: &str) -> Result<String, String> {
    extract_first_json_object(payload.trim())
        .ok_or_else(|| map_ai_contract_error("invalid_json").to_string())
}

fn build_openai_request(
    runtime: &SharedAiRuntime,
    messages: Vec<OpenAiChatMessageRequest>,
) -> OpenAiChatCompletionRequest {
    match runtime.provider_preset {
        SharedAiProviderPreset::Legacy | SharedAiProviderPreset::Unknown => {
            OpenAiChatCompletionRequest {
                model: runtime.default_model.clone(),
                messages,
                temperature: 0.2,
                stream: false,
                max_tokens: SHARED_AI_MAX_COMPLETION_TOKENS,
                service_tier: None,
                reasoning: None,
                include: None,
            }
        }
        SharedAiProviderPreset::OpenAIReasoning => OpenAiChatCompletionRequest {
            model: runtime.default_model.clone(),
            messages,
            temperature: 0.2,
            stream: false,
            max_tokens: SHARED_AI_MAX_COMPLETION_TOKENS,
            service_tier: Some("priority"),
            reasoning: Some(OpenAiReasoningConfig {
                effort: "xhigh",
                summary: "auto",
            }),
            include: Some(vec!["reasoning.encrypted_content"]),
        },
    }
}

fn build_commit_request_body(
    runtime: &SharedAiRuntime,
    original_diff: &str,
    compacted_diff: &str,
) -> OpenAiChatCompletionRequest {
    let file_list = format_changed_files(original_diff, SHARED_AI_FILE_LIST_MAX_CHARS);
    build_openai_request(
        runtime,
        vec![
            OpenAiChatMessageRequest {
                role: "system",
                content: "你是一位资深开发者，专门负责生成规范的 Git 提交信息。请只输出 JSON 对象，不要输出任何额外解释、Markdown 或代码块。".to_string(),
            },
            OpenAiChatMessageRequest {
                role: "user",
                content: format!(
                    "请根据以下 Git Diff 生成一条符合 Conventional Commits 规范的提交信息。\n\n输出必须是 JSON 对象，字段固定为：type、scope、subject、details。\n\n约束：\n- type 必须是以下之一：feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert\n- scope 必须是简短小写英文单词；如果没有合适 scope，请输出空字符串\n- subject 使用中文，祈使语气，不加句号，50 字以内\n- details 必须是中文字符串数组；没有时输出空数组\n- 如果变更主要是空白、缩进、import 排序或代码格式化，请优先归类为 style 或 chore\n- 忽略纯格式化噪声，不要夸大成功能变更\n\n变更文件列表：\n{file_list}\n\nDiff 内容：\n{compacted_diff}"
                ),
            },
        ],
    )
}

fn build_pr_request_body(
    runtime: &SharedAiRuntime,
    input: &GeneratePrDescriptionInput,
) -> OpenAiChatCompletionRequest {
    let commits = format_pr_commits(&input.commits, SHARED_AI_PR_COMMITS_MAX_CHARS);
    let context = format_pr_context(input.context.as_deref(), SHARED_AI_PR_CONTEXT_MAX_CHARS);

    build_openai_request(
        runtime,
        vec![OpenAiChatMessageRequest {
            role: "user",
            content: format!(
                "你是一个协作编辑仓库的开发者，正在创建 Pull Request。\n\n请根据以下提交记录生成规范的 PR 标题和描述。\n\n输出必须是 JSON 对象，字段固定为：title、body。\n\n约束：\n- title 使用中文，优先沿用 Conventional Commits 风格，例如 feat(scope): 中文描述、docs(scope): 中文描述、fix(scope): 中文描述、style: 中文描述、chore: 中文描述\n- body 使用 Markdown，至少包含 `## 变更概述` 和 `## 变更内容` 两个章节；如果能识别路径或章节，再追加 `## 相关章节`\n- 不要输出 JSON 之外的解释、Markdown 代码块或其他文本\n\n提交记录：\n{commits}{context}"
            ),
        }],
    )
}

pub fn load_shared_ai_token(factory: &SharedCredentialFactory) -> Result<String, String> {
    let store = factory
        .lock()
        .map_err(|_| map_ai_contract_error("store_unavailable").to_string())?
        .as_ref()
        .cloned()
        .ok_or_else(|| map_ai_contract_error("store_unavailable").to_string())?;

    let credential = store
        .get(SHARED_AI_INTERNAL_HOST, Some(SHARED_AI_INTERNAL_USERNAME))
        .map_err(|_| map_ai_contract_error("store_unavailable").to_string())?
        .ok_or_else(|| map_ai_contract_error("missing_credential").to_string())?;

    Ok(credential.password_or_token)
}

fn build_shared_ai_request_input(
    runtime: &SharedAiRuntime,
    bearer_token: &str,
    body: String,
) -> HttpRequestInput {
    HttpRequestInput {
        url: format!(
            "{}/chat/completions",
            runtime.endpoint.trim_end_matches('/')
        ),
        method: "POST".to_string(),
        headers: HashMap::from([
            ("Content-Type".to_string(), "application/json".to_string()),
            (
                "Authorization".to_string(),
                format!("Bearer {bearer_token}"),
            ),
        ]),
        body_base64: Some(BASE64.encode(body.as_bytes())),
        timeout_ms: runtime.timeout_ms,
        force_real_sni: false,
        follow_redirects: false,
        max_redirects: 0,
    }
}

async fn with_shared_ai_timeout<F, T>(timeout_ms: u64, future: F) -> Result<T, String>
where
    F: Future<Output = Result<T, String>>,
{
    match tokio::time::timeout(Duration::from_millis(timeout_ms), future).await {
        Ok(result) => result,
        Err(_) => Err("shared_ai_upstream_timeout".to_string()),
    }
}

async fn post_chat_completion(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    bearer_token: &str,
    request: OpenAiChatCompletionRequest,
) -> Result<OpenAiChatResponse, String> {
    let client = HttpClient::new(app_cfg.clone());
    let body = serde_json::to_string(&request)
        .map_err(|_| map_ai_contract_error("request_encode_failed").to_string())?;
    let request = build_shared_ai_request_input(runtime, bearer_token, body);
    let response = with_shared_ai_timeout(runtime.timeout_ms, async move {
        client.send(request).await.map_err(|error| {
            let error_code = map_ai_request_error(&error.to_string());
            tracing::warn!(
                target = "shared_ai",
                error_code,
                "shared ai upstream request failed"
            );
            error_code.to_string()
        })
    })
    .await?;

    if !response.ok {
        let error_code = map_ai_http_status_error(response.status);
        tracing::warn!(
            target = "shared_ai",
            status = response.status,
            error_code,
            "shared ai upstream returned non-success status"
        );
        return Err(error_code.to_string());
    }

    let decoded_body = BASE64
        .decode(response.body_base64.as_bytes())
        .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;

    serde_json::from_slice(&decoded_body)
        .map_err(|_| map_ai_contract_error("invalid_json").to_string())
}

pub async fn generate_commit_message_with_runtime(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: GenerateCommitMessageInput,
) -> Result<StructuredCommitMessageResponse, String> {
    ensure_shared_ai_seeded(runtime, factory)
        .map_err(|reason| map_shared_ai_reason(reason).to_string())?;

    let compacted_diff = compact_diff_for_prompt(&input.diff, SHARED_AI_DIFF_MAX_CHARS);
    let bearer_token = load_shared_ai_token(factory)?;
    let request = build_commit_request_body(runtime, &input.diff, &compacted_diff);
    let response = post_chat_completion(runtime, app_cfg, &bearer_token, request).await?;
    let payload = normalize_model_payload(
        &response
            .choices
            .first()
            .ok_or_else(|| map_ai_contract_error("missing_choice").to_string())?
            .message
            .content,
    )?;
    let mut structured: StructuredCommitMessageResponse = serde_json::from_str(&payload)
        .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;
    structured.usage = parse_usage(response.usage, &runtime.default_model);

    tracing::info!(
        target = "shared_ai",
        command = "generate_commit_message",
        model = %runtime.default_model,
        "shared ai request succeeded"
    );

    Ok(structured)
}

pub async fn generate_pr_description_with_runtime(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: GeneratePrDescriptionInput,
) -> Result<PrDescriptionResponse, String> {
    ensure_shared_ai_seeded(runtime, factory)
        .map_err(|reason| map_shared_ai_reason(reason).to_string())?;

    let bearer_token = load_shared_ai_token(factory)?;
    let request = build_pr_request_body(runtime, &input);
    let response = post_chat_completion(runtime, app_cfg, &bearer_token, request).await?;
    let payload = normalize_model_payload(
        &response
            .choices
            .first()
            .ok_or_else(|| map_ai_contract_error("missing_choice").to_string())?
            .message
            .content,
    )?;
    let mut structured: PrDescriptionResponse = serde_json::from_str(&payload)
        .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;
    structured.usage = parse_usage(response.usage, &runtime.default_model);

    tracing::info!(
        target = "shared_ai",
        command = "generate_pr_description",
        model = %runtime.default_model,
        "shared ai request succeeded"
    );

    Ok(structured)
}

pub fn ensure_shared_ai_seeded(
    runtime: &SharedAiRuntime,
    factory: &SharedCredentialFactory,
) -> Result<(), SharedAiReason> {
    if let Some(reason) = runtime.status_reason() {
        return Err(reason);
    }

    let desired_token = runtime
        .embedded_key
        .ok_or(SharedAiReason::DisabledNoEmbeddedSeed)?;

    let store = factory
        .lock()
        .map_err(|_| SharedAiReason::UnavailableSyncFailed)?
        .as_ref()
        .cloned()
        .ok_or(SharedAiReason::UnavailableSyncFailed)?;

    let seeded_credential = Credential::new(
        SHARED_AI_INTERNAL_HOST.to_string(),
        SHARED_AI_INTERNAL_USERNAME.to_string(),
        desired_token.to_string(),
    );

    match store.get(SHARED_AI_INTERNAL_HOST, Some(SHARED_AI_INTERNAL_USERNAME)) {
        Ok(Some(existing)) if existing.password_or_token == desired_token => return Ok(()),
        Ok(None) => {
            return store.add(seeded_credential).map_err(|err| {
                tracing::warn!(
                    target = "shared_ai",
                    error = %err,
                    "Failed to seed missing embedded shared AI credential"
                );
                SharedAiReason::UnavailableSyncFailed
            });
        }
        Ok(Some(existing)) => {
            store
                .remove(SHARED_AI_INTERNAL_HOST, SHARED_AI_INTERNAL_USERNAME)
                .map_err(|err| {
                    tracing::warn!(
                        target = "shared_ai",
                        error = %err,
                        "Failed to replace embedded shared AI credential"
                    );
                    SharedAiReason::UnavailableSyncFailed
                })?;

            if let Err(err) = store.add(seeded_credential) {
                tracing::warn!(
                    target = "shared_ai",
                    error = %err,
                    "Failed to update embedded shared AI credential"
                );

                if let Err(restore_err) = store.add(existing) {
                    tracing::warn!(
                        target = "shared_ai",
                        error = %restore_err,
                        "Failed to restore previous shared AI credential after update failure"
                    );
                }

                return Err(SharedAiReason::UnavailableSyncFailed);
            }

            return Ok(());
        }
        Err(err) => {
            tracing::warn!(
                target = "shared_ai",
                error = %err,
                "Failed to read embedded shared AI credential"
            );
            return Err(SharedAiReason::UnavailableSyncFailed);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::core::ai::runtime::{SharedAiReason, SharedAiRuntime};
    use crate::core::credential::{
        config::{CredentialConfig, StorageType},
        factory::CredentialStoreFactory,
        storage::{CredentialStore, CredentialStoreError, CredentialStoreResult},
        Credential,
    };

    #[test]
    fn test_compact_diff_for_prompt_clamps_large_diff_without_ai_subrequests() {
        let diff = "diff --git a/a.txt b/a.txt\n".to_string() + &"+line\n".repeat(20_000);

        let compacted = compact_diff_for_prompt(&diff, 12_000);

        assert!(compacted.len() < diff.len());
        assert!(compacted.contains("diff --git"));
        assert!(compacted.ends_with("\n...[diff truncated by shared ai runtime]\n"));
    }

    #[test]
    fn test_parse_usage_accepts_missing_usage() {
        let usage = parse_usage(None, "deepseek-v3.2");

        assert_eq!(usage.prompt_tokens, 0);
        assert_eq!(usage.completion_tokens, 0);
        assert_eq!(usage.model, "deepseek-v3.2");
    }

    #[test]
    fn test_parse_usage_accepts_partial_usage_fields() {
        let partial_prompt: OpenAiChatResponse = serde_json::from_value(serde_json::json!({
            "choices": [],
            "usage": { "prompt_tokens": 7 }
        }))
        .unwrap();
        let partial_completion: OpenAiChatResponse = serde_json::from_value(serde_json::json!({
            "choices": [],
            "usage": { "completion_tokens": 5 }
        }))
        .unwrap();
        let empty_usage: OpenAiChatResponse = serde_json::from_value(serde_json::json!({
            "choices": [],
            "usage": {}
        }))
        .unwrap();

        let prompt_usage = parse_usage(partial_prompt.usage, "deepseek-v3.2");
        let completion_usage = parse_usage(partial_completion.usage, "deepseek-v3.2");
        let empty = parse_usage(empty_usage.usage, "deepseek-v3.2");

        assert_eq!(prompt_usage.prompt_tokens, 7);
        assert_eq!(prompt_usage.completion_tokens, 0);
        assert_eq!(completion_usage.prompt_tokens, 0);
        assert_eq!(completion_usage.completion_tokens, 5);
        assert_eq!(empty.prompt_tokens, 0);
        assert_eq!(empty.completion_tokens, 0);
    }

    #[test]
    fn test_map_ai_request_error_distinguishes_timeout() {
        assert_eq!(
            map_ai_request_error("connect timeout"),
            "shared_ai_upstream_timeout"
        );
        assert_eq!(
            map_ai_request_error("500 internal error"),
            "shared_ai_upstream_failed"
        );
    }

    #[test]
    fn test_map_ai_contract_error_returns_stable_codes() {
        assert_eq!(
            map_ai_contract_error("missing_credential"),
            "unavailable_sync_failed"
        );
        assert_eq!(
            map_ai_contract_error("invalid_json"),
            "shared_ai_invalid_response"
        );
        assert_eq!(
            map_ai_contract_error("some_internal_kind"),
            "shared_ai_upstream_failed"
        );
    }

    #[test]
    fn test_build_shared_ai_request_input_disables_redirects() {
        let runtime = SharedAiRuntime::from_embedded(
            Some("sk-test"),
            Some("2026-04-19.1"),
            Some("https://shared.example/v1"),
            None,
            None,
        );

        let request = build_shared_ai_request_input(&runtime, "sk-live", "{}".to_string());

        assert!(!request.follow_redirects);
        assert_eq!(request.max_redirects, 0);
        assert_eq!(
            request.url,
            "https://shared.example/v1/chat/completions".to_string()
        );
    }

    #[test]
    fn test_normalize_model_payload_accepts_fenced_json() {
        let normalized =
            normalize_model_payload("```json\n{\"type\":\"feat\",\"scope\":\"git\"}\n```").unwrap();

        assert_eq!(normalized, "{\"type\":\"feat\",\"scope\":\"git\"}");
    }

    #[test]
    fn test_normalize_model_payload_extracts_json_object_from_wrapped_text() {
        let normalized = normalize_model_payload(
            "下面是结果：\n{\"title\":\"feat(git): 新增共享通道\",\"body\":\"## 变更概述\"}\n请直接使用",
        )
        .unwrap();

        assert_eq!(
            normalized,
            "{\"title\":\"feat(git): 新增共享通道\",\"body\":\"## 变更概述\"}"
        );
    }

    #[test]
    fn test_format_changed_files_truncates_large_file_list() {
        let diff = (0..200)
            .map(|index| format!("diff --git a/file-{index}.txt b/file-{index}.txt\n"))
            .collect::<String>();

        let formatted = format_changed_files(&diff, 120);

        assert!(formatted.len() <= 120);
        assert!(formatted.contains("- file-0.txt"));
        assert!(formatted.ends_with("\n...[file list truncated by shared ai runtime]\n"));
    }

    #[test]
    fn test_map_ai_http_status_error_distinguishes_timeout_statuses() {
        assert_eq!(map_ai_http_status_error(408), "shared_ai_upstream_timeout");
        assert_eq!(map_ai_http_status_error(504), "shared_ai_upstream_timeout");
        assert_eq!(map_ai_http_status_error(524), "shared_ai_upstream_timeout");
        assert_eq!(map_ai_http_status_error(500), "shared_ai_upstream_failed");
    }

    #[tokio::test]
    async fn test_with_shared_ai_timeout_returns_timeout_code() {
        let result = with_shared_ai_timeout(10, async {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            Ok::<_, String>(())
        })
        .await;

        assert_eq!(result, Err("shared_ai_upstream_timeout".to_string()));
    }

    #[test]
    fn test_build_pr_request_body_truncates_long_commits_and_context() {
        let runtime = SharedAiRuntime::from_embedded(
            Some("sk-test"),
            Some("2026-04-19.1"),
            Some("https://shared.example/v1"),
            None,
            None,
        );
        let commits = (0..200)
            .map(|index| format!("feat(repo): commit-{index}-{}", "x".repeat(40)))
            .collect::<Vec<_>>();
        let context_tail = "context-tail-marker";
        let input = GeneratePrDescriptionInput {
            commits,
            context: Some(format!("{}{}", "c".repeat(4_000), context_tail)),
        };

        let request = build_pr_request_body(&runtime, &input);
        let content = request.messages[0].content.clone();

        assert!(content.contains("commit list truncated by shared ai runtime"));
        assert!(content.contains("context truncated by shared ai runtime"));
        assert!(content.contains("commit-0-"));
        assert!(!content.contains("commit-199-"));
        assert!(!content.contains(context_tail));
    }

    #[test]
    fn test_build_pr_request_body_includes_fixed_completion_limit() {
        let runtime = SharedAiRuntime::from_embedded(
            Some("sk-test"),
            Some("2026-04-19.1"),
            Some("https://shared.example/v1"),
            None,
            None,
        );
        let input = GeneratePrDescriptionInput {
            commits: vec!["feat(repo): add shared ai channel".to_string()],
            context: None,
        };

        let request = build_pr_request_body(&runtime, &input);

        assert_eq!(request.max_tokens, SHARED_AI_MAX_COMPLETION_TOKENS);
    }

    #[test]
    fn build_openai_request_legacy_does_not_include_reasoning_fields() {
        let runtime = SharedAiRuntime::from_provider_embedded(
            Some("legacy"),
            Some("sk-test"),
            Some("2026-04-20.1"),
            Some("https://legacy.example/v1"),
            Some("deepseek-v3.2"),
            None,
        );

        let value = serde_json::to_value(build_openai_request(&runtime, vec![])).unwrap();

        assert!(value.get("service_tier").is_none());
        assert!(value.get("reasoning").is_none());
        assert!(value.get("include").is_none());
    }

    #[test]
    fn build_openai_request_openai_reasoning_includes_fixed_reasoning_fields() {
        let runtime = SharedAiRuntime::from_provider_embedded(
            Some("openai_reasoning"),
            Some("sk-test"),
            Some("2026-04-20.1"),
            Some("https://oai.example/v1"),
            Some("ignored-model"),
            None,
        );

        let value = serde_json::to_value(build_openai_request(&runtime, vec![])).unwrap();

        assert_eq!(
            value.get("service_tier").and_then(|v| v.as_str()),
            Some("priority")
        );
        assert_eq!(
            value.pointer("/reasoning/effort").and_then(|v| v.as_str()),
            Some("xhigh")
        );
        assert_eq!(
            value.pointer("/reasoning/summary").and_then(|v| v.as_str()),
            Some("auto")
        );
        assert_eq!(
            value.pointer("/include/0").and_then(|v| v.as_str()),
            Some("reasoning.encrypted_content")
        );
    }

    #[test]
    fn build_openai_request_openai_reasoning_preserves_base_contract_in_dto_and_json() {
        let runtime = SharedAiRuntime::from_provider_embedded(
            Some("openai_reasoning"),
            Some("sk-test"),
            Some("2026-04-20.1"),
            Some("https://oai.example/v1"),
            Some("ignored-model"),
            None,
        );

        let request = build_openai_request(
            &runtime,
            vec![OpenAiChatMessageRequest {
                role: "user",
                content: "hello".to_string(),
            }],
        );

        assert_eq!(
            request,
            OpenAiChatCompletionRequest {
                model: runtime.default_model.clone(),
                messages: vec![OpenAiChatMessageRequest {
                    role: "user",
                    content: "hello".to_string(),
                }],
                temperature: 0.2,
                stream: false,
                max_tokens: SHARED_AI_MAX_COMPLETION_TOKENS,
                service_tier: Some("priority"),
                reasoning: Some(OpenAiReasoningConfig {
                    effort: "xhigh",
                    summary: "auto",
                }),
                include: Some(vec!["reasoning.encrypted_content"]),
            }
        );

        let value = serde_json::to_value(&request).unwrap();

        assert_eq!(
            value,
            serde_json::json!({
                "model": runtime.default_model,
                "messages": [
                    {
                        "role": "user",
                        "content": "hello"
                    }
                ],
                "temperature": request.temperature,
                "stream": false,
                "max_tokens": SHARED_AI_MAX_COMPLETION_TOKENS,
                "service_tier": "priority",
                "reasoning": {
                    "effort": "xhigh",
                    "summary": "auto"
                },
                "include": ["reasoning.encrypted_content"]
            })
        );
    }

    #[derive(Clone)]
    struct FailingReplaceStore {
        state: Arc<Mutex<FailingReplaceState>>,
    }

    struct FailingReplaceState {
        stored: Option<Credential>,
        fail_get: bool,
        fail_next_new_seed_add: bool,
        remove_calls: usize,
        add_calls: usize,
    }

    impl FailingReplaceStore {
        fn with_existing(existing: Credential) -> Self {
            Self {
                state: Arc::new(Mutex::new(FailingReplaceState {
                    stored: Some(existing),
                    fail_get: false,
                    fail_next_new_seed_add: true,
                    remove_calls: 0,
                    add_calls: 0,
                })),
            }
        }

        fn with_read_failure(existing: Option<Credential>) -> Self {
            Self {
                state: Arc::new(Mutex::new(FailingReplaceState {
                    stored: existing,
                    fail_get: true,
                    fail_next_new_seed_add: false,
                    remove_calls: 0,
                    add_calls: 0,
                })),
            }
        }

        fn stored_token(&self) -> Option<String> {
            self.state
                .lock()
                .unwrap()
                .stored
                .as_ref()
                .map(|cred| cred.password_or_token.clone())
        }

        fn remove_calls(&self) -> usize {
            self.state.lock().unwrap().remove_calls
        }

        fn add_calls(&self) -> usize {
            self.state.lock().unwrap().add_calls
        }
    }

    impl CredentialStore for FailingReplaceStore {
        fn get(
            &self,
            host: &str,
            username: Option<&str>,
        ) -> CredentialStoreResult<Option<Credential>> {
            let state = self.state.lock().unwrap();
            if state.fail_get {
                return Err(CredentialStoreError::AccessError(
                    "read unavailable".to_string(),
                ));
            }

            Ok(state.stored.as_ref().and_then(|cred| {
                if cred.host == host && username == Some(cred.username.as_str()) {
                    Some(cred.clone())
                } else {
                    None
                }
            }))
        }

        fn add(&self, credential: Credential) -> CredentialStoreResult<()> {
            let mut state = self.state.lock().unwrap();
            state.add_calls += 1;

            if state.fail_next_new_seed_add && credential.password_or_token == "sk-new" {
                state.fail_next_new_seed_add = false;
                return Err(CredentialStoreError::AccessError(
                    "write unavailable".to_string(),
                ));
            }

            state.stored = Some(credential);
            Ok(())
        }

        fn remove(&self, host: &str, username: &str) -> CredentialStoreResult<()> {
            let mut state = self.state.lock().unwrap();
            state.remove_calls += 1;

            match state.stored.as_ref() {
                Some(cred) if cred.host == host && cred.username == username => {
                    state.stored = None;
                    Ok(())
                }
                Some(_) | None => Err(CredentialStoreError::NotFound(format!("{username}@{host}"))),
            }
        }

        fn list(&self) -> CredentialStoreResult<Vec<Credential>> {
            Ok(self.state.lock().unwrap().stored.iter().cloned().collect())
        }

        fn list_all(&self) -> CredentialStoreResult<Vec<Credential>> {
            self.list()
        }

        fn update_last_used(&self, host: &str, username: &str) -> CredentialStoreResult<()> {
            let mut state = self.state.lock().unwrap();
            match state.stored.as_mut() {
                Some(cred) if cred.host == host && cred.username == username => {
                    cred.update_last_used();
                    Ok(())
                }
                Some(_) | None => Err(CredentialStoreError::NotFound(format!("{username}@{host}"))),
            }
        }
    }

    #[test]
    fn test_ensure_shared_ai_seeded_without_seed_is_disabled() {
        let runtime = SharedAiRuntime::from_embedded(None, None, None, None, None);
        let factory = std::sync::Arc::new(std::sync::Mutex::new(None));

        let result = ensure_shared_ai_seeded(&runtime, &factory);

        assert_eq!(result, Err(SharedAiReason::DisabledNoEmbeddedSeed));
    }

    #[test]
    fn test_ensure_shared_ai_seeded_overwrites_mismatched_token() {
        let store = CredentialStoreFactory::create(
            &CredentialConfig::default().with_storage(StorageType::Memory),
        )
        .unwrap();
        store
            .add(Credential::new(
                "shared-ai.internal".to_string(),
                "release".to_string(),
                "sk-old".to_string(),
            ))
            .unwrap();

        let factory = std::sync::Arc::new(std::sync::Mutex::new(Some(store)));
        let runtime =
            SharedAiRuntime::from_embedded(Some("sk-new"), Some("2026-04-19.1"), None, None, None);

        ensure_shared_ai_seeded(&runtime, &factory).unwrap();

        let stored = factory
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .get("shared-ai.internal", Some("release"))
            .unwrap()
            .unwrap();
        assert_eq!(stored.password_or_token, "sk-new");
    }

    #[test]
    fn test_ensure_shared_ai_seeded_keeps_matching_token() {
        let store = CredentialStoreFactory::create(
            &CredentialConfig::default().with_storage(StorageType::Memory),
        )
        .unwrap();
        store
            .add(Credential::new(
                "shared-ai.internal".to_string(),
                "release".to_string(),
                "sk-same".to_string(),
            ))
            .unwrap();

        let factory = std::sync::Arc::new(std::sync::Mutex::new(Some(store.clone())));
        let runtime =
            SharedAiRuntime::from_embedded(Some("sk-same"), Some("2026-04-19.1"), None, None, None);

        ensure_shared_ai_seeded(&runtime, &factory).unwrap();

        let stored = store
            .get("shared-ai.internal", Some("release"))
            .unwrap()
            .unwrap();
        assert_eq!(stored.password_or_token, "sk-same");
    }

    #[test]
    fn test_ensure_shared_ai_seeded_returns_sync_failed_when_store_missing() {
        let factory = std::sync::Arc::new(std::sync::Mutex::new(None));
        let runtime =
            SharedAiRuntime::from_embedded(Some("sk-new"), Some("2026-04-19.1"), None, None, None);

        let result = ensure_shared_ai_seeded(&runtime, &factory);

        assert_eq!(result, Err(SharedAiReason::UnavailableSyncFailed));
    }

    #[test]
    fn test_ensure_shared_ai_seeded_returns_sync_failed_when_read_is_unavailable() {
        let store = FailingReplaceStore::with_read_failure(Some(Credential::new(
            "shared-ai.internal".to_string(),
            "release".to_string(),
            "sk-old".to_string(),
        )));
        let factory = Arc::new(Mutex::new(Some(
            Arc::new(store.clone()) as Arc<dyn CredentialStore>
        )));
        let runtime =
            SharedAiRuntime::from_embedded(Some("sk-new"), Some("2026-04-19.1"), None, None, None);

        let result = ensure_shared_ai_seeded(&runtime, &factory);

        assert_eq!(result, Err(SharedAiReason::UnavailableSyncFailed));
        assert_eq!(store.remove_calls(), 0);
        assert_eq!(store.add_calls(), 0);
        assert_eq!(store.stored_token().as_deref(), Some("sk-old"));
    }

    #[test]
    fn test_ensure_shared_ai_seeded_restores_previous_token_when_replace_write_fails() {
        let store = FailingReplaceStore::with_existing(Credential::new(
            "shared-ai.internal".to_string(),
            "release".to_string(),
            "sk-old".to_string(),
        ));
        let factory = Arc::new(Mutex::new(Some(
            Arc::new(store.clone()) as Arc<dyn CredentialStore>
        )));
        let runtime =
            SharedAiRuntime::from_embedded(Some("sk-new"), Some("2026-04-19.1"), None, None, None);

        let result = ensure_shared_ai_seeded(&runtime, &factory);

        assert_eq!(result, Err(SharedAiReason::UnavailableSyncFailed));
        assert_eq!(store.remove_calls(), 1);
        assert_eq!(store.add_calls(), 2);
        assert_eq!(store.stored_token().as_deref(), Some("sk-old"));
    }
}
