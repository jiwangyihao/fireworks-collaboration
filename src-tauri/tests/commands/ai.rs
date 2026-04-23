use std::borrow::Cow;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use tauri::{Assets, Manager};
use tauri_utils::assets::{AssetKey, CspHash};

use fireworks_collaboration_lib::app::commands::ai::{
    generate_commit_message, generate_commit_message_impl_with_service, generate_pr_description,
    get_shared_ai_status, shared_ai_status_from_runtime, GenerateCommitMessageInput,
    GeneratePrDescriptionInput, SharedAiCommandService,
};
use fireworks_collaboration_lib::app::commands::credential::{
    add_credential, AddCredentialRequest, SharedAuditLogger, SharedCredentialFactory,
};
use fireworks_collaboration_lib::app::types::{SharedConfig, SharedEffectiveCredentialStoreKind};
use fireworks_collaboration_lib::core::ai::runtime::{
    SharedAiProviderPreset, SharedAiRuntime, SHARED_AI_INTERNAL_HOST,
};
use fireworks_collaboration_lib::core::ai::{
    is_allowed_shared_ai_status, AiUsage, PrDescriptionResponse, SharedAiProgressEvent,
    SharedAiProgressKind, SharedAiProgressSink, StructuredCommitMessageResponse,
};
use fireworks_collaboration_lib::core::config::model::AppConfig;
use fireworks_collaboration_lib::core::credential::audit::AuditLogger;
use fireworks_collaboration_lib::core::credential::config::{CredentialConfig, StorageType};
use fireworks_collaboration_lib::core::credential::factory::EffectiveCredentialStoreKind;
use fireworks_collaboration_lib::core::credential::CredentialStoreFactory;

struct MockAssets;

impl<R: tauri::Runtime> Assets<R> for MockAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<dyn Iterator<Item = (Cow<'_, str>, Cow<'_, [u8]>)> + '_> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

fn create_mock_app(
    effective_kind: EffectiveCredentialStoreKind,
    factory: SharedCredentialFactory,
) -> tauri::App<tauri::test::MockRuntime> {
    tauri::test::mock_builder()
        .manage::<SharedConfig>(Arc::new(Mutex::new(AppConfig::default())))
        .manage::<SharedEffectiveCredentialStoreKind>(Arc::new(Mutex::new(effective_kind)))
        .manage::<SharedCredentialFactory>(factory)
        .manage::<SharedAuditLogger>(Arc::new(Mutex::new(AuditLogger::new(false))))
        .build(tauri::test::mock_context(MockAssets))
        .expect("Failed to build mock app")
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

struct CapturingEventSink {
    request_id: String,
    kind: SharedAiProgressKind,
    events: Vec<SharedAiProgressEvent>,
}

impl CapturingEventSink {
    fn new(request_id: impl Into<String>, kind: SharedAiProgressKind) -> Self {
        Self {
            request_id: request_id.into(),
            kind,
            events: Vec::new(),
        }
    }

    fn statuses(&self) -> Vec<&str> {
        self.events
            .iter()
            .map(|event| event.status.as_str())
            .collect()
    }
}

impl SharedAiProgressSink for CapturingEventSink {
    fn emit(&mut self, status: &str) {
        if !is_allowed_shared_ai_status(status) {
            return;
        }

        self.events.push(SharedAiProgressEvent {
            request_id: self.request_id.clone(),
            kind: self.kind,
            status: status.to_string(),
        });
    }
}

struct FakeSharedAiCommandService;

struct RequestScopedSharedAiCommandService;

struct EmitsIllegalProgressStatusService;

#[async_trait]
impl SharedAiCommandService for FakeSharedAiCommandService {
    async fn generate_commit_message(
        &self,
        _runtime: &SharedAiRuntime,
        _app_cfg: &AppConfig,
        _factory: &SharedCredentialFactory,
        input: GenerateCommitMessageInput,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<StructuredCommitMessageResponse, String> {
        assert_eq!(input.request_id, "req-progress");
        sink.emit("解析 Diff 结构...");

        Ok(StructuredCommitMessageResponse {
            r#type: "feat".to_string(),
            scope: "ai".to_string(),
            subject: "保留进度事件合同".to_string(),
            details: vec![],
            usage: AiUsage::default(),
        })
    }

    async fn generate_pr_description(
        &self,
        _runtime: &SharedAiRuntime,
        _app_cfg: &AppConfig,
        _factory: &SharedCredentialFactory,
        _input: GeneratePrDescriptionInput,
        _sink: &mut dyn SharedAiProgressSink,
    ) -> Result<PrDescriptionResponse, String> {
        unreachable!("PR service stub is not used in this test")
    }
}

#[async_trait]
impl SharedAiCommandService for RequestScopedSharedAiCommandService {
    async fn generate_commit_message(
        &self,
        _runtime: &SharedAiRuntime,
        _app_cfg: &AppConfig,
        _factory: &SharedCredentialFactory,
        input: GenerateCommitMessageInput,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<StructuredCommitMessageResponse, String> {
        let (status, subject) = match input.request_id.as_str() {
            "req-scope-a" => ("解析 Diff 结构...", "请求 A 进度"),
            "req-scope-b" => ("生成提交信息...", "请求 B 进度"),
            other => panic!("unexpected request id: {other}"),
        };

        sink.emit(status);

        Ok(StructuredCommitMessageResponse {
            r#type: "feat".to_string(),
            scope: "ai".to_string(),
            subject: subject.to_string(),
            details: vec![],
            usage: AiUsage::default(),
        })
    }

    async fn generate_pr_description(
        &self,
        _runtime: &SharedAiRuntime,
        _app_cfg: &AppConfig,
        _factory: &SharedCredentialFactory,
        _input: GeneratePrDescriptionInput,
        _sink: &mut dyn SharedAiProgressSink,
    ) -> Result<PrDescriptionResponse, String> {
        unreachable!("PR service stub is not used in this test")
    }
}

#[async_trait]
impl SharedAiCommandService for EmitsIllegalProgressStatusService {
    async fn generate_commit_message(
        &self,
        _runtime: &SharedAiRuntime,
        _app_cfg: &AppConfig,
        _factory: &SharedCredentialFactory,
        _input: GenerateCommitMessageInput,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<StructuredCommitMessageResponse, String> {
        sink.emit("解析 Diff 结构...");
        sink.emit("收集 Diff...");

        Ok(StructuredCommitMessageResponse {
            r#type: "feat".to_string(),
            scope: "ai".to_string(),
            subject: "过滤非法状态文案".to_string(),
            details: vec![],
            usage: AiUsage::default(),
        })
    }

    async fn generate_pr_description(
        &self,
        _runtime: &SharedAiRuntime,
        _app_cfg: &AppConfig,
        _factory: &SharedCredentialFactory,
        _input: GeneratePrDescriptionInput,
        _sink: &mut dyn SharedAiProgressSink,
    ) -> Result<PrDescriptionResponse, String> {
        unreachable!("PR service stub is not used in this test")
    }
}

#[test]
fn progress_event_payload_contains_only_request_id_kind_and_status() {
    let event = SharedAiProgressEvent {
        request_id: "req-1".into(),
        kind: SharedAiProgressKind::CommitMessage,
        status: "解析 Diff 结构...".into(),
    };

    let value = serde_json::to_value(&event).unwrap();
    let actual_keys = value
        .as_object()
        .unwrap()
        .keys()
        .cloned()
        .collect::<std::collections::BTreeSet<_>>();
    let expected_keys = ["requestId", "kind", "status"]
        .into_iter()
        .map(str::to_string)
        .collect::<std::collections::BTreeSet<_>>();

    assert_eq!(value["requestId"], "req-1");
    assert_eq!(value["kind"], "commit_message");
    assert_eq!(value["status"], "解析 Diff 结构...");
    assert_eq!(actual_keys, expected_keys);
}

#[test]
fn allowed_progress_statuses_reject_new_labels() {
    assert!(is_allowed_shared_ai_status("解析 Diff 结构..."));
    assert!(is_allowed_shared_ai_status("计算 Token 数量..."));
    assert!(is_allowed_shared_ai_status("生成提交信息..."));
    assert!(is_allowed_shared_ai_status("准备提交记录..."));
    assert!(is_allowed_shared_ai_status("生成中..."));
    assert!(is_allowed_shared_ai_status("思考中: 42 tokens"));
    assert!(is_allowed_shared_ai_status("输出中: 7 tokens"));
    assert!(!is_allowed_shared_ai_status("连接上游..."));
    assert!(!is_allowed_shared_ai_status("收集 Diff..."));
    assert!(!is_allowed_shared_ai_status("思考中: tokens"));
    assert!(!is_allowed_shared_ai_status("输出中: 7"));
}

#[tokio::test]
async fn command_progress_emits_via_test_sink_not_tauri_noop_emitter() {
    let config = CredentialConfig::new().with_storage(StorageType::Memory);
    let store = CredentialStoreFactory::create(&config).expect("memory store");
    let runtime =
        SharedAiRuntime::from_embedded(Some("sk-test"), Some("2026-04-23.1"), None, None, None);
    let app_cfg = AppConfig::default();
    let factory = Arc::new(Mutex::new(Some(store)));
    let mut sink = CapturingProgressSink::default();

    let result = generate_commit_message_impl_with_service(
        GenerateCommitMessageInput {
            request_id: "req-progress".to_string(),
            diff: "diff --git a/src/lib.rs b/src/lib.rs\n+pub fn progress() {}\n".to_string(),
        },
        runtime,
        app_cfg,
        EffectiveCredentialStoreKind::Memory,
        factory,
        &mut sink,
        &FakeSharedAiCommandService,
    )
    .await
    .expect("command impl should return stub response");

    assert_eq!(sink.statuses, vec!["解析 Diff 结构..."]);
    assert_eq!(result.subject, "保留进度事件合同");
}

#[tokio::test]
async fn command_progress_is_scoped_to_request_id() {
    let config = CredentialConfig::new().with_storage(StorageType::Memory);
    let store = CredentialStoreFactory::create(&config).expect("memory store");
    let runtime =
        SharedAiRuntime::from_embedded(Some("sk-test"), Some("2026-04-23.1"), None, None, None);
    let app_cfg = AppConfig::default();
    let factory = Arc::new(Mutex::new(Some(store)));
    let mut sink_a = CapturingEventSink::new("req-scope-a", SharedAiProgressKind::CommitMessage);
    let mut sink_b = CapturingEventSink::new("req-scope-b", SharedAiProgressKind::CommitMessage);

    let result_a = generate_commit_message_impl_with_service(
        GenerateCommitMessageInput {
            request_id: "req-scope-a".to_string(),
            diff: "diff --git a/src/a.rs b/src/a.rs\n+pub fn scope_a() {}\n".to_string(),
        },
        runtime.clone(),
        app_cfg.clone(),
        EffectiveCredentialStoreKind::Memory,
        factory.clone(),
        &mut sink_a,
        &RequestScopedSharedAiCommandService,
    )
    .await
    .expect("request A should succeed");

    let result_b = generate_commit_message_impl_with_service(
        GenerateCommitMessageInput {
            request_id: "req-scope-b".to_string(),
            diff: "diff --git a/src/b.rs b/src/b.rs\n+pub fn scope_b() {}\n".to_string(),
        },
        runtime,
        app_cfg,
        EffectiveCredentialStoreKind::Memory,
        factory,
        &mut sink_b,
        &RequestScopedSharedAiCommandService,
    )
    .await
    .expect("request B should succeed");

    assert_eq!(
        sink_a.events,
        vec![SharedAiProgressEvent {
            request_id: "req-scope-a".to_string(),
            kind: SharedAiProgressKind::CommitMessage,
            status: "解析 Diff 结构...".to_string(),
        }]
    );
    assert_eq!(
        sink_b.events,
        vec![SharedAiProgressEvent {
            request_id: "req-scope-b".to_string(),
            kind: SharedAiProgressKind::CommitMessage,
            status: "生成提交信息...".to_string(),
        }]
    );
    assert_eq!(result_a.subject, "请求 A 进度");
    assert_eq!(result_b.subject, "请求 B 进度");
}

#[tokio::test]
async fn command_progress_uses_only_legacy_visible_statuses() {
    let config = CredentialConfig::new().with_storage(StorageType::Memory);
    let store = CredentialStoreFactory::create(&config).expect("memory store");
    let runtime =
        SharedAiRuntime::from_embedded(Some("sk-test"), Some("2026-04-23.1"), None, None, None);
    let app_cfg = AppConfig::default();
    let factory = Arc::new(Mutex::new(Some(store)));
    let mut sink = CapturingEventSink::new("req-legacy-only", SharedAiProgressKind::CommitMessage);

    let result = generate_commit_message_impl_with_service(
        GenerateCommitMessageInput {
            request_id: "req-legacy-only".to_string(),
            diff: "diff --git a/src/lib.rs b/src/lib.rs\n+pub fn legacy_only() {}\n".to_string(),
        },
        runtime,
        app_cfg,
        EffectiveCredentialStoreKind::Memory,
        factory,
        &mut sink,
        &EmitsIllegalProgressStatusService,
    )
    .await
    .expect("command impl should return stub response");

    assert_eq!(sink.statuses(), vec!["解析 Diff 结构..."]);
    assert_eq!(result.subject, "过滤非法状态文案");
}

#[tokio::test]
async fn test_get_shared_ai_status_without_seed_is_disabled() {
    let app = create_mock_app(
        EffectiveCredentialStoreKind::Memory,
        Arc::new(Mutex::new(None)),
    );

    let status = get_shared_ai_status(app.state(), app.state(), app.state())
        .await
        .unwrap();

    assert!(!status.available);
    assert_eq!(status.reason.as_deref(), Some("disabled_no_embedded_seed"));
}

#[tokio::test]
async fn test_generate_commit_message_requires_available_shared_ai() {
    let app = create_mock_app(
        EffectiveCredentialStoreKind::Memory,
        Arc::new(Mutex::new(None)),
    );

    let result = generate_commit_message(
        GenerateCommitMessageInput {
            request_id: "req-commit-disabled".to_string(),
            diff: "diff --git a/a.txt b/a.txt\n+hello\n".to_string(),
        },
        app.state(),
        app.state(),
        app.state(),
        app.handle().clone(),
    )
    .await;

    assert_eq!(result.unwrap_err(), "disabled_no_embedded_seed");
}

#[tokio::test]
async fn test_generate_pr_description_requires_available_shared_ai() {
    let app = create_mock_app(
        EffectiveCredentialStoreKind::Memory,
        Arc::new(Mutex::new(None)),
    );

    let result = generate_pr_description(
        GeneratePrDescriptionInput {
            request_id: "req-pr-disabled".to_string(),
            commits: vec!["feat(git): 新增共享通道".to_string()],
            context: Some("需要生成 PR 描述".to_string()),
        },
        app.state(),
        app.state(),
        app.state(),
        app.handle().clone(),
    )
    .await;

    assert_eq!(result.unwrap_err(), "disabled_no_embedded_seed");
}

#[tokio::test]
async fn test_reserved_internal_mapping_is_rejected_by_public_commands() {
    let app = create_mock_app(
        EffectiveCredentialStoreKind::Memory,
        Arc::new(Mutex::new(None)),
    );

    let result = add_credential(
        AddCredentialRequest {
            host: SHARED_AI_INTERNAL_HOST.to_string(),
            username: "release".to_string(),
            password_or_token: "sk-test".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[test]
fn test_shared_ai_status_from_runtime_reports_file_store_requires_unlock() {
    let runtime =
        SharedAiRuntime::from_embedded(Some("sk-test"), Some("2026-04-19.1"), None, None, None);

    let status = shared_ai_status_from_runtime(
        &runtime,
        EffectiveCredentialStoreKind::File,
        &Arc::new(Mutex::new(None)),
    );

    assert_eq!(
        status.reason.as_deref(),
        Some("disabled_requires_non_interactive_store")
    );
}

#[test]
fn test_shared_ai_status_from_runtime_returns_sync_failed_when_store_missing() {
    let runtime =
        SharedAiRuntime::from_embedded(Some("sk-test"), Some("2026-04-19.1"), None, None, None);

    let status = shared_ai_status_from_runtime(
        &runtime,
        EffectiveCredentialStoreKind::Memory,
        &Arc::new(Mutex::new(None)),
    );

    assert_eq!(status.reason.as_deref(), Some("unavailable_sync_failed"));
}

#[test]
fn provider_preset_runtime_reports_openai_reasoning_variant() {
    let runtime = SharedAiRuntime::from_provider_embedded(
        Some("openai_reasoning"),
        Some("sk-test"),
        Some("2026-04-20.1"),
        Some("https://oai.example/v1"),
        Some("ignored-model"),
        None,
    );

    assert_eq!(
        runtime.provider_preset,
        SharedAiProviderPreset::OpenAIReasoning
    );
}

#[tokio::test]
async fn smoke_openai_reasoning_generates_commit_and_pr() {
    if std::env::var("ENABLE_REAL_SHARED_AI_SMOKE").ok().as_deref() != Some("1") {
        eprintln!("skipped: ENABLE_REAL_SHARED_AI_SMOKE != 1");
        return;
    }

    let runtime = SharedAiRuntime::current();
    assert_eq!(
        runtime.provider_preset,
        SharedAiProviderPreset::OpenAIReasoning,
        "smoke requires FIREWORKS_SHARED_AI_PROVIDER=openai_reasoning before cargo test starts"
    );
    assert!(
        runtime.has_embedded_seed(),
        "smoke requires embedded shared AI env to be present when cargo test starts"
    );

    let config = CredentialConfig::new().with_storage(StorageType::Memory);
    let store = CredentialStoreFactory::create(&config).expect("memory store");
    let app = create_mock_app(
        EffectiveCredentialStoreKind::Memory,
        Arc::new(Mutex::new(Some(store))),
    );

    let commit = generate_commit_message(
        GenerateCommitMessageInput {
            request_id: "req-smoke-commit".to_string(),
            diff: "diff --git a/src/lib.rs b/src/lib.rs\n+pub fn task_three() {}\n".to_string(),
        },
        app.state(),
        app.state(),
        app.state(),
        app.handle().clone(),
    )
    .await
    .expect("shared AI commit generation should succeed");

    assert!(!commit.r#type.trim().is_empty());
    assert!(!commit.subject.trim().is_empty());

    let pr = generate_pr_description(
        GeneratePrDescriptionInput {
            request_id: "req-smoke-pr".to_string(),
            commits: vec![
                "feat(ai): 接入 openai reasoning preset".to_string(),
                "test(ai): 增加命令层 smoke 覆盖".to_string(),
            ],
            context: Some("验证共享 AI 命令层 smoke 路径。".to_string()),
        },
        app.state(),
        app.state(),
        app.state(),
        app.handle().clone(),
    )
    .await
    .expect("shared AI PR generation should succeed");

    assert!(!pr.title.trim().is_empty());
    assert!(!pr.body.trim().is_empty());
}
