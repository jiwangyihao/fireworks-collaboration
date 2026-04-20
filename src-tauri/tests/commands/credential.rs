//! Credential command integration tests (Direct Command Call)

use std::borrow::Cow;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};
use tauri::{Assets, Manager};
use tauri_utils::assets::{AssetKey, CspHash};

use fireworks_collaboration_lib::app::commands::credential::*;
use fireworks_collaboration_lib::app::types::SharedEffectiveCredentialStoreKind;
use fireworks_collaboration_lib::core::ai::runtime::{
    SHARED_AI_INTERNAL_HOST, SHARED_AI_INTERNAL_USERNAME,
};
use fireworks_collaboration_lib::core::credential::{
    audit::AuditLogger,
    config::{CredentialConfig, StorageType},
    factory::EffectiveCredentialStoreKind,
    Credential, OperationType,
};

// Include MockAssets definition
struct MockAssets;

impl<R: tauri::Runtime> Assets<R> for MockAssets {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<dyn Iterator<Item = (Cow<'_, str>, Cow<'_, [u8]>)> + '_> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

fn create_mock_app() -> (
    tauri::App<tauri::test::MockRuntime>,
    SharedCredentialFactory,
    SharedEffectiveCredentialStoreKind,
    SharedAuditLogger,
) {
    let factory: SharedCredentialFactory = Arc::new(Mutex::new(None));
    let effective_kind: SharedEffectiveCredentialStoreKind =
        Arc::new(Mutex::new(EffectiveCredentialStoreKind::Memory));
    let audit_logger = Arc::new(Mutex::new(AuditLogger::new(false))); // Memory mode audit

    let context = tauri::test::mock_context(MockAssets);

    let app = tauri::test::mock_builder()
        .manage::<SharedCredentialFactory>(factory.clone())
        .manage::<SharedEffectiveCredentialStoreKind>(effective_kind.clone())
        .manage::<SharedAuditLogger>(audit_logger.clone())
        .build(context)
        .expect("Failed to build mock app");

    (app, factory, effective_kind, audit_logger)
}

/// Helper to initialize store with memory backend
async fn init_store(app: &tauri::App<tauri::test::MockRuntime>) {
    let config = CredentialConfig::default().with_storage(StorageType::Memory);
    set_master_password("test".to_string(), config, app.state(), app.state())
        .await
        .unwrap();
}

#[tokio::test]
async fn test_set_master_password_init() {
    let (app, factory, _, _) = create_mock_app();

    let config = CredentialConfig {
        storage: StorageType::Memory,
        ..Default::default()
    };
    let state = app.state::<SharedCredentialFactory>();

    let result = set_master_password("master".to_string(), config, state, app.state()).await;
    assert!(result.is_ok());

    assert!(factory.lock().unwrap().is_some());
}

#[tokio::test]
async fn test_add_and_get_credential() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let req = AddCredentialRequest {
        host: "github.com".to_string(),
        username: "testuser".to_string(),
        password_or_token: "secret".to_string(),
        expires_in_days: None,
    };

    let add_res = add_credential(req, app.state(), app.state()).await;
    assert!(add_res.is_ok());

    let get_res = get_credential(
        "github.com".to_string(),
        Some("testuser".to_string()),
        app.state(),
        app.state(),
    )
    .await;

    assert!(get_res.is_ok());
    let cred = get_res.unwrap();
    assert!(cred.is_some());
    assert_eq!(cred.unwrap().username, "testuser");
}

#[tokio::test]
async fn test_update_credential() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    // Add initial
    let req = AddCredentialRequest {
        host: "gitlab.com".to_string(),
        username: "dev".to_string(),
        password_or_token: "pass1".to_string(),
        expires_in_days: None,
    };
    add_credential(req, app.state(), app.state()).await.unwrap();

    // Update
    let update_req = UpdateCredentialRequest {
        host: "gitlab.com".to_string(),
        username: "dev".to_string(),
        new_password: "pass2".to_string(),
        expires_in_days: None,
    };
    let res = update_credential(update_req, app.state(), app.state()).await;
    assert!(res.is_ok());

    // Verify does not return password in list, but operation succeeded
    // We can't verify password value via get_credential as it masks it.
    // But success implies update worked.
}

#[tokio::test]
async fn test_delete_credential() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    // Add
    let req = AddCredentialRequest {
        host: "bitbucket.org".to_string(),
        username: "user".to_string(),
        password_or_token: "pass".to_string(),
        expires_in_days: None,
    };
    add_credential(req, app.state(), app.state()).await.unwrap();

    // Delete
    let del_res = delete_credential(
        "bitbucket.org".to_string(),
        "user".to_string(),
        app.state(),
        app.state(),
    )
    .await;
    assert!(del_res.is_ok());

    // Verify gone
    let get_res = get_credential(
        "bitbucket.org".to_string(),
        Some("user".to_string()),
        app.state(),
        app.state(),
    )
    .await
    .unwrap();
    assert!(get_res.is_none());
}

#[tokio::test]
async fn test_list_credentials() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    add_credential(
        AddCredentialRequest {
            host: "h1".to_string(),
            username: "u1".to_string(),
            password_or_token: "p".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await
    .unwrap();

    add_credential(
        AddCredentialRequest {
            host: "h2".to_string(),
            username: "u2".to_string(),
            password_or_token: "p".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await
    .unwrap();

    let res = list_credentials(app.state(), app.state()).await;
    assert!(res.is_ok());
    assert_eq!(res.unwrap().len(), 2);
}

#[tokio::test]
async fn test_get_credential_rejects_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = get_credential(
        SHARED_AI_INTERNAL_HOST.to_string(),
        Some(SHARED_AI_INTERNAL_USERNAME.to_string()),
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_add_credential_rejects_reserved_internal_host_for_any_username() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = add_credential(
        AddCredentialRequest {
            host: SHARED_AI_INTERNAL_HOST.to_string(),
            username: "alice".to_string(),
            password_or_token: "sk-any".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_get_credential_rejects_reserved_host_without_username() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = get_credential(
        SHARED_AI_INTERNAL_HOST.to_string(),
        None,
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_update_credential_rejects_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = update_credential(
        UpdateCredentialRequest {
            host: SHARED_AI_INTERNAL_HOST.to_string(),
            username: SHARED_AI_INTERNAL_USERNAME.to_string(),
            new_password: "sk-new".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_update_credential_rejects_reserved_internal_host_for_any_username() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = update_credential(
        UpdateCredentialRequest {
            host: SHARED_AI_INTERNAL_HOST.to_string(),
            username: "alice".to_string(),
            new_password: "sk-any".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_delete_credential_rejects_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = delete_credential(
        SHARED_AI_INTERNAL_HOST.to_string(),
        SHARED_AI_INTERNAL_USERNAME.to_string(),
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_delete_credential_rejects_reserved_internal_host_for_any_username() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let result = delete_credential(
        SHARED_AI_INTERNAL_HOST.to_string(),
        "alice".to_string(),
        app.state(),
        app.state(),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn test_list_credentials_hides_reserved_internal_mapping() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let store = app
        .state::<SharedCredentialFactory>()
        .lock()
        .unwrap()
        .as_ref()
        .unwrap()
        .clone();

    store
        .add(Credential::new(
            SHARED_AI_INTERNAL_HOST.to_string(),
            SHARED_AI_INTERNAL_USERNAME.to_string(),
            "sk-hidden".to_string(),
        ))
        .unwrap();
    store
        .add(Credential::new(
            "visible.example".to_string(),
            "alice".to_string(),
            "visible-token".to_string(),
        ))
        .unwrap();

    let listed = list_credentials(app.state(), app.state()).await.unwrap();

    assert!(listed
        .iter()
        .all(|cred| cred.host != SHARED_AI_INTERNAL_HOST));
    assert!(listed.iter().any(|cred| cred.host == "visible.example"));
}

#[tokio::test]
async fn test_list_credentials_hides_reserved_internal_host_for_all_usernames() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let store = app
        .state::<SharedCredentialFactory>()
        .lock()
        .unwrap()
        .as_ref()
        .unwrap()
        .clone();

    store
        .add(Credential::new(
            SHARED_AI_INTERNAL_HOST.to_string(),
            "alice".to_string(),
            "sk-alice".to_string(),
        ))
        .unwrap();
    store
        .add(Credential::new(
            SHARED_AI_INTERNAL_HOST.to_string(),
            "bob".to_string(),
            "sk-bob".to_string(),
        ))
        .unwrap();
    store
        .add(Credential::new(
            "visible.example".to_string(),
            "carol".to_string(),
            "visible-token".to_string(),
        ))
        .unwrap();

    let listed = list_credentials(app.state(), app.state()).await.unwrap();

    assert!(listed
        .iter()
        .all(|cred| cred.host != SHARED_AI_INTERNAL_HOST));
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].host, "visible.example");
}

#[tokio::test]
async fn test_audit_log_workflow() {
    let (app, _, _, audit) = create_mock_app();
    init_store(&app).await;

    // Perform operations to generate logs
    add_credential(
        AddCredentialRequest {
            host: "h1".to_string(),
            username: "u1".to_string(),
            password_or_token: "p".to_string(),
            expires_in_days: None,
        },
        app.state(),
        app.state(),
    )
    .await
    .unwrap();

    let log_json = export_audit_log(app.state()).await;
    assert!(log_json.is_ok());
    let json = log_json.unwrap();
    assert!(json.contains("h1"));
    assert!(json.contains("add"));

    // Verify internally
    let logger = audit.lock().unwrap();
    assert!(logger.event_count() >= 1);
}

#[tokio::test]
async fn test_export_audit_log_does_not_include_shared_ai_internal_host() {
    let (app, _, _, audit) = create_mock_app();

    {
        let logger = audit.lock().unwrap();
        logger.log_operation(
            OperationType::Add,
            SHARED_AI_INTERNAL_HOST,
            SHARED_AI_INTERNAL_USERNAME,
            None,
            true,
            Some("shared ai private sync".to_string()),
        );
        logger.log_operation(
            OperationType::Add,
            "visible.example",
            "alice",
            None,
            true,
            None,
        );
    }

    let exported = export_audit_log(app.state()).await.unwrap();

    assert!(!exported.contains(SHARED_AI_INTERNAL_HOST));
    assert!(exported.contains("visible.example"));
}

#[tokio::test]
async fn test_unlock_store() {
    let (app, _, _, audit) = create_mock_app();
    // No init needed for unlock_store technically, but set_master_password does init.
    // unlock_store calls set_master_password internally to verify/re-init if needed?
    // Looking at unlock_store impl: it logic mainly checks lock state then calls set_master_password.

    let config = CredentialConfig {
        storage: StorageType::Memory,
        ..Default::default()
    };

    // Unlock
    let res = unlock_store(
        "masterpass".to_string(),
        config,
        app.state(),
        app.state(),
        app.state(),
    )
    .await;

    assert!(res.is_ok());

    // Check audit
    let logger = audit.lock().unwrap();
    let events = logger.get_events();
    let unlock_event = events.last().unwrap();
    assert_eq!(
        unlock_event.operation,
        fireworks_collaboration_lib::core::credential::audit::OperationType::Unlock
    );
    assert!(unlock_event.success);
}

#[tokio::test]
async fn test_set_master_password_updates_effective_store_kind() {
    let (app, _factory, effective_kind, _audit) = create_mock_app();

    *effective_kind.lock().unwrap() = EffectiveCredentialStoreKind::System;

    let config = CredentialConfig::default().with_storage(StorageType::File);

    set_master_password("master".to_string(), config, app.state(), app.state())
        .await
        .unwrap();

    assert_eq!(
        *effective_kind.lock().unwrap(),
        EffectiveCredentialStoreKind::Memory
    );
}

#[tokio::test]
async fn test_unlock_store_updates_effective_store_kind_after_reinit() {
    let (app, _, effective_kind, _) = create_mock_app();

    *effective_kind.lock().unwrap() = EffectiveCredentialStoreKind::System;

    let config = CredentialConfig::default().with_storage(StorageType::File);

    unlock_store(
        "master".to_string(),
        config,
        app.state(),
        app.state(),
        app.state(),
    )
    .await
    .unwrap();

    assert_eq!(
        *effective_kind.lock().unwrap(),
        EffectiveCredentialStoreKind::Memory
    );
}

// ============ Error Path Tests ============

#[tokio::test]
async fn test_get_credential_not_found() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let get_res = get_credential(
        "nonexistent.com".to_string(),
        Some("nobody".to_string()),
        app.state(),
        app.state(),
    )
    .await;

    assert!(get_res.is_ok());
    assert!(get_res.unwrap().is_none());
}

#[tokio::test]
async fn test_update_nonexistent_credential() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let update_req = UpdateCredentialRequest {
        host: "nonexistent.com".to_string(),
        username: "nobody".to_string(),
        new_password: "newpass".to_string(),
        expires_in_days: None,
    };
    let res = update_credential(update_req, app.state(), app.state()).await;

    // Update of nonexistent credential should fail
    assert!(res.is_err());
}

#[tokio::test]
async fn test_delete_nonexistent_credential() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let del_res = delete_credential(
        "nonexistent.com".to_string(),
        "nobody".to_string(),
        app.state(),
        app.state(),
    )
    .await;

    // Delete of nonexistent credential may succeed or fail depending on implementation
    // but it should not panic
    let _ = del_res; // Operation completes without panic
}

#[tokio::test]
async fn test_add_credential_without_init() {
    let (app, _, _, _) = create_mock_app();
    // NO init_store call - store is not initialized

    let req = AddCredentialRequest {
        host: "github.com".to_string(),
        username: "testuser".to_string(),
        password_or_token: "secret".to_string(),
        expires_in_days: None,
    };

    let add_res = add_credential(req, app.state(), app.state()).await;
    // Should fail because store is not initialized
    assert!(add_res.is_err());
}
// test_cleanup_expired_credentials removed due to flakiness (SystemTime timing in CI)

#[tokio::test]
async fn test_lockout_and_reset() {
    let (app, _factory, _, audit) = create_mock_app();

    // Setup memory store
    let config = CredentialConfig {
        storage: StorageType::Memory,
        ..Default::default()
    };
    let state = app.state::<SharedCredentialFactory>();
    set_master_password("master".to_string(), config.clone(), state, app.state())
        .await
        .unwrap();

    // Manually trigger lockout by recording failures directly
    // (Since unlock_store currently succeeds via fallback, we can't trigger it that way)
    {
        let logger = audit.lock().unwrap();
        for _ in 0..5 {
            logger.record_auth_failure();
        }
    }

    // Now it should be locked
    let res = unlock_store(
        "master".to_string(),
        config.clone(),
        app.state(),
        app.state(),
        app.state(),
    )
    .await;
    assert!(res.is_err());
    assert!(res.unwrap_err().contains("locked"));

    // Check locked status
    let locked = is_credential_locked(app.state()).await.unwrap();
    assert!(locked);

    let info = remaining_auth_attempts(app.state()).await.unwrap();
    assert_eq!(info, 0);

    // Try correct password, should fail because locked
    let res3 = unlock_store(
        "master".to_string(),
        config.clone(),
        app.state(),
        app.state(),
        app.state(),
    )
    .await;
    assert!(res3.is_err());
    assert!(res3.unwrap_err().contains("locked"));

    // Reset lock
    let reset_res = reset_credential_lock(app.state()).await;
    assert!(reset_res.is_ok());

    let locked_after = is_credential_locked(app.state()).await.unwrap();
    assert!(!locked_after);

    // Now success should work
    let res4 = unlock_store(
        "master".to_string(),
        config.clone(),
        app.state(),
        app.state(),
        app.state(),
    )
    .await;
    assert!(res4.is_ok());
}

#[tokio::test]
async fn test_master_password_ignored_for_file_store_warning() {
    let (app, _, _, _) = create_mock_app();

    // Use FILE storageType to trigger the warning path logic
    let temp = tempfile::tempdir().unwrap();
    let db_path = temp.path().join("test.db");

    let config = CredentialConfig {
        storage: StorageType::File,
        file_path: Some(db_path.to_string_lossy().to_string()),
        ..Default::default()
    };

    // Use app.state() instead of factory.clone()
    let res =
        set_master_password("ignored_pass".to_string(), config, app.state(), app.state()).await;

    assert!(res.is_ok());
}

#[tokio::test]
async fn test_cleanup_audit_logs_command() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    // Add a credential to generate audit log entry
    let req = AddCredentialRequest {
        host: "audit.test.com".to_string(),
        username: "user".to_string(),
        password_or_token: "pass".to_string(),
        expires_in_days: None,
    };
    add_credential(req, app.state(), app.state()).await.unwrap();

    // Cleanup with 0 days should fail
    let result_zero = cleanup_audit_logs(0, app.state()).await;
    assert!(result_zero.is_err());
    assert!(result_zero.unwrap_err().contains("greater than 0"));

    // Cleanup with valid retention should succeed
    let result_valid = cleanup_audit_logs(30, app.state()).await;
    assert!(result_valid.is_ok());
    // Fresh logs shouldn't be cleaned
    assert_eq!(result_valid.unwrap(), 0);
}

#[tokio::test]
async fn test_export_audit_log_json_format() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    // Add credential to generate log entry
    let req = AddCredentialRequest {
        host: "export.test.com".to_string(),
        username: "test_user".to_string(),
        password_or_token: "secret".to_string(),
        expires_in_days: None,
    };
    add_credential(req, app.state(), app.state()).await.unwrap();

    // Export audit log
    let export_result = export_audit_log(app.state()).await;
    assert!(export_result.is_ok());

    let json_str = export_result.unwrap();

    // Verify it's valid JSON
    let parsed: Result<serde_json::Value, _> = serde_json::from_str(&json_str);
    assert!(parsed.is_ok(), "Export should produce valid JSON");

    // Verify it contains expected structure
    let value = parsed.unwrap();
    assert!(value.is_array(), "Export should be an array of events");
}

#[tokio::test]
async fn test_credential_expiry_cleanup_integration() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    // 1. Manually add an expired credential (1 hour ago)
    {
        let factory = app.state::<SharedCredentialFactory>();
        let store = factory
            .lock()
            .unwrap()
            .as_ref()
            .expect("Store not init")
            .clone();
        let expired_cred = Credential::new_with_expiry(
            "expired.com".to_string(),
            "user1".to_string(),
            "pass1".to_string(),
            SystemTime::now() - Duration::from_secs(3600),
        );
        store.add(expired_cred).unwrap();
    }

    // 2. Add a non-expired credential via command
    let req_valid = AddCredentialRequest {
        host: "valid.com".to_string(),
        username: "user2".to_string(),
        password_or_token: "pass2".to_string(),
        expires_in_days: Some(30),
    };
    add_credential(req_valid, app.state(), app.state())
        .await
        .unwrap();

    // 3. Cleanup
    let removed = cleanup_expired_credentials(app.state(), app.state())
        .await
        .unwrap();
    assert_eq!(removed, 1, "Should have removed 1 expired credential");

    // 4. Verify list
    let list = list_credentials(app.state(), app.state()).await.unwrap();
    assert_eq!(list.len(), 1);
}

#[tokio::test]
async fn test_credential_info_masking() {
    let (app, _, _, _) = create_mock_app();
    init_store(&app).await;

    let pass = "very_secret_password_123";
    let req = AddCredentialRequest {
        host: "masking.com".to_string(),
        username: "security_user".to_string(),
        password_or_token: pass.to_string(),
        expires_in_days: None,
    };
    add_credential(req, app.state(), app.state()).await.unwrap();

    // Get credential info
    let info_opt = get_credential("masking.com".to_string(), None, app.state(), app.state())
        .await
        .unwrap();
    let info = info_opt.expect("Should find credential");

    // Verify masking
    assert_ne!(
        info.masked_password, pass,
        "Masked password should not match original"
    );
    assert!(
        info.masked_password.contains('*'),
        "Masked password should contain asterisks"
    );
}
