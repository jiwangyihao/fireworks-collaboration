# 内置 Bun 运行时与启动检查收敛 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 移除启动页对系统 Git/Node/pnpm 的前置门禁，并把 Windows 下 VitePress 相关运行时切到应用内置 Bun，同时保持文档项目绑定、依赖安装和预览启动链路可用。

**Architecture:** 前端把“系统工具是否安装”从启动门槛里拿掉，只保留真正的启动流程状态；Rust 后端新增一个很薄的 Bun sidecar 命令描述层，把 `vitepress_parse_config`、`vitepress_install_dependencies`、`vitepress_start_dev_server` 统一切到内置 Bun。依赖状态契约同步从 pnpm 语义切到 Bun 语义，并在 store/view 层补齐 fresh clone 与安装启动失败的状态恢复。

**Tech Stack:** Tauri v2、tauri-plugin-shell sidecar、Rust integration/unit tests、Vue 3 + Pinia、Vitest

---

**Preconditions:**
- 设计文档：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\docs\superpowers\specs\2026-04-23-bundled-bun-vitepress-runtime-design.md`
- 当前实现 worktree：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bundled-bun-runtime`
- 前端基线：`pnpm test` 已在该 worktree 通过。
- Rust 全量基线：`cargo test --quiet` 当前在未改动前就失败，报 `hdrhistogram` / `trust_dns_resolver` rlib 错误（`workspace` / `git` 测试编译阶段），不要把这两个错误算成本任务回归。
- 所有 `pnpm` 命令都在仓库根目录执行：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bundled-bun-runtime`
- 所有 `cargo` 命令都在 `src-tauri` 目录执行：`C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bundled-bun-runtime\src-tauri`
- 不自动创建 commit；除非用户明确要求，否则只完成代码、测试与文档修改。

**File Structure:**
- Create: `src-tauri/src/app/commands/vitepress_runtime.rs`
- Modify: `src-tauri/src/app/commands/mod.rs`
- Modify: `src-tauri/src/app/commands/vitepress.rs`
- Modify: `src-tauri/tests/vitepress_test.rs`
- Modify: `src-tauri/tauri.conf.json`
- Modify: `src-tauri/capabilities/default.json`
- Modify: `src/api/vitepress.ts`
- Modify: `src/api/__tests__/vitepress.test.ts`
- Modify: `src/stores/document.ts`
- Modify: `src/stores/__tests__/document.test.ts`
- Modify: `src/views/CheckView.vue`
- Modify: `src/views/__tests__/check-view.test.ts`
- Modify: `src/views/DocumentView.vue`
- Delete: `src/utils/environ-check.ts`
- Delete: `src/utils/__tests__/environ-check.test.ts`

**Verification Strategy:**
- `pnpm vitest run src/views/__tests__/check-view.test.ts src/api/__tests__/vitepress.test.ts src/stores/__tests__/document.test.ts`
- `cargo test --quiet --test vitepress_test test_vitepress_check_dependencies`
- `cargo test --quiet bun_command_spec --lib`
- `rg "environ-check|checkGit|checkNode|checkPnpm" src`
- `rg '"node"|"pnpm"' src-tauri/capabilities/default.json`
- Windows smoke check: `pnpm tauri dev`，绑定一个未安装依赖的目标 VitePress worktree，确认“可安装依赖”入口存在、`bun install` 可启动、`bun run docs:dev` 可启动并能拿到 URL。

### Task 1: 切换依赖状态契约到 Bun

**Files:**
- Modify: `src-tauri/src/app/commands/vitepress.rs`
- Modify: `src-tauri/tests/vitepress_test.rs`
- Modify: `src/api/vitepress.ts`
- Modify: `src/api/__tests__/vitepress.test.ts`
- Modify: `src/stores/__tests__/document.test.ts`

- [ ] **Step 1: 先写失败的 Rust 依赖状态测试**

在 `src-tauri/tests/vitepress_test.rs` 里把依赖状态测试改成 Bun 语义，并补上“只有 `node_modules` 也不能算已安装”的反例：

```rust
#[tokio::test]
async fn test_vitepress_check_dependencies_uses_bun_contract() {
    let dir = tempdir().unwrap();
    let root = dir.path();
    let root_str = root.to_string_lossy().to_string();

    let status = vitepress_check_dependencies(root_str.clone()).await.unwrap();
    assert!(!status.installed);
    assert!(!status.bun_lock_exists);
    assert!(!status.bun_lockb_exists);
    assert!(!status.node_modules_exists);
    assert_eq!(status.package_manager, "bun");

    fs::create_dir(root.join("node_modules")).unwrap();
    let status = vitepress_check_dependencies(root_str.clone()).await.unwrap();
    assert!(!status.installed);
    assert!(!status.bun_lock_exists);
    assert!(!status.bun_lockb_exists);
    assert!(status.node_modules_exists);

    fs::write(root.join("bun.lock"), "").unwrap();
    let status = vitepress_check_dependencies(root_str.clone()).await.unwrap();
    assert!(status.installed);
    assert!(status.bun_lock_exists);
    assert!(!status.bun_lockb_exists);

    fs::remove_file(root.join("bun.lock")).unwrap();
    fs::write(root.join("bun.lockb"), "legacy").unwrap();
    let status = vitepress_check_dependencies(root_str).await.unwrap();
    assert!(status.installed);
    assert!(!status.bun_lock_exists);
    assert!(status.bun_lockb_exists);
}
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
cargo test --quiet --test vitepress_test test_vitepress_check_dependencies
```

Expected: FAIL，提示 `bun_lock_exists` / `bun_lockb_exists` 字段不存在，或旧 `pnpm*` 字段断言不再匹配。

- [ ] **Step 3: 写最小 Rust 实现，替换旧的 pnpm 字段**

在 `src-tauri/src/app/commands/vitepress.rs` 里把 `DependencyStatus` 和 `vitepress_check_dependencies()` 改成下面这组最小契约：

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyStatus {
    pub installed: bool,
    pub bun_lock_exists: bool,
    pub bun_lockb_exists: bool,
    pub node_modules_exists: bool,
    pub outdated: bool,
    pub package_manager: String,
}

let bun_lock = project.join("bun.lock");
let bun_lockb = project.join("bun.lockb");
let node_modules = project.join("node_modules");

let bun_lock_exists = bun_lock.exists();
let bun_lockb_exists = bun_lockb.exists();
let node_modules_exists = node_modules.exists();
let installed = (bun_lock_exists || bun_lockb_exists) && node_modules_exists;
```

要点：
- 不再保留 `pnpmLockExists` / `pnpmStoreExists`
- `packageManager` 固定返回 `"bun"`
- `installed` 必须是锁文件与 `node_modules` 的 AND 语义

- [ ] **Step 4: 先写失败的前端契约测试**

同步更新 `src/api/__tests__/vitepress.test.ts` 和 `src/stores/__tests__/document.test.ts` 的 mock 形状：

```ts
const mockResult = {
  installed: true,
  bunLockExists: true,
  bunLockbExists: false,
  nodeModulesExists: true,
  outdated: false,
  packageManager: "bun",
};
```

在 `document.test.ts` 里保留 `installed` 断言，但把旧 `pnpm*` mock 字段全部改掉。

- [ ] **Step 5: Run tests to verify they fail**

Run:

```powershell
pnpm vitest run src/api/__tests__/vitepress.test.ts src/stores/__tests__/document.test.ts
```

Expected: FAIL，提示 `DependencyStatus` 类型仍然是旧字段。

- [ ] **Step 6: 写最小 TypeScript 实现**

在 `src/api/vitepress.ts` 里把接口改成：

```ts
export interface DependencyStatus {
  installed: boolean;
  bunLockExists: boolean;
  bunLockbExists: boolean;
  nodeModulesExists: boolean;
  outdated: boolean;
  packageManager: string;
}
```

不要在前端保留任何 `pnpm*` 残余字段。

- [ ] **Step 7: 重新运行 Rust 与前端测试**

Run:

```powershell
cargo test --quiet --test vitepress_test test_vitepress_check_dependencies
pnpm vitest run src/api/__tests__/vitepress.test.ts src/stores/__tests__/document.test.ts
```

Expected: PASS，依赖状态契约完全切到 Bun。

### Task 2: 移除启动页系统环境门禁

**Files:**
- Modify: `src/views/CheckView.vue`
- Modify: `src/views/__tests__/check-view.test.ts`
- Delete: `src/utils/environ-check.ts`
- Delete: `src/utils/__tests__/environ-check.test.ts`

- [ ] **Step 1: 先写失败的启动页测试**

在 `src/views/__tests__/check-view.test.ts` 里增加未认证路径的断言，并去掉对 `environ-check.ts` 的依赖式 mock：

```ts
it("未认证时在保留启动状态成功后按钮仍可点击，并触发 OAuth 路径", async () => {
  const router = makeRouter();
  await router.push("/");
  await router.isReady();

  const authenticated = ref(false);
  const user = ref(null);

  const wrapper = mount(CheckView, {
    global: {
      plugins: [router],
      provide: { authenticated, user },
      stubs: { StatusList: { template: "<ul />", props: ["items"] } },
    },
  });

  await flushPromises();

  const btn = wrapper.get("button.btn");
  expect((btn.element as HTMLButtonElement).disabled).toBe(false);
});
```

同时保留现有“已认证后可跳转 `/project`”用例，但删除 `checkGit/checkNode/checkPnpm` 的 mock。

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
pnpm vitest run src/views/__tests__/check-view.test.ts
```

Expected: FAIL，因为组件仍依赖 `environ-check.ts`，并且按钮逻辑还绑着三项环境检查。

- [ ] **Step 3: 写最小实现，删除系统环境检查链路**

在 `src/views/CheckView.vue` 里做三件事：

```ts
import type { StatusItem } from "@/components/widget/StatusList.vue";

const statusList = ref<StatusItem[]>([
  {
    id: 1,
    type: "warning",
    message: "正在启动代理 IP 池预热",
  },
]);

onMounted(async () => {
  try {
    const activation = await startIpPoolPreheater();
    // 仅更新 IP 池相关状态
  } catch (error) {
    statusList.value[0] = {
      ...statusList.value[0],
      type: "error",
      message: `IP 池预热失败：${String(error)}`,
    };
  }

  loginLoading.value = true;
  loginLabel.value = "正在检查登录状态...";
  await checkGitHubAuthentication();
  loginLoading.value = false;
});
```

按钮禁用条件收敛成：

```vue
:disabled="loginLoading || !statusList.every((status) => status.type === 'success')"
```

要求：
- 删除 `checkGit` / `checkNode` / `checkPnpm` 的 import 与调用
- 不新增“Bun 已内置 / Git 已内置”之类状态行
- 未认证用户仍可点击按钮，点击后进入 OAuth

- [ ] **Step 4: 删除旧环境检查文件并确认无残留引用**

删除：

```text
src/utils/environ-check.ts
src/utils/__tests__/environ-check.test.ts
```

Run:

```powershell
rg "environ-check|checkGit|checkNode|checkPnpm" src
```

Expected: 零匹配。

- [ ] **Step 5: 重新运行启动页测试**

Run:

```powershell
pnpm vitest run src/views/__tests__/check-view.test.ts
```

Expected: PASS，已认证与未认证两条按钮路径都通过。

### Task 3: 建立 Bun sidecar 命令描述层与 Tauri 配置

**Files:**
- Create: `src-tauri/src/app/commands/vitepress_runtime.rs`
- Modify: `src-tauri/src/app/commands/mod.rs`
- Modify: `src-tauri/tauri.conf.json`
- Modify: `src-tauri/capabilities/default.json`

- [ ] **Step 1: 先写失败的 Bun 命令描述测试**

在新文件 `src-tauri/src/app/commands/vitepress_runtime.rs` 里先写 `#[cfg(test)]` 单元测试：

```rust
#[test]
fn bun_command_spec_install_uses_sidecar_bun() {
    let spec = BunCommandSpec::install();
    assert_eq!(spec.program, "bun");
    assert!(spec.sidecar);
    assert_eq!(spec.args, vec!["install"]);
}

#[test]
fn bun_command_spec_docs_dev_appends_port() {
    let spec = BunCommandSpec::docs_dev(Some(4173));
    assert_eq!(spec.args, vec!["run", "docs:dev", "--port", "4173"]);
}

#[test]
fn bun_command_spec_parse_script_preserves_script_path() {
    let spec = BunCommandSpec::parse_script("C:/tmp/vitepress_parser.mjs");
    assert_eq!(spec.args, vec!["C:/tmp/vitepress_parser.mjs"]);
}
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
cargo test --quiet bun_command_spec --lib
```

Expected: FAIL，因为 `BunCommandSpec` 还不存在。

- [ ] **Step 3: 写最小 helper 实现**

在 `src-tauri/src/app/commands/vitepress_runtime.rs` 里实现最薄的一层描述对象：

```rust
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BunCommandSpec {
    pub program: &'static str,
    pub sidecar: bool,
    pub args: Vec<String>,
}

impl BunCommandSpec {
    pub fn install() -> Self {
        Self { program: "bun", sidecar: true, args: vec!["install".into()] }
    }

    pub fn docs_dev(port: Option<u16>) -> Self {
        let mut args = vec!["run".into(), "docs:dev".into()];
        if let Some(port) = port {
            args.push("--port".into());
            args.push(port.to_string());
        }
        Self { program: "bun", sidecar: true, args }
    }

    pub fn parse_script(script: &str) -> Self {
        Self { program: "bun", sidecar: true, args: vec![script.into()] }
    }
}
```

同时提供一个把 `BunCommandSpec` 应用到 `window.shell().sidecar("bun")` 的运行时辅助函数。

- [ ] **Step 4: 接入模块并更新 Tauri 配置**

在 `src-tauri/src/app/commands/mod.rs` 导出 helper 模块；然后改配置：

`src-tauri/tauri.conf.json`

```json
{
  "bundle": {
    "active": true,
    "targets": "all",
    "externalBin": ["bin/bun"]
  }
}
```

`src-tauri/capabilities/default.json`

```json
{
  "identifier": "shell:allow-execute",
  "allow": [
    {
      "name": "bun",
      "cmd": "bun",
      "args": true,
      "sidecar": true
    },
    {
      "name": "explorer",
      "cmd": "explorer",
      "args": true
    }
  ]
}
```

以及对应的 `shell:allow-spawn` Bun 条目。迁移后若 `cmd` / `powershell` 已无调用点，就从 capability 里删掉。

- [ ] **Step 5: 重新运行 helper 测试并检查配置残留**

Run:

```powershell
cargo test --quiet bun_command_spec --lib
rg '"node"|"pnpm"' src-tauri/capabilities/default.json
```

Expected: Rust helper tests PASS，`default.json` 不再包含系统 `node` / `pnpm` 执行白名单。

### Task 4: 把 VitePress 命令切到 Bun，并补齐绑定/安装失败状态恢复

**Files:**
- Modify: `src-tauri/src/app/commands/vitepress.rs`
- Modify: `src/stores/document.ts`
- Modify: `src/stores/__tests__/document.test.ts`
- Modify: `src/views/DocumentView.vue`

- [ ] **Step 1: 先写失败的 store 测试**

在 `src/stores/__tests__/document.test.ts` 增加两条失败测试：

```ts
it("detectProject 在 parseConfig 失败时仍继续检查依赖", async () => {
  const store = useDocumentStore();
  store.worktreePath = "/project/root";

  vi.mocked(api.detectVitePressProject).mockResolvedValue({
    isVitepress: true,
    configPath: "/project/.vitepress/config.mts",
    contentRoot: ".",
    projectName: "demo",
  } as any);
  vi.mocked(api.parseConfig).mockRejectedValue(new Error("missing deps"));
  vi.mocked(api.checkDependencies).mockResolvedValue({
    installed: false,
    bunLockExists: true,
    bunLockbExists: false,
    nodeModulesExists: false,
    outdated: false,
    packageManager: "bun",
  } as any);

  await store.detectProject();

  expect(api.checkDependencies).toHaveBeenCalledWith("/project/root");
  expect(store.error).toBeNull();
});

it("installProjectDependencies 在启动即失败时会恢复 isInstalling", async () => {
  const store = useDocumentStore();
  store.worktreePath = "/project/root";
  vi.mocked(api.installDependencies).mockRejectedValue(new Error("bun missing"));

  await expect(store.installProjectDependencies()).rejects.toThrow("bun missing");
  expect(store.isInstalling).toBe(false);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:

```powershell
pnpm vitest run src/stores/__tests__/document.test.ts
```

Expected: FAIL，因为当前 store 在 `parseConfig` reject 后只 `console.warn`，但安装启动即失败不会清理 `isInstalling`。

- [ ] **Step 3: 写最小 store 实现，锁死 best-effort 与失败恢复**

在 `src/stores/document.ts` 中把两处边界写死：

```ts
try {
  config.value = await parseConfig(worktreePath.value);
} catch (e) {
  console.warn("Failed to parse config:", e);
}

await checkProjectDependencies();
```

和：

```ts
async function installProjectDependencies() {
  if (!worktreePath.value) return;
  isInstalling.value = true;
  try {
    await apiInstallDependencies(worktreePath.value);
  } catch (e) {
    isInstalling.value = false;
    throw e;
  }
}
```

要求：
- `parseConfig` 的依赖缺失失败不阻断安装入口
- 安装命令一旦在发出 `install-finish` 前就 reject，页面必须可重试

- [ ] **Step 4: 把 `vitepress.rs` 的三条命令切到 Bun helper**

把当前三处执行路径改成使用 `BunCommandSpec`：

```rust
let spec = BunCommandSpec::parse_script(script_path.to_string_lossy().as_ref());
let output = bun_sidecar_output(&window, project, &spec)
    .await
    .map_err(|e| format!("Failed to execute bundled bun script: {e}"))?;
```

```rust
let spec = BunCommandSpec::install();
let (mut rx, _child) = bun_sidecar_spawn(&window, Path::new(&project_path), &spec)
    .map_err(|e| format!("Failed to spawn bun install: {e}"))?;
```

```rust
let spec = BunCommandSpec::docs_dev(port);
let (mut rx, child) = bun_sidecar_spawn(&window, Path::new(&project_path), &spec)
    .map_err(|e| format!("Failed to start bun dev server: {e}"))?;
```

同时保留：
- 临时脚本清理
- install progress / finish 事件
- dev server URL 提取
- Windows `taskkill /T` 停止逻辑

- [ ] **Step 5: 把 `DocumentView.vue` 收口到通用安装日志语义**

把 pnpm 专用命名改成通用命名，避免后续实现者继续把 Bun 当 pnpm 解析：

```ts
function parseInstallProgress(line: string) {
  const cleanLine = line.replace(/\x1b\[[0-9;]*m/g, "");
  const pnpmLikeMatch = cleanLine.match(
    /Progress:\s*resolved\s+(\d+).*?reused\s+(\d+).*?downloaded\s+(\d+).*?added\s+(\d+)/i
  );
  if (!pnpmLikeMatch) return;

  installProgress.value = {
    resolved: parseInt(pnpmLikeMatch[1]) || 0,
    reused: parseInt(pnpmLikeMatch[2]) || 0,
    downloaded: parseInt(pnpmLikeMatch[3]) || 0,
    added: parseInt(pnpmLikeMatch[4]) || 0,
    done: cleanLine.toLowerCase().includes("done"),
  };
}
```

这里的重点不是强行解析 Bun 数字进度，而是：
- 日志持续可见
- `install-finish` 后状态正确收口
- 若 Bun 输出刚好兼容，数字进度可作为附加增强

- [ ] **Step 6: 重新运行目标测试**

Run:

```powershell
pnpm vitest run src/stores/__tests__/document.test.ts
cargo test --quiet bun_command_spec --lib
cargo test --quiet --test vitepress_test test_vitepress_check_dependencies
```

Expected: PASS，store 状态恢复、Bun helper、依赖检测三条主线都通过。

### Task 5: 完成针对本功能的回归与 Windows smoke check

**Files:**
- Modify: `src/views/__tests__/check-view.test.ts`
- Modify: `src/api/__tests__/vitepress.test.ts`
- Modify: `src/stores/__tests__/document.test.ts`
- Modify: `docs/superpowers/specs/2026-04-23-bundled-bun-vitepress-runtime-design.md`（仅在实现与规格不一致时回写）

- [ ] **Step 1: 跑前端目标测试集合**

Run:

```powershell
pnpm vitest run src/views/__tests__/check-view.test.ts src/api/__tests__/vitepress.test.ts src/stores/__tests__/document.test.ts
```

Expected: PASS，启动页、API 契约、store 回归同时通过。

- [ ] **Step 2: 做静态残留检查**

Run:

```powershell
rg "environ-check|checkGit|checkNode|checkPnpm" src
rg '"node"|"pnpm"' src-tauri/capabilities/default.json
```

Expected:
- 第一条零匹配
- 第二条只允许留下与本任务无关的文本残留；如果还有 runtime 执行白名单条目，视为失败

- [ ] **Step 3: 运行 Windows smoke check**

Run:

```powershell
pnpm tauri dev
```

在应用里手工验证：

1. 启动页不再出现 Git/Node/pnpm 三项系统检查。
2. 未登录时按钮可点击，点击后进入 OAuth。
3. 绑定一个未安装依赖的 VitePress/Bun worktree 时，不会因为 `parseConfig` 失败被直接拦住。
4. 点击安装依赖后能看到滚动日志；若 Bun sidecar 缺失，安装态会恢复并允许重试。
5. 安装完成后依赖状态更新为已安装。
6. 启动预览后能拿到 URL；停止预览仍可正常结束进程。

- [ ] **Step 4: 对照规格做一次自检**

检查以下几点是否都已落地：

```text
1. 启动页不再把系统工具作为门禁
2. DependencyStatus 完全切到 Bun 字段
3. Rust 命令统一走 sidecar Bun
4. fresh clone 的 parseConfig 失败不阻断安装入口
5. 安装启动即失败时页面可恢复可重试状态
6. capability 不再暴露 node/pnpm runtime 执行白名单
```

若其中任一点不满足，回到对应任务补齐后再结束。
