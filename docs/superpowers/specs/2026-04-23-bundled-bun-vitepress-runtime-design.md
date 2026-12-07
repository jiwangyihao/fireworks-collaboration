# 内置 Bun 运行时与启动环境检查收敛设计

## 背景

当前项目在两个层面仍然依赖用户机器上的外部工具。

1. 启动页 `src/views/CheckView.vue` 会顺序检查系统 `git`、`node`、`pnpm`，并把这些检查结果作为进入后续页面的前置条件。
2. VitePress 相关后端命令 `src-tauri/src/app/commands/vitepress.rs` 仍直接调用系统 `node` 和 `pnpm`：
   - `vitepress_parse_config` 通过 `node` 执行临时脚本解析配置；
   - `vitepress_install_dependencies` 通过 `pnpm install` 安装依赖；
   - `vitepress_start_dev_server` 通过 `pnpm run docs:dev` 启动开发服务器。

与此同时，本项目实际 Git 主链路已经主要由 Rust/libgit2 路径提供，启动页继续把系统 Git 当成前置条件的收益已经很低；目标文档项目 `fireworks-notes-society` 也已经切换到 Bun 作为 JS 运行时，因此继续要求用户本机安装 Node/pnpm 会造成额外摩擦。

本次设计的目标，是把这组“依赖用户本机环境”的约束收回到应用内部：前端不再把系统工具当成启动门槛，VitePress 相关能力统一改为使用应用内置的 Windows Bun 运行时。

## 目标

1. 移除启动页对系统 `node`、`pnpm` 的显式检查与门禁。
2. 移除启动页对系统 Git 的显式门禁，Git 主链路继续由现有 Rust/libgit2 实现承担。
3. 为 Windows 桌面包内置 Bun，并将其作为 VitePress 相关命令的唯一 JS 运行时来源。
4. 将 `vitepress_parse_config`、`vitepress_install_dependencies`、`vitepress_start_dev_server` 统一切换到 Bun 语义。
5. 将依赖状态检测从 pnpm 语义改为 Bun 语义，并兼容历史 `bun.lockb`。

## 非目标

1. 本轮不覆盖 macOS/Linux 的内置 Bun 打包与分发。
2. 本轮不引入通用的多工具链管理框架。
3. 前端不新增“Git 已内置”或“Bun 已内置”之类的专门展示。
4. 本轮不处理 Bun 的在线更新、自升级、校验清单或版本管理后台。
5. 本轮不改变现有 Git 任务、OAuth、IP 池预热等与运行时切换无关的业务流程。
6. 本轮不审计并替换仓库中所有残余系统 `git` CLI 调用点。
7. 本轮只消除桌面应用在打开文档工作区时对 Node/pnpm 的运行时依赖，不调整本仓库自身开发/构建阶段的 Node/pnpm 工具链。

## 方案选择

本次采用：**最小替换方案**。

核心思路是：

1. 保持现有 VitePress 命令和前端 API 的边界基本不变；
2. 在 Tauri 打包层面引入 Bun sidecar；
3. 在 Rust 后端收敛 Bun 命令构造；
4. 在前端仅删除对系统工具的检查，不增加新的能力展示流程。

不采用的方案：

1. 通用 `RuntimeResolver / ToolchainService`
   - 长期更整齐，但会把本轮问题扩大成一套通用基础设施改造，超出当前需要。
2. 完整工具链管理器（资源提取、版本清单、升级入口、校验管线）
   - 对当前“去掉用户环境依赖”问题明显过重，增加实现和验证面。

## 整体架构

本次改动后，“启动可用性”与“运行时可用性”的职责重新划分如下：

1. 启动页状态列表只负责真正的启动流程事项，例如 IP 池预热。
2. Git 能力继续由现有 Rust/libgit2 路径承担，前端不再探测系统 Git。
3. VitePress/文档项目能力改由应用内置 Bun 承担，前端不再探测系统 Node/pnpm。
4. Bun 资源缺失、路径解析失败或 Bun 命令执行失败，不在启动阶段提前暴露；仅在真正触发对应 VitePress 能力时返回明确错误。
5. GitHub 登录态检查继续保留，但它不是启动页状态列表里的成功/失败门槛；未登录只影响按钮点击后的 OAuth 流程，不构成启动失败。

换句话说，前端不再回答“用户机器有没有装这些工具”，而是默认应用已经具备自己应该负责的工具能力；只有在执行具体能力时，才处理真实的运行时错误。

## 打包与资源方案

### Tauri 打包

Windows 版 Bun 以 sidecar 方式随应用一起分发。

建议配置：

1. 在 `src-tauri/tauri.conf.json` 的 `bundle.externalBin` 中增加 `bin/bun`。
2. 不再把解压后的 `bun-x86_64-pc-windows-msvc.exe` 直接提交到仓库；改为在构建期自动准备 sidecar。
3. 在项目内新增一份明确的 Bun sidecar 配置文件（例如 `src-tauri/bun-sidecar.json`），至少包含：
   - `version`
   - `windowsX64ZipUrl`
   - `windowsX64ExeName`
4. `src-tauri/build.rs` 在 Windows + `tauri-app` 的 Tauri 构建链路中读取该配置：
   - 若 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe` 已存在，且本地 version/hash stamp 与配置一致，则直接复用；
   - 若不存在，则下载固定版本的官方 `bun-windows-x64.zip`；
   - 下载完成后自动解压出 `bun.exe`，并落位为 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`；
   - 下载或解压失败时，在构建期直接失败，返回明确错误。
5. Rust 运行时 helper 明确通过 `window.shell().sidecar("bun")` 构造命令，避免回退到系统 PATH。

当前已确认官方 `bun-windows-x64.zip` 体积约为 42 MB，但本轮方案明确选择“构建时下载固定版本 zip”；解压后的 `bun-x86_64-pc-windows-msvc.exe` 约为 112 MB，不能直接提交到 GitHub 仓库中。

### 平台边界

本轮只为 Windows 打开内置 Bun 能力：

1. Windows 路径切换到 Bun sidecar。
2. 非 Windows 现有分支本轮不纳入验收，也不尝试补齐 Bun 方案。
3. 如果后续需要扩展到 macOS/Linux，再单独补对应 target triple 资源与 capability。

### Capability 收敛

`src-tauri/capabilities/default.json` 需要同步调整：

1. 删除系统 `node` / `pnpm` 的 `allow-execute` 与 `allow-spawn` 白名单。
2. 为 `bun` sidecar 同时增加 `allow-execute` 与 `allow-spawn` 权限项，并明确允许当前三类调用所需参数。
3. 迁移完成后，如果 `cmd` / `powershell` 已无剩余调用点，则一并移除；只保留仍有实际调用方的能力，例如 `explorer`。

这样可以把 JS 运行时能力从“允许访问系统任意安装版本”收紧为“只允许应用内置 Bun”。

### `src-tauri/build.rs` 与 Bun sidecar 配置

为支持“构建时下载而不是直接提交 exe”，需要把 sidecar 资源准备逻辑前移到构建链：

1. `src-tauri/build.rs` 新增 Windows 下的 Bun sidecar 准备逻辑。
2. 该逻辑只读取项目内配置文件，不把版本号和下载 URL 散落成多处硬编码。
3. sidecar 目标路径固定为 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`，继续兼容 Tauri `externalBin = ["bin/bun"]`。
4. `src-tauri/build.rs` 必须把仓库中的 `src-tauri/bun-sidecar.json` 作为唯一事实来源；在 build script 内部应通过 `bun-sidecar.json` 或 `CARGO_MANIFEST_DIR/bun-sidecar.json` 读取，并声明 `cargo:rerun-if-changed=bun-sidecar.json`。
5. sidecar 复用不能只看 exe 文件是否存在；必须校验当前落位 sidecar 与配置中的版本一致（例如通过 version/hash stamp），不一致时强制重新下载覆盖。
6. 下载 zip 与解压临时目录只能放在 `OUT_DIR` 或系统临时目录，成功/失败后都要清理，不能把临时 zip 留在仓库树内。
7. `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe` 不再作为仓库跟踪文件；需要通过 `.gitignore` 或等价规则避免被误提交。
8. 构建成功的前提从“仓库里已有 exe”改成“构建过程能自动准备出 exe”。
9. 构建期下载只在 Windows + `tauri-app` 生效；非 Windows 与纯 `cargo test/nextest` 仍不在本轮验收范围内。

## 文件级改动设计

### `src/views/CheckView.vue`

1. 删除 `checkGit`、`checkNode`、`checkPnpm` 的导入与串行调用。
2. 启动页状态列表只保留与真实启动流程相关的条目，例如 IP 池预热。
3. GitHub 登录态检查继续保留在页面初始化流程中，但不新增状态行，也不把“未登录”视为启动失败。
4. 按钮启用条件改为基于保留下来的启动状态项，而不是再要求前三项环境检查全部成功；未认证用户仍可点击按钮并进入 OAuth 流程。

本页不新增任何“内置能力说明”文案，避免把运行时细节重新暴露到 UI。

### `src/utils/environ-check.ts`

该文件当前只服务启动页的系统环境检查。若确认没有其他引用，则直接删除：

1. `checkGit`
2. `checkNode`
3. `checkPnpm`
4. 对应的 `Status` 约定中仅服务这组检查的残余逻辑

如果删除后仍需保留通用类型，则只保留最小可复用部分，不再保留任何系统工具探测实现。

### `src/stores/document.ts`

需要把当前项目绑定链路的行为边界写死：

1. `detectProject()` 里的 `parseConfig()` 继续保持 best-effort。
2. 若 fresh clone 因依赖尚未安装而导致 Bun 配置解析失败，只记录 warning，不阻断进入“可安装依赖”状态。
3. `checkProjectDependencies()` 仍是决定是否加载文档树的主判定点。

### `src-tauri/src/app/commands/vitepress.rs`

在该模块内增加一个很薄的 Bun helper，职责仅限于：

1. 构造 sidecar `bun` 命令；
2. 统一附加工作目录、参数和环境变量；
3. 为“输出型命令”和“流式命令”提供一致入口；
4. 暴露一层可单测的命令组装 seam，确保测试能断言目标确实是 sidecar `bun`，而不是 `cmd` / `node` / `pnpm`。

不把它扩展为通用工具链框架。

随后将以下命令切换到 Bun：

1. `vitepress_parse_config`
   - 继续沿用“生成临时脚本 -> 执行 -> 读取 JSON 输出”的策略；
   - 执行器从 `node` 改为内置 `bun`；
   - 在项目初次绑定阶段，若仅因依赖未安装而解析失败，不得阻断后续依赖安装入口。
2. `vitepress_install_dependencies`
   - 从 `pnpm install` 改为 `bun install`；
   - 继续保留流式输出与 `vitepress://install-progress` / `vitepress://install-finish` 事件。
3. `vitepress_start_dev_server`
   - 从 `pnpm run docs:dev` 改为 `bun run docs:dev`；
   - 继续复用现有 stdout URL 提取逻辑、PID 管理与 Windows `taskkill /T` 停止策略。

### `vitepress_check_dependencies`

依赖状态检测语义从 pnpm 改为 Bun：

1. 新增 `bun.lock` 检测；
2. 兼容历史 `bun.lockb`；
3. 继续检测 `node_modules`；
4. `installed` 规则改为“存在 Bun 锁文件（`bun.lock` 或 `bun.lockb`）且存在 `node_modules`”；
5. `packageManager` 返回值改为 `bun`；
6. 前端最终字段集合写死为：
   - `installed`
   - `bunLockExists`
   - `bunLockbExists`
   - `nodeModulesExists`
   - `outdated`
   - `packageManager`

`pnpmLockExists`、`pnpmStoreExists` 这类旧字段本轮不再保留，避免 API 名称与真实行为脱节。

### `src/api/vitepress.ts`

同步更新 `DependencyStatus` 的字段命名和注释，确保前端契约与后端返回一致：

1. 按上面的最终字段集合更新 `DependencyStatus`；
2. `packageManager` 的默认预期改为 `bun`；
3. 其余调用签名保持不变，尽量不扩大前端改动面。

### `src/views/DocumentView.vue`

该页面是依赖安装事件的真实消费方，需要显式纳入本轮范围：

1. 当前 `parsePnpmProgress()` 只适配 pnpm 文本格式，本轮不得继续把它当成 Bun 兼容逻辑。
2. 本轮验收以“滚动日志可见 + `install-finish` 完成态正确 + 安装后重新检查依赖状态”为准。
3. pnpm 风格的 `resolved/downloaded/added` 结构化数字进度不再作为本轮必须保留的契约；若 Bun 输出可稳定解析，可作为附加增强，但不是硬性要求。
4. 若 `vitepress_install_dependencies` 在发出 `install-finish` 事件前就因 sidecar 缺失或命令启动失败而直接报错，页面必须退出安装中状态并恢复可重试入口。

## 错误处理

### 启动阶段

启动阶段不再提前探测 Bun 是否存在，也不再把任何系统工具缺失渲染成启动失败。

GitHub 登录态检查仍然保留，但“未登录”不属于启动失败；它只影响按钮点击后的认证分支。

### VitePress 能力执行阶段

以下错误在实际调用时直接返回：

1. sidecar Bun 未打包或不可解析；
2. Bun 命令无法启动；
3. `bun install` 执行失败；
4. `bun run docs:dev` 启动失败；
5. 配置解析脚本执行失败或输出非法 JSON。

错误文案应明确指出“内置 Bun 不可用”或“Bun 执行失败”，而不是继续提示用户安装 Node/pnpm。

构建阶段则新增一类前置失败：若 Bun sidecar 下载、解压或落位失败，应在 `tauri dev/build` 阶段直接失败，并明确指出是 sidecar 准备失败，而不是运行时缺依赖。

对于项目初次绑定阶段的 `parseConfig`，若失败原因只是依赖尚未安装，则继续按 best-effort 处理，不升级成页面级阻断错误。

## 验证策略

### 前端

至少覆盖：

1. `CheckView` 在移除 Git/Node/pnpm 检查后，仍能完成现有启动流程并保持按钮可用逻辑正确。
2. `CheckView` 必须显式覆盖“未认证但按钮仍可点击并进入 OAuth”的回归。
3. 若 `environ-check.ts` 被删除，对应测试同步删除或调整，不保留失效覆盖。
4. `src/api/vitepress.ts` / `src/stores/document.ts` / 相关测试的依赖状态类型和断言更新为 Bun 语义。
5. `src/views/DocumentView.vue` 的安装日志、完成态和安装后重新检查依赖状态的行为保持正确；不再把 pnpm 专属数字进度当作验收前提。
6. `parseConfig` 在 fresh clone 且依赖未安装时失败，仍不能阻断页面进入“可安装依赖”状态。
7. `vitepress_install_dependencies` 若在启动阶段立即失败，页面必须清理安装态并允许用户重试。

### Rust

至少覆盖：

1. `vitepress_check_dependencies` 对以下组合的判断：
   - 空目录
   - `bun.lock + node_modules`
   - `bun.lockb + node_modules`
   - 仅 `node_modules`、无锁文件
   - 仅锁文件无 `node_modules`
2. Bun 命令参数构造：
   - 配置解析命令走 sidecar Bun
   - 安装命令走 `bun install`
   - Dev server 走 `bun run docs:dev`
   - `cwd`、必要环境变量和可选 `--port` 参数传递正确
3. sidecar 构建链：
   - `src-tauri/build.rs` 必须以 `src-tauri/bun-sidecar.json` 为唯一输入来源，正确读取 `version`、下载 URL、目标 exe 名；
   - 本地 sidecar 已存在且 version/hash stamp 与配置一致时，必须复用，不再重新下载；
   - 本地 sidecar 已存在但 stamp/version 与配置不一致时，必须重新下载并覆盖；
   - 修改 `bun-sidecar.json` 后再次执行构建时，必须重新评估该缓存，证明 `rerun-if-changed` 生效；
   - `bun-sidecar.json` 缺项、非法或下载/解压失败时，构建必须直接失败；
   - 下载或解压失败时，`pnpm tauri build` / `pnpm tauri dev` 必须在构建期失败，并明确报出 sidecar 准备失败。
4. 原有停止逻辑、URL 提取逻辑与事件流不因运行时切换而退化。
5. 增加一次 Windows smoke check，至少验证：
   - 在没有预置 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe` 的情况下，`pnpm tauri build` 或 `pnpm tauri dev` 能自动准备 sidecar；
   - sidecar 打包落位、capability 白名单生效；
   - 三条命令各能成功启动一次。
6. 仓库状态验收：
   - `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe` 不再作为 Git 跟踪文件；
   - 推送路径不再因 100 MB 单文件限制被 GitHub 拒绝。

### 回归

1. Git 功能不应因移除系统 Git 检查而退化。
2. VitePress 目录树、文档读写、预览等与运行时无关的能力不应受影响。
3. IP 池预热、GitHub 登录流程与按钮跳转行为保持原语义。
4. 本仓库自身开发/构建命令仍继续沿用现有 Node/pnpm 工具链，不纳入本轮变更。

## 风险与约束

1. Windows 版 Bun 二进制仍会进入安装包，需要接受包体增长。
2. Bun 与目标项目脚本语义需保持兼容；若 `fireworks-notes-society` 存在 Node/pnpm 专有脚本，本轮切换前需要以 Bun 为准修正调用方式。
3. 当前只做 Windows；后续扩展到其他平台时，需要补齐对应目标三元组资源与 capability 配置。
4. 若现有前端/测试仍深度绑定 pnpm 命名，本轮需要顺手收口，不应留下“实际用 Bun，字段还叫 pnpm”的半迁移状态。
5. 仓库内仍存在少量系统 `git` CLI 辅助路径；本轮只移除启动门禁，不把“全仓库彻底去 Git CLI 依赖”作为完成条件。
6. 本轮已选“构建时下载”方案，首次 Windows `tauri dev/build` 将依赖网络可达性；需要把下载失败明确定义为构建期失败，而不是运行时兜底逻辑。

## 结论

这次改动不是“把系统 Node/pnpm 检查换个名字继续展示”，而是把它们从用户前置条件里彻底拿掉。

启动页只保留真正需要在启动阶段完成的流程；Git 不再作为启动门禁；VitePress 相关 JS 运行时在 Windows 上统一改为应用内置 Bun。这样可以先拿掉用户机器上的 Node/pnpm 运行时前置条件，并把文档编辑运行时边界收回到应用自身可控范围内；残余 Git CLI 辅助路径则留到后续单独收口。
