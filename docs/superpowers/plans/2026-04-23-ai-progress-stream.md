# AI 渐进状态输出恢复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不回退 Rust 共享 AI 安全边界的前提下，恢复旧链路中的全部 AI 渐进状态输出，包括阶段文案与 `思考中/输出中` token 计数。

**Architecture:** 保留现有 `generate_commit_message` / `generate_pr_description` 的最终返回值与前端业务输入契约，在命令执行过程中新增后端事件流 `ai://progress`。后端通过同一次上游流式请求同时产生旧状态文本与最终结果；前端通过 `requestId` 订阅并恢复旧 store 去抖逻辑，防止 commit/PR 或前后两次请求串台。

**Tech Stack:** Tauri v2 command/event API、Rust async service、Vue 3 + Pinia、Vitest、Rust command tests

---

**Preconditions:**
- 当前设计文档：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\docs\superpowers\specs\2026-04-23-ai-progress-stream-design.md`
- 既有主设计文档：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\docs\superpowers\specs\2026-04-19-shared-ai-channel-design.md`
- 若进入实现，建议继续使用项目内 worktree。
- 所有 `cargo` 命令均在 `src-tauri` 目录执行。
- 所有 `pnpm` 命令均在仓库根目录执行。
- 不自动创建 commit。

**File Structure:**
- Create: `src-tauri/src/core/ai/progress.rs`
- Modify: `src-tauri/src/core/ai/mod.rs`
- Modify: `src-tauri/src/core/ai/service.rs`
- Modify: `src-tauri/src/app/commands/ai.rs`
- Modify: `src-tauri/src/core/http/client.rs`
- Modify: `src-tauri/src/core/http/types.rs`
- Modify: `src-tauri/tests/commands/ai.rs`
- Modify: `src/api/ai.ts`
- Modify: `src/api/__tests__/ai.api.test.ts`
- Modify: `src/stores/git.ts`
- Modify: `src/stores/__tests__/git.ai.test.ts`
- Modify: `src/views/document/components/panel/GitChangesSidebar.vue`
- Modify: `src/components/common/MdEditor.vue`

**Verification Strategy:**
- `cargo test --test commands ai -- --nocapture`
- `cargo test --lib stream_ -- --nocapture`
- `cargo test --lib progress_ -- --nocapture`
- `pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts`
- `pnpm build`
- `rg "VITE_AI_|dangerouslyAllowBrowser|new OpenAI|smartProcessDiff|getTokenizer" src dist`（零匹配视为成功，若有匹配则视为失败）

### Task 1: 后端进度事件合同与可测试 notifier seam

**Files:**
- Create: `src-tauri/src/core/ai/progress.rs`
- Modify: `src-tauri/src/core/ai/mod.rs`
- Modify: `src-tauri/src/app/commands/ai.rs`
- Modify: `src/api/ai.ts`
- Test: `src-tauri/tests/commands/ai.rs`

- [ ] **Step 1: 先写失败的命令层进度测试**

在 `src-tauri/tests/commands/ai.rs` 增加至少两条失败测试：

```rust
#[test]
fn progress_event_payload_contains_only_request_id_kind_and_status() {
    let event = SharedAiProgressEvent {
        request_id: "req-1".into(),
        kind: SharedAiProgressKind::CommitMessage,
        status: "解析 Diff 结构...".into(),
    };

    let value = serde_json::to_value(&event).unwrap();
    assert_eq!(value["requestId"], "req-1");
    assert_eq!(value["kind"], "commit_message");
    assert_eq!(value["status"], "解析 Diff 结构...");
    assert!(value.get("prompt").is_none());
    assert!(value.get("content").is_none());
}

#[test]
fn allowed_progress_statuses_reject_new_labels() {
    assert!(is_allowed_shared_ai_status("解析 Diff 结构..."));
    assert!(is_allowed_shared_ai_status("输出中: 42 tokens"));
    assert!(!is_allowed_shared_ai_status("连接上游..."));
}
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
cargo test --test commands ai -- --nocapture
```

Expected: FAIL，提示 `SharedAiProgressEvent` / `SharedAiProgressKind` / `is_allowed_shared_ai_status` 等还不存在。

- [ ] **Step 3: 写最小实现，建立后端事件合同**

新增 `src-tauri/src/core/ai/progress.rs`，定义：

```rust
use serde::Serialize;
use tauri::AppHandle;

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

pub const SHARED_AI_PROGRESS_EVENT: &str = "ai://progress";

pub fn is_allowed_shared_ai_status(status: &str) -> bool {
    matches!(
        status,
        "解析 Diff 结构..."
            | "计算 Token 数量..."
            | "生成提交信息..."
            | "准备提交记录..."
            | "生成中..."
    ) || status.starts_with("思考中: ")
        || status.starts_with("输出中: ")
}

pub trait SharedAiProgressSink: Send {
    fn emit(&mut self, status: &str);
}

pub struct TauriSharedAiProgressSink {
    pub app: AppHandle,
    pub request_id: String,
    pub kind: SharedAiProgressKind,
}
```

要求：
- 事件 payload 只能有 `requestId` / `kind` / `status`
- 不允许把 prompt、正文、provider-specific 参数带到前端
- 命令层能构造真实 `AppHandle` sink；测试里也能构造 capturing sink，不依赖 `tauri-app` emitter 真发事件
- 同时把 `requestId` 明确加到：
  - `GenerateCommitMessageInput`
  - `GeneratePrDescriptionInput`
  - `src/api/ai.ts` 的 `generateAiCommitMessage(...)`
  - `src/api/ai.ts` 的 `generateAiPrDescription(...)`
- 命令层必须拆出可测试的内部实现，例如：

```rust
async fn generate_commit_message_impl(
    input: GenerateCommitMessageInput,
    cfg: SharedConfig,
    effective_store_kind: SharedEffectiveCredentialStoreKind,
    factory: SharedCredentialFactory,
    sink: &mut dyn SharedAiProgressSink,
) -> Result<StructuredCommitMessageResponse, String>
```

以及 PR 对应实现；公共 Tauri 命令只负责把 `AppHandle` 包装成 `TauriSharedAiProgressSink` 后调用这些内部函数。

- [ ] **Step 4: Run test to verify it passes**

Run:

```powershell
cargo test --test commands ai -- --nocapture
```

Expected: PASS，至少新增的 progress contract tests 通过。

### Task 2: 同一次上游流式请求恢复旧状态文本

**Files:**
- Modify: `src-tauri/src/core/ai/service.rs`
- Modify: `src-tauri/src/core/http/client.rs`
- Modify: `src-tauri/src/core/http/types.rs`
- Test: `src-tauri/tests/commands/ai.rs`

- [ ] **Step 1: 先写 service 层失败测试**

在 `src-tauri/src/core/ai/service.rs` 的 `#[cfg(test)]` 中补至少两条失败测试：

```rust
#[tokio::test]
async fn stream_commit_generation_emits_legacy_status_sequence() {
    // 伪造流式块：先 reasoning，再 content，再完成
    // 断言 sink 收到：解析 Diff 结构... / 计算 Token 数量... / 生成提交信息... / 思考中: N tokens / 输出中: N tokens
}

#[tokio::test]
async fn stream_pr_generation_emits_legacy_status_sequence() {
    // 断言 sink 收到：准备提交记录... / 生成中... / 思考中: N tokens / 输出中: N tokens
}

#[tokio::test]
async fn streaming_generation_uses_single_upstream_request() {
    // 断言一次命令只触发一次上游请求
}
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
cargo test --lib stream_ -- --nocapture
```

Expected: FAIL，提示当前 service 仍是 `stream = false` 的整包返回路径，没有旧状态序列。

- [ ] **Step 3: 写最小实现，把 commit / PR 改成单次流式上游请求**

在 `src-tauri/src/core/ai/service.rs` 中实现：

```rust
pub async fn generate_commit_message_with_runtime(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: &GenerateCommitMessageInput,
    sink: &mut dyn SharedAiProgressSink,
) -> Result<StructuredCommitMessageResponse, String>

pub async fn generate_pr_description_with_runtime(
    runtime: &SharedAiRuntime,
    app_cfg: &AppConfig,
    factory: &SharedCredentialFactory,
    input: &GeneratePrDescriptionInput,
    sink: &mut dyn SharedAiProgressSink,
) -> Result<PrDescriptionResponse, String>
```

要求：
- 同一次上游流式请求里同时产出旧状态文本与最终结果
- 不允许双请求
- provider preset、共享凭证、`max_tokens`、`temperature`、`usage` 合同保持现状
- 只恢复旧文本，不增加新文案
- 必须把当前整包 `HttpClient::send()` 路径扩成可流式消费的 transport seam；不要在 `service.rs` 内部通过第二次请求或本地伪造 token 状态绕过去
- 若沿用现有 `HttpClient`，则必须把 `src-tauri/src/core/http/client.rs` / `src-tauri/src/core/http/types.rs` 一并改到足以支撑 AI 命令的单次流式读取

- [ ] **Step 4: 增加命令层 requestId/事件接线测试**

在 `src-tauri/tests/commands/ai.rs` 增加：

```rust
#[tokio::test]
async fn command_progress_is_scoped_to_request_id() {
    // 两个并发 requestId 互不污染
}

#[tokio::test]
async fn command_progress_uses_only_legacy_visible_statuses() {
    // 不允许出现“收集 Diff...”“生成 PR 描述...”等新文本
}

#[tokio::test]
async fn command_progress_emits_via_test_sink_not_tauri_noop_emitter() {
    // 通过 capturing sink 验证命令层真实发出的状态文本
}
```

- [ ] **Step 5: Run test to verify it passes**

Run:

```powershell
cargo test --lib stream_ -- --nocapture
cargo test --test commands ai -- --nocapture
```

Expected: PASS，旧状态文本与 requestId 隔离行为被锁住。

### Task 3: 前端 request-level 订阅与旧去抖恢复

**Files:**
- Modify: `src/api/ai.ts`
- Modify: `src/api/__tests__/ai.api.test.ts`
- Modify: `src/stores/git.ts`
- Modify: `src/stores/__tests__/git.ai.test.ts`

- [ ] **Step 1: 先写前端失败测试**

在 `src/stores/__tests__/git.ai.test.ts` 增加至少 4 条失败测试：

```ts
it("commit 链路会接收旧状态文本并应用去抖", async () => {
  // 断言 store.aiGeneratingStatus 按旧逻辑更新
})

it("pr 链路会接收 token 直通状态", async () => {
  // 断言 “思考中: N tokens” / “输出中: N tokens” 实时进入 aiPrGeneratingStatus
})

it("同链路新请求会让旧 requestId 失效", async () => {
  // 旧请求 finally 不得清掉新请求状态
})

it("不会再显示收集 Diff 或生成 PR 描述这类新文本", async () => {
  // 可见状态全集被旧文案封死
})
```

在 `src/api/__tests__/ai.api.test.ts` 增加：

```ts
it("listenSharedAiProgress 只转发匹配 requestId 的事件并返回独立 unlisten", async () => {
  // 不得复用全局共享监听池
})
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts
```

Expected: FAIL，提示当前没有 request-level AI 事件监听，也没有旧去抖恢复。

- [ ] **Step 3: 写最小实现，恢复前端订阅与旧去抖逻辑**

在 `src/api/ai.ts` 增加：

```ts
export type SharedAiProgressEvent = {
  requestId: string;
  kind: "commit_message" | "pr_description";
  status: string;
};

export async function listenSharedAiProgress(
  requestId: string,
  kind: SharedAiProgressEvent["kind"],
  onStatus: (status: string) => void,
): Promise<() => void>
```

在 `src/stores/git.ts`：
- commit / PR 发请求前生成 `requestId`
- 分别维护 `activeAiRequestId` / `activeAiPrRequestId`
- 普通阶段文案首条立即显示 + 300ms trailing debounce
- commit 本地起始文案只能是 `解析 Diff 结构...`
- PR 本地起始文案只能是 `准备提交记录...`
- `思考中:` / `输出中:` / `tokens` 相关状态直通
- 只允许匹配当前 `activeRequestId` 的事件、错误路径和 `finally` 写/清状态
- 启动新同类请求时，先按顺序处理：`clearTimeout(old)` -> `unlisten(old)` -> 更新 `activeRequestId`
- 完成时 `clearTimeout` + `unlisten`
- 移除当前本地 `收集 Diff...` / `生成 PR 描述...` 之类新文本

在 `src/views/document/components/panel/GitChangesSidebar.vue` 与 `src/components/common/MdEditor.vue`：
- 去掉会把空状态兜底成新文本的 fallback（例如 `|| "生成中..."`）
- 允许在状态为空时显示空文案，直到收到第一条旧状态文本
- 不得新增新的用户可见状态文本

- [ ] **Step 4: Run test to verify it passes**

Run:

```powershell
pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts
```

Expected: PASS，commit/PR 渐进状态、requestId 清理与旧去抖行为恢复。

### Task 4: 最终收口验证

**Files:**
- Verify only

- [ ] **Step 1: 运行最终验证**

Run:

```powershell
cargo test --test commands ai -- --nocapture
cargo test --lib stream_ -- --nocapture
cargo test --lib progress_ -- --nocapture
pnpm vitest run src/api/__tests__/ai.api.test.ts src/stores/__tests__/git.ai.test.ts
pnpm build
rg "VITE_AI_|dangerouslyAllowBrowser|new OpenAI|smartProcessDiff|getTokenizer" src dist
if ($LASTEXITCODE -eq 0) { throw "unexpected legacy AI matches" }
if ($LASTEXITCODE -gt 1) { exit $LASTEXITCODE }
if (Test-Path "src/utils/ai.ts") { throw "src/utils/ai.ts must not be recreated" }
rg "@/utils/ai" src
if ($LASTEXITCODE -eq 0) { throw "unexpected legacy ai helper import" }
if ($LASTEXITCODE -gt 1) { exit $LASTEXITCODE }
```

Expected:
- Rust 命令层事件测试通过
- Rust service 层流式/单请求测试通过
- 前端 requestId/去抖测试通过
- `pnpm build` 通过
- 旧浏览器 AI 路径扫描无业务代码命中
- `src/utils/ai.ts` 不存在，且业务代码不再导入 `@/utils/ai`

## Plan Self-Review Checklist

- spec 覆盖：
  - 后端单次流式请求、事件最小 payload、`requestId` 所有权、旧状态全集、旧去抖恢复、前端无正文暴露、无双请求、回归验证，均已映射到任务 1-4。
- 占位符扫描：
  - 本计划没有 `TODO` / `TBD` / “稍后补充”。
- 类型一致性：
  - 前端统一围绕 `requestId`、`SharedAiProgressEvent`、`aiGeneratingStatus` / `aiPrGeneratingStatus`。
  - 后端统一围绕 `SharedAiProgressEvent`、`SharedAiProgressKind`、`SharedAiProgressSink` 与现有最终返回 DTO。

## Execution Mode

用户之前已确认：后续实现固定继续使用 `superpowers:subagent-driven-development`。
