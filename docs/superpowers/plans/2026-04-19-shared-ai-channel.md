# Shared AI Channel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将当前前端直连 `VITE_AI_*` / 浏览器 `OpenAI` 的 AI 提交信息与 PR 描述能力，迁移为仅共享通道的 Tauri 后端代发方案，并把共享凭证收口到后端私有控制面。

**Architecture:** 实现分成 5 个垂直切片：先锁死 Rust 构建注入与后端私有 runtime，再补共享凭证隔离与状态命令，然后落地后端 AI 命令与 OpenAI 兼容请求，最后切换前端 store/UI 并删除旧浏览器 AI 路径。v1 不迁移当前前端 `smartProcessDiff` 的递归 AI summarizer，而是改成后端确定性 diff 压缩 + 单次模型请求，避免把本次安全化演变成大规模 Rust 重写。

**Tech Stack:** Tauri command system、Rust、serde、现有 `HttpClient`、Vue 3、Pinia、Vitest、Cargo tests、项目内 git worktree

---

## Preconditions

- 工作目录固定为 `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\shared-ai-channel`。
- 规格说明固定为 `C:\Users\34404\Documents\GitHub\fireworks-collaboration\docs\superpowers\specs\2026-04-19-shared-ai-channel-design.md`。
- 执行模式已由用户预先选定为“子代理驱动开发”，不要切回 inline `executing-plans`。
- 当前 worktree 基线不是全绿：`pnpm test` 目前已有 18 个失败文件、161 个失败用例；实现阶段以本计划列出的**定向**测试、`pnpm build` 和相关 Rust 测试为准，不要把这些无关旧失败误判为本任务引入。
- 本任务不自动创建 git commit；只有用户明确要求时才提交。
- 本任务不引入用户自带 Key 模式，不新增完整服务端或中转站协议改造。

## File Structure

**Create**
- `src-tauri/src/core/ai/mod.rs`
- `src-tauri/src/core/ai/runtime.rs`
- `src-tauri/src/core/ai/service.rs`
- `src-tauri/src/app/commands/ai.rs`
- `src-tauri/tests/commands/ai.rs`
- `src/api/ai.ts`
- `src/api/__tests__/ai.api.test.ts`
- `src/stores/__tests__/git.ai.test.ts`
- `src/views/document/components/panel/__tests__/git-ai-controls.test.ts`
- `src/utils/commit-message.ts`

**Modify**
- `src-tauri/build.rs`
- `src-tauri/src/core/mod.rs`
- `src-tauri/src/core/credential/factory.rs`
- `src-tauri/src/app/commands/mod.rs`
- `src-tauri/src/app/setup.rs`
- `src-tauri/src/app/types.rs`
- `src-tauri/src/app/commands/config.rs`
- `src-tauri/src/app/commands/credential.rs`
- `src-tauri/tests/commands/mod.rs`
- `src-tauri/tests/commands/config.rs`
- `src-tauri/tests/commands/credential.rs`
- `src/utils/token-tracker.ts`
- `src/stores/git.ts`
- `src/stores/credential.ts`
- `src/views/document/components/panel/GitChangesSidebar.vue`
- `src/views/document/components/panel/GitPrContent.vue`
- `src/views/developer-tools/components/__tests__/CredentialList.test.ts`
- `package.json`

**Delete**
- `src/utils/ai.ts`
- `src/utils/smart-diff.ts`
- `src/utils/tokenizer.ts`

## Verification Strategy

由于全量 `pnpm test` 当前基线不干净，本计划的每个任务都只运行与当前改动相关的定向测试。最终验收使用下面这组命令：

```powershell
pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts src/views/document/components/panel/__tests__/git-ai-controls.test.ts src/views/developer-tools/components/__tests__/CredentialList.test.ts
cargo test --test commands ai -- --nocapture
cargo test --test commands config -- --nocapture
cargo test --test commands credential -- --nocapture
pnpm build
rg "VITE_AI_|dangerouslyAllowBrowser|new OpenAI|smartProcessDiff|getTokenizer" src dist
rg 'tracing::.*(authorization|body_base64|password_or_token)' src-tauri/src/core/ai src-tauri/src/app/commands/ai.rs
```

release fail-fast 另外单独验证一次：

```powershell
$env:FIREWORKS_SHARED_AI_KEY = $null
$env:FIREWORKS_SHARED_AI_SEED_VERSION = $null
cargo build --release --features tauri-app
```

Expected: 构建以明确错误退出，提示缺少共享 AI release 环境变量。

### Task 1: 锁死后端私有 runtime 与 release 构建注入合同

**Files:**
- Create: `src-tauri/src/core/ai/mod.rs`
- Create: `src-tauri/src/core/ai/runtime.rs`
- Modify: `src-tauri/build.rs`
- Modify: `src-tauri/src/core/mod.rs`

- [ ] **Step 1: 先写失败的 runtime 单元测试**

Create `src-tauri/src/core/ai/runtime.rs` with tests first:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::ai::runtime::{SharedAiReason, SharedAiRuntime};
    use crate::core::credential::{
        config::{CredentialConfig, StorageType},
        factory::CredentialStoreFactory,
        Credential,
    };

    #[test]
    fn reserved_mapping_matches_only_internal_pair() {
        assert!(is_reserved_shared_ai_credential("shared-ai.internal", "release"));
        assert!(!is_reserved_shared_ai_credential("github.com", "release"));
        assert!(!is_reserved_shared_ai_credential("shared-ai.internal", "alice"));
    }

    #[test]
    fn runtime_without_embedded_seed_is_disabled() {
        let runtime = SharedAiRuntime::from_embedded(None, None, None, None, None);
        assert!(!runtime.has_embedded_seed());
        assert_eq!(runtime.status_reason(), Some(SharedAiReason::DisabledNoEmbeddedSeed));
    }

    #[test]
    fn runtime_uses_compile_time_defaults_when_optional_values_missing() {
        let runtime = SharedAiRuntime::from_embedded(
            Some("sk-test"),
            Some("2026-04-19.1"),
            None,
            None,
            None,
        );

        assert_eq!(runtime.endpoint, DEFAULT_SHARED_AI_ENDPOINT);
        assert_eq!(runtime.default_model, DEFAULT_SHARED_AI_MODEL);
        assert_eq!(runtime.timeout_ms, DEFAULT_SHARED_AI_TIMEOUT_MS);
    }
}
```

Extend `src-tauri/tests/commands/config.rs` with private-config regression tests:

```rust
#[tokio::test]
async fn test_get_config_does_not_expose_shared_ai_runtime() {
    let temp = tempfile::tempdir().unwrap();
    let (app, _, _) = create_mock_app(temp.path().to_path_buf());

    let cfg = get_config(app.state()).await.unwrap();
    let json = serde_json::to_value(cfg).unwrap();

    assert!(json.get("sharedAiRuntime").is_none());
    assert!(json.get("ai").is_none());
}

#[tokio::test]
async fn test_export_team_template_does_not_contain_shared_ai_runtime() {
    let temp = tempfile::tempdir().unwrap();
    let (app, _, _) = create_mock_app(temp.path().to_path_buf());

    let path = export_team_config_template(None, None, app.state(), app.state())
        .await
        .unwrap();
    let exported = std::fs::read_to_string(path).unwrap();

    assert!(!exported.contains("sharedAiRuntime"));
    assert!(!exported.contains("shared-ai.internal"));
}

#[test]
fn test_app_config_round_trip_drops_unknown_shared_ai_runtime_fields() {
    let raw = serde_json::json!({
        "http": { "followRedirects": true, "maxRedirects": 5, "largeBodyWarnBytes": 1024 },
        "tls": {},
        "logging": {},
        "proxy": {},
        "sharedAiRuntime": {
            "endpoint": "https://attacker.invalid/v1",
            "defaultModel": "bad-model"
        }
    });

    let cfg: AppConfig = serde_json::from_value(raw).unwrap();
    let serialized = serde_json::to_value(cfg).unwrap();
    assert!(serialized.get("sharedAiRuntime").is_none());
}
```

- [ ] **Step 2: 运行定向 Rust 测试，确认当前为失败态**

Run:

```powershell
cargo test runtime_without_embedded_seed_is_disabled --lib
cargo test --test commands test_get_config_does_not_expose_shared_ai_runtime -- --exact
cargo test --test commands test_export_team_template_does_not_contain_shared_ai_runtime -- --exact
cargo test --test commands test_app_config_round_trip_drops_unknown_shared_ai_runtime_fields -- --exact
```

Expected: FAIL，提示 `core::ai` 模块或 `SharedAiRuntime` 尚未实现；配置回归测试应在后续步骤中继续保持为绿。

- [ ] **Step 3: 实现后端私有 runtime 与 build-time contract**

Update `src-tauri/build.rs` to enforce release env contract:

```rust
#[cfg(feature = "tauri-app")]
fn main() {
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_KEY");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_SEED_VERSION");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_ENDPOINT");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_MODEL");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_TIMEOUT_MS");

    let profile = std::env::var("PROFILE").unwrap_or_default();
    let is_release = profile == "release";
    let has_key = std::env::var_os("FIREWORKS_SHARED_AI_KEY").is_some();
    let has_version = std::env::var_os("FIREWORKS_SHARED_AI_SEED_VERSION").is_some();

    if is_release && (!has_key || !has_version) {
        panic!(
            "release build requires FIREWORKS_SHARED_AI_KEY and FIREWORKS_SHARED_AI_SEED_VERSION"
        );
    }

    tauri_build::build();
}
```

Implement `src-tauri/src/core/ai/runtime.rs` with compile-time-only source of truth:

```rust
use serde::Serialize;

pub const DEFAULT_SHARED_AI_ENDPOINT: &str = "https://example.invalid/v1";
pub const DEFAULT_SHARED_AI_MODEL: &str = "deepseek-v3.2";
pub const DEFAULT_SHARED_AI_TIMEOUT_MS: u64 = 30_000;
pub const SHARED_AI_INTERNAL_HOST: &str = "shared-ai.internal";
pub const SHARED_AI_INTERNAL_USERNAME: &str = "release";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SharedAiReason {
    DisabledNoEmbeddedSeed,
    DisabledRequiresNonInteractiveStore,
    UnavailableSyncFailed,
}

#[derive(Debug, Clone)]
pub struct SharedAiRuntime {
    pub embedded_key: Option<&'static str>,
    pub seed_version: Option<&'static str>,
    pub endpoint: String,
    pub default_model: String,
    pub timeout_ms: u64,
}

impl SharedAiRuntime {
    pub fn from_embedded(
        embedded_key: Option<&'static str>,
        seed_version: Option<&'static str>,
        endpoint: Option<&'static str>,
        default_model: Option<&'static str>,
        timeout_ms: Option<&'static str>,
    ) -> Self {
        Self {
            embedded_key,
            seed_version,
            endpoint: endpoint.unwrap_or(DEFAULT_SHARED_AI_ENDPOINT).to_string(),
            default_model: default_model.unwrap_or(DEFAULT_SHARED_AI_MODEL).to_string(),
            timeout_ms: timeout_ms
                .and_then(|raw| raw.parse::<u64>().ok())
                .unwrap_or(DEFAULT_SHARED_AI_TIMEOUT_MS),
        }
    }

    pub fn current() -> Self {
        Self::from_embedded(
            option_env!("FIREWORKS_SHARED_AI_KEY"),
            option_env!("FIREWORKS_SHARED_AI_SEED_VERSION"),
            option_env!("FIREWORKS_SHARED_AI_ENDPOINT"),
            option_env!("FIREWORKS_SHARED_AI_MODEL"),
            option_env!("FIREWORKS_SHARED_AI_TIMEOUT_MS"),
        )
    }

    pub fn has_embedded_seed(&self) -> bool {
        self.embedded_key.is_some()
    }

    pub fn status_reason(&self) -> Option<SharedAiReason> {
        if self.has_embedded_seed() {
            None
        } else {
            Some(SharedAiReason::DisabledNoEmbeddedSeed)
        }
    }
}

pub fn is_reserved_shared_ai_credential(host: &str, username: &str) -> bool {
    host == SHARED_AI_INTERNAL_HOST && username == SHARED_AI_INTERNAL_USERNAME
}
```

Wire the module in `src-tauri/src/core/mod.rs`:

```rust
pub mod ai;
```

- [ ] **Step 4: 重新运行 Task 1 定向测试**

Run:

```powershell
cargo test reserved_mapping_matches_only_internal_pair --lib
cargo test runtime_without_embedded_seed_is_disabled --lib
cargo test runtime_uses_compile_time_defaults_when_optional_values_missing --lib
cargo test --test commands test_get_config_does_not_expose_shared_ai_runtime -- --exact
cargo test --test commands test_export_team_template_does_not_contain_shared_ai_runtime -- --exact
cargo test --test commands test_app_config_round_trip_drops_unknown_shared_ai_runtime_fields -- --exact
```

Expected: PASS。

### Task 2: 实现内部共享凭证隔离、seed 同步与状态命令

**Files:**
- Create: `src-tauri/src/app/commands/ai.rs`
- Create: `src-tauri/tests/commands/ai.rs`
- Modify: `src-tauri/src/app/commands/mod.rs`
- Modify: `src-tauri/src/app/setup.rs`
- Modify: `src-tauri/src/app/commands/credential.rs`
- Modify: `src-tauri/tests/commands/mod.rs`

- [ ] **Step 1: 先补失败的命令测试**

Extend `src-tauri/tests/commands/mod.rs`:

```rust
pub mod ai;
```

Create `src-tauri/tests/commands/ai.rs`:

```rust
use std::borrow::Cow;
use std::sync::{Arc, Mutex};
use tauri::{Assets, Manager};
use tauri_utils::assets::{AssetKey, CspHash};

use fireworks_collaboration_lib::app::commands::ai::get_shared_ai_status;
use fireworks_collaboration_lib::app::commands::credential::{
    add_credential, get_credential, list_credentials, AddCredentialRequest, SharedAuditLogger,
    SharedCredentialFactory,
};
use fireworks_collaboration_lib::app::types::SharedConfig;
use fireworks_collaboration_lib::app::types::SharedEffectiveCredentialStoreKind;
use fireworks_collaboration_lib::core::credential::factory::EffectiveCredentialStoreKind;
use fireworks_collaboration_lib::core::credential::audit::AuditLogger;
use fireworks_collaboration_lib::core::config::model::AppConfig;

struct MockAssets;

impl<R: tauri::Runtime> Assets<R> for MockAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> { None }
    fn iter(&self) -> Box<dyn Iterator<Item = (Cow<'_, str>, Cow<'_, [u8]>)> + '_> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

#[tokio::test]
async fn test_get_shared_ai_status_without_seed_is_disabled() {
    // 当前测试环境默认没有编译期 seed；状态应为 unavailable。
    let app = tauri::test::mock_builder()
        .manage::<SharedConfig>(Arc::new(Mutex::new(AppConfig::default())))
        .manage::<SharedEffectiveCredentialStoreKind>(Arc::new(Mutex::new(EffectiveCredentialStoreKind::Memory)))
        .manage::<SharedCredentialFactory>(Arc::new(Mutex::new(None)))
        .manage::<SharedAuditLogger>(Arc::new(Mutex::new(AuditLogger::new(false))))
        .build(tauri::test::mock_context(MockAssets))
        .unwrap();

    let status = get_shared_ai_status(app.state(), app.state(), app.state()).await.unwrap();
    assert!(!status.available);
    assert_eq!(status.reason.as_deref(), Some("disabled_no_embedded_seed"));
}

#[tokio::test]
async fn test_reserved_internal_mapping_is_rejected_by_public_commands() {
    let app = tauri::test::mock_builder()
        .manage::<SharedConfig>(Arc::new(Mutex::new(AppConfig::default())))
        .manage::<SharedEffectiveCredentialStoreKind>(Arc::new(Mutex::new(EffectiveCredentialStoreKind::Memory)))
        .manage::<SharedCredentialFactory>(Arc::new(Mutex::new(None)))
        .manage::<SharedAuditLogger>(Arc::new(Mutex::new(AuditLogger::new(false))))
        .build(tauri::test::mock_context(MockAssets))
        .unwrap();

    let result = add_credential(
        AddCredentialRequest {
            host: "shared-ai.internal".into(),
            username: "release".into(),
            password_or_token: "sk-test".into(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}
```

Extend `src-tauri/tests/commands/credential.rs` with reserved-mapping coverage for `get/update/delete/list/export`:

```rust
#[tokio::test]
async fn test_get_credential_rejects_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = get_credential(
        "shared-ai.internal".to_string(),
        Some("release".to_string()),
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_get_credential_rejects_reserved_host_without_username() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = get_credential(
        "shared-ai.internal".to_string(),
        None,
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_update_credential_rejects_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = update_credential(
        UpdateCredentialRequest {
            host: "shared-ai.internal".to_string(),
            username: "release".to_string(),
            new_password: "sk-new".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_delete_credential_rejects_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = delete_credential(
        "shared-ai.internal".to_string(),
        "release".to_string(),
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_list_credentials_hides_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    // 这里直接用底层 store 写入保留映射，模拟 AI 私有 helper 已经完成同步。
    let store = app.state::<SharedCredentialFactory>().lock().unwrap().as_ref().unwrap().clone();
    store
        .add(Credential::new(
            "shared-ai.internal".to_string(),
            "release".to_string(),
            "sk-hidden".to_string(),
        ))
        .unwrap();

    let listed = list_credentials(app.state(), app.state()).await.unwrap();
    assert!(listed.iter().all(|cred| cred.host != "shared-ai.internal"));
}

#[tokio::test]
async fn test_export_audit_log_does_not_include_shared_ai_internal_host() {
    let (app, _, _, audit) = create_mock_app();
    {
        let logger = audit.lock().unwrap();
        logger.log_operation(
            OperationType::Add,
            "shared-ai.internal",
            "release",
            None,
            true,
            Some("shared ai private sync".to_string()),
        );
    }

    let exported = export_audit_log(app.state()).await.unwrap();
    assert!(!exported.contains("shared-ai.internal"));
}
```

- [ ] **Step 2: 运行命令层失败测试**

Run:

```powershell
cargo test --test commands test_get_shared_ai_status_without_seed_is_disabled -- --exact
cargo test --test commands test_reserved_internal_mapping_is_rejected_by_public_commands -- --exact
cargo test --test commands test_get_credential_rejects_reserved_internal_mapping -- --exact
cargo test --test commands test_get_credential_rejects_reserved_host_without_username -- --exact
cargo test --test commands test_update_credential_rejects_reserved_internal_mapping -- --exact
cargo test --test commands test_delete_credential_rejects_reserved_internal_mapping -- --exact
cargo test --test commands test_list_credentials_hides_reserved_internal_mapping -- --exact
cargo test --test commands test_export_audit_log_does_not_include_shared_ai_internal_host -- --exact
```

Expected: FAIL，提示 `app::commands::ai` 尚未实现，且公开 credential 命令尚未拦截内部映射。

- [ ] **Step 3: 实现状态命令、命令注册与 credential 命令硬拒绝**

Create `src-tauri/src/app/commands/ai.rs`:

```rust
use serde::Serialize;
use tauri::State;

use crate::app::commands::SharedCredentialFactory;
use crate::app::types::{SharedConfig, SharedEffectiveCredentialStoreKind};
use crate::core::credential::factory::EffectiveCredentialStoreKind;
use crate::core::ai::runtime::{
    is_reserved_shared_ai_credential, SharedAiReason, SharedAiRuntime,
};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SharedAiStatus {
    pub available: bool,
    pub reason: Option<String>,
}

fn reason_to_code(reason: SharedAiReason) -> String {
    match reason {
        SharedAiReason::DisabledNoEmbeddedSeed => "disabled_no_embedded_seed".to_string(),
        SharedAiReason::DisabledRequiresNonInteractiveStore => {
            "disabled_requires_non_interactive_store".to_string()
        }
        SharedAiReason::UnavailableSyncFailed => "unavailable_sync_failed".to_string(),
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
            reason: Some(reason_to_code(reason)),
        };
    }

    if actual_kind == EffectiveCredentialStoreKind::File {
        return SharedAiStatus {
            available: false,
            reason: Some(reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore)),
        };
    }

    let has_store = factory
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(|_| ()))
        .is_some();

    if !has_store {
        return SharedAiStatus {
            available: false,
            reason: Some(reason_to_code(SharedAiReason::UnavailableSyncFailed)),
        };
    }

    match crate::core::ai::service::ensure_shared_ai_seeded(runtime, factory) {
        Ok(()) => SharedAiStatus {
            available: true,
            reason: None,
        },
        Err(reason) => SharedAiStatus {
            available: false,
            reason: Some(reason_to_code(reason)),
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
    let actual_kind = *effective_store_kind.lock().map_err(|e| e.to_string())?;
    Ok(shared_ai_status_from_runtime(&runtime, actual_kind, &factory))
}

pub fn reject_reserved_mapping(host: &str, username: &str) -> Result<(), String> {
    if is_reserved_shared_ai_credential(host, username) {
        Err("shared ai internal credential is not exposed via public commands".to_string())
    } else {
        Ok(())
    }
}
```

Track the **actual** credential backend kind instead of only the configured kind:

```rust
// src-tauri/src/core/credential/factory.rs
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EffectiveCredentialStoreKind {
    System,
    File,
    Memory,
}

pub fn create_with_kind(
    config: &CredentialConfig,
) -> Result<(Arc<dyn CredentialStore>, EffectiveCredentialStoreKind), String> {
    match config.storage {
        StorageType::System => Self::try_system_keychain(config)
            .map(|store| (store, EffectiveCredentialStoreKind::System))
            .or_else(|_| Self::try_encrypted_file(config)
                .map(|store| (store, EffectiveCredentialStoreKind::File)))
            .or_else(|_| Self::create_memory_store(config)
                .map(|store| (store, EffectiveCredentialStoreKind::Memory))),
        StorageType::File => Self::try_encrypted_file(config)
            .map(|store| (store, EffectiveCredentialStoreKind::File))
            .or_else(|_| Self::create_memory_store(config)
                .map(|store| (store, EffectiveCredentialStoreKind::Memory))),
        StorageType::Memory => Self::create_memory_store(config)
            .map(|store| (store, EffectiveCredentialStoreKind::Memory)),
    }
}
```

```rust
// src-tauri/src/app/types.rs
pub type SharedEffectiveCredentialStoreKind = Arc<Mutex<crate::core::credential::factory::EffectiveCredentialStoreKind>>;
```

```rust
// src-tauri/src/app/setup.rs
let (cred_store, effective_store_kind) = match initialize_credential_store_with_kind(&cred_config) {
    Ok((store, kind)) => (Some(store), kind),
    Err(err) => {
        tracing::warn!(target = "credential", error = %err, "Credential init failed; retrying with memory fallback");
        let mem_config = cred_config.clone().with_storage(StorageType::Memory);
        let (store, kind) = initialize_credential_store_with_kind(&mem_config)?;
        (Some(store), kind)
    }
};

app.manage(Arc::new(Mutex::new(effective_store_kind)) as SharedEffectiveCredentialStoreKind);

// 启动阶段就做一次共享 seed 同步；后续命令继续把它当成幂等保护。
let shared_runtime = crate::core::ai::runtime::SharedAiRuntime::current();
let _ = crate::core::ai::service::ensure_shared_ai_seeded(&shared_runtime, &app.state::<SharedCredentialFactory>());
```

Whenever `set_master_password` / `unlock_store` replaces the underlying credential store, update `SharedEffectiveCredentialStoreKind` in the same helper so `get_shared_ai_status` and `generate_*` never read stale backend-kind state:

```rust
fn replace_store_and_kind(
    factory: &SharedCredentialFactory,
    effective_store_kind: &SharedEffectiveCredentialStoreKind,
    next_store: Arc<dyn CredentialStore>,
    next_kind: EffectiveCredentialStoreKind,
) -> Result<(), String> {
    *factory.lock().map_err(|e| e.to_string())? = Some(next_store);
    *effective_store_kind.lock().map_err(|e| e.to_string())? = next_kind;
    Ok(())
}
```

Update `src-tauri/src/app/commands/credential.rs` and its test harness so the backend-kind state really stays in sync after re-init commands:

```rust
// src-tauri/src/app/commands/credential.rs
pub async fn set_master_password(
    _password: String,
    config: CredentialConfig,
    factory: State<'_, SharedCredentialFactory>,
    effective_store_kind: State<'_, SharedEffectiveCredentialStoreKind>,
) -> Result<(), String> {
    let (store, kind) = CredentialStoreFactory::create_with_kind(&config)?;
    replace_store_and_kind(factory.inner(), effective_store_kind.inner(), store, kind)
}

pub async fn unlock_store(
    password: String,
    config: CredentialConfig,
    factory: State<'_, SharedCredentialFactory>,
    effective_store_kind: State<'_, SharedEffectiveCredentialStoreKind>,
    audit: State<'_, SharedAuditLogger>,
) -> Result<(), String> {
    // ...现有 access-control 检查
    let result = set_master_password(password, config, factory, effective_store_kind).await;
    // ...现有审计记录
    result
}
```

```rust
// src-tauri/tests/commands/credential.rs
fn create_mock_app() -> (
    tauri::App<tauri::test::MockRuntime>,
    SharedCredentialFactory,
    SharedEffectiveCredentialStoreKind,
    SharedAuditLogger,
) {
    let factory: SharedCredentialFactory = Arc::new(Mutex::new(None));
    let effective_kind: SharedEffectiveCredentialStoreKind =
        Arc::new(Mutex::new(EffectiveCredentialStoreKind::Memory));
    let audit_logger = Arc::new(Mutex::new(AuditLogger::new(false)));

    let app = tauri::test::mock_builder()
        .manage::<SharedCredentialFactory>(factory.clone())
        .manage::<SharedEffectiveCredentialStoreKind>(effective_kind.clone())
        .manage::<SharedAuditLogger>(audit_logger.clone())
        .build(tauri::test::mock_context(MockAssets))
        .expect("Failed to build mock app");

    (app, factory, effective_kind, audit_logger)
}

async fn init_store(app: &tauri::App<tauri::test::MockRuntime>) {
    let config = CredentialConfig::default().with_storage(StorageType::Memory);
    set_master_password("test".to_string(), config, app.state(), app.state())
        .await
        .unwrap();
}

#[tokio::test]
async fn test_set_master_password_updates_effective_store_kind() {
    let (app, _factory, effective_kind, _audit) = create_mock_app();
    let config = CredentialConfig::default().with_storage(StorageType::Memory);

    set_master_password("master".to_string(), config, app.state(), app.state())
        .await
        .unwrap();

    assert_eq!(*effective_kind.lock().unwrap(), EffectiveCredentialStoreKind::Memory);
}
```

Update `src-tauri/src/app/commands/credential.rs` to hard-block the reserved pair:

```rust
use crate::app::commands::ai::reject_reserved_mapping;

// add_credential
reject_reserved_mapping(&request.host, &request.username)?;

// get_credential: host 命中保留内部 host 时，无论是否给 username 都直接拒绝
if host == crate::core::ai::runtime::SHARED_AI_INTERNAL_HOST {
    return Err("shared ai internal credential is not exposed via public commands".to_string());
}

// update_credential
reject_reserved_mapping(&request.host, &request.username)?;

// delete_credential
reject_reserved_mapping(&host, &username)?;

// list_credentials
let filtered = credentials
    .iter()
    .filter(|cred| !crate::core::ai::runtime::is_reserved_shared_ai_credential(&cred.host, &cred.username))
    .map(CredentialInfo::from)
    .collect();
return Ok(filtered);

// export_audit_log
fn filter_shared_ai_entries(json: String) -> Result<String, String> {
    let mut value: serde_json::Value = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    if let Some(items) = value.as_array_mut() {
        items.retain(|item| item.get("host").and_then(|v| v.as_str()) != Some("shared-ai.internal"));
    }
    serde_json::to_string(&value).map_err(|e| e.to_string())
}

let filtered_json = filter_shared_ai_entries(logger.export_to_json()?);
return Ok(filtered_json);
```

Register the new module in `src-tauri/src/app/commands/mod.rs` and `src-tauri/src/app/setup.rs`:

```rust
pub mod ai;
pub use ai::{generate_commit_message, generate_pr_description, get_shared_ai_status};
```

```rust
crate::app::commands::ai::get_shared_ai_status,
crate::app::commands::ai::generate_commit_message,
crate::app::commands::ai::generate_pr_description,
```

- [ ] **Step 4: 重新运行命令层测试**

Run:

```powershell
cargo test --test commands test_get_shared_ai_status_without_seed_is_disabled -- --exact
cargo test --test commands test_reserved_internal_mapping_is_rejected_by_public_commands -- --exact
cargo test --test commands test_get_credential_rejects_reserved_internal_mapping -- --exact
cargo test --test commands test_get_credential_rejects_reserved_host_without_username -- --exact
cargo test --test commands test_update_credential_rejects_reserved_internal_mapping -- --exact
cargo test --test commands test_delete_credential_rejects_reserved_internal_mapping -- --exact
cargo test --test commands test_list_credentials_hides_reserved_internal_mapping -- --exact
cargo test --test commands test_export_audit_log_does_not_include_shared_ai_internal_host -- --exact
```

Expected: PASS。

### Task 3: 落地后端 AI 生成服务与 OpenAI 兼容请求

**Files:**
- Create: `src-tauri/src/core/ai/service.rs`
- Modify: `src-tauri/src/core/ai/mod.rs`
- Modify: `src-tauri/src/app/commands/ai.rs`
- Modify: `src-tauri/tests/commands/ai.rs`

- [ ] **Step 1: 先写失败的 service / command 测试**

Write the pure helper tests directly inside `src-tauri/src/core/ai/service.rs` so `cargo test --lib` can run them:

```rust
#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::ai::runtime::{SharedAiReason, SharedAiRuntime};
    use crate::core::credential::{
        config::{CredentialConfig, StorageType},
        factory::CredentialStoreFactory,
        Credential,
    };

#[test]
fn test_compact_diff_for_prompt_clamps_large_diff_without_ai_subrequests() {
    let diff = "diff --git a/a.txt b/a.txt\n".to_string() + &"+line\n".repeat(20_000);
    let compacted = compact_diff_for_prompt(&diff, 12_000);
    assert!(compacted.len() < diff.len());
    assert!(compacted.contains("diff --git"));
}

#[test]
fn test_parse_usage_accepts_missing_usage() {
    let usage = parse_usage(None, "deepseek-v3.2");
    assert_eq!(usage.prompt_tokens, 0);
    assert_eq!(usage.completion_tokens, 0);
    assert_eq!(usage.model, "deepseek-v3.2");
}

#[test]
fn test_map_ai_request_error_distinguishes_timeout() {
    assert_eq!(map_ai_request_error("connect timeout"), "shared_ai_upstream_timeout");
    assert_eq!(map_ai_request_error("500 internal error"), "shared_ai_upstream_failed");
}

#[test]
fn test_map_ai_contract_error_returns_stable_codes() {
    assert_eq!(map_ai_contract_error("missing_credential"), "unavailable_sync_failed");
    assert_eq!(map_ai_contract_error("invalid_json"), "shared_ai_invalid_response");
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
    let runtime = SharedAiRuntime::from_embedded(
        Some("sk-new"),
        Some("2026-04-19.1"),
        None,
        None,
        None,
    );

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
    let runtime = SharedAiRuntime::from_embedded(
        Some("sk-same"),
        Some("2026-04-19.1"),
        None,
        None,
        None,
    );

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
    let runtime = SharedAiRuntime::from_embedded(
        Some("sk-new"),
        Some("2026-04-19.1"),
        None,
        None,
        None,
    );

    let result = ensure_shared_ai_seeded(&runtime, &factory);
    assert_eq!(result, Err(SharedAiReason::UnavailableSyncFailed));
}
}
```

Extend `src-tauri/tests/commands/ai.rs` with command-level failures and state checks:

```rust
use fireworks_collaboration_lib::app::types::SharedConfig;
use fireworks_collaboration_lib::app::types::SharedEffectiveCredentialStoreKind;
use fireworks_collaboration_lib::core::credential::factory::EffectiveCredentialStoreKind;
use fireworks_collaboration_lib::core::config::model::AppConfig;

#[tokio::test]
async fn test_generate_commit_message_requires_available_shared_ai() {
    let app = tauri::test::mock_builder()
        .manage::<SharedConfig>(Arc::new(Mutex::new(AppConfig::default())))
        .manage::<SharedEffectiveCredentialStoreKind>(Arc::new(Mutex::new(EffectiveCredentialStoreKind::Memory)))
        .manage::<SharedCredentialFactory>(Arc::new(Mutex::new(None)))
        .manage::<SharedAuditLogger>(Arc::new(Mutex::new(AuditLogger::new(false))))
        .build(tauri::test::mock_context(MockAssets))
        .unwrap();

    let result = fireworks_collaboration_lib::app::commands::ai::generate_commit_message(
        fireworks_collaboration_lib::app::commands::ai::GenerateCommitMessageInput {
            diff: "diff --git a/a.txt b/a.txt\n+hello\n".into(),
        },
        app.state(),
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[test]
fn test_shared_ai_status_from_runtime_reports_file_store_requires_unlock() {
    let runtime = fireworks_collaboration_lib::core::ai::runtime::SharedAiRuntime::from_embedded(
        Some("sk-test"),
        Some("2026-04-19.1"),
        None,
        None,
        None,
    );
    let status = fireworks_collaboration_lib::app::commands::ai::shared_ai_status_from_runtime(
        &runtime,
        EffectiveCredentialStoreKind::File,
        &Arc::new(Mutex::new(None)),
    );
    assert_eq!(status.reason.as_deref(), Some("disabled_requires_non_interactive_store"));
}

#[test]
fn test_shared_ai_status_from_runtime_returns_sync_failed_when_store_missing() {
    let runtime = fireworks_collaboration_lib::core::ai::runtime::SharedAiRuntime::from_embedded(
        Some("sk-test"),
        Some("2026-04-19.1"),
        None,
        None,
        None,
    );
    let factory = Arc::new(Mutex::new(None));
    let status = fireworks_collaboration_lib::app::commands::ai::shared_ai_status_from_runtime(
        &runtime,
        EffectiveCredentialStoreKind::Memory,
        &factory,
    );
    assert_eq!(status.reason.as_deref(), Some("unavailable_sync_failed"));
}
```

- [ ] **Step 2: 运行失败测试**

Run:

```powershell
cargo test compact_diff_for_prompt_clamps_large_diff_without_ai_subrequests --lib
cargo test parse_usage_accepts_missing_usage --lib
cargo test map_ai_request_error_distinguishes_timeout --lib
cargo test map_ai_contract_error_returns_stable_codes --lib
cargo test ensure_shared_ai_seeded_overwrites_mismatched_token --lib
cargo test ensure_shared_ai_seeded_keeps_matching_token --lib
cargo test ensure_shared_ai_seeded_returns_sync_failed_when_store_missing --lib
cargo test --test commands test_generate_commit_message_requires_available_shared_ai -- --exact
cargo test --test commands test_shared_ai_status_from_runtime_reports_file_store_requires_unlock -- --exact
cargo test --test commands test_shared_ai_status_from_runtime_returns_sync_failed_when_store_missing -- --exact
```

Expected: FAIL，提示 `service` 模块与生成命令尚未实现。

- [ ] **Step 3: 实现后端 AI service 与命令 DTO**

Create `src-tauri/src/core/ai/service.rs` with deterministic compaction and OpenAI-compatible request/response parsing:

```rust
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::app::commands::SharedCredentialFactory;
use crate::core::ai::runtime::{
    SharedAiReason, SharedAiRuntime, SHARED_AI_INTERNAL_HOST, SHARED_AI_INTERNAL_USERNAME,
};
use crate::core::config::model::AppConfig;
use crate::core::http::client::HttpClient;
use crate::core::http::types::HttpRequestInput;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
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
    pub scope: String,
    pub subject: String,
    pub details: Vec<String>,
    pub usage: AiUsage,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrDescriptionResponse {
    pub title: String,
    pub body: String,
    pub usage: AiUsage,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiUsage {
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
}

#[derive(Debug, Clone, Deserialize)]
struct OpenAiMessage {
    content: String,
}

#[derive(Debug, Clone, Deserialize)]
struct OpenAiChoice {
    message: OpenAiMessage,
}

#[derive(Debug, Clone, Deserialize)]
struct OpenAiChatResponse {
    choices: Vec<OpenAiChoice>,
    usage: Option<OpenAiUsage>,
}

pub fn compact_diff_for_prompt(diff: &str, max_chars: usize) -> String {
    if diff.len() <= max_chars {
        return diff.to_string();
    }

    let mut out = String::new();
    for line in diff.lines().take(1_500) {
        if out.len() + line.len() + 1 > max_chars {
            break;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.push_str("\n...[diff truncated by shared ai runtime]\n");
    out
}

pub fn parse_usage(raw: Option<OpenAiUsage>, model: &str) -> AiUsage {
    AiUsage {
        prompt_tokens: raw.as_ref().map(|u| u.prompt_tokens).unwrap_or(0),
        completion_tokens: raw.as_ref().map(|u| u.completion_tokens).unwrap_or(0),
        model: model.to_string(),
    }
}

pub fn map_ai_request_error(message: &str) -> &'static str {
    if message.contains("timeout") {
        "shared_ai_upstream_timeout"
    } else {
        "shared_ai_upstream_failed"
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
        SharedAiReason::DisabledRequiresNonInteractiveStore => "disabled_requires_non_interactive_store",
        SharedAiReason::UnavailableSyncFailed => "unavailable_sync_failed",
    }
}

pub fn ensure_shared_ai_seeded(
    runtime: &SharedAiRuntime,
    factory: &SharedCredentialFactory,
) -> Result<(), SharedAiReason> {
    if !runtime.has_embedded_seed() {
        return Err(SharedAiReason::DisabledNoEmbeddedSeed);
    }

    let store = factory
        .lock()
        .map_err(|_| SharedAiReason::UnavailableSyncFailed)?
        .as_ref()
        .cloned()
        .ok_or(SharedAiReason::UnavailableSyncFailed)?;

    let current = store
        .get(SHARED_AI_INTERNAL_HOST, Some(SHARED_AI_INTERNAL_USERNAME))
        .map_err(|_| SharedAiReason::UnavailableSyncFailed)?;

    match current {
        Some(cred) if cred.password_or_token == runtime.embedded_key.unwrap_or_default() => Ok(()),
        Some(_) | None => {
            let next = crate::core::credential::Credential::new(
                SHARED_AI_INTERNAL_HOST.to_string(),
                SHARED_AI_INTERNAL_USERNAME.to_string(),
                runtime.embedded_key.unwrap_or_default().to_string(),
            );
            let _ = store.remove(SHARED_AI_INTERNAL_HOST, SHARED_AI_INTERNAL_USERNAME);
            store.add(next).map_err(|_| SharedAiReason::UnavailableSyncFailed)
        }
    }
}

fn build_openai_request(model: &str, messages: serde_json::Value) -> String {
    serde_json::json!({
        "model": model,
        "messages": messages,
        "temperature": 0.2,
        "stream": false,
    })
    .to_string()
}

fn load_shared_ai_token(factory: &SharedCredentialFactory) -> Result<String, String> {
    let store = factory
        .lock()
        .map_err(|_| map_ai_contract_error("store_unavailable").to_string())?
        .as_ref()
        .cloned()
        .ok_or(map_ai_contract_error("store_unavailable"))?;

    let credential = store
        .get(SHARED_AI_INTERNAL_HOST, Some(SHARED_AI_INTERNAL_USERNAME))
        .map_err(|_| map_ai_contract_error("store_unavailable").to_string())?
        .ok_or(map_ai_contract_error("missing_credential"))?;

    Ok(credential.password_or_token)
}

async fn post_chat_completion(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    bearer_token: &str,
    body: String,
) -> Result<OpenAiChatResponse, String> {
    let client = HttpClient::new(app_cfg.clone());
    let response = client
        .send(HttpRequestInput {
            url: format!("{}/chat/completions", runtime.endpoint.trim_end_matches('/')),
            method: "POST".to_string(),
            headers: std::collections::HashMap::from([
                ("content-type".into(), "application/json".into()),
                ("authorization".into(), format!("Bearer {bearer_token}")),
            ]),
            body_base64: Some(BASE64.encode(body)),
            timeout_ms: runtime.timeout_ms,
            force_real_sni: false,
            follow_redirects: false,
            max_redirects: 0,
        })
        .await
        .map_err(|e| map_ai_request_error(&e.to_string()).to_string())?;

    let bytes = BASE64
        .decode(response.body_base64)
        .map_err(|_| map_ai_contract_error("invalid_json").to_string())?;
    serde_json::from_slice(&bytes).map_err(|_| map_ai_contract_error("invalid_json").to_string())
}

pub async fn generate_commit_message_with_runtime(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: crate::app::commands::ai::GenerateCommitMessageInput,
) -> Result<StructuredCommitMessageResponse, String> {
    ensure_shared_ai_seeded(runtime, factory)
        .map_err(|reason| map_shared_ai_reason(reason).to_string())?;

    let compacted = compact_diff_for_prompt(&input.diff, 12_000);
    let bearer_token = load_shared_ai_token(factory)?;
    let body = build_openai_request(
        &runtime.default_model,
        serde_json::json!([
            { "role": "system", "content": "你是一位资深开发者，只输出 JSON 提交信息对象。" },
            { "role": "user", "content": format!("请根据以下 diff 生成 Conventional Commits JSON：\n{}", compacted) }
        ]),
    );

    let parsed = post_chat_completion(runtime, app_cfg, &bearer_token, body).await?;
    tracing::info!(target = "ai_shared", command = "generate_commit_message", model = %runtime.default_model, "shared ai request succeeded");
    let payload = parsed
        .choices
        .first()
        .ok_or(map_ai_contract_error("missing_choice"))?
        .message
        .content
        .clone();
    let structured: StructuredCommitMessageResponse =
        serde_json::from_str(&payload).map_err(|_| map_ai_contract_error("invalid_json").to_string())?;

    Ok(StructuredCommitMessageResponse {
        usage: parse_usage(parsed.usage, &runtime.default_model),
        ..structured
    })
}

pub async fn generate_pr_description_with_runtime(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: crate::app::commands::ai::GeneratePrDescriptionInput,
) -> Result<PrDescriptionResponse, String> {
    ensure_shared_ai_seeded(runtime, factory)
        .map_err(|reason| map_shared_ai_reason(reason).to_string())?;

    let bearer_token = load_shared_ai_token(factory)?;
    let body = build_openai_request(
        &runtime.default_model,
        serde_json::json!([
            {
                "role": "user",
                "content": format!(
                    "请根据这些提交记录生成 PR 标题和描述，输出 JSON：\n{}\n{}",
                    input.commits.join("\n"),
                    input.context.unwrap_or_default()
                )
            }
        ]),
    );

    let parsed = post_chat_completion(runtime, app_cfg, &bearer_token, body).await?;
    tracing::info!(target = "ai_shared", command = "generate_pr_description", model = %runtime.default_model, "shared ai request succeeded");
    let payload = parsed
        .choices
        .first()
        .ok_or(map_ai_contract_error("missing_choice"))?
        .message
        .content
        .clone();
    let structured: PrDescriptionResponse =
        serde_json::from_str(&payload).map_err(|_| map_ai_contract_error("invalid_json").to_string())?;

    Ok(PrDescriptionResponse {
        usage: parse_usage(parsed.usage, &runtime.default_model),
        ..structured
    })
}
```

Extend `src-tauri/src/app/commands/ai.rs` with narrow DTOs and no override fields:

```rust
use serde::Deserialize;
use tauri::State;

use crate::app::types::{SharedConfig, SharedEffectiveCredentialStoreKind};
use crate::core::credential::factory::EffectiveCredentialStoreKind;
use crate::core::ai::runtime::SharedAiRuntime;
use crate::core::ai::service::{
    ensure_shared_ai_seeded, generate_commit_message_with_runtime,
    generate_pr_description_with_runtime, PrDescriptionResponse,
    StructuredCommitMessageResponse,
};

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

#[tauri::command(rename_all = "camelCase")]
pub async fn generate_commit_message(
    input: GenerateCommitMessageInput,
    cfg: State<'_, SharedConfig>,
    effective_store_kind: State<'_, SharedEffectiveCredentialStoreKind>,
    factory: State<'_, SharedCredentialFactory>,
) -> Result<StructuredCommitMessageResponse, String> {
    let runtime = SharedAiRuntime::current();
    let app_cfg = cfg.lock().map_err(|e| e.to_string())?.clone();
    let actual_kind = *effective_store_kind.lock().map_err(|e| e.to_string())?;
    if actual_kind == EffectiveCredentialStoreKind::File {
        return Err(reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore));
    }

    ensure_shared_ai_seeded(&runtime, &factory).map_err(reason_to_code)?;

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
    let app_cfg = cfg.lock().map_err(|e| e.to_string())?.clone();
    let actual_kind = *effective_store_kind.lock().map_err(|e| e.to_string())?;
    if actual_kind == EffectiveCredentialStoreKind::File {
        return Err(reason_to_code(SharedAiReason::DisabledRequiresNonInteractiveStore));
    }

    ensure_shared_ai_seeded(&runtime, &factory).map_err(reason_to_code)?;

    generate_pr_description_with_runtime(&runtime, &app_cfg, &factory, input).await
}
```

Keep the prompt builders inside Rust and return structured data directly, not raw Markdown that the frontend must parse again.

- [ ] **Step 4: 重新运行后端 AI 定向测试**

Run:

```powershell
cargo test compact_diff_for_prompt_clamps_large_diff_without_ai_subrequests --lib
cargo test parse_usage_accepts_missing_usage --lib
cargo test map_ai_request_error_distinguishes_timeout --lib
cargo test map_ai_contract_error_returns_stable_codes --lib
cargo test ensure_shared_ai_seeded_overwrites_mismatched_token --lib
cargo test ensure_shared_ai_seeded_keeps_matching_token --lib
cargo test ensure_shared_ai_seeded_returns_sync_failed_when_store_missing --lib
cargo test --test commands test_generate_commit_message_requires_available_shared_ai -- --exact
cargo test --test commands test_shared_ai_status_from_runtime_reports_file_store_requires_unlock -- --exact
cargo test --test commands test_shared_ai_status_from_runtime_returns_sync_failed_when_store_missing -- --exact
```

Expected: PASS。

### Task 4: 切换前端 API / store，并把 usage 继续记到账户历史

**Files:**
- Create: `src/api/ai.ts`
- Create: `src/api/__tests__/ai.api.test.ts`
- Create: `src/stores/__tests__/git.ai.test.ts`
- Modify: `src/utils/token-tracker.ts`
- Modify: `src/stores/git.ts`

- [ ] **Step 1: 先写失败的前端 API / store 测试**

Create `src/api/__tests__/ai.api.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

import { invoke } from "@tauri-apps/api/core";
import {
  getSharedAiStatus,
  generateAiCommitMessage,
  generateAiPrDescription,
} from "@/api/ai";

describe("api/ai", () => {
  beforeEach(() => {
    (invoke as any).mockReset();
  });

  it("getSharedAiStatus 调用 get_shared_ai_status", async () => {
    (invoke as any).mockResolvedValueOnce({ available: false, reason: "disabled_no_embedded_seed" });
    await getSharedAiStatus();
    expect(invoke).toHaveBeenCalledWith("get_shared_ai_status", undefined);
  });

  it("generateAiCommitMessage 传递 input 结构", async () => {
    (invoke as any).mockResolvedValueOnce({
      type: "feat",
      scope: "git",
      subject: "新增共享通道",
      details: [],
      usage: { promptTokens: 12, completionTokens: 8, model: "deepseek-v3.2" },
    });

    await generateAiCommitMessage({ diff: "diff --git a/a.txt b/a.txt" });

    expect(invoke).toHaveBeenCalledWith("generate_commit_message", {
      input: { diff: "diff --git a/a.txt b/a.txt" },
    });
  });

  it("generateAiPrDescription 传递 commits 和 context", async () => {
    (invoke as any).mockResolvedValueOnce({
      title: "docs(git): 收口共享通道",
      body: "## 变更概述\n- 收口到 Tauri 后端",
      usage: { promptTokens: 10, completionTokens: 6, model: "deepseek-v3.2" },
    });

    await generateAiPrDescription({ commits: ["feat: a", "fix: b"], context: "extra" });

    expect(invoke).toHaveBeenCalledWith("generate_pr_description", {
      input: { commits: ["feat: a", "fix: b"], context: "extra" },
    });
  });
});
```

Create `src/stores/__tests__/git.ai.test.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";

vi.mock("@/api/ai", () => ({
  getSharedAiStatus: vi.fn(),
  generateAiCommitMessage: vi.fn(),
  generateAiPrDescription: vi.fn(),
}));

vi.mock("@/utils/token-tracker", () => ({
  recordTokenUsage: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { useGitStore } from "@/stores/git";
import { useWorkspaceStore } from "@/stores/workspace";
import {
  getSharedAiStatus,
  generateAiCommitMessage,
  generateAiPrDescription,
} from "@/api/ai";
import { recordTokenUsage } from "@/utils/token-tracker";

describe("stores/git ai", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    (invoke as any).mockReset();
    (getSharedAiStatus as any).mockReset();
    (generateAiCommitMessage as any).mockReset();
    (generateAiPrDescription as any).mockReset();
    (recordTokenUsage as any).mockReset();
  });

  it("refresh 拉取 shared ai 状态", async () => {
    const ws = useWorkspaceStore();
    ws.activeRoot = "C:/repo" as any;
    const git = useGitStore();
    (invoke as any).mockResolvedValueOnce({ currentBranch: "main", staged: 0, unstaged: 0, untracked: 0, ahead: 0, behind: 0, isDetached: false, isClean: true, branches: [], files: [] });
    (getSharedAiStatus as any).mockResolvedValueOnce({ available: false, reason: "disabled_no_embedded_seed" });

    await git.refresh();

    expect(git.sharedAiAvailable).toBe(false);
    expect(git.sharedAiReason).toBe("disabled_no_embedded_seed");
  });

  it("generateAiCommitMessage 在成功后记录 usage", async () => {
    const ws = useWorkspaceStore();
    ws.activeRoot = "C:/repo" as any;
    const git = useGitStore();
    git.status = { currentBranch: "main", staged: 1, unstaged: 0, untracked: 0, ahead: 0, behind: 0, isDetached: false, isClean: false, branches: [], files: [] } as any;
    (generateAiCommitMessage as any).mockResolvedValueOnce({
      type: "feat",
      scope: "git",
      subject: "新增共享通道",
      details: [],
      usage: { promptTokens: 21, completionTokens: 9, model: "deepseek-v3.2" },
    });

    const result = await git.generateAiCommitMessage(undefined, "diff --git a/a.txt b/a.txt");

    expect(result?.subject).toBe("新增共享通道");
    expect(recordTokenUsage).toHaveBeenCalledWith("C:/repo", "main", 21, 9, "deepseek-v3.2", "commit_message");
  });

  it("generateAiPrDescription 在成功后记录 usage 并更新草稿", async () => {
    const ws = useWorkspaceStore();
    ws.activeRoot = "C:/repo" as any;
    const git = useGitStore();
    git.status = { currentBranch: "main", staged: 0, unstaged: 0, untracked: 0, ahead: 0, behind: 0, isDetached: false, isClean: true, branches: [], files: [] } as any;
    git.branchComparison = {
      commits: [{ commit: { message: "feat: a" } }, { commit: { message: "fix: b" } }],
    } as any;
    (generateAiPrDescription as any).mockResolvedValueOnce({
      title: "docs(git): 收口共享通道",
      body: "## 变更概述\n- 收口到 Tauri 后端",
      usage: { promptTokens: 18, completionTokens: 11, model: "deepseek-v3.2" },
    });

    await git.generateAiPrDescription("extra");

    expect(git.draftPrMetadata.title).toBe("docs(git): 收口共享通道");
    expect(git.draftPrMetadata.body).toContain("收口到 Tauri 后端");
    expect(recordTokenUsage).toHaveBeenCalledWith("C:/repo", "main", 18, 11, "deepseek-v3.2", "pr_description");
  });
});
```

- [ ] **Step 2: 运行失败的 Vitest 定向测试**

Run:

```powershell
pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts
```

Expected: FAIL，提示 `src/api/ai.ts`、`sharedAiAvailable` 状态和新的 usage 记账路径尚未实现。

- [ ] **Step 3: 实现前端 API、store 与 usage 记账迁移**

Create `src/api/ai.ts`:

```ts
import { invoke } from "@/api/tauri";
import type { StructuredCommitMessage } from "@/utils/git-types";

export interface SharedAiStatus {
  available: boolean;
  reason: string | null;
}

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  model: string;
}

export interface GenerateCommitMessageResult extends StructuredCommitMessage {
  usage: AiUsage;
}

export interface GeneratePrDescriptionResult {
  title: string;
  body: string;
  usage: AiUsage;
}

export async function getSharedAiStatus(): Promise<SharedAiStatus> {
  return invoke("get_shared_ai_status");
}

export async function generateAiCommitMessage(input: {
  diff: string;
}): Promise<GenerateCommitMessageResult> {
  return invoke("generate_commit_message", { input });
}

export async function generateAiPrDescription(input: {
  commits: string[];
  context?: string;
}): Promise<GeneratePrDescriptionResult> {
  return invoke("generate_pr_description", { input });
}
```

Update `src/utils/token-tracker.ts` to add explicit PR action:

```ts
export interface TokenUsageRecord {
  timestamp: number;
  promptTokens: number;
  completionTokens: number;
  model: string;
  action: "commit_message" | "pr_description" | "other";
}
```

Update `src/stores/git.ts` in three concrete places:

```ts
import { recordTokenUsage } from "@/utils/token-tracker";
import {
  getSharedAiStatus,
  generateAiCommitMessage as requestAiCommitMessage,
  generateAiPrDescription as requestAiPrDescription,
} from "@/api/ai";
import type { StructuredCommitMessage } from "@/utils/git-types";
```

Add these two state fields next to the existing AI flags:

```ts
sharedAiAvailable: null as boolean | null,
sharedAiReason: null as string | null,
```

Replace the current `refresh()` AI-context branch with:

```ts
async refresh() {
  const wsStore = useWorkspaceStore();
  const root = wsStore.activeRoot;
  if (!root) {
    this.sharedAiAvailable = null;
    this.sharedAiReason = null;
    return;
  }

  const [status, sharedAi] = await Promise.all([
    invoke<RepoStatus>("git_repo_status", { dest: root }),
    getSharedAiStatus(),
  ]);

  this.status = status;
  this.sharedAiAvailable = sharedAi.available;
  this.sharedAiReason = sharedAi.reason;
}
```

Update `generateAiCommitMessage()` to gather the diff locally, call the new API, and record usage explicitly:

```ts
async generateAiCommitMessage(customRepoPath?: string, customDiff?: string) {
  const wsStore = useWorkspaceStore();
  const root = customRepoPath || wsStore.activeRoot;
  if (!root && !customDiff) return;

  let diff = customDiff;
  if (!diff) {
    diff = await invoke<string>("git_diff", {
      dest: root,
      staged: true,
    });
  }

  if (!diff || diff.trim().length === 0) {
    throw new Error("No staged changes to generate commit message for.");
  }

  const result = await requestAiCommitMessage({ diff });
  if (root && this.status?.currentBranch) {
    recordTokenUsage(
      root,
      this.status.currentBranch || "unknown",
      result.usage.promptTokens,
      result.usage.completionTokens,
      result.usage.model,
      "commit_message",
    );
  }
  return result;
}
```

async generateAiPrDescription(context?: string) {
  const commits = this.branchComparison?.commits.map((commit) => commit.commit.message) || [];
  const result = await requestAiPrDescription({ commits, context });
  if (useWorkspaceStore().activeRoot && this.status?.currentBranch) {
    recordTokenUsage(
      useWorkspaceStore().activeRoot!,
      this.status.currentBranch || "unknown",
      result.usage.promptTokens,
      result.usage.completionTokens,
      result.usage.model,
      "pr_description",
    );
  }
  this.draftPrMetadata.title = result.title;
  this.draftPrMetadata.body = result.body;
}
```

同时删除 `aiService.setContext/clearContext` 以及所有对浏览器 AIService 的依赖，不再让 `git.ts` 持有浏览器侧模型上下文。

- [ ] **Step 4: 重新运行前端 API / store 定向测试**

Run:

```powershell
pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts
```

Expected: PASS。

### Task 5: 接上 UI、抽离纯 commit helper，并删除旧浏览器 AI 路径

**Files:**
- Create: `src/views/document/components/panel/__tests__/git-ai-controls.test.ts`
- Create: `src/utils/commit-message.ts`
- Modify: `src/views/document/components/panel/GitChangesSidebar.vue`
- Modify: `src/views/document/components/panel/GitPrContent.vue`
- Modify: `package.json`
- Delete: `src/utils/ai.ts`
- Delete: `src/utils/smart-diff.ts`
- Delete: `src/utils/tokenizer.ts`

- [ ] **Step 1: 先写失败的 UI 控制测试**

Create `src/views/document/components/panel/__tests__/git-ai-controls.test.ts`:

```ts
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createTestingPinia } from "@pinia/testing";

import GitChangesSidebar from "@/views/document/components/panel/GitChangesSidebar.vue";
import GitPrContent from "@/views/document/components/panel/GitPrContent.vue";
import { useGitStore } from "@/stores/git";

describe("git ai controls", () => {
  it("commit sidebar disables AI action when shared ai unavailable", () => {
    const pinia = createTestingPinia({ createSpy: vi.fn });
    const store = useGitStore(pinia);
    store.sharedAiAvailable = false;
    store.sharedAiReason = "disabled_no_embedded_seed";
    store.status = { files: [], staged: 1, unstaged: 0, untracked: 0 } as any;

    const wrapper = mount(GitChangesSidebar, {
      global: { plugins: [pinia], stubs: ["DynamicScroller", "DynamicScrollerItem", "BaseIcon"] },
      props: { selectedFile: null, selectedFileStaged: false },
    });

    expect(wrapper.text()).toContain("共享通道暂不可用");
  });

  it("pr content disables AI generate when shared ai unavailable", () => {
    const pinia = createTestingPinia({ createSpy: vi.fn });
    const store = useGitStore(pinia);
    store.sharedAiAvailable = false;
    store.sharedAiReason = "disabled_requires_non_interactive_store";

    const wrapper = mount(GitPrContent, {
      global: { plugins: [pinia], stubs: ["MdEditor"] },
    });

    expect(wrapper.text()).toContain("共享通道暂不可用");
  });
});
```

Extend `src/views/developer-tools/components/__tests__/CredentialList.test.ts` with one guard case so developer tools 也不会意外渲染内部共享凭证：

```ts
it("does not render shared ai internal credential", () => {
  credentialStore.credentials = [
    ...mockCredentials,
    {
      host: "shared-ai.internal",
      username: "release",
      maskedPassword: "sk-h****seed",
      createdAt: Math.floor(Date.now() / 1000),
      isExpired: false,
    } as CredentialInfo,
  ];

  wrapper = mount(CredentialList);
  expect(wrapper.text()).not.toContain("shared-ai.internal");
  expect(wrapper.text()).not.toContain("release");
});
```

Update `src/stores/credential.ts` so the developer tools getter also performs a belt-and-suspenders filter even if backend filtering regresses:

```ts
sortedCredentials: (state) => {
  return [...(state.credentials || [])]
    .filter(
      (cred) =>
        !(cred.host === "shared-ai.internal" && cred.username === "release"),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
},
```

- [ ] **Step 2: 运行失败的 UI 定向测试**

Run:

```powershell
pnpm vitest run src/views/document/components/panel/__tests__/git-ai-controls.test.ts
pnpm vitest run src/views/developer-tools/components/__tests__/CredentialList.test.ts
```

Expected: FAIL，提示组件尚未根据 `sharedAiAvailable` / `sharedAiReason` 渲染禁用态。

- [ ] **Step 3: 抽离纯 helper、接上 UI，并删除旧浏览器 AI 文件**

Create `src/utils/commit-message.ts` by moving only the pure parser/formatter out of the old `src/utils/ai.ts`:

```ts
import type { StructuredCommitMessage } from "@/utils/git-types";

export function parseCommitMessage(text: string): StructuredCommitMessage {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  const [firstLine, ...rest] = lines;
  const match = /^(\w+)(?:\(([^)]+)\))?:\s*(.+)$/.exec(firstLine || "");

  return {
    type: match?.[1] || "chore",
    scope: match?.[2] || "",
    subject: match?.[3] || firstLine || "",
    details: rest.map((line) => line.replace(/^-\s*/, "")).filter(Boolean),
  };
}

export function formatCommitMessage(msg: StructuredCommitMessage): string {
  const head = msg.scope
    ? `${msg.type}(${msg.scope}): ${msg.subject}`
    : `${msg.type}: ${msg.subject}`;

  const details = msg.details.filter((line) => line.trim()).map((line) => `- ${line}`);
  return [head, ...details].join("\n");
}
```

Update `GitChangesSidebar.vue` imports and button state:

```ts
import { formatCommitMessage, parseCommitMessage } from "@/utils/commit-message";

const aiUnavailableText = computed(() => {
  return gitStore.sharedAiAvailable === false
    ? "共享通道暂不可用"
    : "AI 生成提交信息";
});
```

```vue
<button
  class="btn btn-sm btn-outline"
  :disabled="gitStore.sharedAiAvailable === false || gitStore.aiGenerating"
  @click="generateAiMessage"
>
  {{ aiUnavailableText }}
</button>
<p v-if="gitStore.sharedAiAvailable === false" class="text-xs text-warning mt-1">
  共享通道暂不可用：{{ gitStore.sharedAiReason }}
</p>
```

Update `GitPrContent.vue` with the same explicit disabled-state contract:

```ts
const aiUnavailableText = computed(() => {
  return gitStore.sharedAiAvailable === false
    ? "共享通道暂不可用"
    : "AI 生成 PR 描述";
});
```

```vue
<button
  class="btn btn-sm btn-outline"
  :disabled="gitStore.sharedAiAvailable === false || gitStore.aiPrGenerating"
  @click="handleAiGenerate"
>
  {{ aiUnavailableText }}
</button>
<p v-if="gitStore.sharedAiAvailable === false" class="text-xs text-warning mt-1">
  共享通道暂不可用：{{ gitStore.sharedAiReason }}
</p>
```

After these imports are moved, delete `src/utils/ai.ts`, `src/utils/smart-diff.ts`, and `src/utils/tokenizer.ts`, then remove their now-unused npm dependencies with an explicit package manager step:

```powershell
pnpm remove openai @huggingface/transformers
```

- [ ] **Step 4: 运行最终定向验证与清理检查**

Run:

```powershell
pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts src/views/document/components/panel/__tests__/git-ai-controls.test.ts src/views/developer-tools/components/__tests__/CredentialList.test.ts
cargo test --test commands ai -- --nocapture
cargo test --test commands config -- --nocapture
cargo test --test commands credential -- --nocapture
pnpm build
rg "VITE_AI_|dangerouslyAllowBrowser|new OpenAI|smartProcessDiff|getTokenizer" src dist
rg 'tracing::.*(authorization|body_base64|password_or_token)' src-tauri/src/core/ai src-tauri/src/app/commands/ai.rs
```

Expected:
- 新增前端/Rust 定向测试 PASS。
- `pnpm build` PASS。
- `rg` 只允许命中计划文档、历史注释或测试快照；业务代码与产物中不再存在旧浏览器 AI 调用路径。
- AI 模块源码中的日志语句不直接记录 `authorization`、`body_base64` 或 `password_or_token` 这类敏感字段名。

## Plan Self-Review Checklist

- spec 覆盖：
  - 后端私有 runtime、release 注入合同、公开 credential 命令拒绝、seed 同步、状态命令、后端 AI 命令、前端 store/UI 切换、旧浏览器 AI 删除，均已映射到任务 1-5。
- 占位符扫描：
  - 本计划没有 `TODO` / `TBD` / “稍后补充”。
- 类型一致性：
  - 前端统一使用 `SharedAiStatus`、`AiUsage`、`StructuredCommitMessage`。
  - 后端统一使用 `SharedAiRuntime`、`SharedAiStatus`、`StructuredCommitMessageResponse`、`PrDescriptionResponse`。

## Execution Mode

用户已经预先选择：后续实现固定使用 `superpowers:subagent-driven-development`，并继续在 `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\shared-ai-channel` 中执行。

本计划通过 review loop 后，直接进入子代理开发，不再回到执行方式选择问题。
