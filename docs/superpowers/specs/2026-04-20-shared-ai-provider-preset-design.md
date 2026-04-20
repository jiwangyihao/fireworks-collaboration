# 共享 AI Provider Preset 增量设计

## 背景

当前共享 AI 通道已经完成以下能力：

- 前端只调用 Tauri 窄命令，不再直连浏览器侧模型 SDK。
- 共享凭证只通过后端私有 credential store 管理。
- 共享 AI runtime 只存在于 Rust 私有运行时，不进入 `AppConfig`、`get_config`、`set_config` 或 team template。
- 发布版通过 Rust 构建期环境变量注入共享密钥，并在 release 构建缺少关键值时 fail fast。

在此基础上，现有实现仍只有一套共享 AI provider 请求合同。用户新增需求是：

1. 接入一套新的 OpenAI 风格 provider，请求模型为 `gpt-5.4-Sys`。
2. 该 provider 需要固定附加参数：
   - `serviceTier = priority`
   - `reasoningEffort = xhigh`
   - `reasoningSummary = auto`
   - `include = ["reasoning.encrypted_content"]`
3. 旧 provider 逻辑不能从代码中移除，因为后续可能需要切回。
4. 当前打包不能把旧 provider 的 key 一起带进安装包。
5. 不接受运行时双 provider 切换，provider 只在打包时决定。

## 目标

本次增量设计的目标是：

1. 把当前共享 AI 通道从“单 provider 固定配置”扩展为“单实现 + 多 provider preset + 编译期选 preset”。
2. 保留现有共享 AI 安全边界：前端不可改 provider、endpoint、model 或附加参数。
3. 允许今后在新旧 provider 之间通过编译期配置切换，而不把两套 key 一起打包。
4. 在不重写整条链路的前提下，最小改动现有 `build.rs`、`runtime.rs`、`service.rs` 与相关测试。

## 非目标

本次不做：

1. 运行时 provider 切换。
2. 前端 provider 选择 UI。
3. 前端或公开配置接口传入 provider-specific overrides。
4. 同一安装包内同时携带新旧两套共享凭证。
5. 对 Git store / Vue UI / token-tracker 再做新一轮结构调整。

## 方案对比

### 方案 A：强类型编译期注入

把 `endpoint`、`model` 和 provider-specific 参数全部做成独立编译期环境变量，由 Rust 运行时直接组装请求体。

优点：

- 灵活。
- 单次切换不需要改代码。

缺点：

- provider-specific 参数会分散成多组环境变量，构建合同容易膨胀。
- 代码层没有 provider 概念，回退路径不够清晰。
- 后续新增 provider 时，验证矩阵更难维护。

### 方案 B：编译期 JSON patch

增加类似 `FIREWORKS_SHARED_AI_EXTRA_BODY_JSON` 的构建期 JSON 字符串，直接把 provider-specific 字段补到请求体。

优点：

- 最灵活。
- 短期接入快。

缺点：

- 类型边界弱。
- 容易配置错且难做结构化验证。
- 会弱化现有“后端固定必要参数范围”的设计原则。

### 方案 C：Provider Preset

在代码中内置多个共享 AI provider preset，由编译期 `FIREWORKS_SHARED_AI_PROVIDER` 选择当前 preset；每个 preset 自己声明固定请求合同和 release 必填环境变量。

优点：

- provider 切换语义最清晰。
- 仍保持单实现、编译期选择，不引入运行时双 provider。
- provider-specific 参数仍是后端固定合同，不重新暴露给前端。
- 可以保留旧 provider 逻辑而不把旧 key 带进当前安装包。

缺点：

- 新增 provider 时需要加一个 preset 分支及对应测试。
- 灵活性弱于 JSON patch。

## 推荐方案

推荐采用 **方案 C：Provider Preset**。

原因：

1. 它最符合当前项目已经建立的“Rust 私有 runtime + 编译期注入 + 前端零自由度”边界。
2. 它能明确保留旧 provider 逻辑，但当前构建只选一套 preset，因此不会把旧 key 一起打进安装包。
3. 它让后续“切回旧 provider”成为一次编译期选择，而不是运行时功能设计问题。

## 设计细节

### 1. Runtime 结构

`SharedAiRuntime` 扩展一个私有字段：

- `providerPreset: SharedAiProviderPreset`

新增枚举：

- `SharedAiProviderPreset::Legacy`
- `SharedAiProviderPreset::OpenAIReasoning`

该字段仍只存在于 Rust 侧 runtime，不进入任何前端可读写配置链路。

### 2. Build 合同

新增编译期选择项：

- `FIREWORKS_SHARED_AI_PROVIDER`

允许值：

- `legacy`
- `openai_reasoning`

release 构建时：

1. 必须先校验 `FIREWORKS_SHARED_AI_PROVIDER` 非空且属于允许值。
2. 再根据当前 preset 校验对应的必填环境变量。

这里的关键硬约束是：**当前安装包只能嵌入当前 preset 对应的一套共享 secrets**。

为避免把新旧两套 key 一起编进二进制，构建合同必须满足：

1. Rust 代码层只允许继续读取**单套通用 env 名称**，即当前这组 `FIREWORKS_SHARED_AI_*`。
2. 不允许在 Rust 代码中增加诸如 `LEGACY_*` / `OPENAI_REASONING_*` 两套并行的 `option_env!` secret 读取入口。
3. provider 的差异只通过 `FIREWORKS_SHARED_AI_PROVIDER` 和当前这套通用 env 值体现；也就是说，CI / 打包脚本必须在调用 Cargo 之前，先把“当前选中 preset 的 key / endpoint / seedVersion”映射到这套通用 env 名称上。
4. 未选中 preset 的 secrets 不得被 `build.rs`、`runtime.rs` 或任何编译期常量路径读取，更不得随当前安装包一起嵌入。

建议合同：

- `legacy`
  - 必填：legacy 对应 `key`、`seedVersion`、`endpoint`
- `openai_reasoning`
  - 必填：新 provider 对应 `key`、`seedVersion`、`endpoint`

`model` 是否允许环境变量覆盖由 preset 决定：

- `legacy`：沿用当前行为，允许 preset 默认值或指定 env。
- `openai_reasoning`：默认直接固定为 `gpt-5.4-Sys`，除非后续明确要开放编译期覆盖。

额外 fail-close 规则：

1. `release` 构建下，`FIREWORKS_SHARED_AI_PROVIDER` 缺失或非法值必须直接 fail fast，不能回退到旧的 generic 默认链路。
2. `openai_reasoning` preset 下，当前版本不允许通过通用 `FIREWORKS_SHARED_AI_MODEL` 覆盖模型；如果提供该变量，要么被显式忽略并记录为不生效，要么直接 fail fast，但 implementation plan 必须明确选一种，不能留给实现阶段自由发挥。
3. “当前默认 preset 是什么”的真相来源是构建/发布配置中的 `FIREWORKS_SHARED_AI_PROVIDER`，不是代码里的隐式默认分支。也就是说，若要让新 provider 成为正式默认，发布流水线必须显式把该值设为 `openai_reasoning`。

### 3. 请求合同

共享 AI service 继续只构造一套 OpenAI-compatible `chat/completions` 请求，但在 `build_openai_request(...)` 阶段根据 preset 固定写入额外字段。

这里也要加一条硬约束：**provider-specific 字段必须通过强类型 preset 分支生成，不允许退化为任意 JSON patch / `serde_json::Value` map 拼装。**

也就是说：

1. `Legacy` 与 `OpenAIReasoning` 的请求体差异必须体现在后端 DTO / builder 分支里。
2. 不允许引入一个“自由 JSON patch”入口去补 `service_tier`、`reasoning`、`include`。
3. 不允许让 implementation plan 把这些字段重新降级成“从配置里读一段 JSON 再 merge 进去”。

#### `Legacy` preset

- 保持当前请求体合同：
  - `model`
  - `messages`
  - `temperature = 0.2`
  - `stream = false`
  - `max_tokens = 800`

不发送新的 reasoning 相关参数。

#### `OpenAIReasoning` preset

在现有合同基础上，额外固定发送：

- `service_tier = "priority"`
- `reasoning = { effort: "xhigh", summary: "auto" }`
- `include = ["reasoning.encrypted_content"]`

说明：

1. 字段命名应以目标 OpenAI-compatible 接口实际接受的 JSON key 为准；如果 SDK/接口要求 camelCase 或 snake_case，统一由 Rust 后端在 DTO 层适配。
2. 这些字段是 preset 的固定输出，不接受前端 override。

### 4. 安全边界

本次改动不改变以下边界：

1. 前端仍只知道 `sharedAiAvailable` / `sharedAiReason`，不知道 provider preset。
2. 前端仍不能传 `endpoint`、`model`、`messages`、`headers`、`include`、`reasoningEffort` 等字段。
3. 当前安装包只包含当前 preset 对应的一套共享 key/seed/endpoint。
4. 切回旧 provider 时，只通过下次打包切换 preset 和 env，不通过运行时切换。

### 5. 迁移与回退

迁移顺序：

1. 新增 provider preset 枚举与 build 合同。
2. 让 runtime / service 能根据 preset 生成不同请求体。
3. 用新 provider 做实际 commit / PR 联调。
4. 联调通过后，把当前默认打包 preset 设为 `openai_reasoning`。

这里的“联调通过后成为默认”需要落成运维规则：

1. 默认 preset 的真相来源始终是发布流水线中的 `FIREWORKS_SHARED_AI_PROVIDER`。
2. 当前版本要切为新默认时，发布流水线必须显式把它设为 `openai_reasoning`，而不是依赖代码分支顺序或隐式 fallback。
3. legacy 作为回退 preset 的保活要求不是“代码里还有分支”就算完成，而是后续验证矩阵中必须保留至少一条 legacy 成功路径。

回退方式：

1. 不删旧 provider 逻辑。
2. 如果新 endpoint 后续不可用，只需改回 `FIREWORKS_SHARED_AI_PROVIDER=legacy` 并提供 legacy 对应 env。
3. 不需要改前端，不需要做运行时迁移。

## 验证策略

至少新增以下验证：

1. `build.rs`：
   - release 在缺少 `FIREWORKS_SHARED_AI_PROVIDER` 时 fail fast
   - release 在 preset 非法时 fail fast
   - release 在 `openai_reasoning` 缺少 endpoint/key/seedVersion 时 fail fast
   - release 在 `legacy` 缺少对应关键 env 时 fail fast
   - release 构建合同只允许读取当前单套通用 `FIREWORKS_SHARED_AI_*` env，不允许并行读取两套 preset secrets
2. `runtime.rs`：
   - 能根据 provider env 解析出正确 preset
   - `openai_reasoning` 下不会因为 generic model override 而偏离 `gpt-5.4-Sys`
3. `service.rs`：
   - `Legacy` preset 不发送 reasoning 参数
   - `OpenAIReasoning` preset 发送固定 `serviceTier` / `reasoning` / `include`
   - 请求体构造采用强类型 preset 分支，而不是自由 JSON patch
4. 实际联调：
   - 新 preset 下 `generate_commit_message` 成功一次
   - 新 preset 下 `generate_pr_description` 成功一次
5. 回退能力：
   - `legacy` preset 至少保留一条成功构建或请求体生成的验证，证明它不只是代码里残留的死分支
6. 继承主 spec 既有闭环：
   - provider preset 改造完成后，仍需继续通过主设计文档中已有的前端定向测试、Rust command tests、`pnpm build`、旧路径扫描、敏感日志扫描与 release fail-fast 验证，而不是只补这次增量专属测试

## 结论

本次增量设计采用 **Provider Preset**：

- 代码里保留新旧 provider 逻辑
- 当前安装包只携带当前 preset 对应的一套共享密钥与 endpoint
- provider 选择只在编译期决定
- 新 provider 的 reasoning 参数由 Rust 后端固定注入，不暴露给前端

这样可以在不破坏既有共享通道安全边界的前提下，引入新的 provider，并保留将来切回旧 provider 的低成本路径。
