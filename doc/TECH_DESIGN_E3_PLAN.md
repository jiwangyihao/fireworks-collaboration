# E3 阶段细化路线图与开发计划（Git 协作增强与工程化）

> 本文档将 E3 阶段「Git 协作增强」拆解为可执行的任务清单，实现完整的提交工作流、冲突可视化解决，并引入 E2E 测试以保障稳定性。

---

## 0. 目标、范围与成功标准

### 目标

- **完善 Git 工作流**：提供图形化的暂存、提交、推送、拉取体验，降低非技术用户使用 Git 的门槛。
- **可视化冲突解决**：当协同产生冲突时，提供直观的 UI 辅助用户解决，避免命令行操作。
- **工程化质量保障**：引入 Playwright 端到端测试，建立自动化测试基准。
- **性能优化**：解决大文件/长列表场景下的性能瓶颈。

### 范围

**包含（E3）**

| 模块             | 说明                                                                   |
| :--------------- | :--------------------------------------------------------------------- |
| **Git 提交面板** | 文件暂存/取消暂存 (`git add/reset`)、提交信息输入、提交 (`git commit`) |
| **PR 工作流**    | 本地提交 -> Push 自 Fork -> 创建 PR -> 自动追踪状态 -> 合并后清理      |
| **同步控制台**   | Push/Pull (同步 Fork 与 Upstream)、领先/落后提交数显示                 |
| **Diff 视图**    | 查看工作区变更（Unstaged）和暂存区变更（Staged）的差异                 |
| **冲突解决 UI**  | 冲突文件列表、Accept Current/Incoming 操作、冲突标记高亮               |
| **E2E 测试框架** | Playwright 环境搭建、关键路径自动化测试用例                            |
| **性能优化**     | 虚拟滚动 (Virtual Scroll)、大文件分片加载                              |

**不包含（推迟）**

| 模块                    | 推迟至            |
| :---------------------- | :---------------- |
| **Git 分支管理高级 UI** | E5 (除基础切换外) |
| **Git Blame/History**   | E5                |
| **实时协同 (Yjs/CRDT)** | 未来规划          |

### 成功标准

1. 用户可以完成 "修改 -> 暂存 -> 提交 -> 推送" 的完整闭环，无需离开编辑器。
2. 遇到 Git 冲突时，系统能识别并在 UI 中提示，用户可通过点击按钮选择保留哪一方。
3. Playwright 测试能够在 CI 或本地环境中稳定运行，覆盖核心编辑与 Git 流程。
4. 编辑器在加载大型文档树（>1000 节点）时无明显卡顿。

---

## 1. 技术方案设计

### 1.1 架构扩展

#### A. 后端能力扩展 (`src-tauri/app/commands/git.rs`)

现有后端已支持基础 Git 操作，需新增以下能力：

- `git_diff`: 获取文件的具体变更内容（Diff Patch），支持 Staged vs Head 和 Workdir vs Staged。
- `git_resolve`: 标记文件冲突已解决（`git add`）。
- `git_status` (增强): 确保能明确返回冲突类型（Ours/Theirs）。

#### B. 前端组件设计

```
src/components/git/
├── GitStatusIndicator.vue        # 顶栏指示器 (状态概览 + 入口)
├── CollaborationControlPanel.vue # [Renamed] 综合协作模态框 (Commit, Sync, PR)
├── PrStatusWidget.vue            # [New] PR 状态追踪组件 (Open/Merged)
├── DiffViewer.vue                # CodeMirror Merge View
├── AICommitPanel.vue             # AI 辅写 (内置于 ControlPanel)
└── ConflictResolver.vue          # 冲突解决视图
```

#### C. AI 服务架构 (E3.5)

- **AI Utility** (`src/utils/ai.ts`):
  - 纯函数集合，无状态管理。
  - 提供 `generateCommitMessage(diff)`。

#### D. GitHub 集成 (E3.6 [New])

- 利用现有 `src/utils/github-api.ts`。
- 新增 `PRService`:
  - `createPR(title, body)`: Push to origin -> Create PR to upstream。
  - `trackPR(prNumber)`: 轮询 PR 状态。
  - `cleanup(branch)`: 删除本地与远程 Fork 分支。

#### E. 状态管理 (`stores/git.ts`)

新增字段：

- `prStatus`: 当前分支关联的 PR 状态。
- `upstreamStatus`: 与主仓库的同步状态。

---

## 2. E3 分阶段与任务清单

### E3.1 基础 Git 工作流 UI（约 3-4 天）

**目标**：实现提交与基础同步。

**任务清单**：

- [ ] **后端：Diff 命令实现**
  - 实现 `git_diff(path: Option<String>, staged: bool)`。
- [ ] **前端：Git Store 搭建**
  - 集成 `git_status`, `git_fetch`。
- [ ] **前端：GitStatusIndicator 组件**
  - 显示变更数，作为面板入口。
- [ ] **前端：CollaborationControlPanel 框架**
  - 替代原 CommitModal。
  - Tab 1: **Changes** (Diff, Stage, Commit, AI Gen)。
  - Tab 2: **Pull Request** (Create, Status, Cleanup)。

### E3.2 PR 工作流与 GitHub 集成 (约 4 天 - [New])

**目标**：在面板中完成 PR 全生命周期管理。

**任务清单**：

- [ ] **服务：GitHub Service 完善**
  - 确保 Auth 流程可用 (Token 管理)。
  - 封装 `createPR` 逻辑：自动 Push -> 调用 Octokit 创建 PR。
- [ ] **前端：PR 创建 UI**
  - 在 ControlPanel 中展示 PR 标题/描述表单。
  - 自动填充 commit message 作为默认描述。
- [x] **前端：PR 状态追踪**
  - Polling PR 状态 (Open/Merged/Closed)。
  - Merged 后提供 "Cleanup" 按钮 (删除分支)。
- [ ] **前端：History UI**
  - Commit 列表展示。
  - 点击 Commit 查看 Diff (Commit vs Parent)。

### E3.3 高级提交功能与 Diff (约 3 天)

**目标**：提供开发者级别的精细提交控制。

**任务清单**：

- [ ] **前端：DiffViewer 组件 (CodeMirror)**
  - CodeMirror Merge View 集成。
- [ ] **前端：Discard Changes**
  - 文件/块级撤销。
- [ ] **AI：Global AI Service 实现**
  - 单例服务，Env 配置。
  - 集成到 ControlPanel 的 Commit Tab。

### E3.4 冲突解决系统（约 4 天）

**目标**：可视化解决合并冲突，替代命令行。

**任务清单**：

- [ ] **后端：冲突检测增强**
  - 完善 `git_status` 返回的冲突详情。
- [ ] **前端：冲突检测逻辑**
  - 当 Pull/Merge 产生冲突时，进入 "冲突解决模式"。
  - 禁用常规提交，锁定界面直至冲突解决。
- [ ] **前端：ConflictResolver 组件**
  - 冲突文件列表。
  - 三路对比视图（Current, Incoming, Result）或简化版（Ours vs Theirs）。
  - 操作按钮：`Accept Current`, `Accept Incoming`, `Keep Both`。
  - 手动编辑：允许在编辑器中直接修补冲突标记（`<<<<<<<`）。
- [ ] **流程串联**
  - 解决所有冲突 -> 自动 Stage -> 提示提交 Merge Commit。

**交付物**：

- 完整的冲突解决工作流界面。

### E3.5 工程化完善 (QA & Perf)（约 3 天）

**目标**：建立长期维护的质量与性能基准。

**任务清单**：

- [ ] **测试：Playwright 集成**
  - 安装 Playwright 及浏览器驱动。
  - 配置 CI/CD 流程（或本地测试脚本）。
- [ ] **测试：关键路径用例编写**
  - E2E 01: 打开应用 -> 加载文档 -> 编辑 -> 保存。
  - E2E 02: 提交工作流（修改 -> Stage -> Commit）。
  - E2E 03: 冲突模拟（两个视窗/进程模拟，可选）。
- [ ] **性能：虚拟滚动 (Virtual Scroll)**
  - 为 `DocumentTree` 文档树引入虚拟滚动，解决 >1000 文件时的渲染卡顿。
  - 优化 `DocumentView` 的重渲染机制。
- [ ] **性能：大文件加载优化**
  - 优化编辑器初始化性能，减少序列化开销。

**交付物**：

- Playwright 测试报告。
- 大文件/多文件场景下的性能测试数据对比。

---

## 3. 详细子模块设计

### 3.1 Git Diff 后端实现 (`src-tauri/src/core/git/default_impl/diff.rs`)

由于 `git2` 不直接返回 Diff String，需手动构建：

- **Staged Diff**: `repo.diff_head_to_index(None)`
- **Unstaged Diff**: `repo.diff_index_to_workdir(None, Some(&mut diff_opts))`
- **Output Format**: 使用 `diff.print(git2::DiffFormat::Patch, ...)` 收集输出流并在 Rust 端拼接为 Unified Diff 格式字符串。

### 3.2 GitHub 集成 (复用 `src/utils/github-api.ts`)

项目现有的 `src/utils/github-api.ts` 已包含完整的 Fork 同步与 PR 创建能力。

- **核心函数复用**:
  - `createPullRequest`: 创建跨仓库合并请求 (利用 `src/utils/github-api.ts`)。
- **上下文假设**:
  - 当前工作区通过 `ProjectView` 初始化，已是合法的 Fork 仓库 Worktree。
  - 无需重复检测 `checkIfForked` 或执行 `syncFork` (由前置流程保证)。
- **逻辑编排**:
  - 在 `CollaborationControlPanel` 中专注于 "Commit -> Push -> Create PR" 流程。

### 3.3 Collaboration Control Panel (`src/components/git/CollaborationControlPanel.vue`)

- **架构**: 全局 Modal，状态由 `useGitStore` 驱动。
- **Diff 集成**:
  - 动态加载 `@codemirror/merge` (需新增依赖)。
  - **View Mode**: 提供 `Unified` (单栏) 和 `Split` (双栏) 切换。
  - **Syntax**: 复用主编辑器的 `lang-markdown` 等高亮配置。

### 3.4 **AI 工具函数** (`src/utils/ai.ts`)

> **配置管理策略**:
>
> - **环境控制**: 不开放给最终用户配置。
> - **开发环境**: 读取 `import.meta.env` (`VITE_AI_API_KEY`, `VITE_AI_ENDPOINT`, `VITE_AI_MODEL`)。
> - **生产环境**: 预留云端下发机制 (Cloud Config)，当前视为硬编码或构建时注入。

```typescript
// 纯函数，不耦合 Store
export async function generateCommitMessage(
  diff: string,
  config: { endpoint: string; model: string; apiKey: string }
): Promise<string> {
  const prompt = `...`; // (同上)

  // 示例: 适配 OpenAI 格式接口
  const response = await fetch(config.endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [{ role: "user", content: prompt }],
      temperature: 0.2,
    }),
  });
  // ... Error handling & parsing
}
```

### 3.5 前端组件架构细化

> **UI 规范**: 全面复用 `src/components` 下的基础组件及 DaisyUI 样式类。所有新组件必需遵循以下映射表：
>
> - **Containers**: `BaseCard` (for widgets/sections), `BaseModal` (for dialogs)
> - **Navigation**: `tabs tabs-lifted`, `BaseMenu` (for lists/trees)
> - **Icons**: `BaseIcon` (Iconify support)
> - **Actions**: `btn`, `join join-item`
> - **Feedback**: `alert`, `BaseBadge`, `steps`, `loading loading-spinner`

#### GitStatusIndicator (`src/components/git/GitStatusIndicator.vue`)

- **Visual**: 组合式徽章。
- **Template**:
  ```html
  <div class="join items-center cursor-pointer" @click="start">
    <!-- Branch Name -->
    <div class="join-item badge badge-ghost gap-2 h-8">
      <BaseIcon icon="lucide:git-branch" size="xs" />
      {{ currentBranch }}
    </div>
    <!-- Status Counter (Combined) -->
    <div v-if="hasChanges" class="join-item badge badge-neutral h-8 gap-2">
      <span v-if="summary.modified" class="text-warning"
        >+{{ summary.modified }}</span
      >
      <span v-if="summary.staged" class="text-success"
        >✓{{ summary.staged }}</span
      >
    </div>
  </div>
  ```

````

#### CollaborationControlPanel (`src/components/git/CollaborationControlPanel.vue`)

- **Container**: `BaseModal` (size="lg", class="w-11/12 max-w-5xl").
- **Layout**:
  - **Tabs**: `<div role="tablist" class="tabs tabs-lifted">`.
  - **Content Area**: `bg-base-100 border-base-300 rounded-box p-6`.
- **Tab 1: Changes (Diff & Commit)**
  - **Grid**: `grid grid-cols-12 gap-4 h-[600px]`.
  - **Left (File Tree) - col-span-3**:
    - `BaseMenu` (class="bg-base-200 w-full rounded-box").
    - Item: `<label class="label cursor-pointer"><span class="label-text">file.txt</span><input type="checkbox" class="checkbox checkbox-sm" /></label>`.
  - **Right (Diff & Input) - col-span-9**:
    - **Toolbar**: `<div class="join mb-2"><button class="join-item btn btn-sm">Split</button>...</div>`.
    - **Commit Box**: `BaseCard` (padding="sm") wrapping `<textarea class="textarea textarea-bordered w-full" placeholder="Type(scope): Subject"></textarea>` and `<button class="btn btn-primary w-full">Commit</button>`.

#### DiffViewer (`src/components/git/DiffViewer.vue`)

- **Container**: `BaseCard` (variant="default", class="border border-base-300 overflow-hidden").
- **CodeMirror Integration**:
  - Ensure `.cm-editor` inherits `bg-base-100` and `text-base-content`.
  - Custom theme matching DaisyUI colors.

#### PrStatusWidget (`src/components/git/PrStatusWidget.vue`)

- **Visual**: `BaseCard` (`variant="default"`).
- **Timeline**:
  ```html
  <ul class="steps steps-vertical w-full">
    <li class="step step-primary">Created</li>
    <li class="step">CI Checks (Running)</li>
    <li class="step">Merged</li>
  </ul>
  ```
- **State Badge**: `<div class="badge badge-lg badge-info gap-2"><span class="loading loading-spinner loading-xs"></span> Open</div>`.

#### ConflictResolver (`src/components/git/ConflictResolver.vue`)

- **Banner**:
  ```html
  <div role="alert" class="alert alert-warning mb-4">
    <BaseIcon icon="lucide:alert-triangle" />
    <span>Conflict Detected in {{ filename }}</span>
  </div>
  ```
- **Actions Bar**: `<div class="navbar bg-base-200 rounded-box">`.
  - "Accept Ours": `<button class="btn btn-success btn-sm text-white">Accept Current</button>`.
  - "Accept Theirs": `<button class="btn btn-info btn-sm text-white">Accept Incoming</button>`.
  - "Mark Resolved": `<button class="btn btn-outline btn-sm">Mark Resolved</button>`.

### 3.6 状态管理模型 (`src/stores/git.ts`)

```typescript
interface GitState {
  // 仓库状态
  isRepo: boolean;
  currentBranch: string;
  branches: BranchInfo[];

  // 文件状态
  files: GitFileStatus[]; // { path, status: 'modified'|'staged'|..., conflict?: 'ours'|'theirs' }

  // 同步状态
  ahead: number;
  behind: number;
  trackingBranch: string | null;

  // PR 状态 (Optional)
  pr: {
    id: number;
    url: string;
    state: 'open' | 'merged' | 'closed';
    checkStatus: 'pending' | 'success' | 'failure';
  } | null;

  // UI 状态
  isPanelOpen: boolean;
  activeTab: 'changes' | 'pr';
  isLoading: boolean;
}

actions: {
  async init(); // 检测并初始化
  async refresh(); // 并行执行 status, branch, fetch
  async stageFile(path: string);
  async unstageFile(path: string);
  async commit(message: string);
  async generateAiCommitMessage() {
    // 1. 获取 diff
    // 2. 获取 Env Config (import.meta.env)
    // 3. 调用 generateCommitMessage(diff, { endpoint, model, apiKey })
    // 4. 填充 commitMessage
  }
  async push();
  async pull();
  async createPR(payload);
}
```

### 3.7 关键交互流程设计

#### 1. 打开协作面板

1. 用户点击顶栏 `GitStatusIndicator`。
2. 调用 `useGitStore().openControlPanel()`。
3. Store 设置 `isPanelOpen = true`。
4. 触发 `refresh()`：并行调用 `git_status`, `git_fetch` (更新当前分支与 Remote 的 ahead/behind 状态)。
5. `CollaborationControlPanel` 挂载，显示 Loading 直至状态返回。

#### 2. 提交工作流 (Commit)

1. 用户在 `ChangesTab` 勾选文件 (更新 `stagedFiles` set)。
2. 用户输入提交信息 (或点击 AI Generate)。
3. 用户点击 "提交"。
4. Store 调用 `commit(message)`：
   - loading = true
   - Rust `git_add` (for staged files)
   - Rust `git_commit`
   - refresh()
   - loading = false
5. 若成功，清空 `commitMessage`，提示 Toast "提交成功"。

#### 3. PR 创建工作流

1. 用户切换到 `PRTab`。
2. 填写 Title/Body (默认填充 last commit message)。
3. 点击 "Create Pull Request"。
4. Store 调用 `createPR(payload)`：
   - loading = true
   - Rust `git_push` (推送到 Origin/Fork)
   - GitHub API `createPullRequest` (Head: fork:branch, Base: upstream:main)
   - loading = false
5. 成功后切换 Store `prStatus` 为 'open'，显示 PR 链接和状态追踪视图。

### 3.8 E2E 测试策略 (Playwright)

#### 环境搭建

1. **初始化**: `npm init playwright@latest` (TypeScript, test folder: `tests/e2e`).
2. **Config (`playwright.config.ts`)**:
   ```typescript
   export default defineConfig({
     webServer: {
       command: "npm run dev",
       port: 1420,
       reuseExistingServer: !process.env.CI,
     },
     use: {
       baseURL: "http://localhost:1420",
     },
   });
   ```
3. **Fixture**: 使用 `test/fixtures.ts` 封装临时的 Git 仓库创建逻辑，确保测试隔离。

#### 关键场景 (`tests/e2e/git.spec.ts`)

- **Commit Flow**: Modify File -> Check Status -> Stage -> Commit -> Verify Log.
- **Conflict UI**: Mock conflicted file state -> Verify `ConflictResolver` is visible.

### 3.9 冲突解决技术实现 (Conflict Resolution)

#### 后端检测 (`src-tauri/src/core/git/default_impl/status.rs`)

- **Conflict Detection**:
  - `git2::StatusOptions` 开启 `include_unmodified(true)` 以获取完整状态。
  - 检查 `status.contains(git2::Status::CONFLICTED)`.
  - 具体的冲突类型 (Ours/Theirs/Both) 需通过 `index.get_path(path, stage)` 判定:
    - Stage 1: Ancestor
    - Stage 2: Ours
    - Stage 3: Theirs
  - 增强 `git_status` 返回结构，新增 `conflict_details: Option<{ ours: bool, theirs: bool }>`。

#### 前端交互 (`ConflictResolver.vue`)

- **State**:
  - 监听 `gitStore.files` 中状态为 `conflicted` 的文件。
- **Resolution Strategy**:
  - **Accept Ours (`--ours`)**:
    - Backend: `git checkout --ours <path>` && `git add <path>`.
  - **Accept Theirs (`--theirs`)**:
    - Backend: `git checkout --theirs <path>` && `git add <path>`.
  - **Manual Resolve**:
    - 用户手动编辑文件移除 `<<<<<<<` 标记。
    - 点击 "Mark as Resolved" -> Backend `git add <path>`.

### 3.10 性能优化方案 (Performance)

#### 虚拟滚动 (Virtual Scroll)

- **场景**: `DocumentTree` (文档树) 和 `CollaborationControlPanel` (Git 文件列表)。
- **实现**: 使用 `@vueuse/core` 的 `useVirtualList`。
- **策略**:
  - 固定列表项高度 (e.g., 32px)。
  - 仅渲染 viewport 内可见的 DOM 节点。
  - 缓冲区 (Overscan) 设置为 10-20 项以平滑滚动。

#### Git 操作性能

- **Status/Diff 缓存**:
  - 仅在 Window Focus 或手动触发时调用 `git_status`。
  - `git_diff` 为昂贵操作，仅在用户点击具体文件时**按需懒加载** (Lazy Load)，避免一次性计算所有文件的 Diff。
- **大文件防护**:
  - 前端检测 Diff 文本长度。若 > 500KB，显示 "File too large to display diff"，仅提供 "Open File" 按钮。

## 4. 风险与缓解

| 风险点                 | 等级 | 缓解措施                                                                   |
| :--------------------- | :--- | :------------------------------------------------------------------------- |
| **冲突逻辑复杂**       | 高   | 初期仅提供 "Accept Ours/Theirs" 简化策略，文本级合并留给高级用户手动操作。 |
| **Monaco Diff 体积大** | 中   | 考虑使用轻量级 `diff2html` 或按需异步加载 Monaco。                         |
| **Git 锁竞争**         | 中   | 后端已实现任务队列，确保 Git 操作串行化。前端需添加 Loading 状态遮罩。     |
````
