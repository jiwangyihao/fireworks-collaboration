use std::{fs, path::PathBuf};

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

#[cfg(feature = "tauri-app")]
fn main() {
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

    tauri_build::build();
}

#[cfg(not(feature = "tauri-app"))]
fn main() {
    let enable_real_smoke =
        std::env::var("ENABLE_REAL_SHARED_AI_SMOKE").ok().as_deref() == Some("1");
    prepare_shared_ai_env(enable_real_smoke);
}
