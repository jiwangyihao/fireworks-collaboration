use serde::Serialize;

use crate::events::emitter::{emit_all, AppHandle};

pub const SHARED_AI_PROGRESS_EVENT: &str = "ai://progress";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SharedAiProgressKind {
    CommitMessage,
    PrDescription,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SharedAiProgressEvent {
    pub request_id: String,
    pub kind: SharedAiProgressKind,
    pub status: String,
}

pub trait SharedAiProgressSink: Send {
    fn emit(&mut self, status: &str);
}

#[derive(Clone)]
pub struct TauriSharedAiProgressSink {
    pub app: AppHandle,
    pub request_id: String,
    pub kind: SharedAiProgressKind,
}

impl TauriSharedAiProgressSink {
    pub fn new(app: AppHandle, request_id: String, kind: SharedAiProgressKind) -> Self {
        Self {
            app,
            request_id,
            kind,
        }
    }
}

impl SharedAiProgressSink for TauriSharedAiProgressSink {
    fn emit(&mut self, status: &str) {
        if !is_allowed_shared_ai_status(status) {
            tracing::warn!(
                target = "shared_ai",
                status,
                kind = ?self.kind,
                "ignored unsupported shared ai progress status"
            );
            return;
        }

        let event = SharedAiProgressEvent {
            request_id: self.request_id.clone(),
            kind: self.kind,
            status: status.to_string(),
        };
        emit_all(&self.app, SHARED_AI_PROGRESS_EVENT, &event);
    }
}

pub fn is_allowed_shared_ai_status(status: &str) -> bool {
    matches!(
        status,
        "解析 Diff 结构..."
            | "计算 Token 数量..."
            | "生成提交信息..."
            | "准备提交记录..."
            | "生成中..."
    ) || has_token_status(status, "思考中: ")
        || has_token_status(status, "输出中: ")
}

fn has_token_status(status: &str, prefix: &str) -> bool {
    let Some(tokens) = status.strip_prefix(prefix) else {
        return false;
    };
    let Some(tokens) = tokens.strip_suffix(" tokens") else {
        return false;
    };

    !tokens.is_empty() && tokens.chars().all(|ch| ch.is_ascii_digit())
}
