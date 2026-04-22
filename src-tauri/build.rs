#[cfg(feature = "tauri-app")]
fn has_non_empty_env(name: &str) -> bool {
    std::env::var(name)
        .ok()
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false)
}

#[cfg(feature = "tauri-app")]
fn main() {
    println!("cargo:rerun-if-changed=../.env");
    let _ = dotenvy::from_filename("../.env");

    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_PROVIDER");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_KEY");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_SEED_VERSION");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_ENDPOINT");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_MODEL");
    println!("cargo:rerun-if-env-changed=FIREWORKS_SHARED_AI_TIMEOUT_MS");

    let profile = std::env::var("PROFILE").unwrap_or_default();
    let is_release = profile == "release";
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
    // 非 tauri 测试模式：跳过 tauri_build
}
