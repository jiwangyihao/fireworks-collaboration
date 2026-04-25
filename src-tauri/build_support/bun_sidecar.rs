use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const SIDECAR_EXE_NAME: &str = "bun-x86_64-pc-windows-msvc.exe";
pub const SIDECAR_STAMP_NAME: &str = "bun-x86_64-pc-windows-msvc.stamp";

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct BunSidecarConfig {
    #[serde(rename = "version")]
    pub version: String,
    #[serde(rename = "windowsX64ZipUrl")]
    pub windows_x64_zip_url: String,
    #[serde(rename = "windowsX64ExeName")]
    pub windows_x64_exe_name: String,
    #[serde(rename = "windowsX64Sha256")]
    pub windows_x64_sha256: String,
}

pub trait SidecarIo {
    fn download(&self, url: &str, destination: &Path) -> Result<(), String>;
    fn extract_file(
        &self,
        zip_path: &Path,
        inner_path: &str,
        destination: &Path,
    ) -> Result<(), String>;
}

fn remove_path_if_exists(path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => if metadata.is_dir() {
            fs::remove_dir_all(path)
        } else {
            fs::remove_file(path)
        }
        .map_err(|error| format!("remove {}: {error}", path.display())),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("inspect {}: {error}", path.display())),
    }
}

fn cleanup_path(path: &Path) {
    let _ = remove_path_if_exists(path);
}

pub fn load_config_from_str(contents: &str) -> Result<BunSidecarConfig, String> {
    let config: BunSidecarConfig = serde_json::from_str(contents)
        .map_err(|error| format!("parse bun-sidecar.json: {error}"))?;
    validate_config(&config)?;
    Ok(config)
}

pub fn load_config(path: &Path) -> Result<BunSidecarConfig, String> {
    let contents =
        fs::read_to_string(path).map_err(|error| format!("read {}: {error}", path.display()))?;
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

    let checksum = config.windows_x64_sha256.trim();
    if checksum.len() != 64 || !checksum.chars().all(|value| value.is_ascii_hexdigit()) {
        return Err("windowsX64Sha256 must be a 64-character hex SHA-256".to_string());
    }

    Ok(())
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let bytes = fs::read(path).map_err(|error| format!("read {}: {error}", path.display()))?;
    Ok(Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn verify_exe_checksum(path: &Path, expected_sha256: &str) -> Result<(), String> {
    let actual_sha256 = sha256_file(path)?;
    if actual_sha256 != expected_sha256.to_ascii_lowercase() {
        return Err(format!(
            "checksum mismatch for {}: expected {}, got {}",
            path.display(),
            expected_sha256,
            actual_sha256
        ));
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

pub fn should_prepare_sidecar(tauri_app_enabled: bool, target_triple: Option<&str>) -> bool {
    tauri_app_enabled && target_triple == Some("x86_64-pc-windows-msvc")
}

pub fn sidecar_paths(manifest_dir: &Path) -> (PathBuf, PathBuf) {
    let bin_dir = manifest_dir.join("bin");
    (
        bin_dir.join(SIDECAR_EXE_NAME),
        bin_dir.join(SIDECAR_STAMP_NAME),
    )
}

pub fn prepare_sidecar_with_io(
    manifest_dir: &Path,
    scratch_root: &Path,
    config: &BunSidecarConfig,
    io: &impl SidecarIo,
) -> Result<(), String> {
    validate_config(config)?;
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
        let bin_dir = exe_path
            .parent()
            .ok_or_else(|| "sidecar exe path has no parent".to_string())?;
        fs::create_dir_all(bin_dir)
            .map_err(|error| format!("create {}: {error}", bin_dir.display()))?;

        remove_path_if_exists(&stamp_path)?;
        remove_path_if_exists(&scratch_dir)?;
        fs::create_dir_all(&scratch_dir)
            .map_err(|error| format!("create {}: {error}", scratch_dir.display()))?;

        io.download(&config.windows_x64_zip_url, &zip_path)?;
        io.extract_file(&zip_path, &config.windows_x64_exe_name, &tmp_exe_path)?;
        verify_exe_checksum(&tmp_exe_path, &config.windows_x64_sha256)?;

        remove_path_if_exists(&exe_path)?;
        fs::rename(&tmp_exe_path, &exe_path).map_err(|error| {
            format!(
                "move {} to {}: {error}",
                tmp_exe_path.display(),
                exe_path.display()
            )
        })?;

        fs::write(&tmp_stamp_path, stamp)
            .map_err(|error| format!("write {}: {error}", tmp_stamp_path.display()))?;
        fs::rename(&tmp_stamp_path, &stamp_path).map_err(|error| {
            format!(
                "move {} to {}: {error}",
                tmp_stamp_path.display(),
                stamp_path.display()
            )
        })?;

        Ok(())
    })();

    cleanup_path(&tmp_exe_path);
    cleanup_path(&tmp_stamp_path);
    cleanup_path(&scratch_dir);

    result
}
