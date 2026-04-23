# 恢复 AI 渐进状态输出设计

## 背景

当前共享 AI 链路已经完全迁移到 Tauri/Rust 后端，前端不再直接持有浏览器侧 `OpenAI` 客户端，也不再走旧的 `src/utils/ai.ts`。

这次迁移保住了共享凭证与 provider preset 的安全边界，但也带来了一个体验回退：

- 旧链路里，提交信息与 PR 描述生成过程中可以逐步显示中间状态；
- 用户可见状态包括旧链路已有的：
  - `解析 Diff 结构...`
  - `计算 Token 数量...`
  - `生成提交信息...`
  - `准备提交记录...`
  - `生成中...`
  - `思考中: N tokens`
  - `输出中: N tokens`
- 当前 Tauri 命令只返回最终结果，没有中间进度通道，因此前端只剩手写的少量固定状态，旧体验丢失。

本设计的目标，是在不回退安全边界的前提下，恢复旧链路中的全部渐进状态输出体验。

## 目标

1. 恢复旧链路已有的全部状态文案与 token 计数渐进反馈。
2. 继续保持模型请求只在 Rust 后端执行，不恢复浏览器侧 `OpenAI` 客户端。
3. 不新增任何新的用户可见状态文案。
4. 不改变当前最终返回值、usage 记账、共享凭证、provider preset 与打包合同。

## 非目标

1. 不恢复旧的 `src/utils/ai.ts` 或浏览器侧流式模型调用。
2. 不把中间正文、reasoning 内容、原始流式块暴露给前端。
3. 不引入运行时 provider 切换。
4. 不重写现有 `generate_commit_message` / `generate_pr_description` 的最终结果协议。

## 方案选择

本次采用：**后端事件流恢复**。

不采用的方案：

1. 轮询后端状态表
- 会引入额外状态存储、轮询延迟和清理复杂度。

2. 只恢复阶段文案，不恢复 token 渐进更新
- 不符合“恢复旧链路中的全部状态，不增加任何新状态”的要求。

## 整体架构

保留当前的窄命令与最终返回值，在其外侧增加一条只承载进度文案的事件流：

1. 前端为每次 AI 请求生成一个 `requestId`。
2. 前端在调用命令前，通过 Tauri 事件 API 订阅统一的 AI 进度事件。
3. Rust 后端在执行过程中按旧链路的固定节点发出状态事件。
4. 前端只处理 `payload.requestId === 当前请求` 的事件，并继续把状态写回：
- `gitStore.aiGeneratingStatus`
- `gitStore.aiPrGeneratingStatus`
5. 请求成功、失败或取消监听后，前端清理本次订阅，避免串台。

这次恢复必须建立在**同一次上游请求**之上：

- 不允许为了“拿进度”补发第二次模型请求；
- 不允许沿用当前非流式最终请求，再额外伪造 token 进度；
- commit / PR 两条命令都必须改为后端单次流式上游请求，在同一次请求里同时产出：
  - 旧状态文案
  - 最终正文
  - 最终 usage
- provider preset、共享凭证、usage 记账合同继续沿用当前实现，只是这两个命令的后端请求模式从当前固定 `stream = false` 改成“命令链路内部流式、最终返回结构保持不变”。

核心边界：

- 模型请求仍只在 Rust 后端执行；
- 前端看到的只有旧状态文案；
- 事件流不承载 prompt、provider-specific 字段、原始响应块或正文内容；
- 旧浏览器 AI 实现不回归。

## 事件合同

统一事件名建议为：`ai://progress`。

事件 payload 只包含最小必要字段：

```ts
type SharedAiProgressEvent = {
  requestId: string;
  kind: "commit_message" | "pr_description";
  status: string;
};
```

### 允许发送的状态文本

只允许使用旧链路已有文本：

#### commit

- `解析 Diff 结构...`
- `计算 Token 数量...`
- `生成提交信息...`
- `思考中: N tokens`
- `输出中: N tokens`

#### PR

- `准备提交记录...`
- `生成中...`
- `思考中: N tokens`
- `输出中: N tokens`

不得新增新的用户可见状态类型。

同时，前端整个生命周期里的可见状态文本全集也必须被这组旧文案封死：

- 本地预备状态
- 事件流状态
- 结束前的临时状态

都不得显示这组旧文案之外的新文本。

这意味着当前 `src/stores/git.ts` 里的本地占位文本，例如：

- `收集 Diff...`
- `生成 PR 描述...`

在实现中必须被移除或改成由后端立即发出的旧文案替代，不能继续保留。

## 后端职责

### `src-tauri/src/core/ai/service.rs`

1. 给 commit / PR 两条生成链路增加进度回调能力，例如：
- `FnMut(&str)` 或等价 callback
2. commit / PR 两条生成链路必须改成**单次流式上游请求**：
- 后端解析流式块并在同一次请求中发出旧状态文案；
- 后端在流式结束后再组装当前最终返回值；
- 不允许双请求；
- 不允许为了恢复进度而破坏 provider preset 既有请求合同。
3. 在旧链路对应节点发出相同文案：
- commit：解析 diff、计算 token、开始生成、流式 token 更新
- PR：准备提交记录、开始生成、流式 token 更新
4. 流式 token 计数继续在后端生成并发回状态文本，不把正文内容发给前端。
5. 最终结果返回路径保持不变。

### `src-tauri/src/app/commands/ai.rs`

1. `GenerateCommitMessageInput`、`GeneratePrDescriptionInput` 增加 `requestId`。
2. 命令签名必须显式接入可发事件的 `AppHandle`（或等价 emitter 依赖），不能只停留在当前“纯返回值命令”形态。
3. 命令在进入 service 层前构造事件发射器，只负责把 service callback 翻译成 `ai://progress` 事件。
4. 若现有测试模式下的 emitter 是 no-op，则实现必须额外提供可注入 notifier seam，保证 Rust tests 能验证命令层发出的旧状态文本，而不是把这部分留给人工联调。
5. 命令最终仍返回现在的最终结果对象，不把事件流混进返回值。

## 前端职责

### `src/api/ai.ts`

1. 在窄命令 API 中补上 `requestId` 入参。
2. 新增轻量事件订阅 helper，例如：
- `listenSharedAiProgress(requestId, kind, onStatus)`
3. 该 helper 必须是**每次调用返回独立 `unlisten`** 的 request-level 监听器，不能沿用任务系统那种模块级共享监听池。
4. helper 只负责订阅 / 过滤 / 释放监听器，不包含业务状态逻辑。

### `src/stores/git.ts`

1. 在发起 commit / PR AI 请求前：
- 生成 `requestId`
- 注册本次监听器
 - 记录该链路当前的 `activeRequestId`
2. 继续沿用旧链路的去抖行为：
- 普通阶段文案做 trailing debounce
- `思考中:` / `输出中:` / `tokens` 相关状态实时直通
3. 旧去抖行为要写死为：
- 普通阶段文案首条立即显示；
- 300ms 窗口结束后只应用 latest pending 状态；
- 请求结束时必须 `clearTimeout`，避免旧 timer 在结束后回写状态。
4. 只有 `requestId === activeRequestId` 的事件、错误路径和 `finally` 才允许写入或清空该链路状态；旧请求不得清掉新请求状态。
5. 在成功、失败、异常时统一取消监听，并清空状态字段。
6. 最终结果、usage 记账与错误处理语义保持现状。

## 并发与串台保护

1. 每次请求必须有唯一 `requestId`。
2. 前端只处理当前请求的事件；旧请求事件必须被忽略。
3. commit 与 PR 两条链路各自维护自己的监听器和状态字段，互不污染。
4. 同一链路再次发起新请求时，旧 `requestId` 必须立刻失效；旧监听器和旧 debounce timer 都必须被作废。
5. 请求结束后必须释放监听器，避免后续重复订阅。

## 兼容性要求

1. 不恢复 `src/utils/ai.ts`。
2. 不恢复浏览器侧 `OpenAI` 客户端。
3. 不改 `SharedAiRuntime`、provider preset、共享凭证、release 打包合同。
4. 不改变当前：
- `generate_commit_message`
- `generate_pr_description`
的最终返回结构。

## 验证策略

至少覆盖以下内容：

### Rust

1. 命令执行时会发出旧链路已有的状态文本。
2. `requestId` 串台保护：两个并发请求互不污染。
3. 流式 token 状态仍能生成旧格式：
- `思考中: N tokens`
- `输出中: N tokens`
4. 验证方式必须覆盖命令层真实发事件，而不是只测纯 helper；若现有 emitter 在测试模式下不可观测，则需通过可注入 notifier seam 验证事件文本。

### Frontend

1. commit / PR 两条链路都能收到并显示旧状态。
2. 旧的去抖策略恢复。
3. `思考中/输出中` 状态实时直通恢复。
4. 请求结束后监听器被正确释放。
5. 同链路连续两次请求时，旧请求不能清掉新请求状态。
6. 可见状态文本全集只能来自旧链路那组文案，不允许保留新的本地占位状态。

### 回归

1. 最终结果返回值不变。
2. usage 记账不变。
3. `sharedAiAvailable/sharedAiReason` 禁用态不被破坏。
4. 旧浏览器 AI 路径不回归。
5. provider preset 与共享凭证、打包合同不回退；进度恢复不得引入双请求或 usage 翻倍路径。

## 结论

这次恢复的是**旧链路已有的进度体验**，不是旧浏览器 AI 实现本身。

因此，用户会重新看到原来的渐进状态与 token 计数，但模型请求、安全边界、共享凭证与 provider preset 仍全部留在 Rust 后端。这样可以在不回退安全模型的前提下，恢复原有交互体验。 
