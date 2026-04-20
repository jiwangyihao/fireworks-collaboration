---
name: shared-ai-channel-design
description: 将现有前端直连大模型的方案改为仅共享通道的 Tauri 后端代发方案，去除前端明文 API Key 与浏览器侧模型调用，同时明确共享密钥的打包注入边界与风险。
---

# 仅共享通道的大模型接入安全化设计

## 背景

当前项目的 AI 能力主要服务于 Git 协作场景，例如生成提交信息和 PR 描述。现有实现位于 `src/utils/ai.ts`，直接在前端读取 `import.meta.env.VITE_AI_ENDPOINT` 与 `import.meta.env.VITE_AI_API_KEY`，并通过 `dangerouslyAllowBrowser: true` 在浏览器侧发起模型请求。

这条链路在当前仓库里已经形成明确的前端打包暴露面：

1. 根目录 `.env` 持有 `VITE_AI_API_KEY`。
2. `src/utils/ai.ts` 直接读取 `import.meta.env.VITE_AI_API_KEY`。
3. `src-tauri/tauri.conf.json` 的 `beforeBuildCommand` 是 `pnpm build`，即先执行 Vite 前端构建。
4. Vite 会把 `VITE_*` 变量静态注入前端产物 `dist/`。
5. `tauri.conf.json` 中 `frontendDist` 指向 `../dist`，因此 Tauri 打包时会把包含该值的前端产物一起放入安装包。

也就是说，当前方案不是“前端运行时可能接触到共享 Key”，而是共享 Key 已经沿着 `.env -> import.meta.env.VITE_* -> dist/*.js -> 安装包` 这条链路被前端打包系统显式烘焙进产物。

与此同时，项目后端已经具备较成熟的安全基础：

1. Tauri 命令体系完整，适合接管 AI 请求。
2. 已有凭证存储链路：system keychain -> encrypted file -> memory。
3. 已有日志脱敏、审计与凭证管理能力。
4. 现有 token 用量统计与 Git AI UI 流程已经成型，可在不重做交互的前提下切换底层实现。

## 目标

1. 保持“仅共享通道”模式，终端用户无需输入自己的 API Key。
2. 去掉前端明文 Key、浏览器侧模型请求和 `dangerouslyAllowBrowser: true`。
3. 在尽量不改现有中转站的前提下，把共享通道统一收口到 Tauri 后端。
4. 复用项目已有的凭证存储、审计和配置能力。
5. 保留现有 Git AI 功能入口与 token 用量展示能力。

## 非目标

1. 不支持“共享通道 + 用户自带 Key”的双模式。
2. 不建设独立用户系统、计费系统或完整服务端鉴权体系。
3. 不承诺共享 Key 在终端用户机器上绝对不可提取。
4. 不把应用扩展成通用 OpenAI 代理客户端。
5. 不要求对现有中转站做协议级改造。

## 约束与设计前提

1. 用户明确接受：如果坚持纯客户端、零输入、仅共享通道，那么共享 Key 终归需要以某种形式到达用户机器。
2. 因为共享通道背后是用户自己的中转站，并非真实上游付费额度，所以本次更关注“提高泄漏门槛”而不是“绝对不可见”。
3. 因为用户希望尽量不改中转站，所以本次设计不依赖中转站新增会话令牌、用户鉴权或设备绑定能力。

## 方案比较

### 方案 A：Tauri 后端代发 + 本地内置共享凭证种子

1. 前端不再直接读取 API Key。
2. 共享通道配置和共享凭证只在 Tauri 后端可见。
3. 发布时由构建环境把共享凭证注入 Rust 侧，应用在启动阶段执行共享 seed 同步并写入现有凭证系统。

优点：

1. 基本不改现有中转站。
2. 能彻底移除前端明文 Key 和浏览器直连模型。
3. 与现有 Tauri 命令体系、配置体系、凭证体系最契合。
4. 在给定约束下，投入最小、收益最高。

缺点：

1. 共享 Key 仍然会进入安装包，只是不再进入前端 JS，而是进入 Rust 侧。
2. 有经验的本机攻击者仍可通过逆向、调试或内存分析提取共享 Key。

### 方案 B：Tauri 后端代发 + 远程拉取共享凭证

1. 共享 Key 不进入安装包。
2. 应用启动时从用户控制的远程配置点拉取共享凭证或短期配置，再导入本地凭证体系。

优点：

1. 可以随时轮换共享 Key，无需重新发版。
2. 不必把共享 Key 烘焙进安装包。

缺点：

1. 已经不再是纯客户端方案。
2. 需要额外远程分发点与失败处理逻辑。
3. 与“尽量不改现有中转站、不要额外服务”的偏好不完全一致。

### 方案 C：中转站签发短时令牌

1. 客户端只拿短时会话令牌，不直接持有长期共享 Key。
2. 中转站负责签发、撤销、限流与审计。

优点：

1. 保密性最高。
2. 可做更细粒度撤销、限流和滥用控制。

缺点：

1. 必须改现有中转站协议或增加配套接口。
2. 实现复杂度明显高于当前需求。

## 推荐方案

推荐采用方案 A。

原因是它最符合本次真实边界：

1. 仅共享通道。
2. 用户零输入。
3. 尽量不改现有中转站。
4. 目标是显著提高泄漏门槛，而不是追求理论上的绝对保密。

本方案的核心不是“让共享 Key 不进入用户机器”，而是“让共享 Key 不再通过前端打包链路和前端网络调用直接暴露”。

## 总体架构

目标架构为“前端发业务请求，Tauri 后端统一代发模型请求”。

### 前端职责

1. 保留 Git AI 功能入口，例如生成提交信息和 PR 描述。
2. 只传结构化业务输入，例如 diff、提交上下文、PR 上下文。
3. 不再创建 `OpenAI` 浏览器客户端。
4. 不再读取 `VITE_AI_API_KEY`、`VITE_AI_ENDPOINT` 等前端共享通道配置。

### 后端职责

1. 新增独立 `ai` 命令模块，注册到现有 Tauri 命令体系。
2. 负责读取共享通道配置和共享凭证。
3. 负责把结构化业务输入转换为真正的模型请求。
4. 负责向现有 OpenAI 兼容中转站发起 HTTP 请求。
5. 负责日志脱敏、错误映射和 usage 回传。

### 凭证与配置职责

1. 共享通道的 runtime 配置不进入当前前端可读写的 `AppConfig` / `get_config` / `set_config` / team template 体系。
2. 共享通道的 endpoint、默认 model、超时、seed 版本等信息由后端私有状态持有，只允许 Rust 侧读取。
3. 前端只通过独立状态命令看到 `available` 与 `reason` 这类脱敏状态，不读取 endpoint、model、内部凭证映射或 seed 信息。
4. 共享凭证进入现有凭证存储后端，但读写路径必须是 AI 模块内部私有逻辑，而不是复用公开的前端凭证命令。

## 共享 Key 的注入路径

这一节明确回答“共享 Key 如何进入安装包”。

### 当前实现的进入路径

当前仓库里，Key 通过前端链路进入安装包：

1. `.env` 定义 `VITE_AI_API_KEY`。
2. 前端代码用 `import.meta.env.VITE_AI_API_KEY` 读取。
3. `pnpm build` 执行 Vite 构建。
4. Vite 将该值静态替换进 `dist/*.js`。
5. Tauri 将 `dist/` 一并打包到安装包。

### 推荐实现的进入路径

推荐实现里，Key 仍然会进入安装包，但只通过 Rust 侧进入，不再通过前端 JS 进入：

1. 不再使用 `.env` 中的 `VITE_AI_API_KEY`。
2. 发布版在用户自己的构建机或 CI 中设置仅供 Rust 打包阶段读取的环境变量，例如 `FIREWORKS_SHARED_AI_KEY` 与 `FIREWORKS_SHARED_AI_SEED_VERSION`。
3. release 构建的唯一允许路径是：Rust 构建阶段把这两个值编入发布版二进制；禁止改成前端 `.env`、外置 JSON、前端可见资源文件或运行时从公开配置读取共享 Key。
4. 面向分发的 release 构建如果缺少这些环境变量，必须 fail fast；不能悄悄产出一个仍试图读取前端 `VITE_AI_*` 的安装包。
5. 本地开发或非正式构建如果没有提供这些环境变量，则共享通道能力直接禁用，而不是回退到前端 `.env` 注入方案。
6. 应用启动后，Tauri 后端读取这个“内置种子”并执行内部 seed 同步逻辑，再决定是否把共享凭证导入现有凭证存储。

### 边界说明

1. 如果坚持纯客户端，这个方案无法做到“共享 Key 完全不进入安装包”。
2. 它能做到的是：共享 Key 不再出现在前端 JS、浏览器网络请求、前端源码映射和前端运行时变量中。
3. 这会把攻击门槛从“查看前端包或调浏览器网络即可获得”提高到“需要逆向桌面程序或调试后端才能获得”。
4. 如果未来要求“共享 Key 完全不进入安装包”，则必须切换到远程下发方案。

## 后端接口设计

不建议暴露一个“通用 OpenAI 代理命令”，而应暴露与当前业务场景对应的窄接口。

### 建议命令边界

1. `get_shared_ai_status`：返回 `{ available, reason }` 这样的脱敏状态对象，用于前端决定是否展示“共享通道可用/不可用”。
2. `generate_commit_message`：输入原始 diff、必要上下文与 UI 需要的最小参数，输出候选提交信息与稳定的 usage 结构。
3. `generate_pr_description`：输入提交列表、额外上下文等结构化参数，输出 PR 标题/描述与稳定的 usage 结构。
4. 后续如确有新增业务场景，再新增明确语义的命令，而不是开放任意 chat completion 透传。

### 不建议的接口形态

1. 前端不得传任意 `messages`、`systemPrompt`、`headers`、`endpoint`、`model`。
2. 前端不得传可覆盖的 base URL、原始鉴权信息或任意 OpenAI 参数透传对象。
3. 不建议在本次仅共享通道范围内引入“应用内通用模型代理”。
4. 所有 prompt 模板、模型选择、temperature、最大 token、是否做额外 AI 子请求，都由后端决定。

## 数据流

### 生成提交信息

1. 前端从 Git store 收集原始 diff 与必要上下文。
2. 前端先调用 `get_shared_ai_status`，或在生成失败时按稳定错误码判定共享通道是否可用。
3. 前端调用 Tauri `generate_commit_message` 命令，只传业务入参，不传模型请求细节。
4. 后端先执行 `ensure_shared_ai_seeded()`，确保共享凭证与当前内置 seed 版本同步。
5. 后端执行确定性的 diff 压缩/截断与 prompt 组装，然后向共享中转站发起模型请求。
6. v1 明确不迁移当前前端 `smartProcessDiff` 的递归 AI summarizer 流水线；任何额外 AI 子请求如果仍然需要，必须也只能在后端内部发生。
7. 后端对响应做错误映射、usage 提取和日志脱敏，并返回稳定结果结构。
8. 前端接收结果后继续沿用现有 `token-tracker` 记账链路，只是 usage 来源改为后端返回值。

### 生成 PR 描述

1. 前端收集当前分支信息、提交摘要和 PR 上下文。
2. 前端调用 Tauri `generate_pr_description` 命令，只传业务上下文。
3. 后端复用同一共享通道能力完成 prompt 组装、模型调用、usage 回传和错误映射。

## 共享通道私有配置

共享通道运行时配置不进入当前 `AppConfig` 对外接口，而是在后端定义独立私有配置结构，例如：

```json
{
  "sharedAiRuntime": {
    "enabled": true,
    "endpoint": "https://your-openai-compatible-endpoint/v1",
    "defaultModel": "deepseek-v3.2",
    "timeoutMs": 30000,
    "seedVersion": "2026-04-19.1"
  }
}
```

设计约束：

1. 该结构不通过 `get_config` 返回给前端，不参与 `set_config` 写回，也不进入团队模板导入导出。
2. `endpoint`、`defaultModel`、`timeoutMs` 和 `seedVersion` 只允许后端读取。
3. 前端可见状态只来自单独的 `get_shared_ai_status` 结果，而不是完整配置快照。
4. v1 中这些字段只允许来自 Rust 启动阶段的编译期注入值和代码内默认值，不新增用户可编辑的私有配置文件、`app_config_dir` 运行时文件、公开 KV 或其他本地可写配置入口。
5. 如果未来需要轮换共享 Key，只更新后端内置 seed 与 `seedVersion`，不恢复前端环境变量方案。

## 共享凭证映射与同步

1. 使用现有凭证存储后端管理共享凭证，不新造一套 AI 专用秘密存储引擎。
2. 不改造凭证核心模型的主键语义；共享凭证在底层仍映射到保留的 `host + username` 组合，例如 `shared-ai.internal` + `release`。
3. AI 模块通过后端私有 helper 直接访问 credential store，不复用公开的 `add_credential` / `get_credential` / `list_credentials` / `delete_credential` 命令链路。
4. 所有公开 credential 命令都必须在后端直接拒绝这个保留内部映射，包括 `add`、`get`、`update`、`delete`、`list` 以及普通审计/导出入口；不能只做 UI 过滤。
5. 公开的凭证列表、编辑、删除、导出与开发者工具界面也必须同步过滤这个保留内部凭证，不能把它当作普通用户凭证展示。
6. `seedVersion` 仅用于内部诊断、日志和版本说明；v1 的实际同步真相来源是“当前已存内部凭证值是否与内置 seed 一致”，而不是前端可写的外部元数据。

### `ensure_shared_ai_seeded()` 状态机

1. 如果当前构建没有内置 seed，则共享通道状态为 `disabled_no_embedded_seed`。
2. 如果当前 credential backend 需要交互式解锁才能工作，例如 file store 主密码链路，则共享通道状态为 `disabled_requires_non_interactive_store`。
3. 如果保留内部凭证缺失，则由后端私有逻辑写入共享凭证。
4. 如果保留内部凭证存在但其值与当前内置 seed 不一致，则覆盖更新共享凭证。
5. 如果保留内部凭证存在且与当前内置 seed 一致，则不做任何变更。
6. 如果共享凭证存在但读取失败、状态损坏、无法比较或其他同步前提不可信，则一律按“不同步”处理：优先尝试覆盖修复，无法安全修复时禁用共享通道。
7. 如果 credential store 退化为 memory backend，则共享通道允许在当前会话内工作，但必须在每次启动时重新执行 seed 同步，而不是假设其持久存在。

## 安全控制

### 必须收紧的暴露面

1. 删除前端 `VITE_AI_API_KEY` 读取逻辑。
2. 删除前端 `VITE_AI_ENDPOINT` 读取逻辑。
3. 删除前端 `VITE_AI_MODEL`、`VITE_AI_MAX_CONTEXT`、`VITE_AI_MULTIMODAL_MODEL`、`VITE_AI_MULTIMODAL_MAX_CONTEXT`、`VITE_AI_ENABLE_THINKING` 这些会影响实际模型请求的运行时入口。
4. 如果保留 `VITE_AI_HF_TOKENIZER`，它只能用于本地非权威估算或 UI 辅助，不能继续影响真正的模型请求。
5. 删除浏览器侧 `OpenAI` 客户端初始化与 `dangerouslyAllowBrowser: true`。
6. 删除前端对共享 Key 的任何直接网络发送。

### 后端请求限制

1. 固定允许访问的 base URL。
2. 仅允许白名单模型。
3. 限制最大 token、超时和必要参数范围。
4. 禁止前端透传原始 Authorization 或自定义头。
5. 命令入参不得包含 `messages`、`systemPrompt`、`endpoint`、`model` 这类可把后端退化成通用代理的字段。
6. 只返回业务结果与必要 usage，不回传敏感配置。

### 日志与审计

1. 复用现有日志脱敏基础能力，但不要把共享凭证 seed 同步和 AI 请求直接挂到通用凭证 CRUD 审计语义上。
2. AI 模块只记录最小必要事件，例如命令类型、结果状态、错误码、usage、seedVersion 是否同步成功。
3. 禁止记录 Authorization、原始 Key、完整敏感请求体、完整响应体，以及可用于重放的上游请求头。
4. 共享 AI 的内部凭证写入与轮换只能记录脱敏结果事件，不能通过开发者工具或普通凭证审计导出暴露内部 host/username 约定。

## 错误处理

1. 如果当前构建没有内置 seed，前端通过 `get_shared_ai_status` 得到 `disabled_no_embedded_seed`，并显示“共享通道暂不可用”。
2. 如果当前 credential backend 需要交互式解锁，例如 file store 主密码链路，前端得到 `disabled_requires_non_interactive_store`，而不是回退到用户输入个人 Key。
3. 如果共享凭证同步失败或读取失败，前端显示明确错误，但不暴露内部 seed、请求头或存储细节。
4. 如果中转站返回超时或服务错误，前端展示可重试信息。
5. 如果上游成功但 usage 缺失，后端返回稳定的空 usage 结构或明确错误码，不能让前端自行猜测协议。
6. 所有错误映射都必须避免泄漏底层密钥、请求头和内部实现细节。

## 迁移影响

### 需要调整的区域

1. `src/utils/ai.ts`：从浏览器直连改为 Tauri 命令调用封装，或将其拆分为纯前端调用适配层。
2. `src/stores/git.ts`：改为调用后端 AI 命令，保留现有功能入口。
3. `src/views/document/components/panel/GitChangesSidebar.vue`：基本保留 UI，只调整调用来源与错误提示。
4. `src/views/document/components/panel/GitPrContent.vue`：同上。
5. `src/utils/smart-diff.ts`：从 v1 请求路径中移除；如保留，只能作为纯本地辅助逻辑，不能再发 AI 子请求。
6. `src/utils/tokenizer.ts`：如果保留，只能用于本地非权威估算，不能继续决定真正的请求裁剪策略。
7. `src/utils/token-tracker.ts`：继续保留，明确由前端在拿到后端 usage 后继续记账。
8. `src-tauri/src/app/setup.rs`：初始化 AI 模块状态并注册新的 AI 命令。
9. `src-tauri/src/app/commands/`：新增 AI 命令模块与共享通道状态命令。
10. `src-tauri/src/app/commands/credential.rs` 及相关 developer tools 入口：过滤内部共享 AI 凭证，不让它出现在普通列表/删除流程中。
11. `src-tauri/src/app/commands/config.rs` 与配置 API：明确共享 AI runtime 配置不经 `get_config` / `set_config` / team template 暴露。
12. `src-tauri/build.rs` 或等价 release 构建链路：注入 `FIREWORKS_SHARED_AI_KEY` / `FIREWORKS_SHARED_AI_SEED_VERSION` 并在 release 缺失时 fail fast。

### 尽量不改的区域

1. 不改现有中转站协议。
2. 不重做现有 Git AI 交互流程。
3. 不重写现有 token 统计的业务展示逻辑。

## 验证范围

实现后至少验证以下内容：

1. 前端构建产物与 source map 中不再包含共享 API Key，也不再依赖请求路径上的 `VITE_AI_*` 变量。
2. 前端构建产物中不再使用 `dangerouslyAllowBrowser: true` 发起模型调用。
3. `get_config`、`set_config` 与 team template 导入导出结果中不包含共享 AI runtime 配置。
4. 普通凭证列表、编辑、删除与开发者工具界面中看不到内部共享 AI 凭证。
5. release 构建缺少 `FIREWORKS_SHARED_AI_KEY` 或 `FIREWORKS_SHARED_AI_SEED_VERSION` 时会 fail fast；dev 构建缺失时共享通道会明确禁用。
6. 生成提交信息与生成 PR 描述流程在正常场景下可用。
7. 当内置 seed 更新时，已安装用户的内部共享凭证会被自动覆盖同步；当内置 seed 未变化时不会反复写入。`seedVersion` 只作为内部诊断标签随之更新。
8. 如果 credential backend 需要交互式解锁，例如 file store，前端会得到稳定的不可用原因，而不是 silently fallback。
9. usage 能从后端正确回传，现有 token 用量展示继续工作。
10. 日志与审计中不包含 Authorization、原始 Key、完整敏感请求体或内部共享凭证的普通 UI 暴露。

## 风险与控制

### 风险

1. 共享 Key 仍会进入安装包，只是进入 Rust 侧而非前端 JS。
2. 如果后端命令设计成通用代理，应用仍可能被滥用为共享通道出口。
3. 如果日志处理不严，后端新增请求链路可能再次把敏感信息写入日志。
4. 如果首次启动导入逻辑和轮换状态机不明确，老用户会停留在旧共享 Key 上。
5. 当前版本已经通过前端链路暴露过共享 Key，因此历史泄漏无法仅靠新架构回收。

### 控制手段

1. 明确把设计目标写成“提升泄漏门槛”，而不是“绝对隐藏共享 Key”。
2. 用窄命令边界代替通用模型代理。
3. 共享 AI runtime 配置走后端私有状态，不走前端可读写的 `AppConfig` 暴露链路。
4. 共享凭证沿用现有凭证存储后端，但用内部保留映射、内置 seed 比对和公开命令过滤来实现隔离。
5. 为共享通道导入、读取、失败处理增加明确日志分类和错误码，但日志正文不含敏感值。
6. 正式切换到新方案时，应轮换当前已经通过前端链路暴露过的共享 Key，把旧 key 视为已知可被提取的历史凭证。

## 结论

在“仅共享通道、无额外服务端、尽量不改现有中转站”的前提下，最合适的方案是：

1. 删除前端 `VITE_AI_API_KEY` / `VITE_AI_ENDPOINT` 方案。
2. 把所有模型请求收口到 Tauri 后端。
3. 让共享 Key 只通过 Rust 侧构建注入进入安装包，而不通过前端 JS 打包链路进入安装包。
4. 在启动阶段执行共享 seed 同步，把共享 Key 作为内部共享凭证管理，并在后续运行中统一复用。

这样做不能实现“本机绝对不可提取”，但能把当前“前端包和浏览器请求里直接可见”的暴露面，降到“需要逆向桌面程序或调试后端才能提取”的级别。这与本次业务边界和安全诉求匹配。

## 备注

1. 本设计文档用于指导下一步 implementation plan 编写。
2. 当前设计阶段不自动创建 git commit；是否提交由后续协作指令决定。
