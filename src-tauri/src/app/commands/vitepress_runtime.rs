use tauri::{Runtime, Window};
use tauri_plugin_shell::process::Command;
use tauri_plugin_shell::ShellExt;

const BUN_SIDECAR_PROGRAM: &str = "bun";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BunCommandSpec {
    args: Vec<String>,
}

impl BunCommandSpec {
    pub(crate) fn install() -> Self {
        Self {
            args: vec!["install".to_string()],
        }
    }

    pub(crate) fn docs_dev(port: Option<u16>) -> Self {
        let mut args = vec!["run".to_string(), "docs:dev".to_string()];
        if let Some(port) = port {
            args.push("--port".to_string());
            args.push(port.to_string());
        }

        Self { args }
    }

    pub(crate) fn parse_script(script: impl Into<String>) -> Self {
        Self {
            args: vec![script.into()],
        }
    }
}

pub(crate) fn apply_bun_command_spec<R: Runtime>(
    window: &Window<R>,
    spec: BunCommandSpec,
) -> Result<Command, String> {
    let command = window
        .shell()
        .sidecar(BUN_SIDECAR_PROGRAM)
        .map_err(|e| format!("Failed to resolve bun sidecar: {e}"))?;

    Ok(command.args(spec.args))
}

#[cfg(test)]
mod tests {
    use super::BunCommandSpec;

    #[test]
    fn bun_command_spec_install_is_fixed_to_bun_sidecar() {
        let spec = BunCommandSpec::install();

        assert_eq!(super::BUN_SIDECAR_PROGRAM, "bun");
        assert_eq!(spec.args, ["install"]);
    }

    #[test]
    fn bun_command_spec_docs_dev_is_fixed_to_bun_sidecar() {
        let spec = BunCommandSpec::docs_dev(Some(4173));

        assert_eq!(super::BUN_SIDECAR_PROGRAM, "bun");
        assert_eq!(spec.args, ["run", "docs:dev", "--port", "4173"]);
    }

    #[test]
    fn bun_command_spec_parse_script_is_fixed_to_bun_sidecar() {
        let spec = BunCommandSpec::parse_script("C:/tmp/vitepress_parser.mjs");

        assert_eq!(super::BUN_SIDECAR_PROGRAM, "bun");
        assert_eq!(spec.args, ["C:/tmp/vitepress_parser.mjs"]);
    }

    #[test]
    fn bun_command_spec_helper_target_is_fixed() {
        assert_eq!(super::BUN_SIDECAR_PROGRAM, "bun");
    }
}
