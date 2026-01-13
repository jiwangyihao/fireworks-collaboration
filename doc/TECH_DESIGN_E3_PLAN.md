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

#### C. AI 服务架构 (E3.3 Completed)

- **AI Utility** (`src/utils/ai.ts`):
  - 纯函数集合，无状态管理。
  - 提供 `generateCommitMessage(diff)`。

#### D. GitHub 集成 (E3.5 Refined)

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

### E3.4 协作面板重构与模块化（约 2 天）

**目标**：解决 `CollaborationControlPanel` 代码臃肿问题，为复杂的 PR 功能铺路，建立可维护的组件架构。

**任务清单**：

- [ ] **组件拆分**
  - `GitChangesTab.vue`: 暂存区、工作区文件列表、提交表单。
  - `GitHistoryTab.vue`: 提交历史列表、查看历史 Diff。
  - `GitPrTab.vue`: PR 创建与管理核心视图。
  - `GitDiffPanel.vue`: 独立的 Diff 查看器容器。
- [ ] **逻辑提取 (Composables)**
  - `useGitChanges`: 管理 status, stage, discard, ignore 逻辑。
  - `useCommitForm`: 管理 type, scope, subject, body 及 AI 生成逻辑。
  - `usePrContext`: 管理当前分支的 PR 状态、关联关系及 GitHub API 交互。
- [ ] **UI 规范化**
  - 统一 Sidebar/Content 布局模式。
  - 统一 Toolbar 操作栏样式。

### E3.5 全功能 PR 协作模式（约 4 天）

**目标**：为 GitHub 小白打造的一站式 PR 管理界面，聚焦单 PR 生命周期。

**核心原则**：

1. **单 PR 聚焦**：只关注当前分支绑定的 PR。
2. **严格单次合并 (One-Shot Branch)**：
   - 规则：若检测到当前分支名已关联过 Merged PR（即使分支被重建），强制锁定，提示用户新建分支。
   - 理由：防止相同分支名导致的 PR 状态混淆，强制培养 "Feature Branch" 的最佳实践。
3. **全功能闭环**：无需离开 IDE 即可完成 Review 交互与合并。

**任务清单**：

- [ ] **后端/服务：GitHub 增强 (`src/utils/github-api.ts`)**
  - **关联查询**：实现 `findPullRequest(branch)`，获取当前分支关联的所有 PR (Open/Merged/Closed)。
  - **高级交互**：新增 `listReviewComments` (代码行级评论), `createReviewComment`, `resolveThread`。
  - **状态映射**：将 GitHub 复杂的 Review 状态 (Dismissed, Changes Requested) 映射为简单的 UI 状态。
- [ ] **前端：归档与锁定机制**
  - **ProjectView 集成**: 在创建分支时预检 PR 状态，拦截已归档分支名。
  - 在 `GitPrTab` 初始化时检查：
    - 若存在 `state: 'merged'` 的 PR -> 显示 "已与上游合并 (Archived)" 状态页，提供 "Delete Branch & Switch to Main" 按钮。
    - 应对同名分支重建坑：通过 KV Store 记录本地分支的创建时间/Head与远程 PR 的关联，双重验证。
- [ ] **前端：Complete PR Detail View**
  - **Header**: Title, Number, Author, Status Badge, Linked Issue。
  - **Timeline 2.0 (Rich Interaction)**:
    - 渲染 Markdown 评论。
    - **Code Reference**: 识别评论中的代码引用，提供悬浮/点击跳转到 Diff。
    - **Suggested Changes**: 渲染 ````suggestion` 块，并提供 "Apply Suggestion" 按钮（通过 Apply Patch 实现）。
  - **Review Dashboard**:
    - 清晰展示 Request Changes 的具体意见。
    - 你的 Review 状态 (Pending/Submitted)。
  - **CI/CD Checks**: 实时展示 GitHub Actions 运行状态 (Pending/Success/Failure)。
- [ ] **前端：Action Bar**
  - **Merge**: 支持 Merge/Squash/Rebase (根据 Repo 设置)。
  - **View Files**: 跳转到 Diff 视图查看所有变更。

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

### 3.3 协作面板组件重构 (E3.4)

> 解决 `CollaborationControlPanel.vue` (1500+ loc) 的代码臃肿问题。

#### A. 目录结构调整

```
src/components/git/
├── panel/
│   ├── GitPanel.vue              # [New] 面板容器 (Modal Wrapper)
│   ├── GitChangesTab.vue         # [New] Tab 1: 变更管理
│   ├── GitHistoryTab.vue         # [New] Tab 2: 提交历史
│   └── GitPrTab.vue              # [New] Tab 3: PR 管理
├── diff/
│   ├── DiffViewer.vue            # [Refactor] 核心 Diff 视图
│   └── DiffOverlay.vue           # [New] 处理 Hunk 操作的覆盖层
└── pr/
    ├── PrTimeline.vue            # [New] 时间线与评论
    ├── PrReviewDashboard.vue     # [New] Review 状态概览
    └── PrChecksWidget.vue        # [New] CI/CD 状态
```

#### B. Composables 拆分

- **`useGitChanges()`**:
  - State: `files`, `stagedFiles`, `diffContent`.
  - Actions: `stage`, `unstage`, `discard`, `refreshStatus`.
- **`useCommitForm()`**:
  - State: `message`, `type`, `scope`, `isAiGenerating`.
  - Actions: `commit`, `generateAiMessage`.
- **`usePrContext(branch)`**:
  - State: `currentPr`, `reviews`, `comments`, `checks`.
  - Actions: `fetchPrDetails`, `submitReview`, `mergePr`.
- **`useBranchLock()`**:
  - Purpose: 实现 "One-Shot Branch" 逻辑。
  - Logic: 检查 KV Store 与 Remote 状态，决定是否锁定 PR 创建。

### 3.4 全功能 PR 协作模式 (E3.5)

#### A. 核心业务流程：One-Shot Branch 锁定

1. **入口拦截 (Fail Fast)**:
   - 在 `ProjectView` 创建新分支 Worktree 时，实时检测输入的分支名。
   - 若 `findPullRequest(branchName, 'merged')` 存在记录 -> 标红提示 "该分支名已被归档，请使用新名称"。
2. **初始化检查 (兜底)**:
   - 获取当前分支 `currentBranch`。
   - 调用 `github.findPullRequest(currentBranch, state='all')`。
   - 调用 `kv.get('branch_pr_map')` (本地缓存)。
3. **状态判定**:
   - **Case 1: 已有 Merged PR**:
     - UI 显示归档视图："分支任务已完成"。
     - 禁用 Create/Edit。
     - 提示 "Delete Branch"。
     - **分辨重建分支**: 若 GitHub 返回 Merged PR，但 KV Store 中该分支的 `created_at` 晚于 PR 的 `merged_at`，说明是**同名重建**。
     - **处理策略**: 依然执行锁定。原则：**分支名即身份**。一旦该名字均关联过 Merged PR，该名字即被视为"已消费"。
   - **Case 2: 无 PR**:
     - 显示 Create PR 表单。
   - **Case 3: Open PR**:
     - 显示 PR 详情视图。

#### B. GitHub API 增强设计

需在 `src/utils/github-api.ts` 补充：

````typescript
// 获取 Review 级评论 (Diff Comments)
async function listReviewComments(
  owner,
  repo,
  pullNumber
): Promise<ReviewComment[]>;

// 获取 Checks (GitHub Actions)
async function listCheckRuns(owner, repo, ref): Promise<CheckRun[]>;

// 提交 Review
async function submitReview(
  owner,
  repo,
  pullNumber,
  event: "APPROVE" | "REQUEST_CHANGES" | "COMMENT",
  body?
): Promise<any>;

// 应用 Suggestion (高级)
// 1. 获取 comment 所在的 diff hunk
// 2. 解析 ```suggestion 块
// 3. 本地应用 patch
// 4. commit & push
async function applySuggestion(file, suggestionContent): Promise<void>;
````

#### C. Timeline 交互设计

- **Markdown 渲染**: 使用 `markdown-it` 渲染评论内容。
- **Diff 引用跳转**:
  - 评论数据中包含 `path`, `line`, `side`.
  - 点击文件名/行号 -> 打开 `DiffViewer` -> 滚动到对应行 -> 高亮。
- **实时性**:
  - 简单的 30s 轮询机制刷新 Timeline 和 Status。

#### D. PR Tab 布局重构 (Layout Redesign)

> 解决原布局将 PR 表单挤压在侧边栏的不合理设计。采用 **Meta-Sidebar + Main-Content** 模式。

- **Side Panel (col-span-3)**: 聚焦 **"元数据与状态"**
  - **顶部**: `SyncStatusWidget` (保留，提供 Push/Pull 入口)。
  - **中部 (Context)**:
    - **Create Mode**: 显示 "PR 准备清单" (Branch Check, Push Check) 或简要的 Guidelines。
    - **Detail Mode**: **Reviewers 列表** (状态图标), **Checks 概览** (CI 状态), Labels, Assignees。
    - **Archived Mode**: 只读的 Merge Commit 信息。
  - **底部**: `Action Bar` (Merge 按钮 / Create 按钮的辅助入口)。

- **Main Content (col-span-9)**: 聚焦 **"内容生产与消费"**
  - **Create Mode**:
    - 全宽表单：Title Input + Markdown Body Editor (支持 Preview)。
    - 大号 "Create Pull Request" 主按钮。
  - **Detail Mode**:
    - **Header**: PR Title (Large), Status Badge, Author Info。
    - **Tabs**:
      - **Conversation**: 完整的时间线与评论流 (类似 GitHub)。
      - **Files Changed**: 本次 PR 的文件变更列表与 Diff 视图。

### 3.5 AI 工具函数 (E3.3 Completed)

> 已完成，代码位于 `src/utils/ai.ts`。

### 3.6 状态管理模型更新 (`src/stores/git.ts`)

```typescript
interface GitState {
  // ... existing fields

  // E3.5 PR Context
  activePr: {
    data: PullRequest;
    reviews: Review[];
    checks: CheckRun[];
    isLocked: boolean; // One-Shot Lock
  } | null;
}
```

### 3.7 关键交互流程设计 (Updated)

#### 1. 打开协作面板

- 挂载 `GitPanel` -> 初始化 `useGitStore` -> 判定 `activeTab`。

#### 2. PR 创建 (Create PR)

- `GitPrTab` 检查无关联 PR -> 显示 Form。
- 用户填写 -> Click Create -> `usePrContext.create()`。
- 成功后 -> 写入 KV Store (`branch_name` -> `pr_id`) -> 切换视图至 Detail Mode。

#### 3. PR 详情与 Review

- 自动轮询 Checks 状态。
- 用户在 Timeline 看到 "Changes Requested" -> 点击跳转代码 -> 修改 -> Commit -> Push。
- Push 后自动触发 GitHub重新运行 Checks -> 轮询检测到 Status 变更为 Running。

#### 4. 合并 (Merge)

- 当 `mergeable=true` && `checks=success` && `reviews=approved` -> Merge 按钮点亮。
- 点击 Merge -> 调用 API -> 成功 -> 切换至 Archived Mode -> 提示删除分支。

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
