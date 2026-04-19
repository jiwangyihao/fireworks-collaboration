# Doc Structure Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将现有 `doc/` 与 `doc-archive/` 文档真实迁移到 `docs/` 命名空间，修复导航与失效引用，并为 `docs/superpowers/` 预留稳定边界。

**Architecture:** 本次迁移遵循“先建骨架，再用 `git mv` 做可追踪迁移，再统一修正文档导航与失效引用，最后审计并删除旧目录”的流程。引用修复按“是否承担当前导航职责”判定，而不是只修 Markdown link，从而统一处理 Markdown 链接、`file:///` 链接、inline code 路径、表格、交付物清单和 archive 中仍承担导航作用的文本。

**Tech Stack:** Git worktree、PowerShell、Markdown、`git mv`、`rg`

---

## Preconditions

- 工作目录固定为 `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\doc-structure-migration`。
- 执行阶段必须继续使用子代理按 task 边界推进，不得切回 inline `executing-plans`。
- 所有文件迁移优先使用 `git mv`，不要删除后重建同名文件。
- 本任务不创建 git commit；只有用户显式要求时才提交。
- 这是文档结构迁移任务，验证以路径审计、链接审计和 `git status` 为准；不要把当前 worktree 里已有的 `pnpm test` 基线失败当成此任务的完成门槛。

## File Structure

**Create**
- `docs/README.md`
- `docs/superpowers/plans/`
- `docs/superpowers/reviews/`
- `docs/superpowers/summaries/`
- `docs/archive/editor/design/`
- `docs/archive/editor/handoffs/`
- `docs/archive/editor/reference/`
- `docs/archive/fundamental/design/`
- `docs/archive/fundamental/handoffs/`
- `docs/archive/fundamental/reference/`
- `docs/editor/design/`
- `docs/editor/handoffs/`
- `docs/editor/reference/`
- `docs/examples/`
- `docs/fundamental/design/`
- `docs/fundamental/handoffs/`
- `docs/fundamental/reference/`

**Move From `doc/`**
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_MP0_PLAN.md` -> `docs/fundamental/design/mp0-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_MP1_PLAN.md` -> `docs/fundamental/design/mp1-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P2_PLAN.md` -> `docs/fundamental/design/p2-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P3_PLAN.md` -> `docs/fundamental/design/p3-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P4_PLAN.md` -> `docs/fundamental/design/p4-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P5_PLAN.md` -> `docs/fundamental/design/p5-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P6_PLAN.md` -> `docs/fundamental/design/p6-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P7_PLAN.md` -> `docs/fundamental/design/p7-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P8_PLAN.md` -> `docs/fundamental/design/p8-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_git2rs.md` -> `docs/fundamental/design/git2rs-design.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TESTS_REFACTOR_PLAN.md` -> `docs/fundamental/design/tests-refactor-plan.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/MP0_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/mp0-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/MP1_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/mp1-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/P2_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p2-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/P3_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p3-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/P4_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p4-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/P5_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p5-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/P6_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p6-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/P7_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p7-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/P8_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p8-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/TESTS_REFACTOR_HANDOFF.md` -> `docs/fundamental/handoffs/tests-refactor-handoff.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/IMPLEMENTATION_OVERVIEW.md` -> `docs/fundamental/reference/implementation-overview.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/MODULE_REFACTORING.md` -> `docs/fundamental/reference/module-refactoring.md`
- `doc/FUNDAMENTAL_IMPLEMENTATION/PROXY_CONFIG_GUIDE.md` -> `docs/fundamental/reference/proxy-config-guide.md`
- `doc/TECH_DESIGN_E0_PLAN.md` -> `docs/editor/design/e0-plan.md`
- `doc/TECH_DESIGN_E1_PLAN.md` -> `docs/editor/design/e1-plan.md`
- `doc/TECH_DESIGN_E2_PLAN.md` -> `docs/editor/design/e2-plan.md`
- `doc/TECH_DESIGN_E3_PLAN.md` -> `docs/editor/design/e3-plan.md`
- `doc/EDITOR_DEVELOPMENT_PLAN.md` -> `docs/editor/design/editor-development-plan.md`
- `doc/E0_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e0-handoff.md`
- `doc/E1_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e1-handoff.md`
- `doc/E2_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e2-handoff.md`
- `doc/E3_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e3-handoff.md`
- `doc/MinerU_markdown_Example.md` -> `docs/examples/mineru-markdown-example.md`
- `doc/MinerU_Example.json` -> `docs/examples/mineru-example.json`
- `doc/MinerU_Example_2.json` -> `docs/examples/mineru-example-2.json`

**Move From `doc-archive/`**
- `doc-archive/TECH_DESIGN.md` -> `docs/archive/fundamental/design/legacy-tech-design.md`
- `doc-archive/TECH_DESIGN_P0.md` -> `docs/archive/fundamental/design/p0-design.md`
- `doc-archive/TECH_DESIGN_P1.md` -> `docs/archive/fundamental/design/p1-design.md`
- `doc-archive/TECH_DESIGN_P0_HANDOFF.md` -> `docs/archive/fundamental/handoffs/p0-handoff.md`
- `doc-archive/MANUAL_TESTS.md` -> `docs/archive/fundamental/reference/manual-tests.md`

**Modify**
- `README.md`
- `CONTRIBUTING.md`
- `CHANGELOG.md`
- `docs/README.md`
- `docs/editor/design/e0-plan.md`
- `docs/editor/design/editor-development-plan.md`
- `docs/fundamental/handoffs/tests-refactor-handoff.md`
- `docs/fundamental/design/git2rs-design.md`
- `docs/fundamental/design/p5-plan.md`
- `docs/fundamental/design/p6-plan.md`
- `docs/fundamental/design/p7-plan.md`
- `docs/archive/fundamental/design/legacy-tech-design.md`
- `docs/archive/fundamental/design/p1-design.md`

### Task 1: 建立 `docs/` 骨架和统一导航入口

**Files:**
- Create: `docs/README.md`
- Create: `docs/superpowers/plans/`
- Create: `docs/superpowers/reviews/`
- Create: `docs/superpowers/summaries/`
- Create: `docs/archive/editor/design/`
- Create: `docs/archive/editor/handoffs/`
- Create: `docs/archive/editor/reference/`
- Create: `docs/archive/fundamental/design/`
- Create: `docs/archive/fundamental/handoffs/`
- Create: `docs/archive/fundamental/reference/`
- Create: `docs/editor/design/`
- Create: `docs/editor/handoffs/`
- Create: `docs/editor/reference/`
- Create: `docs/examples/`
- Create: `docs/fundamental/design/`
- Create: `docs/fundamental/handoffs/`
- Create: `docs/fundamental/reference/`

- [ ] **Step 1: 记录骨架缺失基线**

Run:

```powershell
@(
  'docs/README.md',
  'docs/fundamental/design',
  'docs/fundamental/handoffs',
  'docs/fundamental/reference',
  'docs/editor/design',
  'docs/editor/handoffs',
  'docs/editor/reference',
  'docs/examples',
  'docs/archive/fundamental/design',
  'docs/archive/fundamental/handoffs',
  'docs/archive/fundamental/reference',
  'docs/archive/editor/design',
  'docs/archive/editor/handoffs',
  'docs/archive/editor/reference',
  'docs/superpowers/plans',
  'docs/superpowers/reviews',
  'docs/superpowers/summaries'
) | ForEach-Object { "{0} => {1}" -f $_, (Test-Path $_) }
```

Expected: `docs/superpowers/specs/` 已存在；其余路径多数为 `False`。

- [ ] **Step 2: 创建目录骨架**

Run:

```powershell
@(
  'docs/archive/editor/design',
  'docs/archive/editor/handoffs',
  'docs/archive/editor/reference',
  'docs/archive/fundamental/design',
  'docs/archive/fundamental/handoffs',
  'docs/archive/fundamental/reference',
  'docs/editor/design',
  'docs/editor/handoffs',
  'docs/editor/reference',
  'docs/examples',
  'docs/fundamental/design',
  'docs/fundamental/handoffs',
  'docs/fundamental/reference',
  'docs/superpowers/plans',
  'docs/superpowers/reviews',
  'docs/superpowers/summaries'
) | ForEach-Object { New-Item -ItemType Directory -Path $_ -Force | Out-Null }
```

- [ ] **Step 3: 写入 `docs/README.md` 初稿**

Create `docs/README.md` with:

```md
# Documentation Index

## Active Project Docs

### Fundamental
- `fundamental/design/`: 基础实现、传输栈、测试重构等阶段设计与路线图。
- `fundamental/handoffs/`: 基础能力实现交接、回退说明与收尾材料。
- `fundamental/reference/`: 长期维护的概览、指南和操作参考。

### Editor
- `editor/design/`: 编辑器阶段设计与发展计划。
- `editor/handoffs/`: 编辑器实现交接与回退说明。
- `editor/reference/`: 编辑器长期参考资料。

### Examples
- `examples/`: 示例 Markdown 与 JSON 资产。

## Historical Docs

- `archive/fundamental/design/`: 历史基础设计稿。
- `archive/fundamental/handoffs/`: 历史基础交接稿。
- `archive/fundamental/reference/`: 历史手测与参考资料。

## Superpowers Process Docs

- `superpowers/specs/`: 设计文档。
- `superpowers/plans/`: 实施计划。
- `superpowers/reviews/`: 审查记录。
- `superpowers/summaries/`: 过程总结。

> `docs/README.md` 只负责 `docs/` 命名空间内的统一导航；仓库总入口仍然是根目录 `README.md`。
```

- [ ] **Step 4: 骨架校验**

Run:

```powershell
Get-ChildItem docs -Depth 3 | Select-Object FullName
```

Expected: 能看到 `docs/README.md`、`docs/fundamental/*`、`docs/editor/*`、`docs/examples/`、`docs/archive/*`、`docs/superpowers/specs|plans|reviews|summaries/`。

### Task 2: 迁移示例与历史文档

**Files:**
- Move: `doc/MinerU_markdown_Example.md` -> `docs/examples/mineru-markdown-example.md`
- Move: `doc/MinerU_Example.json` -> `docs/examples/mineru-example.json`
- Move: `doc/MinerU_Example_2.json` -> `docs/examples/mineru-example-2.json`
- Move: `doc-archive/TECH_DESIGN.md` -> `docs/archive/fundamental/design/legacy-tech-design.md`
- Move: `doc-archive/TECH_DESIGN_P0.md` -> `docs/archive/fundamental/design/p0-design.md`
- Move: `doc-archive/TECH_DESIGN_P1.md` -> `docs/archive/fundamental/design/p1-design.md`
- Move: `doc-archive/TECH_DESIGN_P0_HANDOFF.md` -> `docs/archive/fundamental/handoffs/p0-handoff.md`
- Move: `doc-archive/MANUAL_TESTS.md` -> `docs/archive/fundamental/reference/manual-tests.md`

- [ ] **Step 1: 记录示例与 archive 基线**

Run:

```powershell
git ls-files "doc/MinerU*" "doc-archive/*"
```

Expected: 输出 8 个文件路径。

- [ ] **Step 2: 执行 `git mv`**

Run:

```powershell
git mv "doc/MinerU_markdown_Example.md" "docs/examples/mineru-markdown-example.md"
git mv "doc/MinerU_Example.json" "docs/examples/mineru-example.json"
git mv "doc/MinerU_Example_2.json" "docs/examples/mineru-example-2.json"
git mv "doc-archive/TECH_DESIGN.md" "docs/archive/fundamental/design/legacy-tech-design.md"
git mv "doc-archive/TECH_DESIGN_P0.md" "docs/archive/fundamental/design/p0-design.md"
git mv "doc-archive/TECH_DESIGN_P1.md" "docs/archive/fundamental/design/p1-design.md"
git mv "doc-archive/TECH_DESIGN_P0_HANDOFF.md" "docs/archive/fundamental/handoffs/p0-handoff.md"
git mv "doc-archive/MANUAL_TESTS.md" "docs/archive/fundamental/reference/manual-tests.md"
```

- [ ] **Step 3: 校验移动结果**

Run:

```powershell
@(
  'docs/examples/mineru-markdown-example.md',
  'docs/examples/mineru-example.json',
  'docs/examples/mineru-example-2.json',
  'docs/archive/fundamental/design/legacy-tech-design.md',
  'docs/archive/fundamental/design/p0-design.md',
  'docs/archive/fundamental/design/p1-design.md',
  'docs/archive/fundamental/handoffs/p0-handoff.md',
  'docs/archive/fundamental/reference/manual-tests.md'
) | ForEach-Object { "{0} => {1}" -f $_, (Test-Path $_) }
```

Expected: 全部为 `True`。

### Task 3: 迁移 Fundamental 文档

**Files:**
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_MP0_PLAN.md` -> `docs/fundamental/design/mp0-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_MP1_PLAN.md` -> `docs/fundamental/design/mp1-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P2_PLAN.md` -> `docs/fundamental/design/p2-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P3_PLAN.md` -> `docs/fundamental/design/p3-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P4_PLAN.md` -> `docs/fundamental/design/p4-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P5_PLAN.md` -> `docs/fundamental/design/p5-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P6_PLAN.md` -> `docs/fundamental/design/p6-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P7_PLAN.md` -> `docs/fundamental/design/p7-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P8_PLAN.md` -> `docs/fundamental/design/p8-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_git2rs.md` -> `docs/fundamental/design/git2rs-design.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TESTS_REFACTOR_PLAN.md` -> `docs/fundamental/design/tests-refactor-plan.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/MP0_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/mp0-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/MP1_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/mp1-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/P2_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p2-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/P3_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p3-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/P4_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p4-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/P5_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p5-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/P6_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p6-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/P7_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p7-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/P8_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/p8-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/TESTS_REFACTOR_HANDOFF.md` -> `docs/fundamental/handoffs/tests-refactor-handoff.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/IMPLEMENTATION_OVERVIEW.md` -> `docs/fundamental/reference/implementation-overview.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/MODULE_REFACTORING.md` -> `docs/fundamental/reference/module-refactoring.md`
- Move: `doc/FUNDAMENTAL_IMPLEMENTATION/PROXY_CONFIG_GUIDE.md` -> `docs/fundamental/reference/proxy-config-guide.md`

- [ ] **Step 1: 记录 Fundamental 基线**

Run:

```powershell
git ls-files "doc/FUNDAMENTAL_IMPLEMENTATION/*"
```

Expected: 输出 24 个文件路径。

- [ ] **Step 2: 执行 `git mv`**

Run:

```powershell
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_MP0_PLAN.md" "docs/fundamental/design/mp0-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_MP1_PLAN.md" "docs/fundamental/design/mp1-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P2_PLAN.md" "docs/fundamental/design/p2-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P3_PLAN.md" "docs/fundamental/design/p3-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P4_PLAN.md" "docs/fundamental/design/p4-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P5_PLAN.md" "docs/fundamental/design/p5-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P6_PLAN.md" "docs/fundamental/design/p6-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P7_PLAN.md" "docs/fundamental/design/p7-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_P8_PLAN.md" "docs/fundamental/design/p8-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TECH_DESIGN_git2rs.md" "docs/fundamental/design/git2rs-design.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TESTS_REFACTOR_PLAN.md" "docs/fundamental/design/tests-refactor-plan.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/MP0_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/mp0-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/MP1_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/mp1-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/P2_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/p2-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/P3_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/p3-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/P4_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/p4-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/P5_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/p5-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/P6_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/p6-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/P7_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/p7-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/P8_IMPLEMENTATION_HANDOFF.md" "docs/fundamental/handoffs/p8-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/TESTS_REFACTOR_HANDOFF.md" "docs/fundamental/handoffs/tests-refactor-handoff.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/IMPLEMENTATION_OVERVIEW.md" "docs/fundamental/reference/implementation-overview.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/MODULE_REFACTORING.md" "docs/fundamental/reference/module-refactoring.md"
git mv "doc/FUNDAMENTAL_IMPLEMENTATION/PROXY_CONFIG_GUIDE.md" "docs/fundamental/reference/proxy-config-guide.md"
```

- [ ] **Step 3: 校验移动结果**

Run:

```powershell
git diff --name-status -- docs/fundamental
```

Expected: 以 `R` 为主，目标路径全部落到 `docs/fundamental/design|handoffs|reference/`。

### Task 4: 迁移 Editor 文档

**Files:**
- Move: `doc/TECH_DESIGN_E0_PLAN.md` -> `docs/editor/design/e0-plan.md`
- Move: `doc/TECH_DESIGN_E1_PLAN.md` -> `docs/editor/design/e1-plan.md`
- Move: `doc/TECH_DESIGN_E2_PLAN.md` -> `docs/editor/design/e2-plan.md`
- Move: `doc/TECH_DESIGN_E3_PLAN.md` -> `docs/editor/design/e3-plan.md`
- Move: `doc/EDITOR_DEVELOPMENT_PLAN.md` -> `docs/editor/design/editor-development-plan.md`
- Move: `doc/E0_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e0-handoff.md`
- Move: `doc/E1_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e1-handoff.md`
- Move: `doc/E2_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e2-handoff.md`
- Move: `doc/E3_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e3-handoff.md`

- [ ] **Step 1: 记录 Editor 基线**

Run:

```powershell
git ls-files "doc/TECH_DESIGN_E*.md" "doc/EDITOR_DEVELOPMENT_PLAN.md" "doc/E*_IMPLEMENTATION_HANDOFF.md"
```

Expected: 输出 9 个文件路径。

- [ ] **Step 2: 执行 `git mv`**

Run:

```powershell
git mv "doc/TECH_DESIGN_E0_PLAN.md" "docs/editor/design/e0-plan.md"
git mv "doc/TECH_DESIGN_E1_PLAN.md" "docs/editor/design/e1-plan.md"
git mv "doc/TECH_DESIGN_E2_PLAN.md" "docs/editor/design/e2-plan.md"
git mv "doc/TECH_DESIGN_E3_PLAN.md" "docs/editor/design/e3-plan.md"
git mv "doc/EDITOR_DEVELOPMENT_PLAN.md" "docs/editor/design/editor-development-plan.md"
git mv "doc/E0_IMPLEMENTATION_HANDOFF.md" "docs/editor/handoffs/e0-handoff.md"
git mv "doc/E1_IMPLEMENTATION_HANDOFF.md" "docs/editor/handoffs/e1-handoff.md"
git mv "doc/E2_IMPLEMENTATION_HANDOFF.md" "docs/editor/handoffs/e2-handoff.md"
git mv "doc/E3_IMPLEMENTATION_HANDOFF.md" "docs/editor/handoffs/e3-handoff.md"
```

- [ ] **Step 3: 校验移动结果**

Run:

```powershell
git diff --name-status -- docs/editor
```

Expected: 以 `R` 为主，目标路径全部落到 `docs/editor/design|handoffs/`。

### Task 5: 重写根导航和 `docs/README.md`

**Files:**
- Modify: `README.md`
- Modify: `CONTRIBUTING.md`
- Modify: `CHANGELOG.md`
- Modify: `docs/README.md`

- [ ] **Step 1: 记录根导航中的旧路径命中**

Run:

```powershell
rg -n "doc/|doc-archive/" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md
```

Expected: `README.md`、`CONTRIBUTING.md`、`CHANGELOG.md` 命中旧路径；`docs/README.md` 不应命中旧路径。

- [ ] **Step 2: 更新 `README.md` 的路径与导航段落**

Apply the following intent exactly:

```md
- 把“详细设计与交接文档位于 `doc/` 目录”改成“详细设计与交接文档位于 `docs/` 目录”。
- 把 `doc/IMPLEMENTATION_OVERVIEW.md` 改成 `docs/fundamental/reference/implementation-overview.md`。
- 把 `doc/TESTS_REFACTOR_HANDOFF.md` 改成 `docs/fundamental/handoffs/tests-refactor-handoff.md`。
- 把 `doc-archive/MANUAL_TESTS.md` 改成 `docs/archive/fundamental/reference/manual-tests.md`。
- 把“文档导航”列表改成：
  - `docs/fundamental/reference/implementation-overview.md`
  - `docs/fundamental/design/`
  - `docs/fundamental/handoffs/`
  - `docs/editor/design/`
  - `docs/editor/handoffs/`
  - `docs/archive/fundamental/`
  - `docs/README.md`
- 新增一行“其他活动技术文档”，列出 `src-tauri/COVERAGE.md`、`src-tauri/MUTATION_TESTING.md`、`src-tauri/soak/README.md`。
```

- [ ] **Step 3: 更新 `CONTRIBUTING.md` 和 `CHANGELOG.md`**

Apply the following intent exactly:

```md
CONTRIBUTING.md
- 第 30 行的 `doc-archive/TECH_DESIGN_P0.md` 改成 `docs/archive/fundamental/design/p0-design.md`。
- 第 40 行的 `doc/TECH_DESIGN*.md` 改成 `docs/fundamental/design/*.md` 与 `docs/editor/design/*.md` 的组合表述。

CHANGELOG.md
- 第 35 行的 `doc/IMPLEMENTATION_OVERVIEW.md` 改成 `docs/fundamental/reference/implementation-overview.md`。
- 结尾总结行改成：历史设计与验收记录已迁移到 `docs/archive/fundamental/`，当前能力设计与交接请从 `docs/README.md` 进入。
```

- [ ] **Step 4: 完成 `docs/README.md` 的最终导航内容**

Ensure `docs/README.md` contains all of the following sections:

```md
## Active Project Docs
## Historical Docs
## Superpowers Process Docs
```

And ensure it does **not** present `docs/superpowers/` as ordinary business documentation.

- [ ] **Step 5: 校验根导航改写结果**

Run:

```powershell
rg -n "doc/|doc-archive/" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md
```

Expected: `docs/README.md` 零命中；根文档只允许保留纯历史叙述，不允许继续把旧目录当作当前导航入口。

### Task 6: 修复活动文档与 archive 中仍承担导航作用的引用

**Files:**
- Modify: `docs/editor/design/e0-plan.md`
- Modify: `docs/editor/design/editor-development-plan.md`
- Modify: `docs/fundamental/design/mp0-plan.md`
- Modify: `docs/fundamental/design/mp1-plan.md`
- Modify: `docs/fundamental/handoffs/mp0-handoff.md`
- Modify: `docs/fundamental/handoffs/tests-refactor-handoff.md`
- Modify: `docs/fundamental/design/git2rs-design.md`
- Modify: `docs/fundamental/reference/implementation-overview.md`
- Modify: `docs/fundamental/reference/proxy-config-guide.md`
- Modify: `docs/fundamental/design/p4-plan.md`
- Modify: `docs/fundamental/design/p5-plan.md`
- Modify: `docs/fundamental/design/p6-plan.md`
- Modify: `docs/fundamental/design/p7-plan.md`
- Modify: `docs/fundamental/handoffs/p3-handoff.md`
- Modify: `docs/fundamental/handoffs/p4-handoff.md`
- Modify: `docs/fundamental/handoffs/p5-handoff.md`
- Modify: `docs/fundamental/handoffs/p6-handoff.md`
- Modify: `docs/fundamental/handoffs/p7-handoff.md`
- Modify: `docs/fundamental/handoffs/p8-handoff.md`
- Modify: `docs/archive/fundamental/design/legacy-tech-design.md`
- Modify: `docs/archive/fundamental/design/p1-design.md`

This list is a hotspot list, not an allowlist. Any file matched by Task 6 Step 1 must be processed before Task 6 Step 5 can pass.

- [ ] **Step 1: 生成待修引用清单**

Run:

```powershell
rg -n --glob "*.md" "doc/|doc-archive/|TECH_DESIGN_[A-Z0-9_]+(?:\.md)?|_IMPLEMENTATION_HANDOFF\.md|TESTS_REFACTOR_PLAN\.md|TESTS_REFACTOR_HANDOFF\.md|IMPLEMENTATION_OVERVIEW\.md|PROXY_CONFIG_GUIDE\.md|EDITOR_DEVELOPMENT_PLAN\.md|P[0-9]+(?:\.[0-9]+)?_[0-9A-Z_]+\.md|MP[0-9]+_[A-Z_]+\.md|E[0-9]+_[A-Z_]+\.md" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md docs/fundamental docs/editor docs/examples docs/archive
rg -n --glob "*.md" "\]\(file:///" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md docs/fundamental docs/editor docs/examples docs/archive
```

Expected: 命中会覆盖全部待处理热点文件，而不只是 9 个样本；`file:///` 命中仅应来自真正的 Markdown 链接，而不是代码块字符串。

- [ ] **Step 2: 修复可直接映射的路径**

Apply these direct replacements:

```md
docs/editor/design/e0-plan.md
- `doc/FUNDAMENTAL_IMPLEMENTATION/E0_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e0-handoff.md`

docs/fundamental/handoffs/tests-refactor-handoff.md
- `doc/TESTS_REFACTOR_PLAN.md` -> `docs/fundamental/design/tests-refactor-plan.md`

docs/fundamental/design/git2rs-design.md
- `doc-archive/TECH_DESIGN_P0_HANDOFF.md` -> `docs/archive/fundamental/handoffs/p0-handoff.md`
- `doc-archive/TECH_DESIGN_P1.md` -> `docs/archive/fundamental/design/p1-design.md`
- `doc/MP0_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/mp0-handoff.md`
- `doc/MP1_IMPLEMENTATION_HANDOFF.md` -> `docs/fundamental/handoffs/mp1-handoff.md`
- `doc/TECH_DESIGN_MP0_PLAN.md` -> `docs/fundamental/design/mp0-plan.md`
- `doc/TECH_DESIGN_MP1_PLAN.md` -> `docs/fundamental/design/mp1-plan.md`

docs/fundamental/design/mp0-plan.md
- `doc/TECH_DESIGN_git2rs.md` -> `./git2rs-design.md`

docs/fundamental/design/mp1-plan.md
- `doc/TECH_DESIGN_git2rs.md` -> `./git2rs-design.md`
- `doc-archive/TECH_DESIGN_P0_HANDOFF.md` -> `../../archive/fundamental/handoffs/p0-handoff.md`
- `doc-archive/TECH_DESIGN_P1.md` -> `../../archive/fundamental/design/p1-design.md`
- `doc/TECH_DESIGN_MP0_PLAN.md` -> `./mp0-plan.md`

docs/fundamental/handoffs/mp0-handoff.md
- `doc/TECH_DESIGN_git2rs.md` -> `../design/git2rs-design.md`

docs/fundamental/handoffs/p3-handoff.md
- `doc/TECH_DESIGN_P3_PLAN.md` -> `../design/p3-plan.md`

docs/fundamental/handoffs/p4-handoff.md
- `doc/TECH_DESIGN_P4_PLAN.md` -> `../design/p4-plan.md`

docs/fundamental/handoffs/p5-handoff.md
- `doc/TECH_DESIGN_P5_PLAN.md` -> `../design/p5-plan.md`
- `doc/PROXY_CONFIG_GUIDE.md` -> `../reference/proxy-config-guide.md`

docs/fundamental/handoffs/p6-handoff.md
- `doc/TECH_DESIGN_P6_PLAN.md` -> `../design/p6-plan.md`

docs/fundamental/handoffs/p7-handoff.md
- `doc/P7_6_READINESS_CHECKLIST.md` -> 非路径化说明 `P7.6 准入清单`
- `doc/P7_IMPLEMENTATION_HANDOFF.md` -> `./p7-handoff.md`

docs/fundamental/handoffs/p8-handoff.md
- `TECH_DESIGN_P8_PLAN.md` -> `../design/p8-plan.md`

docs/fundamental/reference/proxy-config-guide.md
- `doc/TECH_DESIGN_P5_PLAN.md` -> `../design/p5-plan.md`

docs/editor/design/editor-development-plan.md
- `file:///.../doc/TECH_DESIGN_E2_PLAN.md` -> `./e2-plan.md`
- `./MinerU_Example.json` -> `../../examples/mineru-example.json`
- `./MinerU_Example_2.json` -> `../../examples/mineru-example-2.json`
- `./MinerU_markdown_Example.md` -> `../../examples/mineru-markdown-example.md`
```

- [ ] **Step 3: 把无映射的死路径降级为非导航说明**

Apply these downgrades:

```md
docs/fundamental/design/p6-plan.md
- 把 `doc/CREDENTIAL_SECURITY_ASSESSMENT.md`、`doc/CREDENTIAL_ENCRYPTION_DESIGN.md`、`doc/P6_SECURITY_AUDIT_REPORT.md`、`doc/P6_ACCEPTANCE_REPORT.md` 这类不存在的仓库路径改成纯文本交付物名称或非路径化说明。

docs/fundamental/design/p5-plan.md
- 把 `P5_READINESS_REVIEW.md`、`P5.0_IMPLEMENTATION_SUMMARY.md`、`P5.5_TEST_SUMMARY.md`、`P5.6_IMPLEMENTATION_HANDOFF.md`、`P5.7_IMPLEMENTATION_HANDOFF.md`、`P5.7_COMPLETION_SUMMARY.md`、`P5.7_FINAL_REPORT.md` 这类不存在或未纳入迁移映射的路径型交付物改成非路径化说明，不再使用反引号路径或 `doc/` 前缀。

docs/fundamental/design/p7-plan.md
- 把 `doc/P7_6_READINESS_CHECKLIST.md` 这类不存在的仓库路径改成非路径化说明；对 `P7_IMPLEMENTATION_HANDOFF.md` 的导航引用统一改成 `docs/fundamental/handoffs/p7-handoff.md`。

docs/fundamental/handoffs/p5-handoff.md
- 把 `P5_READINESS_REVIEW.md` 这类不存在的路径型交付物改成非路径化说明。

docs/fundamental/handoffs/p6-handoff.md
- 把 `P6_SECURITY_AUDIT_REPORT.md` 这类不存在的路径型交付物改成非路径化说明。

docs/fundamental/handoffs/p7-handoff.md
- 把 `P7_6_READINESS_CHECKLIST.md` 这类不存在的路径型交付物改成非路径化说明。

docs/fundamental/design/p4-plan.md
- 把 `doc/P4.5_TEST_SUMMARY.md` 这类不存在的仓库路径改成非路径化说明。

docs/fundamental/reference/implementation-overview.md
- 把旧文件名导航统一改到新 canonical 路径；若只是历史交付物说明，则降级为非路径化文字。
```

- [ ] **Step 4: 修复 archive 中仍承担导航作用的引用**

Take every Task 6 Step 1 match that falls under `docs/archive/**/*.md` and classify it. Do not rely only on cue words. Use this rule exactly:

```md
- 如果 archive 中的路径仍然承担导航职责，就改成新 canonical 路径。
- 如果 archive 中的路径只是解释历史背景，不再引导读者操作，就保留为历史文本。
```

Start with:

```text
docs/archive/fundamental/design/legacy-tech-design.md
docs/archive/fundamental/design/p1-design.md
```

- [ ] **Step 5: 二次扫描修复结果**

Run:

```powershell
rg -n --glob "*.md" "doc/|doc-archive/|TECH_DESIGN_[A-Z0-9_]+(?:\.md)?|_IMPLEMENTATION_HANDOFF\.md|TESTS_REFACTOR_PLAN\.md|TESTS_REFACTOR_HANDOFF\.md|IMPLEMENTATION_OVERVIEW\.md|PROXY_CONFIG_GUIDE\.md|EDITOR_DEVELOPMENT_PLAN\.md|P[0-9]+(?:\.[0-9]+)?_[0-9A-Z_]+\.md|MP[0-9]+_[A-Z_]+\.md|E[0-9]+_[A-Z_]+\.md" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md docs/fundamental docs/editor docs/examples
rg -n --glob "*.md" "\]\(file:///" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md docs/fundamental docs/editor docs/examples docs/archive
rg -n --glob "*.md" "doc/|doc-archive/|TECH_DESIGN_[A-Z0-9_]+(?:\.md)?|_IMPLEMENTATION_HANDOFF\.md|TESTS_REFACTOR_PLAN\.md|TESTS_REFACTOR_HANDOFF\.md|IMPLEMENTATION_OVERVIEW\.md|PROXY_CONFIG_GUIDE\.md|EDITOR_DEVELOPMENT_PLAN\.md|P[0-9]+(?:\.[0-9]+)?_[0-9A-Z_]+\.md|MP[0-9]+_[A-Z_]+\.md|E[0-9]+_[A-Z_]+\.md" docs/archive
```

Expected: 活动文档零命中；`\](file:///` 零命中；`docs/archive` 允许保留纯历史叙述，但任何仍承担导航职责的剩余命中都必须回到 Step 4 继续处理。

### Task 7: 审计完成态并删除旧目录

**Files:**
- Delete directory: `doc/`
- Delete directory: `doc-archive/`
- Verify: `README.md`
- Verify: `CONTRIBUTING.md`
- Verify: `CHANGELOG.md`
- Verify: `docs/README.md`
- Verify: `docs/fundamental/**`
- Verify: `docs/editor/**`
- Verify: `docs/archive/**`

- [ ] **Step 1: 运行严格审计**

Run:

```powershell
rg -n --glob "*.md" "doc/|doc-archive/|TECH_DESIGN_[A-Z0-9_]+(?:\.md)?|_IMPLEMENTATION_HANDOFF\.md|TESTS_REFACTOR_PLAN\.md|TESTS_REFACTOR_HANDOFF\.md|IMPLEMENTATION_OVERVIEW\.md|PROXY_CONFIG_GUIDE\.md|EDITOR_DEVELOPMENT_PLAN\.md|P[0-9]+(?:\.[0-9]+)?_[0-9A-Z_]+\.md|MP[0-9]+_[A-Z_]+\.md|E[0-9]+_[A-Z_]+\.md" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md docs/fundamental docs/editor docs/examples
rg -n --glob "*.md" "\]\(file:///" README.md CONTRIBUTING.md CHANGELOG.md docs/README.md docs/fundamental docs/editor docs/examples docs/archive
```

Expected: 无输出；如果有命中，返回 Task 6 继续修复，不得进入删除步骤。

- [ ] **Step 2: 验证本地 Markdown 链接目标存在**

Run:

```powershell
$mdFiles = @('README.md','CONTRIBUTING.md','CHANGELOG.md','docs/README.md') + (Get-ChildItem 'docs' -Recurse -Filter *.md | Where-Object { $_.FullName -notmatch '\\docs\\superpowers\\' } | ForEach-Object { $_.FullName })
$errors = @()
foreach ($file in $mdFiles) {
  $resolvedFile = (Resolve-Path $file).Path
  $baseDir = Split-Path -Parent $resolvedFile
  $content = Get-Content $resolvedFile -Raw
  [regex]::Matches($content, '\]\((?!https?://)(?!#)([^)]+)\)') | ForEach-Object {
    $target = ($_.Groups[1].Value -split '#')[0]
    if ([string]::IsNullOrWhiteSpace($target)) { return }
    $candidate = Join-Path $baseDir $target
    if (-not (Resolve-Path -LiteralPath $candidate -ErrorAction SilentlyContinue)) {
      $errors += "$resolvedFile -> $target"
    }
  }
}
$errors = $errors | Sort-Object -Unique
$errors
if ($errors.Count -gt 0) { throw 'Broken local markdown links found' }
```

Expected: 无输出；任何报错都表示本地 Markdown 链接目标仍有断链，必须回到 Task 5/6 修复。

- [ ] **Step 3: 审查 archive 中仍承担导航职责的文本**

Run:

```powershell
rg -n --glob "*.md" "doc/|doc-archive/|TECH_DESIGN_[A-Z0-9_]+(?:\.md)?|_IMPLEMENTATION_HANDOFF\.md|TESTS_REFACTOR_PLAN\.md|TESTS_REFACTOR_HANDOFF\.md|IMPLEMENTATION_OVERVIEW\.md|PROXY_CONFIG_GUIDE\.md|EDITOR_DEVELOPMENT_PLAN\.md|P[0-9]+(?:\.[0-9]+)?_[0-9A-Z_]+\.md|MP[0-9]+_[A-Z_]+\.md|E[0-9]+_[A-Z_]+\.md" docs/archive
```

Expected: 只剩允许保留的历史叙述；任何仍承担当前导航职责的旧路径或旧文件名都必须回到 Task 6 修掉。

- [ ] **Step 4: 确认旧目录已经清空**

Run:

```powershell
$tracked = git ls-files "doc" "doc-archive"
$diskFiles = @()
if (Test-Path "doc") { $diskFiles += Get-ChildItem "doc" -Recurse -Force -File }
if (Test-Path "doc-archive") { $diskFiles += Get-ChildItem "doc-archive" -Recurse -Force -File }
$tracked
"disk-file-count=$($diskFiles.Count)"
if ($tracked) { throw 'Tracked files still remain under doc/ or doc-archive/' }
if ($diskFiles.Count -gt 0) { throw 'On-disk files still remain under doc/ or doc-archive/' }
```

Expected: 无输出，且 `disk-file-count=0`。

- [ ] **Step 5: 删除旧目录**

Run:

```powershell
if (Test-Path "doc") { Remove-Item "doc" -Recurse -Force }
if (Test-Path "doc-archive") { Remove-Item "doc-archive" -Recurse -Force }
```

- [ ] **Step 6: 验证旧目录已移除且新结构完整**

Run:

```powershell
@('doc', 'doc-archive') | ForEach-Object { "{0} => {1}" -f $_, (Test-Path $_) }
git status --short -- README.md CONTRIBUTING.md CHANGELOG.md docs doc doc-archive
```

Expected:
- `doc => False`
- `doc-archive => False`
- `git status --short -- README.md CONTRIBUTING.md CHANGELOG.md docs doc doc-archive` 只展示本次迁移相关路径；不要为了满足此 gate 清理其它无关变更。

- [ ] **Step 7: 终态抽查**

Run:

```powershell
Get-ChildItem docs -Depth 3 | Select-Object FullName
```

Expected: `docs/` 目录结构与 spec 一致，且 `docs/superpowers/specs|plans|reviews|summaries/` 已齐备。
