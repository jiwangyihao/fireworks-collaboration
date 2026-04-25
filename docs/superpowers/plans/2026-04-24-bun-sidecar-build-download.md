# Bun Sidecar Build Download Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 Windows Bun sidecar 从“仓库直接跟踪 112 MB exe”改成“构建时根据项目内配置下载固定版本 zip 并自动解压落位”，从而解除 GitHub 100 MB 单文件推送阻塞。

**Architecture:** 保持现有 `src-tauri/tauri.conf.json` 的 `externalBin = ["bin/bun"]` 和运行时 `window.shell().sidecar("bun")` 契约不变，只替换 sidecar 资源准备方式。`src-tauri/bun-sidecar.json` 是 Bun 版本、官方 zip URL、zip 内 exe 路径的唯一事实来源；`src-tauri/build.rs` 只在 `tauri-app` feature 且 Cargo target 为 Windows 时读取该配置，按稳定 stamp 复用或刷新 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`。

**Tech Stack:** Rust build script (`build.rs`), `serde`/`serde_json`, blocking HTTPS download (`ureq`), zip extraction (`zip`), Tauri sidecar packaging, Cargo integration tests, git ignore/history verification.

---

## Preconditions

- Worktree: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download`
- Spec: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\docs\superpowers\specs\2026-04-23-bundled-bun-vitepress-runtime-design.md`
- 当前基线：`cargo test --quiet bun_command_spec --lib` 在该 worktree 已通过。
- 不自动创建 git commit；只有用户明确要求时才提交。
- 不在实现任务中执行 `git push`；只有实现和历史验证通过后，按用户确认的集成方式处理推送。

## File Structure

- Create: `src-tauri/bun-sidecar.json`
  - Bun sidecar 唯一配置源，完整内容固定为：

```json
{
  "version": "1.3.13",
  "windowsX64ZipUrl": "https://github.com/oven-sh/bun/releases/download/bun-v1.3.13/bun-windows-x64.zip",
  "windowsX64ExeName": "bun-windows-x64/bun.exe"
}
```

- Create: `src-tauri/build_support/bun_sidecar.rs`
  - 存放可由 `build.rs` 和 integration test 复用的纯逻辑：配置解析、字段校验、target/stamp 路径、expected stamp、缓存判定、feature/target gating、fake I/O 可测试的准备流程。
- Create: `src-tauri/tests/build_sidecar.rs`
  - 通过 `#[path = "../build_support/bun_sidecar.rs"] mod bun_sidecar;` 复用同一份实现，覆盖纯逻辑、缓存、配置变更、失败路径，不访问网络。
- Modify: `src-tauri/build.rs`
  - 引入 `#[path = "build_support/bun_sidecar.rs"] mod bun_sidecar;`。
  - 始终声明 `cargo:rerun-if-changed=bun-sidecar.json`。
  - 仅当 `cfg!(feature = "tauri-app")` 且 `CARGO_CFG_TARGET_OS == "windows"` 时准备 sidecar。
  - 使用真实下载/解压 I/O，把 zip 和解压临时目录放在 `OUT_DIR` 下。
- Modify: `src-tauri/Cargo.toml`
  - 在 `[build-dependencies]` 增加 build script 专用依赖：`serde` with `derive`、`serde_json`、`ureq`、`zip`。
- Modify: `src-tauri/Cargo.lock`
  - 由 Cargo 自动更新新增 build-dependencies 的锁定版本。
- Modify: `src-tauri/.gitignore`
  - 忽略 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`、`.tmp` 和 `.stamp` 产物。
- Delete from git tracking only: `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`
  - 使用 `git rm --cached -- src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`，保留本地物理文件但从索引移除。
  - 不需要 `src-tauri/bin/.gitkeep`；`build.rs` 必须在落位前执行 `fs::create_dir_all(destination.parent())`，fresh checkout 没有 `bin/` 目录也能构建。

## Required Constants And Stamp Contract

- Tauri sidecar target path固定为 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`，来自现有 `externalBin = ["bin/bun"]` + Windows target triple 约定，不从配置派生。
- Stamp path固定为 `src-tauri/bin/bun-x86_64-pc-windows-msvc.stamp`。
- Expected stamp 是由 `src-tauri/bun-sidecar.json` 三个字段派生出的稳定 JSON 字符串，字段顺序固定为 `version`、`windowsX64ZipUrl`、`windowsX64ExeName`：

```json
{"version":"1.3.13","windowsX64ZipUrl":"https://github.com/oven-sh/bun/releases/download/bun-v1.3.13/bun-windows-x64.zip","windowsX64ExeName":"bun-windows-x64/bun.exe"}
```

- 只有目标 exe 与 stamp 文件同时存在，且 stamp 内容完全等于 expected stamp，才允许复用。
- 配置字段缺失、字段为空、URL 不以 `https://` 开头、`windowsX64ExeName` 不以 `.exe` 结尾，都必须返回明确错误并 fail-fast。
- 任何下载、解压、复制、rename、stamp 写入失败，都不得写入新 stamp。

## Verification Strategy

- Pure Rust tests, no network:
  - `cargo test --quiet --test build_sidecar`
  - `cargo test --quiet bun_command_spec --lib`
  - 如果仓库当前安装了 nextest：`cargo nextest run --no-fail-fast --test build_sidecar`
- Tauri smoke:
  - `pnpm tauri build`
  - 预期：没有预置 exe 时构建期下载固定 zip、解压并生成 `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`，Tauri 打包成功。
- Git tracking and ignore:
  - `git ls-files src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`
  - Expected: no output.
  - `git check-ignore -v src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`
  - Expected: shows `src-tauri/.gitignore` rule.
  - `git check-ignore -v src-tauri/bin/bun-x86_64-pc-windows-msvc.stamp`
  - Expected: shows `src-tauri/.gitignore` rule.
- GitHub 100 MB blocker history check:
  - `git rev-list --objects origin/main..HEAD | Select-String "src-tauri/bin/bun-x86_64-pc-windows-msvc.exe"`
  - Expected before any push: no output.
  - If output exists, do not push. Execute the gated Task 5 only after explicit user approval because a later deletion commit does not remove the large blob from the push range.
- Worktree cleanliness:
  - `git status --short`
  - Expected: only intentional source/config/lock/plan changes; generated exe/stamp must not appear as ordinary untracked files.

### Task 1: 建立可测试 build-support seam 与失败测试

**Files:**
- Create: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\bun-sidecar.json`
- Create: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\tests\build_sidecar.rs`
- Later Create: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\build_support\bun_sidecar.rs`

- [ ] **Step 1: 创建生产配置并写 integration test，先只依赖未来的 build-support seam**

Create `src-tauri/bun-sidecar.json` exactly as:

```json
{
  "version": "1.3.13",
  "windowsX64ZipUrl": "https://github.com/oven-sh/bun/releases/download/bun-v1.3.13/bun-windows-x64.zip",
  "windowsX64ExeName": "bun-windows-x64/bun.exe"
}
```

Create `src-tauri/tests/build_sidecar.rs` with these tests:

```rust
#[path = "../build_support/bun_sidecar.rs"]
mod bun_sidecar;

use std::{fs, path::{Path, PathBuf}};

use bun_sidecar::{
    expected_stamp, load_config, load_config_from_str, prepare_sidecar_with_io,
    should_prepare_sidecar, should_refresh_sidecar, BunSidecarConfig, SidecarIo,
    SIDECAR_EXE_NAME, SIDECAR_STAMP_NAME,
};

struct FakeIo {
    expected_url: String,
    expected_inner_path: String,
    fail_download: bool,
    fail_extract: bool,
}

impl SidecarIo for FakeIo {
    fn download(&self, url: &str, destination: &Path) -> Result<(), String> {
        assert_eq!(url, self.expected_url);
        if self.fail_download {
            return Err("download failed".to_string());
        }
        fs::write(destination, b"zip-bytes").map_err(|error| error.to_string())
    }

    fn extract_file(&self, zip_path: &Path, inner_path: &str, destination: &Path) -> Result<(), String> {
        assert!(zip_path.ends_with("bun-windows-x64.zip"));
        assert_eq!(inner_path, self.expected_inner_path);
        if self.fail_extract {
            return Err("extract failed".to_string());
        }
        fs::write(destination, b"bun-exe").map_err(|error| error.to_string())
    }
}

fn temp_project() -> tempfile::TempDir {
    tempfile::tempdir().expect("create temp project")
}

fn production_config_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("bun-sidecar.json")
}

fn production_config() -> BunSidecarConfig {
    load_config(&production_config_path()).expect("production bun-sidecar.json parses")
}

fn fake_io(config: &BunSidecarConfig, fail_download: bool, fail_extract: bool) -> FakeIo {
    FakeIo {
        expected_url: config.windows_x64_zip_url.clone(),
        expected_inner_path: config.windows_x64_exe_name.clone(),
        fail_download,
        fail_extract,
    }
}

fn bin_path(root: &Path) -> PathBuf {
    root.join("bin").join(SIDECAR_EXE_NAME)
}

fn stamp_path(root: &Path) -> PathBuf {
    root.join("bin").join(SIDECAR_STAMP_NAME)
}

#[test]
fn parses_production_config_and_builds_expected_stamp_from_config() {
    let config = production_config();

    assert!(!config.version.trim().is_empty());
    assert!(config.windows_x64_zip_url.starts_with("https://"));
    assert!(config.windows_x64_zip_url.contains(&format!("bun-v{}", config.version)));
    assert!(config.windows_x64_exe_name.ends_with(".exe"));

    let stamp = expected_stamp(&config).expect("stamp");
    let stamp_json: serde_json::Value = serde_json::from_str(&stamp).expect("stamp json");
    assert_eq!(stamp_json["version"].as_str(), Some(config.version.as_str()));
    assert_eq!(stamp_json["windowsX64ZipUrl"].as_str(), Some(config.windows_x64_zip_url.as_str()));
    assert_eq!(stamp_json["windowsX64ExeName"].as_str(), Some(config.windows_x64_exe_name.as_str()));
}

#[test]
fn rejects_missing_or_empty_config_fields() {
    assert!(load_config_from_str(r#"{"version":"0.0.0-test","windowsX64ExeName":"fixture/bun.exe"}"#).is_err());
    assert!(load_config_from_str(r#"{"version":"","windowsX64ZipUrl":"https://example.test/bun.zip","windowsX64ExeName":"bun.exe"}"#).is_err());
    assert!(load_config_from_str(r#"{"version":"0.0.0-test","windowsX64ZipUrl":"http://example.test/bun.zip","windowsX64ExeName":"bun.exe"}"#).is_err());
}

#[test]
fn reuses_only_when_exe_and_matching_stamp_exist() {
    let project = temp_project();
    let config = production_config();
    let stamp = expected_stamp(&config).expect("stamp");

    assert!(should_refresh_sidecar(&bin_path(project.path()), &stamp_path(project.path()), &stamp));

    fs::create_dir_all(project.path().join("bin")).expect("create bin");
    fs::write(bin_path(project.path()), b"bun-exe").expect("write exe");
    assert!(should_refresh_sidecar(&bin_path(project.path()), &stamp_path(project.path()), &stamp));

    fs::write(stamp_path(project.path()), &stamp).expect("write stamp");
    assert!(!should_refresh_sidecar(&bin_path(project.path()), &stamp_path(project.path()), &stamp));

    fs::write(stamp_path(project.path()), "old-stamp").expect("write old stamp");
    assert!(should_refresh_sidecar(&bin_path(project.path()), &stamp_path(project.path()), &stamp));
}

#[test]
fn config_change_changes_expected_stamp() {
    let old_config = production_config();
    let mut new_config = old_config.clone();
    new_config.version = format!("{}-changed", old_config.version);

    assert_ne!(
        expected_stamp(&old_config).expect("old stamp"),
        expected_stamp(&new_config).expect("new stamp")
    );
}

#[test]
fn prepares_only_for_windows_tauri_app_target() {
    assert!(should_prepare_sidecar(true, Some("windows")));
    assert!(!should_prepare_sidecar(false, Some("windows")));
    assert!(!should_prepare_sidecar(true, Some("linux")));
    assert!(!should_prepare_sidecar(true, None));
}

#[test]
fn prepare_sidecar_writes_exe_then_matching_stamp_without_network() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let config = production_config();

    prepare_sidecar_with_io(project.path(), scratch.path(), &config, &fake_io(&config, false, false))
        .expect("prepare sidecar");

    assert_eq!(fs::read(bin_path(project.path())).expect("read exe"), b"bun-exe");
    assert_eq!(
        fs::read_to_string(stamp_path(project.path())).expect("read stamp"),
        expected_stamp(&config).expect("stamp")
    );
    assert!(!scratch.path().join("bun-sidecar").exists());
}

#[test]
fn prepare_sidecar_download_failure_fails_without_stamp() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let config = production_config();

    let result = prepare_sidecar_with_io(project.path(), scratch.path(), &config, &fake_io(&config, true, false));

    assert!(result.expect_err("expected error").contains("download failed"));
    assert!(!bin_path(project.path()).exists());
    assert!(!stamp_path(project.path()).exists());
    assert!(!scratch.path().join("bun-sidecar").exists());
}

#[test]
fn prepare_sidecar_extract_failure_fails_without_stamp() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let config = production_config();

    let result = prepare_sidecar_with_io(project.path(), scratch.path(), &config, &fake_io(&config, false, true));

    assert!(result.expect_err("expected error").contains("extract failed"));
    assert!(!bin_path(project.path()).exists());
    assert!(!stamp_path(project.path()).exists());
    assert!(!scratch.path().join("bun-sidecar").exists());
}
```

- [ ] **Step 2: 运行测试确认先失败**

Run from `src-tauri`: `cargo test --quiet --test build_sidecar`

Expected: FAIL because `src-tauri/build_support/bun_sidecar.rs` does not exist yet.

- [ ] **Step 3: 创建 build-support seam 的最小实现**

Create `src-tauri/build_support/bun_sidecar.rs` with these public interfaces and behavior:

```rust
use std::{fs, path::{Path, PathBuf}};

use serde::{Deserialize, Serialize};

pub const SIDECAR_EXE_NAME: &str = "bun-x86_64-pc-windows-msvc.exe";
pub const SIDECAR_STAMP_NAME: &str = "bun-x86_64-pc-windows-msvc.stamp";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BunSidecarConfig {
    pub version: String,
    #[serde(rename = "windowsX64ZipUrl")]
    pub windows_x64_zip_url: String,
    #[serde(rename = "windowsX64ExeName")]
    pub windows_x64_exe_name: String,
}

pub trait SidecarIo {
    fn download(&self, url: &str, destination: &Path) -> Result<(), String>;
    fn extract_file(&self, zip_path: &Path, inner_path: &str, destination: &Path) -> Result<(), String>;
}

pub fn load_config_from_str(contents: &str) -> Result<BunSidecarConfig, String> {
    let config: BunSidecarConfig = serde_json::from_str(contents)
        .map_err(|error| format!("parse bun-sidecar.json: {error}"))?;
    validate_config(&config)?;
    Ok(config)
}

pub fn load_config(path: &Path) -> Result<BunSidecarConfig, String> {
    let contents = fs::read_to_string(path)
        .map_err(|error| format!("read {}: {error}", path.display()))?;
    load_config_from_str(&contents)
}

pub fn validate_config(config: &BunSidecarConfig) -> Result<(), String> {
    if config.version.trim().is_empty() {
        return Err("bun sidecar version must not be empty".to_string());
    }
    if !config.windows_x64_zip_url.starts_with("https://") {
        return Err("windowsX64ZipUrl must be an https URL".to_string());
    }
    if !config.windows_x64_exe_name.ends_with(".exe") {
        return Err("windowsX64ExeName must point to an exe inside the zip".to_string());
    }
    Ok(())
}

pub fn expected_stamp(config: &BunSidecarConfig) -> Result<String, String> {
    serde_json::to_string(config).map_err(|error| format!("serialize bun sidecar stamp: {error}"))
}

pub fn should_refresh_sidecar(exe_path: &Path, stamp_path: &Path, expected_stamp: &str) -> bool {
    if !exe_path.is_file() || !stamp_path.is_file() {
        return true;
    }
    fs::read_to_string(stamp_path).map_or(true, |stamp| stamp != expected_stamp)
}

pub fn should_prepare_sidecar(tauri_app_enabled: bool, target_os: Option<&str>) -> bool {
    tauri_app_enabled && target_os == Some("windows")
}

pub fn sidecar_paths(manifest_dir: &Path) -> (PathBuf, PathBuf) {
    let bin_dir = manifest_dir.join("bin");
    (bin_dir.join(SIDECAR_EXE_NAME), bin_dir.join(SIDECAR_STAMP_NAME))
}

pub fn prepare_sidecar_with_io(
    manifest_dir: &Path,
    scratch_root: &Path,
    config: &BunSidecarConfig,
    io: &impl SidecarIo,
) -> Result<(), String> {
    let stamp = expected_stamp(config)?;
    let (exe_path, stamp_path) = sidecar_paths(manifest_dir);
    if !should_refresh_sidecar(&exe_path, &stamp_path, &stamp) {
        return Ok(());
    }

    let scratch_dir = scratch_root.join("bun-sidecar");
    let zip_path = scratch_dir.join("bun-windows-x64.zip");
    let tmp_exe_path = exe_path.with_extension("exe.tmp");
    let tmp_stamp_path = stamp_path.with_extension("stamp.tmp");

    let result = (|| {
        let bin_dir = exe_path.parent().ok_or_else(|| "sidecar exe path has no parent".to_string())?;
        fs::create_dir_all(bin_dir).map_err(|error| format!("create {}: {error}", bin_dir.display()))?;
        if scratch_dir.exists() {
            fs::remove_dir_all(&scratch_dir).map_err(|error| format!("remove stale {}: {error}", scratch_dir.display()))?;
        }
        fs::create_dir_all(&scratch_dir).map_err(|error| format!("create {}: {error}", scratch_dir.display()))?;

        io.download(&config.windows_x64_zip_url, &zip_path)?;
        io.extract_file(&zip_path, &config.windows_x64_exe_name, &tmp_exe_path)?;

        if exe_path.exists() {
            fs::remove_file(&exe_path).map_err(|error| format!("remove stale {}: {error}", exe_path.display()))?;
        }
        fs::rename(&tmp_exe_path, &exe_path).map_err(|error| format!("move {} to {}: {error}", tmp_exe_path.display(), exe_path.display()))?;
        fs::write(&tmp_stamp_path, stamp).map_err(|error| format!("write {}: {error}", tmp_stamp_path.display()))?;
        if stamp_path.exists() {
            fs::remove_file(&stamp_path).map_err(|error| format!("remove stale {}: {error}", stamp_path.display()))?;
        }
        fs::rename(&tmp_stamp_path, &stamp_path).map_err(|error| format!("move {} to {}: {error}", tmp_stamp_path.display(), stamp_path.display()))?;
        Ok(())
    })();

    let _ = fs::remove_file(&tmp_exe_path);
    let _ = fs::remove_file(&tmp_stamp_path);
    let _ = fs::remove_dir_all(&scratch_dir);

    result
}
```

- [ ] **Step 4: 运行 seam 测试确认通过**

Run from `src-tauri`: `cargo test --quiet --test build_sidecar`

Expected: PASS. These tests must not create `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe` in the repository and must not access the network.

### Task 2: 接入 build.rs 真实下载/解压

**Files:**
- Verify existing: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\bun-sidecar.json`
- Modify: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\build.rs`
- Modify: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\Cargo.toml`
- Modify: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\Cargo.lock`

- [ ] **Step 1: 确认生产配置文件仍是唯一 Bun 元数据源**

Confirm `src-tauri/bun-sidecar.json` still contains the production metadata created in Task 1:

```json
{
  "version": "1.3.13",
  "windowsX64ZipUrl": "https://github.com/oven-sh/bun/releases/download/bun-v1.3.13/bun-windows-x64.zip",
  "windowsX64ExeName": "bun-windows-x64/bun.exe"
}
```

Do not repeat these production values in `build.rs`, CI commands, or fake test adapters. Tests that need the production metadata must read `src-tauri/bun-sidecar.json` through `load_config(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("bun-sidecar.json"))`.

- [ ] **Step 2: 补齐 build-dependencies**

Modify `src-tauri/Cargo.toml` `[build-dependencies]` to include:

```toml
[build-dependencies]
dotenvy = "0.15"
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tauri-build = { version = "2", features = [] }
ureq = "2"
zip = "2"
```

Then run from `src-tauri`: `cargo check --quiet --features tauri-app`

Expected: Cargo updates `Cargo.lock`; compilation may fail until `build.rs` real I/O is added, but dependency resolution must succeed.

- [ ] **Step 3: 修改 build.rs 的 gating 和 rerun 逻辑**

At the top of `src-tauri/build.rs`, add:

```rust
#[path = "build_support/bun_sidecar.rs"]
mod bun_sidecar;
```

Add helpers in `src-tauri/build.rs`:

```rust
fn target_os() -> Option<String> {
    std::env::var("CARGO_CFG_TARGET_OS").ok()
}

fn manifest_dir() -> PathBuf {
    PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"))
}
```

In both `main()` functions, keep the existing shared AI env behavior and ensure `println!("cargo:rerun-if-changed=bun-sidecar.json");` is emitted before returning. In the `#[cfg(feature = "tauri-app")] fn main()`, before `tauri_build::build();`, call sidecar preparation only when:

```rust
if bun_sidecar::should_prepare_sidecar(true, target_os().as_deref()) {
    prepare_bun_sidecar();
}
```

In `#[cfg(not(feature = "tauri-app"))] fn main()`, do not call sidecar preparation. This preserves pure `cargo test` / default `tauri-core` tests as no-network paths.

- [ ] **Step 4: 添加 build.rs 的真实 I/O adapter**

Add this implementation to `src-tauri/build.rs`:

```rust
struct RealSidecarIo;

impl bun_sidecar::SidecarIo for RealSidecarIo {
    fn download(&self, url: &str, destination: &std::path::Path) -> Result<(), String> {
        let response = ureq::get(url)
            .call()
            .map_err(|error| format!("download {url}: {error}"))?;
        let mut reader = response.into_reader();
        let mut file = fs::File::create(destination)
            .map_err(|error| format!("create {}: {error}", destination.display()))?;
        std::io::copy(&mut reader, &mut file)
            .map_err(|error| format!("write {}: {error}", destination.display()))?;
        Ok(())
    }

    fn extract_file(&self, zip_path: &std::path::Path, inner_path: &str, destination: &std::path::Path) -> Result<(), String> {
        let file = fs::File::open(zip_path)
            .map_err(|error| format!("open {}: {error}", zip_path.display()))?;
        let mut archive = zip::ZipArchive::new(file)
            .map_err(|error| format!("read zip {}: {error}", zip_path.display()))?;
        let mut entry = archive
            .by_name(inner_path)
            .map_err(|error| format!("find {inner_path} in {}: {error}", zip_path.display()))?;
        let mut output = fs::File::create(destination)
            .map_err(|error| format!("create {}: {error}", destination.display()))?;
        std::io::copy(&mut entry, &mut output)
            .map_err(|error| format!("extract {inner_path} to {}: {error}", destination.display()))?;
        Ok(())
    }
}

fn prepare_bun_sidecar() {
    let manifest_dir = manifest_dir();
    let config_path = manifest_dir.join("bun-sidecar.json");
    let config = bun_sidecar::load_config(&config_path)
        .unwrap_or_else(|error| panic!("prepare Bun sidecar: {error}"));
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    bun_sidecar::prepare_sidecar_with_io(&manifest_dir, &out_dir, &config, &RealSidecarIo)
        .unwrap_or_else(|error| panic!("prepare Bun sidecar: {error}"));
}
```

Ensure imports include `std::io` only if needed by the final compiler; otherwise keep fully qualified `std::io::copy` as shown.

- [ ] **Step 5: 验证纯测试不触发下载**

Run from `src-tauri`: `cargo test --quiet --test build_sidecar`

Expected: PASS; repository `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe` is not created by this command.

Run from `src-tauri`: `cargo test --quiet bun_command_spec --lib`

Expected: PASS; this command uses default `tauri-core` feature and must not download Bun.

- [ ] **Step 6: 验证 tauri-app build script 能编译**

Run from `src-tauri`: `cargo check --quiet --features tauri-app`

Expected: PASS or fail only because real Tauri/WebView2 platform prerequisites are missing. On Windows target, this command may trigger the real sidecar download if no matching stamp exists; network failure is treated as sidecar preparation failure. It must not fail with missing `serde`, `serde_json`, `ureq`, `zip`, module path, or feature-gating compile errors.

### Task 3: 移除大 exe 跟踪并添加 ignore 保护

**Files:**
- Modify: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\.gitignore`
- Remove from Git index: `C:\Users\34404\Documents\GitHub\fireworks-collaboration\.worktrees\bun-sidecar-download\src-tauri\bin\bun-x86_64-pc-windows-msvc.exe`

- [ ] **Step 1: 添加 sidecar 构建产物 ignore 规则**

Append to `src-tauri/.gitignore`:

```gitignore

# Bun sidecar generated during Windows Tauri builds
/bin/bun-x86_64-pc-windows-msvc.exe
/bin/bun-x86_64-pc-windows-msvc.exe.tmp
/bin/bun-x86_64-pc-windows-msvc.stamp
/bin/bun-x86_64-pc-windows-msvc.stamp.tmp
```

- [ ] **Step 2: 从 Git 索引移除已跟踪的大 exe**

Run from repo root:

```powershell
git rm --cached -- src-tauri/bin/bun-x86_64-pc-windows-msvc.exe
```

Expected: Git index records deletion of the exe, but the physical file may remain in the worktree as an ignored generated artifact.

- [ ] **Step 3: 验证 exe 与 stamp 被 ignore 且不再被跟踪**

Run from repo root:

```powershell
git ls-files src-tauri/bin/bun-x86_64-pc-windows-msvc.exe
git check-ignore -v src-tauri/bin/bun-x86_64-pc-windows-msvc.exe
git check-ignore -v src-tauri/bin/bun-x86_64-pc-windows-msvc.stamp
```

Expected:
- First command prints no output.
- `git check-ignore -v` outputs the matching `src-tauri/.gitignore` rule for both paths.

- [ ] **Step 4: 验证工作区不暴露普通未跟踪大文件**

Run from repo root:

```powershell
git status --short
```

Expected: `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe` does not appear as `??`; only source/config/lock/plan changes appear.

### Task 4: 构建 smoke 与待推送历史阻塞验证

**Files:**
- No source edits expected unless verification exposes implementation bugs.

- [ ] **Step 1: 删除本地生成 exe 后运行 Tauri smoke**

Run from repo root:

```powershell
Remove-Item -Force src-tauri/bin/bun-x86_64-pc-windows-msvc.exe -ErrorAction SilentlyContinue
Remove-Item -Force src-tauri/bin/bun-x86_64-pc-windows-msvc.stamp -ErrorAction SilentlyContinue
pnpm tauri build
```

Expected:
- `build.rs` downloads `bun-windows-x64.zip` to `OUT_DIR` scratch space, not the repo tree.
- It extracts configured `bun-windows-x64/bun.exe` and writes `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`.
- It writes `src-tauri/bin/bun-x86_64-pc-windows-msvc.stamp` after the exe is in place.
- Tauri packaging succeeds or fails only for an unrelated environment prerequisite; it must not fail because `externalBin` is missing.

- [ ] **Step 2: 验证缓存命中不会重新下载**

Run from repo root:

```powershell
$before = (Get-Item src-tauri/bin/bun-x86_64-pc-windows-msvc.exe).LastWriteTimeUtc
pnpm tauri build
$after = (Get-Item src-tauri/bin/bun-x86_64-pc-windows-msvc.exe).LastWriteTimeUtc
if ($before -ne $after) { throw "expected sidecar cache hit to preserve exe timestamp" }
```

Expected: command completes without throwing; the matching stamp causes reuse.

- [ ] **Step 3: 验证 `bun-sidecar.json` 变更会触发 build script 重新评估**

First run the pure stamp test:

```powershell
Push-Location src-tauri
cargo test --quiet --test build_sidecar config_change_changes_expected_stamp
Pop-Location
```

Expected: PASS.

Then run a reversible Windows Tauri smoke check from repo root to prove `cargo:rerun-if-changed=bun-sidecar.json` is effective:

```powershell
$configPath = "src-tauri/bun-sidecar.json"
$stampPath = "src-tauri/bin/bun-x86_64-pc-windows-msvc.stamp"
$originalConfig = Get-Content $configPath -Raw
try {
  $json = $originalConfig | ConvertFrom-Json
  $json.version = "$($json.version)-rerun-check"
  $json | ConvertTo-Json -Depth 5 | Set-Content $configPath -NoNewline

  pnpm tauri build

  $changedStamp = Get-Content $stampPath -Raw
  if ($changedStamp -notlike "*rerun-check*") {
    throw "expected changed bun-sidecar.json version to update stamp"
  }
}
finally {
  Set-Content $configPath $originalConfig -NoNewline
  pnpm tauri build
}

$restoredStamp = Get-Content $stampPath -Raw
if ($restoredStamp -like "*rerun-check*") {
  throw "expected restored bun-sidecar.json to restore stamp"
}
```

Expected: both `pnpm tauri build` invocations complete, the temporary version appears in the changed stamp, and the restored config rewrites the stamp back to the production value. If the first build does not rerun `build.rs`, the stamp assertion fails.

- [ ] **Step 4: 验证没有仓库内 zip 或解压临时目录**

Run from repo root:

```powershell
Get-ChildItem -Recurse src-tauri -Filter *.zip
Get-ChildItem -Recurse src-tauri -Directory | Where-Object { $_.Name -eq "bun-sidecar" }
```

Expected: no output from both commands.

- [ ] **Step 5: 验证待推送历史没有大 sidecar blob**

Run from repo root:

```powershell
git rev-list --objects origin/main..HEAD | Select-String "src-tauri/bin/bun-x86_64-pc-windows-msvc.exe"
```

Expected: no output.

If this command outputs any line, do not push. Because GitHub checks every object in the push range, a later deletion commit is insufficient. Continue to Task 5 only after explicit user approval for local unpushed history cleanup.

- [ ] **Step 6: 最终回归测试**

Run from `src-tauri`:

```powershell
cargo test --quiet --test build_sidecar
cargo test --quiet bun_command_spec --lib
```

Expected: both PASS.

### Task 5: 有条件清理未推送历史中的大 blob

**Gating:** Only execute this task if Task 4 Step 5 prints `src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`, and only after explicit user approval. This task rewrites or replaces local unpushed branch history; do not run it as part of normal implementation.

**Files:**
- No source edits expected. The purpose is to produce a pushable commit range that never contains the 112 MB exe object.

- [ ] **Step 1: 确认当前变更已经完整保留在工作区**

Run from repo root:

```powershell
git status --short
git diff --stat origin/main...HEAD
git diff --stat
```

Expected: output shows the intended source/config/plan changes. If unrelated user changes are present, stop and ask how to isolate them.

- [ ] **Step 2: 采用 soft reset 方式把未推送提交压回工作区和索引**

Run only after approval:

```powershell
git fetch origin
git reset --soft origin/main
```

Expected: branch `HEAD` now points at `origin/main`; all previously unpushed changes remain staged or present in the working tree. This removes the large blob from the commit range but does not delete local files.

- [ ] **Step 3: 确保大 exe 不在索引中**

Run from repo root:

```powershell
git rm --cached --ignore-unmatch -- src-tauri/bin/bun-x86_64-pc-windows-msvc.exe
git status --short
git ls-files src-tauri/bin/bun-x86_64-pc-windows-msvc.exe
```

Expected:
- `git ls-files` prints no output.
- The physical exe may still exist locally but is ignored by `src-tauri/.gitignore`.

- [ ] **Step 4: 创建新的干净提交或等待用户确认提交**

If the user has explicitly approved committing, create a Conventional Commit that includes the implementation, docs, config, ignore, and lockfile changes but excludes the generated exe:

```powershell
git add docs/superpowers src-tauri/build.rs src-tauri/build_support/bun_sidecar.rs src-tauri/tests/build_sidecar.rs src-tauri/bun-sidecar.json src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/.gitignore
git commit -m "fix(tauri): 改为构建期下载 Bun sidecar"
```

If the user has not explicitly approved committing, stop after Step 3 and report that the working tree is ready but uncommitted.

- [ ] **Step 5: 重新验证待推送历史**

Run from repo root after the clean commit exists:

```powershell
git rev-list --objects origin/main..HEAD | Select-String "src-tauri/bin/bun-x86_64-pc-windows-msvc.exe"
git status --short
```

Expected:
- `git rev-list` check prints no output.
- `git status --short` does not show `?? src-tauri/bin/bun-x86_64-pc-windows-msvc.exe`.
- Repeat the same `git rev-list --objects <remote-base>..<ref-to-push>` check on the actual ref that will be pushed, whether that ref is this feature branch or local `main`.

## Self-Review Checklist

- [ ] 规格中“构建时下载”“配置即唯一事实来源”“缓存命中/失配/配置变更重评估”“下载/解压失败 fail-fast”“纯 cargo test/nextest 不新增网络依赖”都有对应任务和验证。
- [ ] 计划没有保留“latest”“手动先放 exe”“zip 入仓”“fallback 到系统 Bun”或“以后再加 ignore”之类旧方案。
- [ ] `src-tauri/bun-sidecar.json` 是 Bun 版本、URL、zip 内 exe 路径的唯一来源；测试 fixture 与计划中的实际配置一致。
- [ ] `build.rs` 判断的是 Cargo target OS (`CARGO_CFG_TARGET_OS`)，不是 build script host `#[cfg(windows)]`。
- [ ] `.gitignore` 验证允许 `src-tauri/bin/.gitkeep` 不存在；验收目标是 exe/stamp 不被跟踪且被 ignore。
- [ ] 历史级验证明确阻止包含 112 MB exe blob 的 push。
