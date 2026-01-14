# E3 阶段实施交接文档（Git 协作基础工作流）

> 本文档记录 E3 阶段的实施成果，包括 Git 差异对比、状态管理、提交工作流、Stage Hunk 增量暂存以及工程化 UI 组件的实现。

---

## 1. 实施概述

**阶段目标**：建立基于 Git 的协作基础，实现文件状态监控、差异对比（Diff）、暂存/提交（Stage/Commit）工作流，并集成 GitHub Desktop / VS Code 风格的现代化 UI。

**已完成内容**：

- E3.1 基础 Git 工作流 UI ✅
- E3.2 Stage Hunk 增量暂存 ✅
- E3.2 Extended (Discard/Remote/PR) ✅
- E3.2 UI Polish (SubMenu/Popover Fixes) ✅
- E3.3 高级提交功能（AI 辅助、智能 Diff、Token 追踪）✅
- E3.4 协作面板模块化重构 ✅

**状态**：✅ 已完成（准备进入 E3.5）

---

## 2. 交付物清单

### 2.1 后端命令（Rust/Tauri）

| 文件                                           | 说明                                    |
| ---------------------------------------------- | --------------------------------------- |
| `src-tauri/src/app/commands/git.rs`            | Git 核心命令模块（Status/Commit/Patch） |
| `src-tauri/src/core/git/default_impl/diff.rs`  | Git Diff 命令实现                       |
| `src-tauri/src/core/git/default_impl/patch.rs` | **[E3.2]** Stage Hunk / Unstage 实现    |
| `src-tauri/src/app/commands/vitepress.rs`      | 预览目录 Git 忽略策略修复               |

### 2.2 前端 Store 层

| 文件                | 说明                        |
| ------------------- | --------------------------- |
| `src/stores/git.ts` | Git 状态管理（Pinia Store） |

### 2.3 UI 组件

| 文件                                               | 说明                                           |
| -------------------------------------------------- | ---------------------------------------------- |
| `src/components/git/CollaborationControlPanel.vue` | 协作控制面板（VS Code 风格，支持分区暂存列表） |
| `src/components/git/DiffViewer.vue`                | **[E3.2]** 差异对比器（Stage Hunk 覆盖层按钮） |
| `src/components/git/GitStatusIndicator.vue`        | 顶部导航栏状态指示器                           |
| `src/components/git/panel/GitChangesSidebar.vue`   | **[E3.4]** 变更 Tab 侧边栏                     |
| `src/components/git/panel/GitChangesContent.vue`   | **[E3.4]** 变更 Tab 主内容                     |
| `src/components/git/panel/GitHistorySidebar.vue`   | **[E3.4]** 历史 Tab 侧边栏                     |
| `src/components/git/panel/GitHistoryContent.vue`   | **[E3.4]** 历史 Tab 主内容                     |
| `src/components/git/panel/GitPrSidebar.vue`        | **[E3.4]** PR Tab 侧边栏                       |
| `src/components/git/panel/GitPrContent.vue`        | **[E3.4]** PR Tab 主内容                       |

### 2.4 工具与配置

| 文件                           | 说明                                   |
| ------------------------------ | -------------------------------------- |
| `src/utils/ai.ts`              | AI 提交信息生成工具                    |
| `src/utils/commit-location.ts` | **[E3.4]** 智能 GitHub 链接检测 + 缓存 |
| `vite.config.ts`               | Monaco Editor Worker 插件配置          |

---

## 3. 后端命令详解

### 3.1 差异与内容读取

| 命令                   | 参数                                     | 说明                                                       |
| ---------------------- | ---------------------------------------- | ---------------------------------------------------------- |
| `git_diff`             | `repo_path`                              | 获取仓库差异列表（含 Modified 和 Staged）                  |
| `git_get_file_content` | `path`, `revision` ("HEAD" / "WORKTREE") | 读取指定版本文件内容。支持 `WORKTREE` 直接读取本地文件系统 |

### 3.2 预览隔离机制

针对 VitePress 预览生成的 `_fireworks_preview` 目录，采用了增强的 `.git/info/exclude` 策略：

- **Worktree 兼容**：自动识别 Git Worktree 环境，解析 `.git` 文件指向的真实 `gitdir`。
- **动态写入**：在预览启动时检查并写入忽略规则，防止预览文件污染 Git 状态。

```rust
// src-tauri/src/app/commands/vitepress.rs
// 特殊处理 Worktree 场景下的 gitdir 重定向
if git_path.is_file() {
    let content = fs::read_to_string(&git_path)?;
    // 解析 gitdir: /path/to/main/.git/worktrees/my-worktree
    // 定位到主仓库的 info/exclude
}
```

---

## 4. 前端架构与状态管理

### 4.1 Git Store (`src/stores/git.ts`)

- **状态轮询**：默认 5s 轮询一次 `git_status`，检测到窗口聚焦时立即刷新。
- **差异缓存**：缓存当前文件的 Diff 信息，减少后端已读调用。
- **操作封装**：
  - `stage(path)`: `git add`
  - `unstage(path)`: `git reset HEAD <path>`
  - `commit(message)`: `git commit -m`

### 4.2 差异对比技术选型

**从 CodeMirror 迁移至 Monaco Editor**：
为提供类似 VS Code / GitHub 的原生对比体验，E3 阶段最终选用了 Monaco Editor。

- **库**：`@guolao/vue-monaco-editor` + `vite-plugin-monaco-editor`
- **模式**：`DiffEditor` (Side-by-Side)
- **特性**：
  - 双栏双行号显示
  - 智能语法高亮
  - 只读模式 (`readOnly: true`)
  - 自动布局 (`automaticLayout: true`)

---

## 5. UI/UX 实现细节

### 5.1 协作控制面板 (`CollaborationControlPanel`)

复刻 GitHub Desktop (Light Theme) 设计语言，采用 DaisyUI 标准组件重构：

- **双栏布局**：左侧变更列表，右侧差异视图。
- **变更列表**：
  - **复选框交互**：勾选即 Stage，取消即 Unstage。
  - **深色模式适配**：使用 `checkbox-primary` + `border-primary-content` 确保在选中高亮背景下的可见性。
- **提交区域**：
  - **紧凑设计**：使用 `input-xs`, `textarea-xs`, `btn-xs`。
  - **AI 辅助**：集成 "AI 生成" 按钮（描边风格 `btn-outline`），为接入 LLM 生成 Commit Message 预留入口。

### 5.2 状态指示器 (`GitStatusIndicator`)

位于顶部导航栏，提供无干扰的状态反馈：

- **Toolbar 风格**：`btn-ghost` 样式，融入导航栏。
- **Badge 计数**：使用 `badge-neutral badge-xs` 显示暂存/未暂存数量。
- **图标化**：使用 `ph--check` (Staged) 和 `ph--pencil-simple` (Modified) 代替文字，更直观。

---

## 6. 工程化配置

### 6.1 Monaco Editor 集成

Monaco Editor 依赖 Web Workers 处理语法分析，在 Vite 环境中需要特殊配置：

```typescript
// vite.config.ts
import monacoEditorPlugin from "vite-plugin-monaco-editor";

export default defineConfig({
  plugins: [
    // ...
    monacoEditorPlugin({}), // 自动处理 Worker 文件构建与路径注入
  ],
});
```

### 6.2 类型定义

补充了 `@guolao/vue-monaco-editor` 的 TypeScript 定义 (`src/vite-env.d.ts`)，解决类型报错。

---

## 7. 测试验证

### 7.1 功能验证

- [x] **状态同步**：本地修改文件后，面板能自动检测到变更。
- [x] **差异对比**：点击文件可正确显示 Side-by-Side Diff，中文内容无乱码。
- [x] **暂存操作**：勾选/取消勾选能正确触发 Git Stage/Unstage。
- [x] **Worktree 支持**：在 Git Worktree 目录下能正常读取文件和 Diff。

### 7.2 UI 验证

- [x] **视觉一致性**：与 GitHub Desktop 风格一致（浅色为主）。
- [x] **深色模式**：关键元素（复选框、文字）在 Dark Mode 下对比度正常。
- [x] **响应式**：侧边栏在不同高度下滚动正常，Diff 视图自适应宽度。

---

## 8. E3.2 Stage Hunk 实现（增量暂存）

> E3.2 阶段实现了类似 VS Code 的 "Stage Hunk" 功能，允许用户在差异视图中选择性暂存单个变更块。

### 8.1 后端新增命令

| 文件                                           | 命令              | 说明                                          |
| ---------------------------------------------- | ----------------- | --------------------------------------------- |
| `src-tauri/src/core/git/default_impl/patch.rs` | `git_apply_patch` | 应用 patch 到暂存区 (`git apply --cached -`)  |
| `src-tauri/src/core/git/default_impl/patch.rs` | `git_unstage`     | 取消暂存单个文件 (`git reset HEAD -- <path>`) |
| `src-tauri/src/app/commands/git.rs`            | —                 | 暴露为 Tauri 命令                             |

### 8.2 前端 Store 扩展 (`src/stores/git.ts`)

```typescript
// 新增 action
async applyPatch(patch: string) {
  await invoke("git_apply_patch", { dest: root, patch });
  await this.refresh();
}
```

**其他更新**：

- `unstageFile()` 改用 `git_unstage` 命令
- 新增 `loadCommitFiles`, `loadCommitDiff` 用于历史分屏视图

### 8.3 差异视图重构 (`DiffViewer.vue`)

**技术方案**：采用 HTML 覆盖层（Overlay）代替 Monaco Glyph Margin，实现精确行对齐。

**核心逻辑**：

```typescript
// 根据变更类型选择定位参照
if (isAddition) {
  // 新增：使用 Modified Editor 的行位置
  top = modifiedEditor.getTopForLineNumber(lineNumber) - scrollTop;
} else {
  // 删除/修改：使用 Original Editor 的行位置
  top = originalEditor.getTopForLineNumber(lineNumber) - scrollTop;
}
```

**Patch 生成**：

- 包含 3 行上下文（`CONTEXT_LINES = 3`）
- 生成标准 Git Patch 格式：`diff --git`, `@@ hunk header @@`

### 8.4 协作面板改进 (`CollaborationControlPanel.vue`)

| 功能              | 说明                                                          |
| ----------------- | ------------------------------------------------------------- |
| VS Code 风格布局  | 分离 "暂存的更改" 和 "更改" 两个列表区域                      |
| INDEX 版本支持    | 暂存文件显示 HEAD ↔ INDEX 差异，未暂存显示 INDEX ↔ WORKTREE |
| 精确选中高亮      | 结合 `selectedFile` 和 `selectedFileStaged` 判断高亮          |
| 行内暂存/取消按钮 | 每个文件行提供快速操作入口                                    |

### 8.5 后端命令详解

#### `git_apply_patch`

```rust
// 使用 stdin 管道传入 patch 内容
let mut child = Command::new("git")
    .arg("apply").arg("--cached").arg("-")
    .stdin(Stdio::piped())
    .spawn()?;
child.stdin.take().unwrap().write_all(patch.as_bytes())?;
```

#### `git_unstage`

```rust
Command::new("git")
    .arg("reset").arg("HEAD").arg("--").arg(path)
    .output()?;
```

### 8.6 功能验证

- [x] **取消暂存**：`Unstage` 按钮正常工作

### 8.7 Discard Hunk 实现（丢弃变更块）

> 允许用户在差异视图中单独丢弃某个变更块（Hunk），用于精细化回滚代码。

**实现原理**：

1. **反向 Patch 生成**：在前端根据 Hunk 内容生成反向 Patch，将 Worktree 内容恢复为 HEAD/INDEX 状态。
2. **后端执行**：调用命令 `git_discard_hunk`。
3. **底层 Git 命令**：
   ```rust
   // 直接应用前端生成的反向 patch（不使用 --reverse）
   git apply -
   ```

**关键修复**：

- Monaco 变更检测：`orgEnd === 0` 表示新增，`modEnd === 0` 表示删除
- 尾部空行处理：跳过 Monaco 模型的尾部空行以匹配 Git 行计数

### 8.8 Unstage Hunk 实现（取消暂存变更块）

> 对于已暂存的文件，减号按钮用于取消暂存单个 Hunk。

**实现原理**：

1. **上下文感知**：通过 `isStaged` prop 区分：
   - 未暂存文件：减号按钮 = Discard Hunk（丢弃到 HEAD）
   - 已暂存文件：减号按钮 = Unstage Hunk（从 INDEX 移除）
2. **Patch 生成**：生成 INDEX → HEAD 的反向 Patch
3. **应用**：复用 `git_apply_patch` 命令更新 INDEX

```typescript
// DiffViewer.vue
if (props.isStaged) {
  handleUnstageHunk(change); // 取消暂存
} else {
  handleDiscardHunk(change); // 丢弃变更
}
```

### 8.9 Discard File 实现（丢弃整个文件变更）

> 一键丢弃文件的所有未暂存更改。

| 文件       | 命令               | 说明                          |
| ---------- | ------------------ | ----------------------------- |
| `patch.rs` | `git_discard_file` | `git checkout HEAD -- <path>` |

**前端集成**：

- `confirmDiscardFile()` 打开确认对话框
- `executeDiscardFile()` 执行丢弃并刷新视图
- 使用 `ConfirmModal` 组件替代原生 `confirm()`

### 8.10 远程分支管理集成

在协作面板工具栏新增了同步操作入口，集成 `Ahead/Behind` 状态感知：

- **Fetch**：刷新远程状态。
- **Pull**：拉取远程更新（带 Behind 计数 Badge）。
- **Push**：推送本地提交（带 Ahead 计数 Badge）。

### 8.11 UI/UX 改进

| 改进项          | 说明                                                |
| --------------- | --------------------------------------------------- |
| DaisyUI Tooltip | 所有操作按钮使用 `tooltip` 组件替代原生 `title`     |
| 图标按钮布局    | Diff 覆盖层按钮：- 在左，+ 在右，间距 4px           |
| 确认对话框      | 丢弃文件使用 `ConfirmModal` 组件，支持自定义样式    |
| BaseModal 扩展  | 新增 `modalBoxClass` prop 支持自定义 modal-box 样式 |
| 自动刷新        | Stage/Discard/Unstage Hunk 后自动刷新 Diff 视图     |
| 空白差异检测    | `ignoreTrimWhitespace: false` 确保显示缩进变化      |

### 8.12 Pull Request 工作流集成

将 GitHub Actions 视图中的 PR 创建能力内嵌至协作面板 **PR Tab**：

- **创建表单**：支持输入标题与描述（自动填充 Commit Message）。
- **一键发布**：`Push & Create PR` 组合操作。
- **状态追踪**：查看当前分支关联的 PR 状态。

---

## 9. E3.2 完整文件清单

### 9.1 后端修改

| 文件                                           | 变更类型 | 说明                                        |
| ---------------------------------------------- | -------- | ------------------------------------------- |
| `src-tauri/src/core/git/default_impl/patch.rs` | 修改     | 新增 `git_discard_hunk`, `git_discard_file` |
| `src-tauri/src/core/git/default_impl/log.rs`   | 修改     | 提交历史与文件列表                          |
| `src-tauri/src/core/git/default_impl/diff.rs`  | 修改     | INDEX 支持                                  |
| `src-tauri/src/app/commands/git.rs`            | 修改     | 暴露新命令                                  |
| `src-tauri/src/app/commands/mod.rs`            | 修改     | 导出新命令                                  |
| `src-tauri/src/app/setup.rs`                   | 修改     | 注册新命令                                  |

### 9.2 前端修改

| 文件                                               | 变更类型 | 说明                                                |
| -------------------------------------------------- | -------- | --------------------------------------------------- |
| `src/stores/git.ts`                                | 修改     | 新增 `discardHunk`, `discardFile`, 历史相关 actions |
| `src/components/git/DiffViewer.vue`                | 大幅修改 | Stage/Discard/Unstage Hunk, 覆盖层按钮, Tooltip     |
| `src/components/git/CollaborationControlPanel.vue` | 大幅修改 | Discard File, 事件处理, Tooltip, ConfirmModal       |
| `src/components/git/GitStatusIndicator.vue`        | 修改     | 状态显示优化                                        |
| `src/components/BaseModal.vue`                     | 修改     | 新增 `modalBoxClass` prop                           |
| `src/components/ConfirmModal.vue`                  | 修改     | 转发 `modalBoxClass` prop                           |
| `vite.config.ts`                                   | 修改     | Monaco 插件兼容性修复，Veaury (Vue/React) 集成      |
| `src/utils/github-api.ts`                          | 新增     | GitHub REST API 完整封装 (Fork/PR/Sync/SSH)         |
| `src/components/git/GitStatusIndicator.vue`        | 修改     | 新增 Ahead/Behind 同步状态显示                      |

### 9.3 E3.2 UI Polish (SubMenu & Popover 优化)

解决模态框（Dialog）与上下文菜单（Popover）的层级与交互冲突：

1.  **BasePopover 重构**：
    - 新增 `teleportTo` 支持指定挂载目标（解决 Inert 问题）。
    - 结合 `popover="manual"` (Top Layer) 与 `teleport`，解决 `overflow: hidden` 裁切问题。
    - 优化 `updatePosition` 逻辑，支持基于视口（Top Layer）的精确绝对定位。
    - 修复退出动画闪烁（Exit Animation Glitch），使用 `overlay` transition 保持 Top Layer 状态。

2.  **SubMenu 交互优化**：
    - 自动检测父级 Modal 环境。
    - 在 Modal 内自动采用 "Teleport to Dialog" 策略，既保持交互性（非 Inert），又突破裁切（Top Layer）。

## 10. E3.3 高级提交功能实现 (Completed)

> **状态**: 已完成
> **功能**: AI 辅助提交信息生成、智能 Diff 处理、Token 用量统计

### 10.1 全局 AI 服务 (`src/utils/ai.ts`)

- **单例架构**: 实现 `AIService` 类管理 OpenAI 客户端生命周期。
- **流式支持**:
  - `generateCommitMessage` 启用 `stream: true` 提供实时反馈。
  - **双阶段追踪**: 分别追踪 "思考中" (Reasoning) 和 "输出中" (Output) 的 Token。
  - **实时反馈**: 通过 `onProgress` 回调向 UI 提供实时的 Token 计数更新。
- **增强解析**:
  - `parseDiff` 增强支持 Git 八进制转义序列 (如 `\344\272\244` -> `交`)，完美支持中文路径。
  - 正确解析文件权限模式和引用路径。
- **Prompt 优化**:
  - `COMMIT_SYSTEM_PROMPT`: 明确警告 AI 忽略非功能性的格式化变更（空白、导入排序等）。
  - `COMMIT_USER_PROMPT_TEMPLATE`: 包含 Conventional Commits 规范的具体约束。

### 10.2 智能 Diff 处理 (`src/utils/smart-diff.ts`)

- **递归总结策略**: 实现了针对超大 Diff (超过 Context Window) 的分治处理策略。
  - **动态分组**: 实时计算每个文件 Diff 的 Token 数，按 limit (如 8k/16k) 动态打包成组。
  - **递归总结**: 利用 LLM 对单个过大的组进行摘要，生成高层语义描述。
  - **智能合并与压缩**:
    - 尝试合并相邻组的总结。
    - 如果合并后仍超限，触发 **Ratio-based Compression**：计算目标 Token 比例，要求 LLM 将总结压缩至原来的 ~90% 大小，保留核心架构变更。
- **Token 计数**: 集成 `@huggingface/transformers` (`tokenizer.ts`) 实现本地精确分词计数，确保不超过模型上下文窗口。
- **Prompt 优化**:
  - 使用明确的文本标记（`[新增]`, `[修改]`）替代 Emoji，降低 Token 消耗并减少歧义。
  - 总结 Prompt 明确要求识别并标记 "代码风格调整"，避免将格式化变更误报为功能修改。

### 10.3 Token 用量追踪 (`src/utils/token-tracker.ts`)

- **工作树绑定**: Token 用量数据以 `worktreePath` 为主键进行隔离。
- **持久化存储 (KV Store)**:
  - 后端 (`src-tauri/src/app/commands/kv.rs`): 实现轻量级基于文件的 KV 存储，数据保存在 `app_config_dir/kv/` 下的 JSON 文件中。
  - 存储 Key 生成策略: `getStorageKey` 将路径哈希化，确保文件名安全。
- **响应式架构**:
  - 前端 `TokenTracker` 维护内存缓存与事件总线 (`onTokenUpdate`)。
  - **解决引用陷阱**: `AIUsageIndicator` 通过浅拷贝 (`{...usage}`) 强制触发 Vue 响应式更新，解决对象引用不变导致的 UI 不刷新问题。
  - **路径规范化**: 统一使用 `toLowerCase()` 和正斜杠 `/` 处理路径，彻底解决 Windows/Linux 路径差异导致的匹配失败。

### 10.4 UI/UX 增强

- **协作控制面板 (`CollaborationControlPanel`)**:
  - **混合防抖策略**:
    - 常规状态：使用 trailing debounce 防止闪烁。
    - 流式状态（AI 生成中）：**Bypass Debounce**，直接透传 `onProgress` 事件，实现平滑的 "思考中... X tokens" 计数器动画。
  - **交互组件升级**:
    - `Type` 选择器：重构为 `DropdownMenu`，支持 `modal` 模式（解决 Dialog 遮挡问题）和 `top-left` 向上展开定位。
    - `Scope` 输入框：实现输入内容宽度的动态计算 (`Math.max(32, length * 7 + 12)`)，配合 `.compact-input` 样式极致压榨空间。
- **AI 用量指示器**:
  - 悬浮显示详细统计（Prompt / Completion / Total）。

### 10.5 依赖更新

- 新增 `@huggingface/transformers`: 用于客户端精准 Token 计数 (Tokenizer 支持)。
- 新增 `openai`: 官方 API 客户端支持。

---

## 11. E3.4 协作面板模块化重构 (Completed)

> **状态**: 已完成
> **目标**: 将臃肿的 `CollaborationControlPanel.vue` 拆分为职责单一的子组件，提升可维护性和可扩展性。

### 11.1 架构概述

**重构前**: `CollaborationControlPanel.vue` 单文件包含所有逻辑（~1500 行），难以维护。

**重构后**: 采用 容器/展示组件 模式：

- **容器组件** (`CollaborationControlPanel.vue`): 仅负责协调状态和路由 Tab。
- **展示组件** (`panel/*.vue`): 每个 Tab 拆分为 Sidebar 和 Content 两部分。

### 11.2 新增组件文件

| 文件                                             | 说明                                  |
| ------------------------------------------------ | ------------------------------------- |
| `src/components/git/panel/GitChangesSidebar.vue` | 变更 Tab 侧边栏：文件列表 + 提交表单  |
| `src/components/git/panel/GitChangesContent.vue` | 变更 Tab 主内容：DiffViewer 包装器    |
| `src/components/git/panel/GitHistorySidebar.vue` | 历史 Tab 侧边栏：提交列表             |
| `src/components/git/panel/GitHistoryContent.vue` | 历史 Tab 主内容：提交详情 + 分屏 Diff |
| `src/components/git/panel/GitPrSidebar.vue`      | PR Tab 侧边栏：PR 创建表单            |
| `src/components/git/panel/GitPrContent.vue`      | PR Tab 主内容：占位符                 |

### 11.3 Tab 切换策略优化

**问题**: 使用 `v-if` 切换 Tab 导致：

1. Monaco Editor 销毁报错 (`TextModel got disposed before DiffEditorWidget model got reset`)
2. 表单状态丢失（提交信息、AI 生成结果）

**解决方案**: 改用 `v-show` + 容器包装

```vue
<!-- CollaborationControlPanel.vue -->
<div
  v-show="activeTab === 'changes'"
  class="flex-1 flex flex-col overflow-hidden"
>
  <GitChangesSidebar ... />
</div>
<div
  v-show="activeTab === 'history'"
  class="flex-1 flex flex-col overflow-hidden"
>
  <GitHistorySidebar />
</div>
```

**关键点**:

- 每个 Tab 用 `div` 容器包装，`v-show` 应用于容器而非组件本身
- 容器具有 `flex-1 flex flex-col overflow-hidden` 确保布局正确
- 组件不再销毁/重建，状态完整保留

### 11.4 Monaco Editor 生命周期修复

**问题**: 即使使用 `v-show`，切换时仍可能触发销毁错误。

**预防性修复** (`DiffViewer.vue`):

```typescript
// 添加 isEditorMounted ref 控制渲染
const isEditorMounted = ref(true);

onBeforeUnmount(() => {
  isEditorMounted.value = false;

  // 先重置 model，再销毁
  if (diffEditorRef.value) {
    try {
      diffEditorRef.value.setModel(null);
    } catch (e) {}
  }

  // 清理 scroll listener
  if (scrollDisposable) {
    scrollDisposable.dispose();
    scrollDisposable = null;
  }
});
```

```vue
<VueMonacoDiffEditor v-if="isEditorMounted" ... />
```

### 11.5 批量操作功能

在 `GitChangesSidebar.vue` 标题栏新增批量操作按钮：

| 位置       | 操作         | 图标 |
| ---------- | ------------ | ---- |
| 暂存的更改 | 取消暂存全部 | `-`  |
| 更改       | 丢弃全部     | `↻`  |
| 更改       | 暂存全部     | `+`  |

**关键实现**:

```typescript
// 必须先收集路径，因为每次 stageFile 后 refresh() 会更新列表
const stageAll = async () => {
  const paths = gitStore.unstagedFiles.map((f) => f.path);
  for (const path of paths) {
    await gitStore.stageFile(path);
  }
  toast.success("已暂存所有更改");
};
```

### 11.6 智能 GitHub 链接检测

新增 `src/utils/commit-location.ts` 工具：

```typescript
export async function getCommitLocation(
  sha: string,
  upstreamOwner: string,
  upstreamRepo: string,
  upstreamUrl: string,
  forkOwner: string | null,
  forkUrl: string | null
): Promise<CommitLocationResult>;
```

**检测逻辑**:

1. 检查缓存（避免重复 API 调用）
2. 检查上游仓库是否包含此提交
3. 如果不包含，检查 fork 仓库
4. 都不包含则返回 `not-pushed`

**应用场景**:

- `GitHistorySidebar.vue`: 提交右键 "在 GitHub 上查看"
- `GitHistoryContent.vue`: 文件右键 "在 GitHub 上查看"

### 11.7 组件通信模式

**Sidebar → Parent**:

```typescript
// GitChangesSidebar.vue
const emit = defineEmits<{
  (e: "select-file", path: string, staged: boolean): void;
}>();
```

**Parent → Content**:

```vue
<!-- CollaborationControlPanel.vue -->
<GitChangesContent
  :selected-file="selectedFile"
  :original-content="originalContent"
  :modified-content="modifiedContent"
  @discarded="handleDiscarded"
/>
```

### 11.8 AI 功能增强

为提升 AI 生成提交信息的准确性和调试体验，进行了以下增强：

1. **AI 提示词 (Prompt) 优化** (`src/utils/ai.ts`):
   - **Scope 约束**: 明确要求 Scope 必须为**简短小写英文单词**（如模块名），禁止使用中文。
   - **上下文增强**: 将变更文件列表 (`{{FILE_LIST}}`) 显式加入 Prompt，辅助 AI 推断 Scope。
   - **推断指南**: 增加具体的 Scope 推断规则（优先使用子模块或核心目录名）。

2. **Diff 格式增强**:
   - 解析 Diff 时为每行代码添加行号信息 `[old, new]`，帮助 AI 更准确理解代码变更位置。

3. **调试模式 (Shift+Click)**:
   - 在 `GitChangesSidebar.vue` 中，**按住 Shift 点击 "AI 生成" 按钮**可触发调试弹窗。
   - 支持输入自定义**仓库绝对路径**或粘贴 **Diff 内容**（包含 `diff --git` 或换行符），用于测试不同场景下的 AI 生成效果。

### 11.9 文件清单

| 文件                                               | 变更类型 | 说明                                    |
| -------------------------------------------------- | -------- | --------------------------------------- |
| `src/components/git/CollaborationControlPanel.vue` | 大幅精简 | 从 ~1500 行减至 ~350 行，仅保留协调逻辑 |
| `src/components/git/DiffViewer.vue`                | 修改     | 添加 `onBeforeUnmount` 生命周期处理     |
| `src/components/git/panel/GitChangesSidebar.vue`   | 新增     | 文件列表、提交表单、上下文菜单          |
| `src/components/git/panel/GitChangesContent.vue`   | 新增     | DiffViewer 包装器                       |
| `src/components/git/panel/GitHistorySidebar.vue`   | 新增     | 提交列表、智能 GitHub 链接              |
| `src/components/git/panel/GitHistoryContent.vue`   | 新增     | 提交详情、文件列表、分屏 Diff           |
| `src/components/git/panel/GitPrSidebar.vue`        | 新增     | PR 表单                                 |
| `src/components/git/panel/GitPrContent.vue`        | 新增     | 占位符                                  |
| `src/utils/commit-location.ts`                     | 新增     | 智能提交位置检测 + 缓存                 |
