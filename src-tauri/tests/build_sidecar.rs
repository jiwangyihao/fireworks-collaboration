#[path = "../build_support/bun_sidecar.rs"]
mod bun_sidecar;

use std::{
    fs,
    path::{Path, PathBuf},
};

use bun_sidecar::{
    expected_stamp, load_config, load_config_from_str, prepare_sidecar_with_io,
    should_prepare_sidecar, should_refresh_sidecar, BunSidecarConfig, SidecarIo, SIDECAR_EXE_NAME,
    SIDECAR_STAMP_NAME,
};

const FAKE_EXE_BYTES: &[u8] = b"bun-exe";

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

    fn extract_file(
        &self,
        zip_path: &Path,
        inner_path: &str,
        destination: &Path,
    ) -> Result<(), String> {
        assert!(zip_path.ends_with("bun-windows-x64.zip"));
        assert_eq!(inner_path, self.expected_inner_path);
        if self.fail_extract {
            return Err("extract failed".to_string());
        }
        fs::write(destination, FAKE_EXE_BYTES).map_err(|error| error.to_string())
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};

    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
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
    let mut config = production_config();
    config.windows_x64_sha256 = sha256_hex(FAKE_EXE_BYTES);

    assert!(!config.version.trim().is_empty());
    assert!(config.windows_x64_zip_url.starts_with("https://"));
    assert!(config
        .windows_x64_zip_url
        .contains(&format!("bun-v{}", config.version)));
    assert!(config.windows_x64_exe_name.ends_with(".exe"));

    let stamp = expected_stamp(&config).expect("stamp");
    let stamp_json: serde_json::Value = serde_json::from_str(&stamp).expect("stamp json");
    assert_eq!(
        stamp_json["version"].as_str(),
        Some(config.version.as_str())
    );
    assert_eq!(
        stamp_json["windowsX64ZipUrl"].as_str(),
        Some(config.windows_x64_zip_url.as_str())
    );
    assert_eq!(
        stamp_json["windowsX64ExeName"].as_str(),
        Some(config.windows_x64_exe_name.as_str())
    );
    assert_eq!(
        stamp_json["windowsX64Sha256"].as_str(),
        Some(config.windows_x64_sha256.as_str())
    );
}

#[test]
fn rejects_missing_or_empty_config_fields() {
    assert!(load_config_from_str(
        r#"{"version":"0.0.0-test","windowsX64ExeName":"fixture/bun.exe"}"#
    )
    .is_err());
    assert!(load_config_from_str(
        r#"{"version":"","windowsX64ZipUrl":"https://example.test/bun.zip","windowsX64ExeName":"bun.exe"}"#
    )
    .is_err());
    assert!(load_config_from_str(
        r#"{"version":"0.0.0-test","windowsX64ZipUrl":"http://example.test/bun.zip","windowsX64ExeName":"bun.exe"}"#
    )
    .is_err());
    assert!(load_config_from_str(
        r#"{"version":"0.0.0-test","windowsX64ZipUrl":"https://example.test/bun.zip","windowsX64ExeName":"bun.exe"}"#
    )
    .is_err());
}

#[test]
fn reuses_only_when_exe_and_matching_stamp_exist() {
    let project = temp_project();
    let config = production_config();
    let stamp = expected_stamp(&config).expect("stamp");

    assert!(should_refresh_sidecar(
        &bin_path(project.path()),
        &stamp_path(project.path()),
        &stamp
    ));

    fs::create_dir_all(project.path().join("bin")).expect("create bin");
    fs::write(bin_path(project.path()), b"bun-exe").expect("write exe");
    assert!(should_refresh_sidecar(
        &bin_path(project.path()),
        &stamp_path(project.path()),
        &stamp
    ));

    fs::write(stamp_path(project.path()), &stamp).expect("write stamp");
    assert!(!should_refresh_sidecar(
        &bin_path(project.path()),
        &stamp_path(project.path()),
        &stamp
    ));

    fs::write(stamp_path(project.path()), "old-stamp").expect("write old stamp");
    assert!(should_refresh_sidecar(
        &bin_path(project.path()),
        &stamp_path(project.path()),
        &stamp
    ));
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
fn config_checksum_change_changes_expected_stamp() {
    let old_config = production_config();
    let mut new_config = old_config.clone();
    new_config.windows_x64_sha256 = "0".repeat(64);

    assert_ne!(
        expected_stamp(&old_config).expect("old stamp"),
        expected_stamp(&new_config).expect("new stamp")
    );
}

#[test]
fn prepares_only_for_x64_windows_msvc_tauri_app_target() {
    assert!(should_prepare_sidecar(true, Some("x86_64-pc-windows-msvc")));
    assert!(!should_prepare_sidecar(
        false,
        Some("x86_64-pc-windows-msvc")
    ));
    assert!(!should_prepare_sidecar(
        true,
        Some("aarch64-pc-windows-msvc")
    ));
    assert!(!should_prepare_sidecar(true, Some("x86_64-pc-windows-gnu")));
    assert!(!should_prepare_sidecar(
        true,
        Some("x86_64-unknown-linux-gnu")
    ));
    assert!(!should_prepare_sidecar(true, None));
}

#[test]
fn prepare_sidecar_writes_exe_then_matching_stamp_without_network() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let mut config = production_config();
    config.windows_x64_sha256 = sha256_hex(FAKE_EXE_BYTES);

    prepare_sidecar_with_io(
        project.path(),
        scratch.path(),
        &config,
        &fake_io(&config, false, false),
    )
    .expect("prepare sidecar");

    assert_eq!(
        fs::read(bin_path(project.path())).expect("read exe"),
        FAKE_EXE_BYTES
    );
    assert_eq!(
        fs::read_to_string(stamp_path(project.path())).expect("read stamp"),
        expected_stamp(&config).expect("stamp")
    );
    assert!(!scratch.path().join("bun-sidecar").exists());
}

#[test]
fn prepare_sidecar_checksum_mismatch_fails_without_stamp() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let mut config = production_config();
    config.windows_x64_sha256 = "0".repeat(64);

    let result = prepare_sidecar_with_io(
        project.path(),
        scratch.path(),
        &config,
        &fake_io(&config, false, false),
    );

    assert!(result
        .expect_err("expected error")
        .contains("checksum mismatch"));
    assert!(!bin_path(project.path()).exists());
    assert!(!stamp_path(project.path()).exists());
    assert!(!scratch.path().join("bun-sidecar").exists());
}

#[test]
fn prepare_sidecar_download_failure_fails_without_stamp() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let mut config = production_config();
    config.windows_x64_sha256 = sha256_hex(FAKE_EXE_BYTES);

    let result = prepare_sidecar_with_io(
        project.path(),
        scratch.path(),
        &config,
        &fake_io(&config, true, false),
    );

    assert!(result
        .expect_err("expected error")
        .contains("download failed"));
    assert!(!bin_path(project.path()).exists());
    assert!(!stamp_path(project.path()).exists());
    assert!(!scratch.path().join("bun-sidecar").exists());
}

#[test]
fn prepare_sidecar_extract_failure_fails_without_stamp() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let config = production_config();

    let result = prepare_sidecar_with_io(
        project.path(),
        scratch.path(),
        &config,
        &fake_io(&config, false, true),
    );

    assert!(result
        .expect_err("expected error")
        .contains("extract failed"));
    assert!(!bin_path(project.path()).exists());
    assert!(!stamp_path(project.path()).exists());
    assert!(!scratch.path().join("bun-sidecar").exists());
}

#[test]
fn prepare_sidecar_stamp_write_failure_does_not_leave_matching_stamp() {
    let project = temp_project();
    let scratch = tempfile::tempdir().expect("scratch");
    let mut config = production_config();
    config.windows_x64_sha256 = sha256_hex(FAKE_EXE_BYTES);
    let stamp = expected_stamp(&config).expect("stamp");
    let stamp_path = stamp_path(project.path());
    let tmp_stamp_path = stamp_path.with_extension("stamp.tmp");

    fs::create_dir_all(project.path().join("bin")).expect("create bin");
    fs::write(&stamp_path, &stamp).expect("write old matching stamp");
    fs::create_dir(&tmp_stamp_path).expect("block tmp stamp write");

    let result = prepare_sidecar_with_io(
        project.path(),
        scratch.path(),
        &config,
        &fake_io(&config, false, false),
    );

    assert!(result.is_err());
    assert_eq!(
        fs::read(bin_path(project.path())).expect("read exe"),
        FAKE_EXE_BYTES
    );
    assert!(!stamp_path.exists());
    assert!(!tmp_stamp_path.exists());
    assert!(!scratch.path().join("bun-sidecar").exists());
}
