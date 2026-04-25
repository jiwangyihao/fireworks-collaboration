#[cfg(feature = "tauri-app")]
#[path = "build_support/bun_sidecar.rs"]
mod bun_sidecar;

use std::{fs, path::PathBuf};
#[cfg(feature = "tauri-app")]
use std::{fs::File, io, path::Path};

fn normalized_env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn has_non_empty_env(name: &str) -> bool {
    normalized_env(name).is_some()
}

fn option_literal(name: &str) -> String {
    match normalized_env(name) {
        Some(value) => format!("Some({value:?})"),
        None => "None".to_string(),
    }
}

fn empty_option_literal() -> String {
    "None".to_string()
}

fn write_shared_ai_env_module(embed_values: bool) {
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let path = out_dir.join("shared_ai_env.rs");
    let option_for = |name: &str| {
        if embed_values {
            option_literal(name)
        } else {
            empty_option_literal()
        }
    };
    let contents = format!(
        "pub const FIREWORKS_SHARED_AI_PROVIDER: Option<&str> = {provider};\n\
pub const FIREWORKS_SHARED_AI_KEY: Option<&str> = {key};\n\
pub const FIREWORKS_SHARED_AI_SEED_VERSION: Option<&str> = {seed};\n\
pub const FIREWORKS_SHARED_AI_ENDPOINT: Option<&str> = {endpoint};\n\
pub const FIREWORKS_SHARED_AI_MODEL: Option<&str> = {model};\n\
pub const FIREWORKS_SHARED_AI_TIMEOUT_MS: Option<&str> = {timeout};\n",
        provider = option_for("FIREWORKS_SHARED_AI_PROVIDER"),
        key = option_for("FIREWORKS_SHARED_AI_KEY"),
        seed = option_for("FIREWORKS_SHARED_AI_SEED_VERSION"),
        endpoint = option_for("FIREWORKS_SHARED_AI_ENDPOINT"),
        model = option_for("FIREWORKS_SHARED_AI_MODEL"),
        timeout = option_for("FIREWORKS_SHARED_AI_TIMEOUT_MS"),
    );

    fs::write(path, contents).expect("write shared_ai_env.rs");
}

fn prepare_shared_ai_env(load_local_env: bool) {
    println!("cargo:rerun-if-changed=../.env");
    if load_local_env {
        let _ = dotenvy::from_filename("../.env");
    }

    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_PROVIDER");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_KEY");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_SEED_VERSION");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_ENDPOINT");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_MODEL");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_TIMEOUT_MS");

    println!("cargo:rerun-if-env-changed=ENABLE_REAL_SHARED_AI_SMOKE");

    write_shared_ai_env_module(load_local_env);
}

fn track_bun_sidecar_config() {
    println!("cargo:rerun-if-changed=bun-sidecar.json");
}

#[cfg(feature = "tauri-app")]
fn target_triple() -> Option<String> {
    normalized_env("TARGET")
}

#[cfg(feature = "tauri-app")]
fn manifest_dir() -> PathBuf {
    PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"))
}

#[cfg(feature = "tauri-app")]
fn out_dir() -> PathBuf {
    PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"))
}

#[cfg(feature = "tauri-app")]
struct RealSidecarIo;

#[cfg(feature = "tauri-app")]
impl bun_sidecar::SidecarIo for RealSidecarIo {
    fn download(&self, url: &str, destination: &Path) -> Result<(), String> {
        let response = ureq::get(url)
            .call()
            .map_err(|error| format!("download {url}: {error}"))?;
        let mut reader = response.into_reader();
        let mut file = File::create(destination)
            .map_err(|error| format!("create {}: {error}", destination.display()))?;

        io::copy(&mut reader, &mut file)
            .map_err(|error| format!("write {}: {error}", destination.display()))?;

        Ok(())
    }

    fn extract_file(
        &self,
        zip_path: &Path,
        inner_path: &str,
        destination: &Path,
    ) -> Result<(), String> {
        let zip_file = File::open(zip_path)
            .map_err(|error| format!("open {}: {error}", zip_path.display()))?;
        let mut archive = zip::ZipArchive::new(zip_file)
            .map_err(|error| format!("read {}: {error}", zip_path.display()))?;
        let mut entry = archive.by_name(inner_path).map_err(|error| {
            format!("extract {inner_path} from {}: {error}", zip_path.display())
        })?;
        let mut output = File::create(destination)
            .map_err(|error| format!("create {}: {error}", destination.display()))?;

        io::copy(&mut entry, &mut output)
            .map_err(|error| format!("write {}: {error}", destination.display()))?;

        Ok(())
    }
}

#[cfg(feature = "tauri-app")]
fn prepare_bun_sidecar() {
    let manifest_dir = manifest_dir();
    let config_path = manifest_dir.join("bun-sidecar.json");
    let config = bun_sidecar::load_config(&config_path).unwrap_or_else(|error| {
        panic!(
            "load Bun sidecar config from {}: {error}",
            config_path.display()
        )
    });

    bun_sidecar::prepare_sidecar_with_io(&manifest_dir, &out_dir(), &config, &RealSidecarIo)
        .unwrap_or_else(|error| panic!("prepare Bun sidecar: {error}"));
}

#[cfg(feature = "tauri-app")]
fn main() {
    track_bun_sidecar_config();

    let profile = std::env::var("PROFILE").unwrap_or_default();
    let is_release = profile == "release";
    let enable_real_smoke =
        std::env::var("ENABLE_REAL_SHARED_AI_SMOKE").ok().as_deref() == Some("1");

    prepare_shared_ai_env(is_release || enable_real_smoke);

    let provider = std::env::var("FIREWORKS_SHARED_AI_PROVIDER").ok();
    let provider = provider
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let has_key = has_non_empty_env("FIREWORKS_SHARED_AI_KEY");
    let has_version = has_non_empty_env("FIREWORKS_SHARED_AI_SEED_VERSION");
    let has_endpoint = has_non_empty_env("FIREWORKS_SHARED_AI_ENDPOINT");

    if is_release && provider.is_none() {
        panic!("release build requires FIREWORKS_SHARED_AI_PROVIDER");
    }

    match provider {
        Some("legacy") | Some("openai_reasoning") => {
            if is_release && (!has_key || !has_version || !has_endpoint) {
                panic!(
                    "release build for FIREWORKS_SHARED_AI_PROVIDER={} requires FIREWORKS_SHARED_AI_KEY, FIREWORKS_SHARED_AI_SEED_VERSION, and FIREWORKS_SHARED_AI_ENDPOINT",
                    provider.unwrap()
                );
            }
        }
        Some(other) if is_release => panic!("unsupported FIREWORKS_SHARED_AI_PROVIDER: {other}"),
        _ => {}
    }

    if bun_sidecar::should_prepare_sidecar(true, target_triple().as_deref()) {
        prepare_bun_sidecar();
    }

    tauri_build::build();
}

#[cfg(not(feature = "tauri-app"))]
fn main() {
    track_bun_sidecar_config();

    let enable_real_smoke =
        std::env::var("ENABLE_REAL_SHARED_AI_SMOKE").ok().as_deref() == Some("1");
    prepare_shared_ai_env(enable_real_smoke);
}
