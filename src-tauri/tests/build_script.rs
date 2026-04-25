use std::{fs, path::PathBuf};

fn build_rs() -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("build.rs");
    fs::read_to_string(path).expect("read build.rs")
}

#[test]
fn build_script_tracks_bun_config_and_prepares_before_tauri_build() {
    let build_rs = build_rs();

    assert!(build_rs.contains("cargo:rerun-if-changed=bun-sidecar.json"));

    let prepare_index = build_rs
        .find("prepare_bun_sidecar();")
        .expect("build.rs prepares the Bun sidecar");
    let tauri_build_index = build_rs
        .find("tauri_build::build();")
        .expect("build.rs invokes tauri_build");

    assert!(prepare_index < tauri_build_index);
    assert!(build_rs.contains("should_prepare_sidecar"));
    assert!(build_rs.contains("target_triple"));
}
