# Shared AI Provider Preset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在现有共享 AI 通道上新增编译期 `provider preset` 能力，使发布构建可在 `legacy` 与 `openai_reasoning` 之间切换，并支持新的 `gpt-5.4-Sys` 推理参数合同，同时不把未选中 preset 的 secrets 打进当前安装包。

**Architecture:** 保持现有“Rust 私有 runtime + 后端固定请求合同 + 前端零自由度”的结构不变，只在 `build.rs`、`SharedAiRuntime`、`service` 请求 builder 与相关 Rust tests 上做增量扩展。provider 差异通过编译期 `FIREWORKS_SHARED_AI_PROVIDER` 和单套通用 `FIREWORKS_SHARED_AI_*` env 体现，禁止并行多套 secret 注入路径。

**Tech Stack:** Rust / Tauri 2、现有 `shared ai runtime`、现有 `HttpClient`、Vitest、Cargo tests。

---

## Preconditions

- 执行前先创建新的项目内 worktree，例如：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\shared-ai-provider-preset`
- 所有 `cargo` 命令都在 `C:\Users\34404\Documents\GitHub\fireworks-collaboration\src-tauri` 目录执行；所有 `pnpm` 命令都在仓库根目录执行
- 主设计文档：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\docs\superpowers\specs\2026-04-19-shared-ai-channel-design.md`
- 增量设计文档：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\docs\superpowers\specs\2026-04-20-shared-ai-provider-preset-design.md`
- 执行模式固定为 `subagent-driven-development`
- 不自动创建 commit
- 当前 `main` 已包含 shared AI 基线实现，provider preset 改造应在此基础上增量完成

## File Structure

- Modify: `src-tauri/build.rs`
  - 扩展 release fail-fast，使其先校验 `FIREWORKS_SHARED_AI_PROVIDER`，再按当前 preset 校验当前单套通用 env。
- Modify: `src-tauri/src/core/ai/runtime.rs`
  - 引入 `SharedAiProviderPreset`，让 runtime 解析 provider preset 与 provider-specific 默认值。
- Modify: `src-tauri/src/core/ai/service.rs`
  - 把请求构造切成强类型 preset 分支，`Legacy` 维持旧请求体，`OpenAIReasoning` 固定注入 `service_tier` / `reasoning` / `include`。
- Modify: `src-tauri/src/core/ai/mod.rs`
  - 按需导出 provider preset/runtime 新类型。
- Modify: `src-tauri/tests/commands/ai.rs`
  - 补命令层/运行时契约测试，确保 preset 不影响现有窄命令边界。

## Verification Strategy

- `cargo test --lib provider_preset_ -- --nocapture`
- `cargo test --lib build_openai_request_ -- --nocapture`
- `cargo test --test commands ai -- --nocapture`
- `cargo test --test commands config -- --nocapture`
- `cargo test --test commands credential -- --nocapture`
- `pnpm build`
- `rg "VITE_AI_|dangerouslyAllowBrowser|new OpenAI|smartProcessDiff|getTokenizer" src dist`
- `rg 'tracing::.*(authorization|body_base64|password_or_token)' src-tauri/src/core/ai src-tauri/src/app/commands/ai.rs`
- release fail-fast：
  - 缺少 `FIREWORKS_SHARED_AI_PROVIDER` 必须失败
  - `FIREWORKS_SHARED_AI_PROVIDER=openai_reasoning` 但缺 endpoint/key/seedVersion 必须失败
  - `FIREWORKS_SHARED_AI_PROVIDER=legacy` 但缺 endpoint/key/seedVersion 必须失败
- 实际联调 smoke：
  - 在用户提供的新 endpoint / key / model 参数下，至少让 commit 与 PR 生成各成功一次
  - legacy preset 至少保留一条成功构建或请求体生成验证

### Task 1: Provider Preset Runtime Contract

**Files:**
- Modify: `src-tauri/build.rs`
- Modify: `src-tauri/src/core/ai/runtime.rs`

- [ ] **Step 1: 先写失败的 provider preset 运行时测试**

在 `src-tauri/src/core/ai/runtime.rs` 的 `#[cfg(test)]` 中新增最小失败测试，覆盖：

```rust
#[test]
fn provider_preset_defaults_to_legacy_when_explicit_env_requests_it() {
    let runtime = SharedAiRuntime::from_provider_embedded(
        Some("legacy"),
        Some("sk-test"),
        Some("2026-04-20.1"),
        Some("https://legacy.example/v1"),
        Some("deepseek-v3.2"),
        None,
    );

    assert_eq!(runtime.provider_preset, SharedAiProviderPreset::Legacy);
    assert_eq!(runtime.default_model, "deepseek-v3.2");
}

#[test]
fn provider_preset_uses_openai_reasoning_fixed_model() {
    let runtime = SharedAiRuntime::from_provider_embedded(
        Some("openai_reasoning"),
        Some("sk-test"),
        Some("2026-04-20.1"),
        Some("https://oai.example/v1"),
        Some("ignored-model"),
        None,
    );

    assert_eq!(runtime.provider_preset, SharedAiProviderPreset::OpenAIReasoning);
    assert_eq!(runtime.default_model, "gpt-5.4-Sys");
}
```

- [ ] **Step 2: 运行红灯验证**

Run:

```powershell
cargo test --lib provider_preset_ -- --nocapture
```

Expected: FAIL，提示缺少 `SharedAiProviderPreset`、`from_provider_embedded(...)` 或 preset 逻辑未实现。

- [ ] **Step 3: 最小实现 runtime preset 结构**

在 `src-tauri/src/core/ai/runtime.rs` 中引入强类型 preset，并保持单套通用 env 入口：

```rust
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SharedAiProviderPreset {
    Legacy,
    OpenAIReasoning,
}

impl SharedAiProviderPreset {
    pub fn parse(raw: Option<&'static str>) -> Option<Self> {
        match raw.map(str::trim).filter(|v| !v.is_empty()) {
            Some("legacy") => Some(Self::Legacy),
            Some("openai_reasoning") => Some(Self::OpenAIReasoning),
            _ => None,
        }
    }
}

pub struct SharedAiRuntime {
    pub provider_preset: SharedAiProviderPreset,
    pub embedded_key: Option<&'static str>,
    pub seed_version: Option<&'static str>,
    pub endpoint: String,
    pub default_model: String,
    pub timeout_ms: u64,
}
```

实现要求：

1. `SharedAiRuntime::current()` 只读取这组通用 env：
   - `FIREWORKS_SHARED_AI_PROVIDER`
   - `FIREWORKS_SHARED_AI_KEY`
   - `FIREWORKS_SHARED_AI_SEED_VERSION`
   - `FIREWORKS_SHARED_AI_ENDPOINT`
   - `FIREWORKS_SHARED_AI_MODEL`
   - `FIREWORKS_SHARED_AI_TIMEOUT_MS`
2. `Legacy` 允许沿用当前模型值；`OpenAIReasoning` 固定 `gpt-5.4-Sys`
3. 非 release 构建下，缺失或非法 preset 可以让 shared AI 进入 disabled 状态，但不能偷偷回退到另一套 preset

- [ ] **Step 4: 扩展 build.rs 的 release fail-fast 合同**

在 `src-tauri/build.rs` 中新增 provider 校验，并保持“单套通用 env + 编译期选择 preset”：

```rust
let provider = std::env::var("FIREWORKS_SHARED_AI_PROVIDER").ok();
let provider = provider.as_deref().map(str::trim).filter(|v| !v.is_empty());

if is_release && provider.is_none() {
    panic!("release build requires FIREWORKS_SHARED_AI_PROVIDER");
}

match provider {
    Some("legacy") | Some("openai_reasoning") => {
        if !has_key || !has_version || !has_endpoint {
            panic!("release build requires FIREWORKS_SHARED_AI_PROVIDER plus FIREWORKS_SHARED_AI_KEY, FIREWORKS_SHARED_AI_SEED_VERSION, and FIREWORKS_SHARED_AI_ENDPOINT");
        }
    }
    Some(other) => panic!("unsupported FIREWORKS_SHARED_AI_PROVIDER: {other}"),
    None => {}
}
```

注意：不要新增 `LEGACY_*` / `OPENAI_*` 两套 secret env 读取入口。

- [ ] **Step 5: 重跑 runtime / build 合同验证**

Run:

```powershell
cargo test --lib provider_preset_ -- --nocapture
cmd /c "set FIREWORKS_SHARED_AI_PROVIDER=& set FIREWORKS_SHARED_AI_KEY=sk-test&& set FIREWORKS_SHARED_AI_SEED_VERSION=2026-04-20.1&& set FIREWORKS_SHARED_AI_ENDPOINT=https://oai.example/v1&& cargo build --release --features tauri-app"
cmd /c "set FIREWORKS_SHARED_AI_PROVIDER=invalid&& set FIREWORKS_SHARED_AI_KEY=sk-test&& set FIREWORKS_SHARED_AI_SEED_VERSION=2026-04-20.1&& set FIREWORKS_SHARED_AI_ENDPOINT=https://oai.example/v1&& cargo build --release --features tauri-app"
cmd /c "set FIREWORKS_SHARED_AI_PROVIDER=openai_reasoning&& set FIREWORKS_SHARED_AI_KEY=sk-test&& set FIREWORKS_SHARED_AI_SEED_VERSION=&& set FIREWORKS_SHARED_AI_ENDPOINT=https://oai.example/v1&& cargo build --release --features tauri-app"
cmd /c "set FIREWORKS_SHARED_AI_PROVIDER=legacy&& set FIREWORKS_SHARED_AI_KEY=sk-test&& set FIREWORKS_SHARED_AI_SEED_VERSION=2026-04-20.1&& set FIREWORKS_SHARED_AI_ENDPOINT=&& cargo build --release --features tauri-app"
```

Expected:

- `cargo test` PASS
- 四条 `cargo build --release --features tauri-app` 都 FAIL，且错误分别指向缺失/非法 preset 或 preset-specific 缺关键 env

### Task 2: Preset-Aware Request Builder

**Files:**
- Modify: `src-tauri/src/core/ai/service.rs`
- Modify: `src-tauri/src/core/ai/mod.rs`

- [ ] **Step 1: 先写失败的 service 层强类型请求测试**

在 `src-tauri/src/core/ai/service.rs` 的 `#[cfg(test)]` 中新增测试：

```rust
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

    assert_eq!(value.get("service_tier").and_then(|v| v.as_str()), Some("priority"));
    assert_eq!(value.pointer("/reasoning/effort").and_then(|v| v.as_str()), Some("xhigh"));
    assert_eq!(value.pointer("/reasoning/summary").and_then(|v| v.as_str()), Some("auto"));
    assert_eq!(value.pointer("/include/0").and_then(|v| v.as_str()), Some("reasoning.encrypted_content"));
}
```

- [ ] **Step 2: 运行红灯验证**

Run:

```powershell
cargo test --lib build_openai_request_ -- --nocapture
```

Expected: FAIL，提示 builder 还没有 preset 分支或返回体缺少新字段。

- [ ] **Step 3: 实现强类型 preset 请求 DTO**

在 `service.rs` 中把当前请求 DTO 扩成强类型可序列化结构，而不是 JSON patch。这里要把函数签名也改硬：`build_openai_request(...)` 必须先返回强类型 DTO，再由 `post_chat_completion(...)` 单独做 `serde_json::to_string(...)`，不要继续让它直接返回 JSON 字符串。

```rust
#[derive(Debug, Clone, Serialize)]
struct OpenAiReasoningConfig {
    effort: &'static str,
    summary: &'static str,
}

#[derive(Debug, Clone, Serialize)]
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

fn build_openai_request(
    runtime: &SharedAiRuntime,
    messages: Vec<OpenAiChatMessageRequest>,
) -> OpenAiChatCompletionRequest {
    match runtime.provider_preset {
        SharedAiProviderPreset::Legacy => OpenAiChatCompletionRequest {
            model: runtime.default_model.clone(),
            messages,
            temperature: 0.2,
            stream: false,
            max_tokens: SHARED_AI_MAX_COMPLETION_TOKENS,
            service_tier: None,
            reasoning: None,
            include: None,
        },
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
```

`post_chat_completion(...)` 再做：

```rust
let request = build_openai_request(runtime, messages);
let body = serde_json::to_string(&request).map_err(|_| "shared_ai_upstream_failed")?;
let input = build_shared_ai_request_input(runtime, bearer_token, body);
```

- [ ] **Step 4: 保持现有 service 其余边界不回退**

实现时确保这些旧边界不变：

1. token 仍只从 credential store 读取
2. redirect 仍关闭
3. `max_tokens = 800`、`temperature = 0.2`、`stream = false` 仍保持后端固定
4. 前端 DTO 和命令签名不变，不新增 provider-specific 前端参数

- [ ] **Step 5: 重跑 service 定向测试**

Run:

```powershell
cargo test --lib build_openai_request_ -- --nocapture
cargo test --lib map_ai_ -- --nocapture
cargo test --lib ensure_shared_ai_seeded_ -- --nocapture
```

Expected: PASS

### Task 3: Commands, Smoke Test, and Final Verification

**Files:**
- Modify: `src-tauri/tests/commands/ai.rs`

- [ ] **Step 1: 先补命令层和 smoke 入口的失败测试/占位验证**

在 `src-tauri/tests/commands/ai.rs` 中至少新增：

```rust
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

    assert_eq!(runtime.provider_preset, SharedAiProviderPreset::OpenAIReasoning);
}
```

再补一个 env-gated smoke 入口：

```rust
#[tokio::test]
async fn smoke_openai_reasoning_generates_commit_and_pr() {
    if std::env::var("ENABLE_REAL_SHARED_AI_SMOKE").ok().as_deref() != Some("1") {
        eprintln!("skipped: ENABLE_REAL_SHARED_AI_SMOKE != 1");
        return;
    }

    // 通过命令层真实调用 generate_commit_message / generate_pr_description，
    // 并使用 EffectiveCredentialStoreKind::Memory + mock app state 走完整状态/命令路径。
}
```

- [ ] **Step 2: 运行红灯验证**

Run:

```powershell
cargo test --test commands ai -- --nocapture
```

Expected: FAIL 或至少出现新增测试未实现/未接线的明确失败点。

- [ ] **Step 3: 实现 smoke 测试最小路径**

要求：

1. 不把真实 endpoint/key 写进仓库代码。
2. smoke test 只从调用环境读取：
   - `FIREWORKS_SHARED_AI_PROVIDER=openai_reasoning`
   - `FIREWORKS_SHARED_AI_KEY`
   - `FIREWORKS_SHARED_AI_SEED_VERSION`
   - `FIREWORKS_SHARED_AI_ENDPOINT`
3. 因为 `option_env!` 是编译期读取，运行 smoke 命令前必须确保这些 env 在 `cargo test` 进程启动时就存在；必要时先 `cargo clean -p fireworks-collaboration` 再带 env 执行。
4. smoke 内容必须走命令层真实路径，而不是只调 builder/helper；至少要调用：
   - `generate_commit_message(...)`
   - `generate_pr_description(...)`
5. 命令层 smoke 里必须先初始化一个真实可用的 store，不能继续复用 `Arc::new(Mutex::new(None))`。建议沿用当前测试支架模式，直接创建内存 store：

```rust
let config = CredentialConfig::new().with_storage(StorageType::Memory);
let store = CredentialStoreFactory::create(&config).expect("memory store");
let app = create_mock_app(
    EffectiveCredentialStoreKind::Memory,
    Arc::new(Mutex::new(Some(store))),
);
```

否则命令路径会在 `ensure_shared_ai_seeded(...)` 前直接落到 `unavailable_sync_failed`。
6. 测试内容只做最小成功断言，例如：
   - commit 返回非空 `type/subject`
   - PR 返回非空 `title/body`

- [ ] **Step 4: 跑最终验证**

Run:

```powershell
cargo test --test commands ai -- --nocapture
cargo test --test commands config -- --nocapture
cargo test --test commands credential -- --nocapture
pnpm build
rg "VITE_AI_|dangerouslyAllowBrowser|new OpenAI|smartProcessDiff|getTokenizer" src dist
rg 'tracing::.*(authorization|body_base64|password_or_token)' src-tauri/src/core/ai src-tauri/src/app/commands/ai.rs
cmd /c "set FIREWORKS_SHARED_AI_PROVIDER=& set FIREWORKS_SHARED_AI_KEY=sk-test&& set FIREWORKS_SHARED_AI_SEED_VERSION=2026-04-20.1&& set FIREWORKS_SHARED_AI_ENDPOINT=https://oai.example/v1&& cargo build --release --features tauri-app"
cmd /c "set FIREWORKS_SHARED_AI_PROVIDER=invalid&& set FIREWORKS_SHARED_AI_KEY=sk-test&& set FIREWORKS_SHARED_AI_SEED_VERSION=2026-04-20.1&& set FIREWORKS_SHARED_AI_ENDPOINT=https://oai.example/v1&& cargo build --release --features tauri-app"
```

做真实联调时，必须在 `src-tauri` 目录下以编译期 env 方式执行（使用你手头真实值，不要写进仓库）：

```powershell
cmd /c "set ENABLE_REAL_SHARED_AI_SMOKE=1&& set FIREWORKS_SHARED_AI_PROVIDER=openai_reasoning&& set FIREWORKS_SHARED_AI_KEY=<real-key>&& set FIREWORKS_SHARED_AI_SEED_VERSION=<real-seed>&& set FIREWORKS_SHARED_AI_ENDPOINT=<real-endpoint>&& cargo clean -p fireworks-collaboration && cargo test smoke_openai_reasoning_generates_commit_and_pr --test commands -- --nocapture"
```

Expected:

- Rust command tests PASS
- `pnpm build` PASS
- 两条 release fail-fast 命令都 FAIL
- 旧路径与敏感日志扫描 0 命中
- 如果提供真实 env，命令层 smoke test PASS；如果未提供，则测试输出明确 skip 原因，而不是长期 `#[ignore]` 不跑

## Plan Self-Review Checklist

- spec 覆盖：已覆盖 provider preset 枚举、单套通用 env、release fail-fast、强类型 preset 请求体、legacy 回退路径和真实 smoke 验证。
- 占位符扫描：无 `TODO` / `TBD`。
- 类型一致性：runtime 使用 `SharedAiProviderPreset`，service 使用强类型 `OpenAiChatCompletionRequest` 分支，前端协议保持不变。

## Execution Mode

用户已预先选择：后续继续使用 `superpowers:subagent-driven-development`，并在新的项目内 worktree 中执行。此计划通过 review loop 后，直接进入子代理开发，不再回到执行方式选择。 
