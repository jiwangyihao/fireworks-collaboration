use serde::Serialize;
use std::fmt;

pub const DEFAULT_SHARED_AI_ENDPOINT: &str = "https://example.invalid/v1";
pub const DEFAULT_SHARED_AI_MODEL: &str = "deepseek-v3.2";
pub const DEFAULT_SHARED_AI_TIMEOUT_MS: u64 = 30_000;
pub const SHARED_AI_INTERNAL_HOST: &str = "shared-ai.internal";
pub const SHARED_AI_INTERNAL_USERNAME: &str = "release";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SharedAiReason {
    DisabledNoEmbeddedSeed,
    DisabledRequiresNonInteractiveStore,
    UnavailableSyncFailed,
}

#[derive(Clone)]
pub struct SharedAiRuntime {
    pub embedded_key: Option<&'static str>,
    pub seed_version: Option<&'static str>,
    pub endpoint: String,
    pub default_model: String,
    pub timeout_ms: u64,
}

impl fmt::Debug for SharedAiRuntime {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SharedAiRuntime")
            .field("embedded_key_present", &self.embedded_key.is_some())
            .field("seed_version", &self.seed_version)
            .field("endpoint", &self.endpoint)
            .field("default_model", &self.default_model)
            .field("timeout_ms", &self.timeout_ms)
            .finish()
    }
}

fn normalize_compile_time_value(value: Option<&'static str>) -> Option<&'static str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

impl SharedAiRuntime {
    pub fn from_embedded(
        embedded_key: Option<&'static str>,
        seed_version: Option<&'static str>,
        endpoint: Option<&'static str>,
        default_model: Option<&'static str>,
        timeout_ms: Option<&'static str>,
    ) -> Self {
        Self {
            embedded_key: normalize_compile_time_value(embedded_key),
            seed_version: normalize_compile_time_value(seed_version),
            endpoint: normalize_compile_time_value(endpoint)
                .unwrap_or(DEFAULT_SHARED_AI_ENDPOINT)
                .to_string(),
            default_model: normalize_compile_time_value(default_model)
                .unwrap_or(DEFAULT_SHARED_AI_MODEL)
                .to_string(),
            timeout_ms: normalize_compile_time_value(timeout_ms)
                .and_then(|raw| raw.parse::<u64>().ok())
                .unwrap_or(DEFAULT_SHARED_AI_TIMEOUT_MS),
        }
    }

    pub fn current() -> Self {
        Self::from_embedded(
            option_env!("FIREWORKS_SHARED_AI_KEY"),
            option_env!("FIREWORKS_SHARED_AI_SEED_VERSION"),
            option_env!("FIREWORKS_SHARED_AI_ENDPOINT"),
            option_env!("FIREWORKS_SHARED_AI_MODEL"),
            option_env!("FIREWORKS_SHARED_AI_TIMEOUT_MS"),
        )
    }

    pub fn has_embedded_seed(&self) -> bool {
        self.embedded_key.is_some() && self.seed_version.is_some()
    }

    pub fn status_reason(&self) -> Option<SharedAiReason> {
        if self.has_embedded_seed() {
            None
        } else {
            Some(SharedAiReason::DisabledNoEmbeddedSeed)
        }
    }
}

pub fn is_reserved_shared_ai_credential(host: &str, username: &str) -> bool {
    host == SHARED_AI_INTERNAL_HOST && username == SHARED_AI_INTERNAL_USERNAME
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reserved_mapping_matches_only_internal_pair() {
        assert!(is_reserved_shared_ai_credential(
            "shared-ai.internal",
            "release"
        ));
        assert!(!is_reserved_shared_ai_credential("github.com", "release"));
        assert!(!is_reserved_shared_ai_credential(
            "shared-ai.internal",
            "alice"
        ));
    }

    #[test]
    fn runtime_without_embedded_seed_is_disabled() {
        let runtime = SharedAiRuntime::from_embedded(None, None, None, None, None);

        assert!(!runtime.has_embedded_seed());
        assert_eq!(
            runtime.status_reason(),
            Some(SharedAiReason::DisabledNoEmbeddedSeed)
        );
    }

    #[test]
    fn runtime_uses_compile_time_defaults_when_optional_values_missing() {
        let runtime =
            SharedAiRuntime::from_embedded(Some("sk-test"), Some("2026-04-19.1"), None, None, None);

        assert_eq!(runtime.endpoint, DEFAULT_SHARED_AI_ENDPOINT);
        assert_eq!(runtime.default_model, DEFAULT_SHARED_AI_MODEL);
        assert_eq!(runtime.timeout_ms, DEFAULT_SHARED_AI_TIMEOUT_MS);
    }

    #[test]
    fn runtime_with_blank_embedded_values_is_disabled() {
        let blank_key_runtime =
            SharedAiRuntime::from_embedded(Some("   "), Some("2026-04-19.1"), None, None, None);
        let blank_seed_version_runtime =
            SharedAiRuntime::from_embedded(Some("sk-test"), Some("   \n\t"), None, None, None);

        assert!(!blank_key_runtime.has_embedded_seed());
        assert_eq!(
            blank_key_runtime.status_reason(),
            Some(SharedAiReason::DisabledNoEmbeddedSeed)
        );

        assert!(!blank_seed_version_runtime.has_embedded_seed());
        assert_eq!(
            blank_seed_version_runtime.status_reason(),
            Some(SharedAiReason::DisabledNoEmbeddedSeed)
        );
    }

    #[test]
    fn runtime_trims_blank_optional_overrides_back_to_defaults() {
        let runtime = SharedAiRuntime::from_embedded(
            Some("sk-test"),
            Some("2026-04-19.1"),
            Some("   "),
            Some("\n\t"),
            Some("  "),
        );

        assert_eq!(runtime.endpoint, DEFAULT_SHARED_AI_ENDPOINT);
        assert_eq!(runtime.default_model, DEFAULT_SHARED_AI_MODEL);
        assert_eq!(runtime.timeout_ms, DEFAULT_SHARED_AI_TIMEOUT_MS);
    }

    #[test]
    fn runtime_debug_output_does_not_leak_embedded_key() {
        let runtime = SharedAiRuntime::from_embedded(
            Some("sk-secret-value"),
            Some("2026-04-19.1"),
            None,
            None,
            None,
        );

        let debug_output = format!("{runtime:?}");

        assert!(!debug_output.contains("sk-secret-value"));
    }
}
