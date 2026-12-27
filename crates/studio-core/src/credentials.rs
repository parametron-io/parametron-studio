//! OS-secure credential storage abstraction and implementations.

use std::collections::HashMap;
use std::fmt;
use std::sync::{Arc, Mutex};

use crate::auth::SecretString;

/// Stable credential store error classification. Errors never include secret
/// material or raw store values.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CredentialStoreError {
    #[error("OS credential store is unavailable")]
    Unavailable,
    #[error("credential store operation failed")]
    OperationFailed,
}

impl CredentialStoreError {
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unavailable => "credential_store_unavailable",
            Self::OperationFailed => "credential_store_operation_failed",
        }
    }
}

/// Pluggable secure credential store. Implementations must persist values in
/// an OS-protected store and must never fall back to plaintext files.
pub trait CredentialStore: Send + Sync {
    fn load(&self, key: &str) -> Result<Option<SecretString>, CredentialStoreError>;
    fn save(&self, key: &str, value: &SecretString) -> Result<(), CredentialStoreError>;
    fn delete(&self, key: &str) -> Result<(), CredentialStoreError>;
}

/// Default service identifier used for OS keychain entries.
pub const DEFAULT_KEYCHAIN_SERVICE: &str = "parametron-studio";

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
fn keychain_entry(service: &str, key: &str) -> Result<keyring::Entry, CredentialStoreError> {
    keyring::Entry::new(service, key).map_err(|_| CredentialStoreError::Unavailable)
}

/// OS keychain/credential-store implementation backed by the `keyring` crate.
///
/// Linux uses Secret Service (via the `sync-secret-service` feature), macOS
/// uses Keychain (`apple-native`), and Windows uses Credential Manager
/// (`windows-native`). If the platform store is unavailable, operations fail
/// closed with [`CredentialStoreError::Unavailable`]; there is no plaintext
/// file fallback.
#[derive(Debug, Clone)]
pub struct OsKeychainCredentialStore {
    service: String,
}

impl OsKeychainCredentialStore {
    #[must_use]
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    #[must_use]
    pub fn service(&self) -> &str {
        &self.service
    }
}

impl Default for OsKeychainCredentialStore {
    fn default() -> Self {
        Self::new(DEFAULT_KEYCHAIN_SERVICE)
    }
}

#[cfg(any(target_os = "linux", target_os = "macos", target_os = "windows"))]
impl CredentialStore for OsKeychainCredentialStore {
    fn load(&self, key: &str) -> Result<Option<SecretString>, CredentialStoreError> {
        let entry = keychain_entry(&self.service, key)?;
        match entry.get_password() {
            Ok(value) => Ok(Some(SecretString::new(value))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(CredentialStoreError::Unavailable),
        }
    }

    fn save(&self, key: &str, value: &SecretString) -> Result<(), CredentialStoreError> {
        let entry = keychain_entry(&self.service, key)?;
        entry
            .set_password(value.expose_secret())
            .map_err(|_| CredentialStoreError::OperationFailed)
    }

    fn delete(&self, key: &str) -> Result<(), CredentialStoreError> {
        let entry = keychain_entry(&self.service, key)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(CredentialStoreError::OperationFailed),
        }
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
impl CredentialStore for OsKeychainCredentialStore {
    fn load(&self, _key: &str) -> Result<Option<SecretString>, CredentialStoreError> {
        Err(CredentialStoreError::Unavailable)
    }

    fn save(&self, _key: &str, _value: &SecretString) -> Result<(), CredentialStoreError> {
        Err(CredentialStoreError::Unavailable)
    }

    fn delete(&self, _key: &str) -> Result<(), CredentialStoreError> {
        Err(CredentialStoreError::Unavailable)
    }
}

/// Deterministic in-memory credential store for tests and dependency
/// injection. Never used as a production fallback.
#[derive(Debug, Clone, Default)]
pub struct InMemoryCredentialStore {
    entries: Arc<Mutex<HashMap<String, SecretString>>>,
}

impl InMemoryCredentialStore {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Inspect stored keys for assertions; values are returned redacted.
    #[must_use]
    pub fn keys(&self) -> Vec<String> {
        let mut keys: Vec<String> = self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .keys()
            .cloned()
            .collect();
        keys.sort();
        keys
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

impl CredentialStore for InMemoryCredentialStore {
    fn load(&self, key: &str) -> Result<Option<SecretString>, CredentialStoreError> {
        Ok(self
            .entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(key)
            .cloned())
    }

    fn save(&self, key: &str, value: &SecretString) -> Result<(), CredentialStoreError> {
        self.entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(key.to_string(), value.clone());
        Ok(())
    }

    fn delete(&self, key: &str) -> Result<(), CredentialStoreError> {
        self.entries
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(key);
        Ok(())
    }
}

/// Optional wrapper used to inject a store into [`crate::session::AuthManager`].
#[must_use]
pub fn shared_credential_store(store: impl CredentialStore + 'static) -> Arc<dyn CredentialStore> {
    Arc::new(store)
}

impl fmt::Display for InMemoryCredentialStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InMemoryCredentialStore")
            .field("entry_count", &self.len())
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_memory_store_round_trips_without_exposing_values() {
        let store = InMemoryCredentialStore::new();
        let secret = SecretString::new("pdp_api_secret-value");
        store.save("key-1", &secret).expect("save");
        assert_eq!(store.keys(), vec!["key-1".to_string()]);
        assert_eq!(
            store
                .load("key-1")
                .expect("load")
                .expect("value")
                .expose_secret(),
            "pdp_api_secret-value"
        );
        assert_eq!(format!("{secret:?}"), "[REDACTED]");
        let debug = format!("{store:?}");
        assert!(!debug.contains("pdp_api_secret-value"));
        store.delete("key-1").expect("delete");
        assert!(store.is_empty());
        assert!(store.load("key-1").expect("load").is_none());
    }
}
