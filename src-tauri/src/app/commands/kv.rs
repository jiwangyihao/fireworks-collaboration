//! Simple key-value storage commands for frontend state persistence.
//!
//! This module provides a simple JSON file-based KV store for persisting
//! application state that needs to survive restarts but doesn't fit into
//! the main configuration system.
//!
//! Storage location: `{app_config_dir}/kv/`

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use once_cell::sync::Lazy;

/// Global KV store instance
static KV_STORE: Lazy<Mutex<KVStore>> = Lazy::new(|| Mutex::new(KVStore::new()));

/// Simple file-based KV store
struct KVStore {
    base_dir: Option<PathBuf>,
    cache: HashMap<String, String>,
}

impl KVStore {
    fn new() -> Self {
        Self {
            base_dir: None,
            cache: HashMap::new(),
        }
    }

    fn ensure_base_dir(&mut self) -> Result<PathBuf, String> {
        if let Some(ref dir) = self.base_dir {
            return Ok(dir.clone());
        }

        // Use the global config base dir if available
        let base = crate::core::config::loader::get_global_base_dir()
            .ok_or_else(|| "Configuration base directory not initialized".to_string())?;

        let kv_dir = base.join("kv");
        fs::create_dir_all(&kv_dir)
            .map_err(|e| format!("Failed to create KV storage directory: {}", e))?;

        self.base_dir = Some(kv_dir.clone());
        Ok(kv_dir)
    }

    fn key_to_path(&self, key: &str) -> Result<PathBuf, String> {
        let base = self
            .base_dir
            .as_ref()
            .ok_or_else(|| "KV store not initialized".to_string())?;

        // Sanitize key: replace special characters with underscores
        let safe_key: String = key
            .chars()
            .map(|c| {
                if c.is_alphanumeric() || c == '-' || c == '_' || c == '.' {
                    c
                } else {
                    '_'
                }
            })
            .collect();

        // Use hash for very long keys
        let filename = if safe_key.len() > 200 {
            use sha1::Digest;
            let mut hasher = sha1::Sha1::new();
            hasher.update(key.as_bytes());
            let hash = hasher.finalize();
            format!("{:x}.json", hash)
        } else {
            format!("{}.json", safe_key)
        };

        Ok(base.join(filename))
    }

    fn get(&mut self, key: &str) -> Result<Option<String>, String> {
        // Check cache first
        if let Some(value) = self.cache.get(key) {
            return Ok(Some(value.clone()));
        }

        // Ensure directory exists
        self.ensure_base_dir()?;

        // Read from file
        let path = self.key_to_path(key)?;
        if !path.exists() {
            return Ok(None);
        }

        let content =
            fs::read_to_string(&path).map_err(|e| format!("Failed to read KV file: {}", e))?;

        // Parse JSON wrapper to get the value
        let wrapper: KVWrapper = serde_json::from_str(&content)
            .map_err(|e| format!("Failed to parse KV file: {}", e))?;

        // Update cache
        self.cache.insert(key.to_string(), wrapper.value.clone());

        Ok(Some(wrapper.value))
    }

    fn set(&mut self, key: &str, value: &str) -> Result<(), String> {
        // Ensure directory exists
        self.ensure_base_dir()?;

        // Create wrapper
        let wrapper = KVWrapper {
            key: key.to_string(),
            value: value.to_string(),
            updated_at: chrono::Utc::now().timestamp_millis(),
        };

        // Write to file
        let path = self.key_to_path(key)?;
        let content = serde_json::to_string_pretty(&wrapper)
            .map_err(|e| format!("Failed to serialize KV data: {}", e))?;

        fs::write(&path, content).map_err(|e| format!("Failed to write KV file: {}", e))?;

        // Update cache
        self.cache.insert(key.to_string(), value.to_string());

        Ok(())
    }

    fn delete(&mut self, key: &str) -> Result<bool, String> {
        // Ensure directory exists
        self.ensure_base_dir()?;

        // Remove from cache
        self.cache.remove(key);

        // Delete file
        let path = self.key_to_path(key)?;
        if path.exists() {
            fs::remove_file(&path).map_err(|e| format!("Failed to delete KV file: {}", e))?;
            Ok(true)
        } else {
            Ok(false)
        }
    }

    fn list_keys(&mut self, prefix: &str) -> Result<Vec<String>, String> {
        // Ensure directory exists
        self.ensure_base_dir()?;

        let base = self.base_dir.as_ref().unwrap();
        let mut keys = Vec::new();

        if !base.exists() {
            return Ok(keys);
        }

        let entries =
            fs::read_dir(base).map_err(|e| format!("Failed to read KV directory: {}", e))?;

        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().map_or(false, |ext| ext == "json") {
                // Read the file to get the original key
                if let Ok(content) = fs::read_to_string(&path) {
                    if let Ok(wrapper) = serde_json::from_str::<KVWrapper>(&content) {
                        if wrapper.key.starts_with(prefix) {
                            keys.push(wrapper.key);
                        }
                    }
                }
            }
        }

        Ok(keys)
    }
}

/// Wrapper struct for KV entries
#[derive(serde::Serialize, serde::Deserialize)]
struct KVWrapper {
    key: String,
    value: String,
    updated_at: i64,
}

// ============================================================================
// Tauri Commands
// ============================================================================

/// Get a value from the KV store.
#[tauri::command(rename_all = "camelCase")]
pub fn kv_get(key: String) -> Result<Option<String>, String> {
    let mut store = KV_STORE.lock().map_err(|e| e.to_string())?;
    store.get(&key)
}

/// Set a value in the KV store.
#[tauri::command(rename_all = "camelCase")]
pub fn kv_set(key: String, value: String) -> Result<(), String> {
    let mut store = KV_STORE.lock().map_err(|e| e.to_string())?;
    store.set(&key, &value)
}

/// Delete a value from the KV store.
#[tauri::command(rename_all = "camelCase")]
pub fn kv_delete(key: String) -> Result<bool, String> {
    let mut store = KV_STORE.lock().map_err(|e| e.to_string())?;
    store.delete(&key)
}

/// List all keys with a given prefix.
#[tauri::command(rename_all = "camelCase")]
pub fn kv_list_prefix(prefix: String) -> Result<Vec<String>, String> {
    let mut store = KV_STORE.lock().map_err(|e| e.to_string())?;
    store.list_keys(&prefix)
}

/// Check if a key exists.
#[tauri::command(rename_all = "camelCase")]
pub fn kv_exists(key: String) -> Result<bool, String> {
    let mut store = KV_STORE.lock().map_err(|e| e.to_string())?;
    Ok(store.get(&key)?.is_some())
}

#[cfg(test)]
mod tests {
    use super::*;

    // Note: These tests would need proper setup with a temp directory
    // For now, they serve as documentation of expected behavior

    #[test]
    fn test_kv_wrapper_serialization() {
        let wrapper = KVWrapper {
            key: "test-key".to_string(),
            value: r#"{"data": "value"}"#.to_string(),
            updated_at: 1234567890,
        };

        let json = serde_json::to_string(&wrapper).unwrap();
        let parsed: KVWrapper = serde_json::from_str(&json).unwrap();

        assert_eq!(parsed.key, "test-key");
        assert_eq!(parsed.value, r#"{"data": "value"}"#);
    }
}
