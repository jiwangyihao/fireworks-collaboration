---
name: doc-structure-migration-design
description: 调整项目现有文档结构，统一迁移到 docs 命名空间，并为后续 Superpowers 文档预留独立目录，避免路径、导航与职责冲突。
---

# 项目文档结构迁移设计

## 背景

当前仓库的项目文档主要分布在 `doc/` 与 `doc-archive/` 下，根目录 `README.md`、`CONTRIBUTING.md`、`CHANGELOG.md` 以及多份活动文档中，也存在大量对旧路径的直接引用。与此同时，后续 Superpowers 过程文档更适合落在 `docs/superpowers/...` 命名空间中。

现状会带来三类问题：

1. 项目业务文档与 Superpowers 过程文档缺少清晰边界，目录职责容易冲突。
2. 文档路径已经出现不一致和失效引用，例如 `README.md` 里引用了不存在的 `doc/IMPLEMENTATION_OVERVIEW.md`，而实际文件位于 `doc/FUNDAMENTAL_IMPLEMENTATION/IMPLEMENTATION_OVERVIEW.md`。
3. 仓库里的“导航性引用”不只存在于 Markdown link 中，还存在于 inline code 路径、表格、交付物清单、引用块和配套文件说明里；如果只修真正的超链接，迁移后仍会残留大量旧路径和坏引用。

本次调整目标不是重写技术内容，而是通过迁移、重命名、导航整理和引用修复，把文档结构整理到可持续演进的状态，并为后续 Superpowers 流程留出明确边界。

## 目标

1. 把现有 `doc/` 与 `doc-archive/` 统一迁移到 `docs/`。
2. 用能力域优先的方式重组目录，避免仅按文档类型切分导致语义散落。
3. 统一文档命名规则，去掉冗长且与目录语义重复的前后缀。
4. 为后续 Superpowers 文档预留稳定命名空间，避免与项目长期文档混放。
5. 修复仓库内现有 Markdown 链接、路径型导航文本和失效文档引用。

## 非目标

1. 不改写根目录 `README.md`、`CONTRIBUTING.md`、`CHANGELOG.md` 的文件位置。
2. 不对历史文档进行技术内容重写。
3. 不保留 `doc/` / `doc-archive/` 作为长期兼容层。
4. 不在本次迁移中引入新的业务写作流程，只整理结构、命名、导航和引用。
5. 不把 `src-tauri/COVERAGE.md`、`src-tauri/MUTATION_TESTING.md`、`src-tauri/soak/README.md` 这类当前位于功能目录内的活动技术文档强行迁入 `docs/`。

## 目标目录结构

```text
docs/
  README.md
  archive/
    editor/
      design/
      handoffs/
      reference/
    fundamental/
      design/
      handoffs/
      reference/
  editor/
    design/
    handoffs/
    reference/
  examples/
  fundamental/
    design/
    handoffs/
    reference/
  superpowers/
    plans/
    reviews/
    specs/
    summaries/
```

### 目录职责

1. `docs/fundamental/`：基础实现、传输栈、测试重构、代理/网络等长期业务文档。
2. `docs/editor/`：编辑器相关阶段设计、交接和常驻说明文档。
3. `docs/examples/`：示例文档与样例数据。
4. `docs/archive/<domain>/...`：历史设计稿、历史交接稿、历史参考资料，按领域继续分区，避免 archive 自身重新变成大杂烩。
5. `docs/superpowers/`：后续由 Superpowers 产出的 spec、plan、review、summary 等过程性文档。
6. `docs/README.md`：`docs/` 命名空间内的统一导航入口，不承担仓库所有活动文档的唯一入口职责；仓库总入口仍然是根目录 `README.md`。

## 命名与分类规则

### 通用命名规则

1. 文件名统一使用小写 kebab-case。
2. 目录已经表达语义时，文件名不再重复冗长前后缀。
3. 阶段编号沿用现有 `e0/e1/e2/e3`、`mp0/mp1`、`p2-p8` 这类稳定语义。

### 文件命名约定

1. 阶段设计稿：`<phase>-plan.md`
2. 阶段交接稿：`<phase>-handoff.md`
3. 常驻参考文档：保留业务语义名，例如 `implementation-overview.md`、`module-refactoring.md`、`proxy-config-guide.md`

### 分类规则

1. `design/`：阶段计划、技术设计、重构计划、发展路线图等“描述将如何建设或为什么这样建设”的文档。
2. `handoffs/`：交付说明、实施交接、回退策略、阶段收尾材料。
3. `reference/`：长期稳定的说明、概览、指南、操作参考，不承担“计划/设计决策”主语义。

## 迁移与重命名规则

### Fundamental 文档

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

### Editor 文档

- `doc/TECH_DESIGN_E0_PLAN.md` -> `docs/editor/design/e0-plan.md`
- `doc/TECH_DESIGN_E1_PLAN.md` -> `docs/editor/design/e1-plan.md`
- `doc/TECH_DESIGN_E2_PLAN.md` -> `docs/editor/design/e2-plan.md`
- `doc/TECH_DESIGN_E3_PLAN.md` -> `docs/editor/design/e3-plan.md`
- `doc/EDITOR_DEVELOPMENT_PLAN.md` -> `docs/editor/design/editor-development-plan.md`
- `doc/E0_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e0-handoff.md`
- `doc/E1_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e1-handoff.md`
- `doc/E2_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e2-handoff.md`
- `doc/E3_IMPLEMENTATION_HANDOFF.md` -> `docs/editor/handoffs/e3-handoff.md`

### 示例文档

- `doc/MinerU_markdown_Example.md` -> `docs/examples/mineru-markdown-example.md`
- `doc/MinerU_Example.json` -> `docs/examples/mineru-example.json`
- `doc/MinerU_Example_2.json` -> `docs/examples/mineru-example-2.json`

### 历史文档

- `doc-archive/TECH_DESIGN.md` -> `docs/archive/fundamental/design/legacy-tech-design.md`
- `doc-archive/TECH_DESIGN_P0.md` -> `docs/archive/fundamental/design/p0-design.md`
- `doc-archive/TECH_DESIGN_P1.md` -> `docs/archive/fundamental/design/p1-design.md`
- `doc-archive/TECH_DESIGN_P0_HANDOFF.md` -> `docs/archive/fundamental/handoffs/p0-handoff.md`
- `doc-archive/MANUAL_TESTS.md` -> `docs/archive/fundamental/reference/manual-tests.md`

## Superpowers 隔离规则

1. `docs/superpowers/` 只存放后续由 Superpowers 工作流产出的过程性文档。
2. 项目长期维护的业务文档继续写入 `docs/<domain>/...`。
3. 这次迁移保留已经存在的 `docs/superpowers/specs/`，并补齐 `plans/`、`reviews/`、`summaries/` 三个预留目录。
4. `docs/README.md`、根 `README.md`、`CONTRIBUTING.md`、`CHANGELOG.md` 不把 `docs/superpowers/` 当作普通项目文档入口。
5. 如果必须提及 `docs/superpowers/`，只能放在独立的“过程记录 / 维护资料”分区，不能与业务设计、交接、指南混排。

## 导航与引用修复策略

### 修复范围

1. 根目录 `README.md`
2. 根目录 `CONTRIBUTING.md`
3. 根目录 `CHANGELOG.md`
4. 所有迁入 `docs/fundamental/**` 的 Markdown 文档
5. 所有迁入 `docs/editor/**` 的 Markdown 文档
6. `docs/README.md` 新导航入口
7. `docs/archive/**` 中仍然承担导航作用的引用
8. 根 `README.md` 或 `docs/README.md` 中对 `src-tauri/COVERAGE.md`、`src-tauri/MUTATION_TESTING.md`、`src-tauri/soak/README.md` 这类活动技术文档的补充导航

### 引用处理矩阵

1. Markdown 相对链接和 `file:///` 本地链接：必须改写为迁移后的 canonical 路径，并验证目标存在。
2. 导航性文本引用：凡是承担“请参考”“配套文件”“交付物”“关联文档”“阅读清单”作用的路径文本，不论出现在 inline code、表格、列表、block quote 还是正文中，都视为导航性引用，必须更新。
3. 已映射的旧目标：统一改到新 canonical 路径。
4. 未映射但存在可替代 canonical 文档的目标：改写到现存 canonical 文档，而不是保留坏路径。
5. 不存在且无 canonical 替代的目标：在活动文档中必须删除其导航作用，或降级为纯叙述性文字，不再保留为可执行路径指引。
6. 历史语境引用：只有在不承担当前导航职责时，才允许保留旧路径表述。

### 失效引用处置规则

1. 有明确迁移目标：直接改写到新路径。
2. 旧引用指向的文件不存在，但有语义等价的现行文档：改写到现行 canonical 文档。
3. 旧引用既不存在，也不应继续作为当前导航：从活动文档中移除路径化表达，改成非路径化说明。
4. 历史文档或活动文档中的“历史回顾段落”若仅描述旧阶段语境、并不引导读者按路径操作，可保留旧路径文本。

### 导航入口规则

1. `docs/README.md` 是 `docs/` 命名空间内的统一入口，不宣称覆盖仓库内所有活动技术文档。
2. 根目录 `README.md` 仍是仓库总入口，应链接到 `docs/README.md`，并可单列 `src-tauri/COVERAGE.md`、`src-tauri/MUTATION_TESTING.md`、`src-tauri/soak/README.md` 这类仍位于功能目录中的活动技术文档。
3. `docs/README.md` 中将业务文档与 `docs/superpowers/` 明确分段，避免过程性 AI 文档混入常规阅读路径。

## 实施步骤

1. 创建 `docs/` 目录骨架与 `docs/README.md` 草稿，保留现有 `docs/superpowers/specs/`，补齐 `docs/superpowers/plans/`、`reviews/`、`summaries/`。
2. 采用可追踪的重命名方式迁移文件，优先使用 `git mv` 将 `doc/`、`doc-archive/` 下的文件移动到目标路径。
3. 在文件迁移完成后，统一修正根目录入口、迁移后活动文档和 `docs/README.md` 中的导航性引用。
4. 按“引用处理矩阵”逐类处置失效引用，包括 `file:///` 链接、inline code 路径、交付物清单和不存在的旧文件名引用。
5. 对活动文档以及 `docs/archive/**` 中仍承担导航职责的引用执行审计：
   - 检索旧目录前缀 `doc/`、`doc-archive/`
   - 检索历史文件名和交付物名的遗留导航引用
   - 验证 Markdown 链接与 `file:///` 链接的目标存在
   - 抽查 `README.md`、`CONTRIBUTING.md`、`CHANGELOG.md`、`docs/editor/**`、`docs/fundamental/**`
   - 逐条复查 `docs/archive/**` 中仍然承担“请参考”“详见”“下一阶段见”等导航职责的引用，并按处置规则归类为改写、替代或降级
6. 只有在活动文档审计通过后，才删除迁移后为空的旧 `doc/` 与 `doc-archive/` 目录。

## 验收标准

### 必须满足

1. 现有 `doc/` 与 `doc-archive/` 中的全部 41 个文件都已迁入 `docs/` 并按映射归位。
2. `README.md`、`CONTRIBUTING.md`、`CHANGELOG.md`、所有迁移后的活动文档，以及 `docs/archive/**` 中仍承担导航职责的引用，不再保留未豁免的旧目录导航引用。
3. 活动文档中的所有导航性引用，以及 `docs/archive/**` 中仍承担导航职责的引用，都已满足以下之一：
   - 指向现存的新 canonical 路径
   - 被改写为现存的替代 canonical 文档
   - 被降级为非导航性的历史/说明文字
4. `docs/README.md` 已成为 `docs/` 命名空间内的统一入口，并把业务文档与 `docs/superpowers/` 分开展示。
5. 根目录 `README.md` 已更新到新路径，并补充或保留对 `src-tauri/COVERAGE.md`、`src-tauri/MUTATION_TESTING.md`、`src-tauri/soak/README.md` 等活动技术文档的合理入口。
6. `doc/` 与 `doc-archive/` 不再作为现行文档根目录保留。
7. `docs/superpowers/specs/` 保持现状，`plans/`、`reviews/`、`summaries/` 已补齐为预留目录。

### 允许保留

1. 纯历史叙述中的旧路径文本，只要它不承担当前导航职责，就可以保留。
2. `docs/archive/**` 与活动文档中的历史回顾段落，可以保留旧阶段名称或旧路径表述，但不得继续作为当前操作指引或配套文件入口。
3. 技术正文内容保持原样，除非必须为了修正路径、链接或导航语义而改动。

## 风险与控制

### 风险

1. 路径移动和文件改名会导致文档间相对链接、`file:///` 链接和示例文件引用断裂。
2. 活动文档中的导航引用形式多样，若只修 Markdown link，旧路径仍会残留。
3. archive 若不保留领域边界，会在下一轮历史归档时再次失焦。
4. 如果过早删除旧目录，会让审计与回查困难，增加返工成本。

### 控制手段

1. 先迁移文件，再统一修正内容，再做审计，最后删除旧目录。
2. 把“导航性引用”定义为包含路径型正文、列表、表格、block quote 和配套文件清单，而不只是真正的 Markdown 链接。
3. 使用 `docs/archive/<domain>/...` 保持历史文档的领域边界。
4. 用 `docs/README.md` 管理 `docs/` 命名空间内导航，用根目录 `README.md` 处理跨命名空间入口。

## 备注

1. 本设计文档用于指导下一步 implementation plan 编写和实际迁移。
2. 当前设计阶段不自动创建 git commit；是否提交由后续协作指令决定。
