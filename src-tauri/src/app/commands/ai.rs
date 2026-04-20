use serde::{Deserialize, Serialize};
use tauri::State;

use crate::app::commands::SharedCredentialFactory;
use crate::app::types::{SharedConfig, SharedEffectiveCredentialStoreKind};
use crate::core::ai::runtime::{SharedAiReason, SharedAiRuntime};
use crate::core::ai::{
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
    pub diff: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratePrDescriptionInput {
    pub commits: Vec<String>,
    pub context: Option<String>,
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
) -> Result<StructuredCommitMessageResponse, String> {
    let runtime = SharedAiRuntime::current();
    let app_cfg = cfg
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?
        .clone();
    let actual_kind = *effective_store_kind
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?;

    if actual_kind == EffectiveCredentialStoreKind::File {
        return Err(
            reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore).to_string(),
        );
    }

    ensure_shared_ai_seeded(&runtime, &factory)
        .map_err(|reason| reason_to_code(reason).to_string())?;

    generate_commit_message_with_runtime(&runtime, &app_cfg, &factory, input).await
}

#[tauri::command(rename_all = "camelCase")]
pub async fn generate_pr_description(
    input: GeneratePrDescriptionInput,
    cfg: State<'_, SharedConfig>,
    effective_store_kind: State<'_, SharedEffectiveCredentialStoreKind>,
    factory: State<'_, SharedCredentialFactory>,
) -> Result<PrDescriptionResponse, String> {
    let runtime = SharedAiRuntime::current();
    let app_cfg = cfg
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?
        .clone();
    let actual_kind = *effective_store_kind
        .lock()
        .map_err(|_| "shared_ai_upstream_failed".to_string())?;

    if actual_kind == EffectiveCredentialStoreKind::File {
        return Err(
            reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore).to_string(),
        );
    }

    ensure_shared_ai_seeded(&runtime, &factory)
        .map_err(|reason| reason_to_code(reason).to_string())?;

    generate_pr_description_with_runtime(&runtime, &app_cfg, &factory, input).await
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
