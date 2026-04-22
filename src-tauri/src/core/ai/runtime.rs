use serde::Serialize;
use std::fmt;

mod embedded_env {
    include!(concat!(env!("OUT_DIR"), "/shared_ai_env.rs"));
}

pub const DEFAULT_SHARED_AI_ENDPOINT: &str = "https://example.invalid/v1";
pub const DEFAULT_SHARED_AI_MODEL: &str = "deepseek-v3.2";
pub const OPENAI_REASONING_SHARED_AI_MODEL: &str = "gpt-5.4-Sys";
pub const DEFAULT_SHARED_AI_TIMEOUT_MS: u64 = 30_000;
pub const SHARED_AI_INTERNAL_HOST: &str = "shared-ai.internal";
pub const SHARED_AI_INTERNAL_USERNAME: &str = "release";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SharedAiProviderPreset {
    Unknown,
    Legacy,
    OpenAIReasoning,
}

impl SharedAiProviderPreset {
    fn parse(raw: Option<&'static str>) -> Self {
        match normalize_compile_time_value(raw) {
            Some("legacy") => Self::Legacy,
            Some("openai_reasoning") => Self::OpenAIReasoning,
            _ => Self::Unknown,
        }
    }

    fn allows_embedded_seed(self) -> bool {
        !matches!(self, Self::Unknown)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SharedAiReason {
    DisabledNoEmbeddedSeed,
    DisabledRequiresNonInteractiveStore,
    UnavailableSyncFailed,
}

#[derive(Clone)]
pub struct SharedAiRuntime {
    pub provider_preset: SharedAiProviderPreset,
    pub embedded_key: Option<&'static str>,
    pub seed_version: Option<&'static str>,
    pub endpoint: String,
    pub default_model: String,
    pub timeout_ms: u64,
}

impl fmt::Debug for SharedAiRuntime {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SharedAiRuntime")
            .field("provider_preset", &self.provider_preset)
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
        Self::from_provider_embedded(
            Some("legacy"),
            embedded_key,
            seed_version,
            endpoint,
            default_model,
            timeout_ms,
        )
    }

    pub fn from_provider_embedded(
        provider: Option<&'static str>,
        embedded_key: Option<&'static str>,
        seed_version: Option<&'static str>,
        endpoint: Option<&'static str>,
        default_model: Option<&'static str>,
        timeout_ms: Option<&'static str>,
    ) -> Self {
        let provider_preset = SharedAiProviderPreset::parse(provider);
        let allows_embedded_seed = provider_preset.allows_embedded_seed();

        Self {
            provider_preset,
            embedded_key: allows_embedded_seed
                .then(|| normalize_compile_time_value(embedded_key))
                .flatten(),
            seed_version: allows_embedded_seed
                .then(|| normalize_compile_time_value(seed_version))
                .flatten(),
            endpoint: normalize_compile_time_value(endpoint)
                .unwrap_or(DEFAULT_SHARED_AI_ENDPOINT)
                .to_string(),
            default_model: match provider_preset {
                SharedAiProviderPreset::Legacy => {
                    normalize_compile_time_value(default_model).unwrap_or(DEFAULT_SHARED_AI_MODEL)
                }
                SharedAiProviderPreset::OpenAIReasoning => OPENAI_REASONING_SHARED_AI_MODEL,
                SharedAiProviderPreset::Unknown => DEFAULT_SHARED_AI_MODEL,
            }
            .to_string(),
            timeout_ms: normalize_compile_time_value(timeout_ms)
                .and_then(|raw| raw.parse::<u64>().ok())
                .unwrap_or(DEFAULT_SHARED_AI_TIMEOUT_MS),
        }
    }

    pub fn current() -> Self {
        Self::from_provider_embedded(
            embedded_env::FIREWORKS_SHARED_AI_PROVIDER,
            embedded_env::FIREWORKS_SHARED_AI_KEY,
            embedded_env::FIREWORKS_SHARED_AI_SEED_VERSION,
            embedded_env::FIREWORKS_SHARED_AI_ENDPOINT,
            embedded_env::FIREWORKS_SHARED_AI_MODEL,
            embedded_env::FIREWORKS_SHARED_AI_TIMEOUT_MS,
        )
    }

    pub fn has_embedded_seed(&self) -> bool {
        self.provider_preset.allows_embedded_seed()
            && self.embedded_key.is_some()
            && self.seed_version.is_some()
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
    fn provider_preset_defaults_to_legacy_when_explicit_env_requests_it() {
        let runtime = SharedAiRuntime::from_provider_embedded(
            Some("legacy"),
            Some("sk-test"),
            Some("2026-04-20.1"),
            Some("https://legacy.example/v1"),
            Some("deepseek-v3.2"),
            None,
        );

        assert_eq!(runtime.provider_preset, SharedAiProviderPreset::Legacy);
        assert_eq!(runtime.default_model, "deepseek-v3.2");
    }

    #[test]
    fn provider_preset_uses_openai_reasoning_fixed_model() {
        let runtime = SharedAiRuntime::from_provider_embedded(
            Some("openai_reasoning"),
            Some("sk-test"),
            Some("2026-04-20.1"),
            Some("https://oai.example/v1"),
            Some("ignored-model"),
            None,
        );

        assert_eq!(
            runtime.provider_preset,
            SharedAiProviderPreset::OpenAIReasoning
        );
        assert_eq!(runtime.default_model, "gpt-5.4-Sys");
    }

    #[test]
    fn provider_preset_without_explicit_provider_disables_runtime() {
        let runtime = SharedAiRuntime::from_provider_embedded(
            None,
            Some("sk-test"),
            Some("2026-04-20.1"),
            Some("https://legacy.example/v1"),
            Some("deepseek-v3.2"),
            None,
        );

        assert_eq!(runtime.provider_preset, SharedAiProviderPreset::Unknown);
        assert!(!runtime.has_embedded_seed());
        assert_eq!(
            runtime.status_reason(),
            Some(SharedAiReason::DisabledNoEmbeddedSeed)
        );
    }

    #[test]
    fn provider_preset_with_invalid_value_disables_runtime() {
        let runtime = SharedAiRuntime::from_provider_embedded(
            Some("invalid"),
            Some("sk-test"),
            Some("2026-04-20.1"),
            Some("https://legacy.example/v1"),
            Some("deepseek-v3.2"),
            None,
        );

        assert_eq!(runtime.provider_preset, SharedAiProviderPreset::Unknown);
        assert!(!runtime.has_embedded_seed());
        assert_eq!(
            runtime.status_reason(),
            Some(SharedAiReason::DisabledNoEmbeddedSeed)
        );
    }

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
