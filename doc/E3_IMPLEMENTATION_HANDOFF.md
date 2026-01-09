# E3 阶段实施交接文档（Git 协作基础工作流）

> 本文档记录 E3 阶段（截止到 E3.1）的实施成果，包括 Git 差异对比、状态管理、提交工作流以及工程化 UI 组件的实现。

---

## 1. 实施概述

**阶段目标**：建立基于 Git 的协作基础，实现文件状态监控、差异对比（Diff）、暂存/提交（Stage/Commit）工作流，并集成 GitHub Desktop 风格的现代化 UI。

**完成内容**：E3.1 基础 Git 工作流 UI

**状态**：✅ 已完成

---

## 2. 交付物清单

### 2.1 后端命令（Rust/Tauri）

| 文件                                          | 说明                              |
| --------------------------------------------- | --------------------------------- |
| `src-tauri/src/app/commands/git.rs`           | Git 核心命令模块（Status/Commit） |
| `src-tauri/src/core/git/default_impl/diff.rs` | Git Diff 命令实现                 |
| `src-tauri/src/app/commands/vitepress.rs`     | 预览目录 Git 忽略策略修复         |

### 2.2 前端 Store 层

| 文件                | 说明                        |
| ------------------- | --------------------------- |
| `src/stores/git.ts` | Git 状态管理（Pinia Store） |

### 2.3 UI 组件

| 文件                                               | 说明                                |
| -------------------------------------------------- | ----------------------------------- |
| `src/components/git/CollaborationControlPanel.vue` | 协作控制面板（GitHub Desktop 风格） |
| `src/components/git/DiffViewer.vue`                | 差异对比器（基于 Monaco Editor）    |
| `src/components/git/GitStatusIndicator.vue`        | 顶部导航栏状态指示器                |

### 2.4 工具与配置

| 文件              | 说明                          |
| ----------------- | ----------------------------- |
| `src/utils/ai.ts` | AI 提交信息生成工具（Stub）   |
| `vite.config.ts`  | Monaco Editor Worker 插件配置 |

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
