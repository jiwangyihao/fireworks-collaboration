use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::app::commands::SharedCredentialFactory;
use crate::app::types::{
    AppHandle, SharedConfig, SharedEffectiveCredentialStoreKind, TauriRuntime,
};
use crate::core::ai::runtime::{SharedAiReason, SharedAiRuntime};
use crate::core::ai::{
    progress::{SharedAiProgressKind, SharedAiProgressSink, TauriSharedAiProgressSink},
    runtime::SHARED_AI_INTERNAL_HOST,
    service::{
        ensure_shared_ai_seeded, generate_commit_message_with_runtime,
        generate_pr_description_with_runtime, PrDescriptionResponse,
        StructuredCommitMessageResponse,
    },
};
use crate::core::credential::factory::EffectiveCredentialStoreKind;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateCommitMessageInput {
    pub request_id: String,
    pub diff: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratePrDescriptionInput {
    pub request_id: String,
    pub commits: Vec<String>,
    pub context: Option<String>,
}

#[async_trait]
pub trait SharedAiCommandService: Send + Sync {
    async fn generate_commit_message(
        &self,
        runtime: &SharedAiRuntime,
        app_cfg: &crate::core::config::model::AppConfig,
        factory: &SharedCredentialFactory,
        input: GenerateCommitMessageInput,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<StructuredCommitMessageResponse, String>;

    async fn generate_pr_description(
        &self,
        runtime: &SharedAiRuntime,
        app_cfg: &crate::core::config::model::AppConfig,
        factory: &SharedCredentialFactory,
        input: GeneratePrDescriptionInput,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<PrDescriptionResponse, String>;
}

struct RuntimeSharedAiCommandService;

#[async_trait]
impl SharedAiCommandService for RuntimeSharedAiCommandService {
    async fn generate_commit_message(
        &self,
        runtime: &SharedAiRuntime,
        app_cfg: &crate::core::config::model::AppConfig,
        factory: &SharedCredentialFactory,
        input: GenerateCommitMessageInput,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<StructuredCommitMessageResponse, String> {
        generate_commit_message_with_runtime(runtime, app_cfg, factory, input, sink).await
    }

    async fn generate_pr_description(
        &self,
        runtime: &SharedAiRuntime,
        app_cfg: &crate::core::config::model::AppConfig,
        factory: &SharedCredentialFactory,
        input: GeneratePrDescriptionInput,
        sink: &mut dyn SharedAiProgressSink,
    ) -> Result<PrDescriptionResponse, String> {
        generate_pr_description_with_runtime(runtime, app_cfg, factory, input, sink).await
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SharedAiStatus {
    pub available: bool,
    pub reason: Option<String>,
}

pub fn reason_to_code(reason: SharedAiReason) -> &'static str {
    match reason {
        SharedAiReason::DisabledNoEmbeddedSeed => "disabled_no_embedded_seed",
        SharedAiReason::DisabledRequiresNonInteractiveStore => {
            "disabled_requires_non_interactive_store"
        }
        SharedAiReason::UnavailableSyncFailed => "unavailable_sync_failed",
    }
}

pub fn shared_ai_status_from_runtime(
    runtime: &SharedAiRuntime,
    actual_kind: EffectiveCredentialStoreKind,
    factory: &SharedCredentialFactory,
) -> SharedAiStatus {
    if let Some(reason) = runtime.status_reason() {
        return SharedAiStatus {
            available: false,
            reason: Some(reason_to_code(reason).to_string()),
        };
    }

    if actual_kind == EffectiveCredentialStoreKind::File {
        return SharedAiStatus {
            available: false,
            reason: Some(
                reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore).to_string(),
            ),
        };
    }

    match ensure_shared_ai_seeded(runtime, factory) {
        Ok(()) => SharedAiStatus {
            available: true,
            reason: None,
        },
        Err(reason) => SharedAiStatus {
            available: false,
            reason: Some(reason_to_code(reason).to_string()),
        },
    }
}

#[tauri::command(rename_all = "camelCase")]
pub async fn get_shared_ai_status(
    _cfg: State<'_, SharedConfig>,
    effective_store_kind: State<'_, SharedEffectiveCredentialStoreKind>,
    factory: State<'_, SharedCredentialFactory>,
) -> Result<SharedAiStatus, String> {
    let runtime = SharedAiRuntime::current();
    let actual_kind = *effective_store_kind
        .lock()
        .map_err(|e| format!("Failed to acquire effective credential kind lock: {e}"))?;

    Ok(shared_ai_status_from_runtime(
        &runtime,
        actual_kind,
        &factory,
    ))
}

#[tauri::command(rename_all = "camelCase")]
pub async fn generate_commit_message(
    input: GenerateCommitMessageInput,
    cfg: State<'_, SharedConfig>,
    effective_store_kind: State<'_, SharedEffectiveCredentialStoreKind>,
    factory: State<'_, SharedCredentialFactory>,
    app: tauri::AppHandle<TauriRuntime>,
) -> Result<StructuredCommitMessageResponse, String> {
    let app_cfg = cfg
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?
        .clone();
    let actual_kind = *effective_store_kind
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?;
    let mut sink = TauriSharedAiProgressSink::new(
        AppHandle::from_tauri(app),
        input.request_id.clone(),
        SharedAiProgressKind::CommitMessage,
    );

    generate_commit_message_impl(
        input,
        app_cfg,
        actual_kind,
        factory.inner().clone(),
        &mut sink,
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn generate_pr_description(
    input: GeneratePrDescriptionInput,
    cfg: State<'_, SharedConfig>,
    effective_store_kind: State<'_, SharedEffectiveCredentialStoreKind>,
    factory: State<'_, SharedCredentialFactory>,
    app: tauri::AppHandle<TauriRuntime>,
) -> Result<PrDescriptionResponse, String> {
    let app_cfg = cfg
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?
        .clone();
    let actual_kind = *effective_store_kind
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?;

    let mut sink = TauriSharedAiProgressSink::new(
        AppHandle::from_tauri(app),
        input.request_id.clone(),
        SharedAiProgressKind::PrDescription,
    );

    generate_pr_description_impl(
        input,
        app_cfg,
        actual_kind,
        factory.inner().clone(),
        &mut sink,
    )
    .await
}

pub async fn generate_commit_message_impl(
    input: GenerateCommitMessageInput,
    app_cfg: crate::core::config::model::AppConfig,
    actual_kind: EffectiveCredentialStoreKind,
    factory: SharedCredentialFactory,
    sink: &mut dyn SharedAiProgressSink,
) -> Result<StructuredCommitMessageResponse, String> {
    generate_commit_message_impl_with_service(
        input,
        SharedAiRuntime::current(),
        app_cfg,
        actual_kind,
        factory,
        sink,
        &RuntimeSharedAiCommandService,
    )
    .await
}

pub async fn generate_commit_message_impl_with_service<S: SharedAiCommandService>(
    input: GenerateCommitMessageInput,
    runtime: SharedAiRuntime,
    app_cfg: crate::core::config::model::AppConfig,
    actual_kind: EffectiveCredentialStoreKind,
    factory: SharedCredentialFactory,
    sink: &mut dyn SharedAiProgressSink,
    service: &S,
) -> Result<StructuredCommitMessageResponse, String> {
    if actual_kind == EffectiveCredentialStoreKind::File {
        return Err(
            reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore).to_string(),
        );
    }

    ensure_shared_ai_seeded(&runtime, &factory)
        .map_err(|reason| reason_to_code(reason).to_string())?;

    service
        .generate_commit_message(&runtime, &app_cfg, &factory, input, sink)
        .await
}

pub async fn generate_pr_description_impl(
    input: GeneratePrDescriptionInput,
    app_cfg: crate::core::config::model::AppConfig,
    actual_kind: EffectiveCredentialStoreKind,
    factory: SharedCredentialFactory,
    sink: &mut dyn SharedAiProgressSink,
) -> Result<PrDescriptionResponse, String> {
    generate_pr_description_impl_with_service(
        input,
        SharedAiRuntime::current(),
        app_cfg,
        actual_kind,
        factory,
        sink,
        &RuntimeSharedAiCommandService,
    )
    .await
}

pub async fn generate_pr_description_impl_with_service<S: SharedAiCommandService>(
    input: GeneratePrDescriptionInput,
    runtime: SharedAiRuntime,
    app_cfg: crate::core::config::model::AppConfig,
    actual_kind: EffectiveCredentialStoreKind,
    factory: SharedCredentialFactory,
    sink: &mut dyn SharedAiProgressSink,
    service: &S,
) -> Result<PrDescriptionResponse, String> {
    if actual_kind == EffectiveCredentialStoreKind::File {
        return Err(
            reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore).to_string(),
        );
    }

    ensure_shared_ai_seeded(&runtime, &factory)
        .map_err(|reason| reason_to_code(reason).to_string())?;

    service
        .generate_pr_description(&runtime, &app_cfg, &factory, input, sink)
        .await
}

pub fn reject_reserved_mapping(host: &str, _username: &str) -> Result<(), String> {
    if is_reserved_host(host) {
        Err("shared ai internal credential is not exposed via public commands".to_string())
    } else {
        Ok(())
    }
}

pub fn is_reserved_host(host: &str) -> bool {
    host == SHARED_AI_INTERNAL_HOST
}
