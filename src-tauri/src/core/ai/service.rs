use std::collections::HashMap;
use std::future::Future;
use std::time::Duration;

use async_trait::async_trait;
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
    ai::progress::SharedAiProgressSink,
    config::model::AppConfig,
    credential::Credential,
    http::{
        client::HttpClient,
        types::{HttpRequestInput, HttpResponseOutput},
    },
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
struct OpenAiStreamOptions {
    include_usage: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
struct OpenAiChatCompletionRequest {
    model: String,
    messages: Vec<OpenAiChatMessageRequest>,
    temperature: f32,
    stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    stream_options: Option<OpenAiStreamOptions>,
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
                stream: true,
                stream_options: Some(OpenAiStreamOptions {
                    include_usage: true,
                }),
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
            stream: true,
            stream_options: Some(OpenAiStreamOptions {
                include_usage: true,
            }),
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

#[async_trait]
trait SharedAiTransport: Send + Sync {
    async fn send_chat_completion(
        &self,
        runtime: &SharedAiRuntime,
        app_cfg: &AppConfig,
        bearer_token: &str,
        request: OpenAiChatCompletionRequest,
        on_chunk: &mut (dyn FnMut(Vec<u8>) -> Result<(), String> + Send),
    ) -> Result<HttpResponseOutput, String>;
}

struct RuntimeSharedAiTransport;

#[async_trait]
impl SharedAiTransport for RuntimeSharedAiTransport {
    async fn send_chat_completion(
        &self,
        runtime: &SharedAiRuntime,
        app_cfg: &AppConfig,
        bearer_token: &str,
        request: OpenAiChatCompletionRequest,
        on_chunk: &mut (dyn FnMut(Vec<u8>) -> Result<(), String> + Send),
    ) -> Result<HttpResponseOutput, String> {
        let client = HttpClient::new(app_cfg.clone());
        let body = serde_json::to_string(&request)
            .map_err(|_| map_ai_contract_error("request_encode_failed").to_string())?;
        let request = build_shared_ai_request_input(runtime, bearer_token, body);

        with_shared_ai_timeout(runtime.timeout_ms, async move {
            let mut chunk_handler =
                |chunk: &[u8]| on_chunk(chunk.to_vec()).map_err(anyhow::Error::msg);

            client
                .send_stream(request, &mut chunk_handler)
                .await
                .map_err(|error| {
                    let error_code = map_ai_request_error(&error.to_string());
                    tracing::warn!(
                        target = "shared_ai",
                        error_code,
                        "shared ai upstream request failed"
                    );
                    error_code.to_string()
                })
        })
        .await
    }
}

#[derive(Debug, Clone)]
struct OpenAiStreamResult {
    content: String,
    usage: Option<OpenAiUsage>,
}

#[derive(Default)]
struct OpenAiStreamCollector {
    pending_bytes: Vec<u8>,
    reasoning_content: String,
    content: String,
    usage: Option<OpenAiUsage>,
}

impl OpenAiStreamCollector {
    fn push_chunk(
        &mut self,
        chunk: &[u8],
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<(), String> {
        self.pending_bytes.extend_from_slice(chunk);
        self.process_complete_events(sink)
    }

    fn finish(mut self, sink: &mut dyn SharedAiProgressSink) -> Result<OpenAiStreamResult, String> {
        self.process_complete_events(sink)?;

        if !self.pending_bytes.is_empty()
            && self
                .pending_bytes
                .iter()
                .any(|byte| !byte.is_ascii_whitespace())
        {
            let remaining = std::mem::take(&mut self.pending_bytes);
            self.process_event(&remaining, sink)?;
        }

        if self.content.trim().is_empty() {
            return Err(map_ai_contract_error("missing_choice").to_string());
        }

        Ok(OpenAiStreamResult {
            content: self.content,
            usage: self.usage,
        })
    }

    fn process_complete_events(
        &mut self,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<(), String> {
        while let Some((event_end, delimiter_len)) = find_sse_event_boundary(&self.pending_bytes) {
            let event = self.pending_bytes[..event_end].to_vec();
            self.pending_bytes.drain(..event_end + delimiter_len);
            self.process_event(&event, sink)?;
        }

        Ok(())
    }

    fn process_event(
        &mut self,
        event: &[u8],
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<(), String> {
        let text = std::str::from_utf8(event)
            .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;
        let trimmed = text.trim();

        if trimmed.is_empty() || trimmed.starts_with(':') {
            return Ok(());
        }

        let mut saw_data = false;
        for line in text.lines() {
            let Some(payload) = line.strip_prefix("data:") else {
                continue;
            };
            let payload = payload.trim();
            if payload.is_empty() {
                continue;
            }
            if payload == "[DONE]" {
                saw_data = true;
                continue;
            }

            let value: serde_json::Value = serde_json::from_str(payload)
                .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;
            saw_data = true;
            self.consume_stream_value(&value, sink);
        }

        if saw_data {
            Ok(())
        } else {
            Err(map_ai_contract_error("invalid_json").to_string())
        }
    }

    fn consume_stream_value(
        &mut self,
        value: &serde_json::Value,
        sink: &mut dyn SharedAiProgressSink,
    ) {
        if let Some(usage) = value.get("usage") {
            if !usage.is_null() {
                self.usage = serde_json::from_value::<OpenAiUsage>(usage.clone()).ok();
            }
        }

        let mut reasoning_fragments = Vec::new();
        let mut output_fragments = Vec::new();

        if let Some(kind) = value.get("type").and_then(serde_json::Value::as_str) {
            match kind {
                "response.reasoning.delta" | "response.reasoning_summary_text.delta" => {
                    if let Some(delta) = value.get("delta").or_else(|| value.get("text")) {
                        collect_text_fragments(delta, &mut reasoning_fragments);
                    }
                }
                "response.output_text.delta" => {
                    if let Some(delta) = value.get("delta").or_else(|| value.get("text")) {
                        collect_text_fragments(delta, &mut output_fragments);
                    }
                }
                _ => {}
            }
        }

        if let Some(choices) = value.get("choices").and_then(serde_json::Value::as_array) {
            for choice in choices {
                if let Some(delta) = choice.get("delta") {
                    for field in ["reasoning", "reasoning_content", "reasoning_text"] {
                        if let Some(value) = delta.get(field) {
                            collect_text_fragments(value, &mut reasoning_fragments);
                        }
                    }
                    if let Some(value) = delta.get("content") {
                        collect_text_fragments(value, &mut output_fragments);
                    }
                }
            }
        }

        for fragment in reasoning_fragments
            .into_iter()
            .filter(|fragment| !fragment.is_empty())
        {
            self.reasoning_content.push_str(&fragment);
            sink.emit(&format!(
                "思考中: {} tokens",
                estimate_stream_tokens(&self.reasoning_content)
            ));
        }

        for fragment in output_fragments
            .into_iter()
            .filter(|fragment| !fragment.is_empty())
        {
            self.content.push_str(&fragment);
            sink.emit(&format!(
                "输出中: {} tokens",
                estimate_stream_tokens(&self.content)
            ));
        }
    }
}

fn find_sse_event_boundary(buffer: &[u8]) -> Option<(usize, usize)> {
    let mut index = 0usize;
    while index < buffer.len() {
        if index + 1 < buffer.len() && buffer[index] == b'\n' && buffer[index + 1] == b'\n' {
            return Some((index, 2));
        }
        if index + 3 < buffer.len() && &buffer[index..index + 4] == b"\r\n\r\n" {
            return Some((index, 4));
        }
        index += 1;
    }
    None
}

fn collect_text_fragments(value: &serde_json::Value, fragments: &mut Vec<String>) {
    match value {
        serde_json::Value::String(text) => fragments.push(text.clone()),
        serde_json::Value::Array(items) => {
            for item in items {
                collect_text_fragments(item, fragments);
            }
        }
        serde_json::Value::Object(map) => {
            for field in ["text", "content", "delta", "reasoning_content"] {
                if let Some(value) = map.get(field) {
                    collect_text_fragments(value, fragments);
                }
            }
        }
        _ => {}
    }
}

fn estimate_stream_tokens(content: &str) -> u32 {
    let visible_chars = content.chars().count() as u32;
    if visible_chars == 0 {
        0
    } else {
        visible_chars.saturating_add(2) / 3
    }
}

async fn post_chat_completion_with_transport<T: SharedAiTransport + ?Sized>(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    bearer_token: &str,
    request: OpenAiChatCompletionRequest,
    on_chunk: &mut (dyn FnMut(Vec<u8>) -> Result<(), String> + Send),
    transport: &T,
) -> Result<HttpResponseOutput, String> {
    let response = transport
        .send_chat_completion(runtime, app_cfg, bearer_token, request, on_chunk)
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

    Ok(response)
}

pub async fn generate_commit_message_with_runtime(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: GenerateCommitMessageInput,
    sink: &mut dyn SharedAiProgressSink,
) -> Result<StructuredCommitMessageResponse, String> {
    generate_commit_message_with_transport(
        runtime,
        app_cfg,
        factory,
        input,
        sink,
        &RuntimeSharedAiTransport,
    )
    .await
}

async fn generate_commit_message_with_transport<T: SharedAiTransport + ?Sized>(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: GenerateCommitMessageInput,
    sink: &mut dyn SharedAiProgressSink,
    transport: &T,
) -> Result<StructuredCommitMessageResponse, String> {
    ensure_shared_ai_seeded(runtime, factory)
        .map_err(|reason| map_shared_ai_reason(reason).to_string())?;

    sink.emit("解析 Diff 结构...");
    let compacted_diff = compact_diff_for_prompt(&input.diff, SHARED_AI_DIFF_MAX_CHARS);
    sink.emit("计算 Token 数量...");
    let bearer_token = load_shared_ai_token(factory)?;
    let request = build_commit_request_body(runtime, &input.diff, &compacted_diff);
    sink.emit("生成提交信息...");
    let mut collector = OpenAiStreamCollector::default();
    let mut on_chunk = |chunk: Vec<u8>| collector.push_chunk(&chunk, sink);
    let _response = post_chat_completion_with_transport(
        runtime,
        app_cfg,
        &bearer_token,
        request,
        &mut on_chunk,
        transport,
    )
    .await?;
    let stream = collector.finish(sink)?;
    let payload = normalize_model_payload(&stream.content)?;
    let mut structured: StructuredCommitMessageResponse = serde_json::from_str(&payload)
        .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;
    structured.usage = parse_usage(stream.usage, &runtime.default_model);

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
    sink: &mut dyn SharedAiProgressSink,
) -> Result<PrDescriptionResponse, String> {
    generate_pr_description_with_transport(
        runtime,
        app_cfg,
        factory,
        input,
        sink,
        &RuntimeSharedAiTransport,
    )
    .await
}

async fn generate_pr_description_with_transport<T: SharedAiTransport + ?Sized>(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: GeneratePrDescriptionInput,
    sink: &mut dyn SharedAiProgressSink,
    transport: &T,
) -> Result<PrDescriptionResponse, String> {
    ensure_shared_ai_seeded(runtime, factory)
        .map_err(|reason| map_shared_ai_reason(reason).to_string())?;

    sink.emit("准备提交记录...");
    let bearer_token = load_shared_ai_token(factory)?;
    let request = build_pr_request_body(runtime, &input);
    sink.emit("生成中...");
    let mut collector = OpenAiStreamCollector::default();
    let mut on_chunk = |chunk: Vec<u8>| collector.push_chunk(&chunk, sink);
    let _response = post_chat_completion_with_transport(
        runtime,
        app_cfg,
        &bearer_token,
        request,
        &mut on_chunk,
        transport,
    )
    .await?;
    let stream = collector.finish(sink)?;
    let payload = normalize_model_payload(&stream.content)?;
    let mut structured: PrDescriptionResponse = serde_json::from_str(&payload)
        .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;
    structured.usage = parse_usage(stream.usage, &runtime.default_model);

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
    use std::convert::Infallible;
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    use super::*;
    use crate::core::ai::{
        is_allowed_shared_ai_status,
        runtime::{SharedAiReason, SharedAiRuntime},
    };
    use crate::core::credential::{
        config::{CredentialConfig, StorageType},
        factory::CredentialStoreFactory,
        storage::{CredentialStore, CredentialStoreError, CredentialStoreResult},
        Credential,
    };
    use crate::core::http::types::TimingInfo;
    use hyper::service::{make_service_fn, service_fn};
    use hyper::{Body, Response, Server};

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
            request_id: "req-pr-truncate".to_string(),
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
            request_id: "req-pr-limit".to_string(),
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
        assert_eq!(value.get("stream").and_then(|v| v.as_bool()), Some(true));
        assert_eq!(
            value
                .pointer("/stream_options/include_usage")
                .and_then(|v| v.as_bool()),
            Some(true)
        );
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
                stream: true,
                stream_options: Some(OpenAiStreamOptions {
                    include_usage: true,
                }),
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
                "stream": true,
                "stream_options": {
                    "include_usage": true
                },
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

    #[derive(Default)]
    struct CapturingProgressSink {
        statuses: Vec<String>,
    }

    impl SharedAiProgressSink for CapturingProgressSink {
        fn emit(&mut self, status: &str) {
            self.statuses.push(status.to_string());
        }
    }

    #[derive(Clone)]
    struct StubStreamTransport {
        chunks: Vec<Vec<u8>>,
        state: Arc<Mutex<StubStreamTransportState>>,
    }

    #[derive(Default)]
    struct StubStreamTransportState {
        calls: usize,
        requests: Vec<OpenAiChatCompletionRequest>,
    }

    impl StubStreamTransport {
        fn new(chunks: Vec<&str>) -> Self {
            Self {
                chunks: chunks
                    .into_iter()
                    .map(|chunk| chunk.as_bytes().to_vec())
                    .collect(),
                state: Arc::new(Mutex::new(StubStreamTransportState::default())),
            }
        }

        fn calls(&self) -> usize {
            self.state.lock().unwrap().calls
        }

        fn first_request(&self) -> OpenAiChatCompletionRequest {
            self.state.lock().unwrap().requests[0].clone()
        }
    }

    #[async_trait]
    impl SharedAiTransport for StubStreamTransport {
        async fn send_chat_completion(
            &self,
            _runtime: &SharedAiRuntime,
            _app_cfg: &AppConfig,
            _bearer_token: &str,
            request: OpenAiChatCompletionRequest,
            on_chunk: &mut (dyn FnMut(Vec<u8>) -> Result<(), String> + Send),
        ) -> Result<HttpResponseOutput, String> {
            let mut state = self.state.lock().unwrap();
            state.calls += 1;
            state.requests.push(request);
            drop(state);

            for chunk in &self.chunks {
                on_chunk(chunk.clone())?;
            }

            let full_body = self.chunks.concat();
            Ok(HttpResponseOutput {
                ok: true,
                status: 200,
                headers: HashMap::from([(
                    "content-type".to_string(),
                    "text/event-stream".to_string(),
                )]),
                body_base64: BASE64.encode(&full_body),
                used_fake_sni: false,
                ip: Some("127.0.0.1".to_string()),
                timing: TimingInfo {
                    connect_ms: 1,
                    tls_ms: 0,
                    first_byte_ms: 1,
                    total_ms: 1,
                },
                redirects: vec![],
                body_size: full_body.len(),
            })
        }
    }

    fn test_runtime() -> SharedAiRuntime {
        SharedAiRuntime::from_provider_embedded(
            Some("openai_reasoning"),
            Some("sk-test"),
            Some("2026-04-23.1"),
            Some("https://shared.example/v1"),
            Some("deepseek-v3.2"),
            None,
        )
    }

    fn test_factory() -> SharedCredentialFactory {
        let store = CredentialStoreFactory::create(
            &CredentialConfig::default().with_storage(StorageType::Memory),
        )
        .unwrap();
        Arc::new(Mutex::new(Some(store)))
    }

    #[tokio::test]
    async fn stream_commit_generation_emits_legacy_status_sequence() {
        let transport = StubStreamTransport::new(vec![
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"analyze diff\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"type\\\":\\\"feat\\\",\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"\\\"scope\\\":\\\"ai\\\",\\\"subject\\\":\\\"恢复渐进状态输出\\\",\\\"details\\\":[]}\"}}],\"usage\":{\"prompt_tokens\":21,\"completion_tokens\":13}}\n\n",
            "data: [DONE]\n\n",
        ]);
        let mut sink = CapturingProgressSink::default();

        let result = generate_commit_message_with_transport(
            &test_runtime(),
            &AppConfig::default(),
            &test_factory(),
            GenerateCommitMessageInput {
                request_id: "req-commit-stream".to_string(),
                diff: "diff --git a/src/lib.rs b/src/lib.rs\n+pub fn stream_status() {}\n"
                    .to_string(),
            },
            &mut sink,
            &transport,
        )
        .await
        .expect("commit streaming generation should succeed");

        assert_eq!(result.r#type, "feat");
        assert_eq!(result.scope, "ai");
        assert_eq!(result.subject, "恢复渐进状态输出");
        assert_eq!(result.usage.prompt_tokens, 21);
        assert_eq!(result.usage.completion_tokens, 13);
        assert_eq!(
            &sink.statuses[..3],
            &["解析 Diff 结构...", "计算 Token 数量...", "生成提交信息..."]
        );
        assert!(sink.statuses[3].starts_with("思考中: "));
        assert!(sink.statuses[3].ends_with(" tokens"));
        assert!(sink
            .statuses
            .iter()
            .skip(4)
            .any(|status| status.starts_with("输出中: ")));
        assert!(sink
            .statuses
            .iter()
            .all(|status| is_allowed_shared_ai_status(status)));
    }

    #[tokio::test]
    async fn stream_pr_generation_emits_legacy_status_sequence() {
        let transport = StubStreamTransport::new(vec![
            "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"review commits\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"title\\\":\\\"feat(ai): 恢复渐进状态输出\\\",\"}}]}\n\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"\\\"body\\\":\\\"## 变更概述\\\\n- 恢复旧状态\\\\n\\\\n## 变更内容\\\\n- 后端单次流式请求\\\"}\"}}],\"usage\":{\"prompt_tokens\":18,\"completion_tokens\":11}}\n\n",
            "data: [DONE]\n\n",
        ]);
        let mut sink = CapturingProgressSink::default();

        let result = generate_pr_description_with_transport(
            &test_runtime(),
            &AppConfig::default(),
            &test_factory(),
            GeneratePrDescriptionInput {
                request_id: "req-pr-stream".to_string(),
                commits: vec!["feat(ai): 恢复渐进状态输出".to_string()],
                context: Some("验证 PR 渐进状态恢复。".to_string()),
            },
            &mut sink,
            &transport,
        )
        .await
        .expect("PR streaming generation should succeed");

        assert_eq!(result.title, "feat(ai): 恢复渐进状态输出");
        assert!(result.body.contains("## 变更概述"));
        assert_eq!(result.usage.prompt_tokens, 18);
        assert_eq!(result.usage.completion_tokens, 11);
        assert_eq!(&sink.statuses[..2], &["准备提交记录...", "生成中..."]);
        assert!(sink.statuses[2].starts_with("思考中: "));
        assert!(sink.statuses[2].ends_with(" tokens"));
        assert!(sink
            .statuses
            .iter()
            .skip(3)
            .any(|status| status.starts_with("输出中: ")));
        assert!(sink
            .statuses
            .iter()
            .all(|status| is_allowed_shared_ai_status(status)));
    }

    #[tokio::test]
    async fn streaming_generation_uses_single_upstream_request() {
        let transport = StubStreamTransport::new(vec![
            "data: {\"choices\":[{\"delta\":{\"content\":\"{\\\"type\\\":\\\"feat\\\",\\\"scope\\\":\\\"ai\\\",\\\"subject\\\":\\\"单请求流式恢复\\\",\\\"details\\\":[]}\"}}],\"usage\":{\"prompt_tokens\":9,\"completion_tokens\":7}}\n\n",
            "data: [DONE]\n\n",
        ]);
        let mut sink = CapturingProgressSink::default();

        let result = generate_commit_message_with_transport(
            &test_runtime(),
            &AppConfig::default(),
            &test_factory(),
            GenerateCommitMessageInput {
                request_id: "req-single-stream".to_string(),
                diff: "diff --git a/src/lib.rs b/src/lib.rs\n+pub fn stream_once() {}\n"
                    .to_string(),
            },
            &mut sink,
            &transport,
        )
        .await
        .expect("single streaming request should succeed");

        let request = transport.first_request();
        assert_eq!(transport.calls(), 1);
        assert!(request.stream);
        assert_eq!(
            request
                .stream_options
                .as_ref()
                .map(|options| options.include_usage),
            Some(true)
        );
        assert_eq!(result.subject, "单请求流式恢复");
        assert_eq!(result.usage.prompt_tokens, 9);
        assert_eq!(result.usage.completion_tokens, 7);
    }

    #[test]
    fn stream_token_statuses_use_legacy_format() {
        let mut collector = OpenAiStreamCollector::default();
        let mut sink = CapturingProgressSink::default();

        collector
            .push_chunk(
                b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hello world\",\"content\":\"done\"}}]}\n\n",
                &mut sink,
            )
            .unwrap();

        let token_statuses = sink
            .statuses
            .into_iter()
            .filter(|status| status.starts_with("思考中: ") || status.starts_with("输出中: "))
            .collect::<Vec<_>>();

        assert!(!token_statuses.is_empty());
        assert!(token_statuses
            .iter()
            .all(|status| is_allowed_shared_ai_status(status)));
    }

    #[test]
    fn stream_token_statuses_are_chunk_independent() {
        let mut split_collector = OpenAiStreamCollector::default();
        let mut split_sink = CapturingProgressSink::default();
        let mut whole_collector = OpenAiStreamCollector::default();
        let mut whole_sink = CapturingProgressSink::default();

        split_collector
            .push_chunk(
                b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hel\"}}]}\n\n",
                &mut split_sink,
            )
            .unwrap();
        split_collector
            .push_chunk(
                b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"lo\"}}]}\n\n",
                &mut split_sink,
            )
            .unwrap();
        split_collector
            .push_chunk(
                b"data: {\"choices\":[{\"delta\":{\"content\":\"wor\"}}]}\n\n",
                &mut split_sink,
            )
            .unwrap();
        split_collector
            .push_chunk(
                b"data: {\"choices\":[{\"delta\":{\"content\":\"ld\"}}]}\n\n",
                &mut split_sink,
            )
            .unwrap();

        whole_collector
            .push_chunk(
                b"data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"hello\"}}]}\n\n",
                &mut whole_sink,
            )
            .unwrap();
        whole_collector
            .push_chunk(
                b"data: {\"choices\":[{\"delta\":{\"content\":\"world\"}}]}\n\n",
                &mut whole_sink,
            )
            .unwrap();

        let split_reasoning = split_sink
            .statuses
            .iter()
            .rev()
            .find(|status| status.starts_with("思考中: "))
            .unwrap();
        let whole_reasoning = whole_sink
            .statuses
            .iter()
            .rev()
            .find(|status| status.starts_with("思考中: "))
            .unwrap();
        let split_output = split_sink
            .statuses
            .iter()
            .rev()
            .find(|status| status.starts_with("输出中: "))
            .unwrap();
        let whole_output = whole_sink
            .statuses
            .iter()
            .rev()
            .find(|status| status.starts_with("输出中: "))
            .unwrap();

        assert_eq!(split_reasoning, whole_reasoning);
        assert_eq!(split_output, whole_output);
    }

    async fn spawn_stream_test_server(status: u16, body: &'static str) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind test server");
        let address = listener.local_addr().expect("read server address");
        let make_service = make_service_fn(move |_| async move {
            Ok::<_, Infallible>(service_fn(move |_| async move {
                Ok::<_, Infallible>(
                    Response::builder()
                        .status(status)
                        .header("content-type", "application/json")
                        .body(Body::from(body))
                        .expect("build response"),
                )
            }))
        });
        let server = Server::from_tcp(listener)
            .expect("create test server")
            .serve(make_service);

        tokio::spawn(async move {
            let _ = server.await;
        });

        format!("http://{address}/v1")
    }

    #[tokio::test]
    async fn non_success_stream_response_preserves_http_status_error_mapping() {
        let endpoint = Box::leak(
            spawn_stream_test_server(408, "timeout\n\n")
                .await
                .into_boxed_str(),
        );
        let runtime = SharedAiRuntime::from_provider_embedded(
            Some("openai_reasoning"),
            Some("sk-test"),
            Some("2026-04-23.1"),
            Some(endpoint),
            Some("deepseek-v3.2"),
            None,
        );
        let request = build_openai_request(
            &runtime,
            vec![OpenAiChatMessageRequest {
                role: "user",
                content: "hello".to_string(),
            }],
        );
        let mut collector = OpenAiStreamCollector::default();
        let mut sink = CapturingProgressSink::default();
        let mut on_chunk = |chunk: Vec<u8>| collector.push_chunk(&chunk, &mut sink);

        let error = post_chat_completion_with_transport(
            &runtime,
            &AppConfig::default(),
            "sk-test",
            request,
            &mut on_chunk,
            &RuntimeSharedAiTransport,
        )
        .await
        .unwrap_err();

        assert_eq!(error, "shared_ai_upstream_timeout");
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
