use std::borrow::Cow;
use std::sync::{Arc, Mutex};

use tauri::{Assets, Manager};
use tauri_utils::assets::{AssetKey, CspHash};

use fireworks_collaboration_lib::app::commands::ai::{
    generate_commit_message, generate_pr_description, get_shared_ai_status,
    shared_ai_status_from_runtime, GenerateCommitMessageInput, GeneratePrDescriptionInput,
};
use fireworks_collaboration_lib::app::commands::credential::{
    add_credential, AddCredentialRequest, SharedAuditLogger, SharedCredentialFactory,
};
use fireworks_collaboration_lib::app::types::{SharedConfig, SharedEffectiveCredentialStoreKind};
use fireworks_collaboration_lib::core::ai::runtime::{
    SharedAiProviderPreset, SharedAiRuntime, SHARED_AI_INTERNAL_HOST,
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
            diff: "diff --git a/a.txt b/a.txt\n+hello\n".to_string(),
        },
        app.state(),
        app.state(),
        app.state(),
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
            commits: vec!["feat(git): 新增共享通道".to_string()],
            context: Some("需要生成 PR 描述".to_string()),
        },
        app.state(),
        app.state(),
        app.state(),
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
            diff: "diff --git a/src/lib.rs b/src/lib.rs\n+pub fn task_three() {}\n".to_string(),
        },
        app.state(),
        app.state(),
        app.state(),
    )
    .await
    .expect("shared AI commit generation should succeed");

    assert!(!commit.r#type.trim().is_empty());
    assert!(!commit.subject.trim().is_empty());

    let pr = generate_pr_description(
        GeneratePrDescriptionInput {
            commits: vec![
                "feat(ai): 接入 openai reasoning preset".to_string(),
                "test(ai): 增加命令层 smoke 覆盖".to_string(),
            ],
            context: Some("验证共享 AI 命令层 smoke 路径。".to_string()),
        },
        app.state(),
        app.state(),
        app.state(),
    )
    .await
    .expect("shared AI PR generation should succeed");

    assert!(!pr.title.trim().is_empty());
    assert!(!pr.body.trim().is_empty());
}
