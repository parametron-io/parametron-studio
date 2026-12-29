//! Non-secret Studio settings stored in `~/.parametron/studio/settings.json`.
//!
//! Settings never contain passwords, tokens, or other credentials. The file is
//! versioned and written atomically with fsync+rename. A damaged file is backed
//! up next to the original and replaced in memory by defaults so startup is not
//! blocked.

use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};

use crate::config::{ConfigError, PdmClientConfig};

pub const SETTINGS_VERSION: u32 = 1;
pub const SETTINGS_DIR: &str = ".parametron";
pub const SETTINGS_SUBDIR: &str = "studio";
pub const SETTINGS_FILE: &str = "settings.json";
pub const DEFAULT_SERVER_URL: &str = "http://127.0.0.1:8080";
pub const DEFAULT_WORKSPACE_FOLDER: &str = "~/Parametron";
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Stable settings error classification. Messages never include credentials.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum SettingsError {
    #[error("settings file I/O failed during {operation}: {kind}")]
    Io {
        operation: &'static str,
        kind: std::io::ErrorKind,
    },
    #[error("settings file is invalid: {0}")]
    Invalid(&'static str),
    #[error("home directory is unavailable for Studio settings")]
    HomeUnavailable,
    #[error("{0}")]
    Config(ConfigError),
    #[error("workspace folder must be an absolute path or start with ~/")]
    WorkspaceFolderInvalid,
    #[error("workspace folder is not a directory")]
    WorkspaceFolderNotDirectory,
    #[error("workspace folder is not writable")]
    WorkspaceFolderUnwritable,
}

impl SettingsError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::Io { .. } => "settings_io_failed",
            Self::Invalid(_) => "settings_invalid",
            Self::HomeUnavailable => "settings_home_unavailable",
            Self::Config(error) => error.code(),
            Self::WorkspaceFolderInvalid => "workspace_folder_invalid",
            Self::WorkspaceFolderNotDirectory => "workspace_folder_not_directory",
            Self::WorkspaceFolderUnwritable => "workspace_folder_unwritable",
        }
    }
}

impl From<ConfigError> for SettingsError {
    fn from(value: ConfigError) -> Self {
        Self::Config(value)
    }
}

fn io_error(operation: &'static str, error: std::io::Error) -> SettingsError {
    SettingsError::Io {
        operation,
        kind: error.kind(),
    }
}

/// Versioned, non-secret Studio settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioSettings {
    pub version: u32,
    pub server_url: String,
    pub allow_insecure_http: bool,
    pub workspace_folder: String,
    pub setup_completed: bool,
}

impl Default for StudioSettings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            server_url: DEFAULT_SERVER_URL.to_string(),
            allow_insecure_http: false,
            workspace_folder: DEFAULT_WORKSPACE_FOLDER.to_string(),
            setup_completed: false,
        }
    }
}

/// Result of loading settings, including damaged-file metadata.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsLoad {
    pub settings: StudioSettings,
    pub damaged: bool,
    pub backup_path: Option<String>,
    pub warning: Option<String>,
}

/// Legacy values previously kept in frontend `localStorage`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacySettings {
    pub server_url: Option<String>,
    pub allow_insecure_http: bool,
    pub workspace_folder: Option<String>,
}

/// Result of one-time legacy settings migration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SettingsMigration {
    pub settings: StudioSettings,
    pub migrated: bool,
}

/// Canonical settings path under a home directory.
#[must_use]
pub fn settings_path_in_home(home: impl AsRef<Path>) -> PathBuf {
    home.as_ref()
        .join(SETTINGS_DIR)
        .join(SETTINGS_SUBDIR)
        .join(SETTINGS_FILE)
}

/// Resolve the home directory from the OS environment.
pub fn home_directory() -> Result<PathBuf, SettingsError> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or(SettingsError::HomeUnavailable)
}

/// Resolve the default settings path from the OS home environment.
pub fn default_settings_path() -> Result<PathBuf, SettingsError> {
    Ok(settings_path_in_home(home_directory()?))
}

/// Backup path used when an existing settings file is damaged.
#[must_use]
pub fn corrupt_backup_path(path: &Path) -> PathBuf {
    let mut backup = path.as_os_str().to_os_string();
    backup.push(".corrupt");
    PathBuf::from(backup)
}

/// Expand `~/` or `~` against the home directory and validate the path shape.
pub fn resolve_workspace_folder(home: &Path, raw: &str) -> Result<PathBuf, SettingsError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') || trimmed.chars().any(char::is_control) {
        return Err(SettingsError::WorkspaceFolderInvalid);
    }
    if trimmed == "~" {
        return Ok(home.to_path_buf());
    }
    if let Some(rest) = trimmed
        .strip_prefix("~/")
        .or_else(|| trimmed.strip_prefix("~\\"))
    {
        return Ok(home.join(rest));
    }
    let path = Path::new(trimmed);
    if !path.is_absolute() {
        return Err(SettingsError::WorkspaceFolderInvalid);
    }
    Ok(path.to_path_buf())
}

fn directory_writable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(metadata) = fs::metadata(path) {
            if metadata.permissions().mode() & 0o222 == 0 {
                return false;
            }
        }
    }
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let probe = path.join(format!(
        ".parametron-settings-probe-{}-{counter}",
        std::process::id()
    ));
    match OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(file) => {
            drop(file);
            let _ = fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// Validate that a workspace folder is a writable directory, creating it when
/// `create` is true. Used before persisting settings.
pub fn validate_workspace_folder(
    home: &Path,
    raw: &str,
    create: bool,
) -> Result<PathBuf, SettingsError> {
    let path = resolve_workspace_folder(home, raw)?;
    if path.exists() {
        let metadata = fs::metadata(&path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::PermissionDenied {
                SettingsError::WorkspaceFolderUnwritable
            } else {
                io_error("read workspace folder", error)
            }
        })?;
        if !metadata.is_dir() {
            return Err(SettingsError::WorkspaceFolderNotDirectory);
        }
    } else if create {
        fs::create_dir_all(&path).map_err(|error| match error.kind() {
            std::io::ErrorKind::PermissionDenied
            | std::io::ErrorKind::ReadOnlyFilesystem
            | std::io::ErrorKind::AlreadyExists => SettingsError::WorkspaceFolderUnwritable,
            _ => io_error("create workspace folder", error),
        })?;
    } else {
        return Ok(path);
    }
    if !directory_writable(&path) {
        return Err(SettingsError::WorkspaceFolderUnwritable);
    }
    Ok(path)
}

impl StudioSettings {
    /// Load settings. Missing files return defaults; damaged files are copied to
    /// `settings.json.corrupt` and defaults are returned with a warning.
    pub fn load(path: &Path) -> Result<SettingsLoad, SettingsError> {
        let data = match fs::read(path) {
            Ok(data) => data,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(SettingsLoad {
                    settings: Self::default(),
                    damaged: false,
                    backup_path: None,
                    warning: None,
                });
            }
            Err(error) => return Err(io_error("read settings", error)),
        };
        let parsed = serde_json::from_slice::<Self>(&data)
            .ok()
            .filter(|settings| {
                settings.version == SETTINGS_VERSION
                    && !settings.server_url.trim().is_empty()
                    && !settings.workspace_folder.trim().is_empty()
            });
        let Some(settings) = parsed else {
            let backup = corrupt_backup_path(path);
            let copied = fs::copy(path, &backup).is_ok();
            let backup_path = copied.then(|| backup.to_string_lossy().to_string());
            let warning = if let Some(ref backup) = backup_path {
                format!(
                    "Settings file was damaged. A copy was kept at {backup}; Studio started with defaults."
                )
            } else {
                "Settings file was damaged and could not be backed up; Studio started with defaults."
                    .to_string()
            };
            return Ok(SettingsLoad {
                settings: Self::default(),
                damaged: true,
                backup_path,
                warning: Some(warning),
            });
        };
        Ok(SettingsLoad {
            settings,
            damaged: false,
            backup_path: None,
            warning: None,
        })
    }

    /// Validate settings without writing anything and return normalized values.
    pub fn validate(&self, home: &Path) -> Result<Self, SettingsError> {
        if self.version != SETTINGS_VERSION {
            return Err(SettingsError::Invalid("unsupported settings version"));
        }
        let server_url = self.server_url.trim();
        if server_url.is_empty() || server_url.chars().any(char::is_control) {
            return Err(SettingsError::Config(ConfigError::InvalidBaseUrl));
        }
        let config = PdmClientConfig::builder(server_url)
            .allow_insecure_http(self.allow_insecure_http)
            .build()?;
        let workspace_folder = self.workspace_folder.trim();
        validate_workspace_folder(home, workspace_folder, true)?;
        Ok(Self {
            version: SETTINGS_VERSION,
            server_url: config.base_url().to_string(),
            allow_insecure_http: self.allow_insecure_http,
            workspace_folder: workspace_folder.to_string(),
            setup_completed: self.setup_completed,
        })
    }

    /// Validate and save atomically with fsync+rename, creating parent dirs.
    pub fn save(&self, path: &Path, home: &Path) -> Result<Self, SettingsError> {
        let normalized = self.validate(home)?;
        let parent = path
            .parent()
            .ok_or(SettingsError::Invalid("settings path has no parent"))?;
        fs::create_dir_all(parent).map_err(|error| io_error("create settings dir", error))?;
        let encoded = serde_json::to_vec_pretty(&normalized)
            .map_err(|_| SettingsError::Invalid("settings JSON is invalid"))?;
        let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp = parent.join(format!(".tmp-settings-{}-{counter}", std::process::id()));
        let mut guard = TempGuard {
            path: temp.clone(),
            armed: true,
        };
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
            .map_err(|error| io_error("create settings temp", error))?;
        file.write_all(&encoded)
            .map_err(|error| io_error("write settings", error))?;
        file.write_all(b"\n")
            .map_err(|error| io_error("write settings", error))?;
        file.sync_all()
            .map_err(|error| io_error("sync settings", error))?;
        drop(file);
        match fs::rename(&temp, path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
                fs::remove_file(path).map_err(|remove| io_error("replace settings", remove))?;
                fs::rename(&temp, path).map_err(|rename| io_error("rename settings", rename))?;
            }
            Err(error) => return Err(io_error("rename settings", error)),
        }
        guard.armed = false;
        #[cfg(unix)]
        if let Ok(directory) = File::open(parent) {
            let _ = directory.sync_all();
        }
        Ok(normalized)
    }

    /// Move legacy localStorage values into settings once when no settings file
    /// exists yet. Existing settings are never overwritten.
    pub fn migrate_legacy(
        path: &Path,
        home: &Path,
        legacy: &LegacySettings,
    ) -> Result<SettingsMigration, SettingsError> {
        if path.exists() {
            let loaded = Self::load(path)?;
            return Ok(SettingsMigration {
                settings: loaded.settings,
                migrated: false,
            });
        }
        let mut next = Self::default();
        let mut changed = false;
        if let Some(server_url) = legacy
            .server_url
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            next.server_url = server_url.to_string();
            next.allow_insecure_http = legacy.allow_insecure_http;
            next.setup_completed = true;
            changed = true;
        }
        if let Some(workspace_folder) = legacy
            .workspace_folder
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
        {
            next.workspace_folder = workspace_folder.to_string();
            changed = true;
        }
        if !changed {
            return Ok(SettingsMigration {
                settings: Self::default(),
                migrated: false,
            });
        }
        let saved = next.save(path, home)?;
        Ok(SettingsMigration {
            settings: saved,
            migrated: true,
        })
    }
}

struct TempGuard {
    path: PathBuf,
    armed: bool,
}

impl Drop for TempGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

impl fmt::Display for StudioSettings {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "StudioSettings({})", self.server_url)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-settings-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("root");
        root
    }

    #[test]
    fn round_trip_saves_versioned_non_secret_settings_atomically() {
        let root = temp_root("round-trip");
        let home = root.join("home");
        fs::create_dir_all(&home).expect("home");
        let path = settings_path_in_home(&home);
        let settings = StudioSettings {
            version: 1,
            server_url: "https://pdm.example.test/".to_string(),
            allow_insecure_http: false,
            workspace_folder: "~/Parametron".to_string(),
            setup_completed: true,
        };
        let saved = settings.save(&path, &home).expect("save");
        assert_eq!(saved.server_url, "https://pdm.example.test");
        assert!(home.join("Parametron").is_dir());
        let raw = fs::read_to_string(&path).expect("settings file");
        assert!(raw.contains("\"version\": 1"));
        assert!(!raw.contains("token"));
        assert!(!raw.contains("password"));
        let loaded = StudioSettings::load(&path).expect("load");
        assert!(!loaded.damaged);
        assert_eq!(loaded.settings, saved);
        assert!(path.exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn damaged_settings_are_backed_up_and_defaults_returned() {
        let root = temp_root("damaged");
        let home = root.join("home");
        fs::create_dir_all(&home).expect("home");
        let path = settings_path_in_home(&home);
        fs::create_dir_all(path.parent().expect("parent")).expect("dir");
        fs::write(&path, b"{not valid json").expect("write corrupt");
        let loaded = StudioSettings::load(&path).expect("load damaged");
        assert!(loaded.damaged);
        assert_eq!(loaded.settings, StudioSettings::default());
        assert!(!loaded.settings.setup_completed);
        let backup = loaded.backup_path.expect("backup path");
        assert!(Path::new(&backup).exists());
        assert!(loaded.warning.expect("warning").contains("damaged"));
        assert_eq!(
            fs::read_to_string(&backup).expect("backup"),
            "{not valid json"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn legacy_local_storage_values_migrate_once_without_overwriting_settings() {
        let root = temp_root("migrate");
        let home = root.join("home");
        fs::create_dir_all(&home).expect("home");
        let path = settings_path_in_home(&home);
        let legacy = LegacySettings {
            server_url: Some("https://pdm.example.test".to_string()),
            allow_insecure_http: false,
            workspace_folder: Some("~/Parametron".to_string()),
        };
        let migrated = StudioSettings::migrate_legacy(&path, &home, &legacy).expect("migrate");
        assert!(migrated.migrated);
        assert_eq!(migrated.settings.server_url, "https://pdm.example.test");
        assert_eq!(migrated.settings.workspace_folder, "~/Parametron");
        assert!(migrated.settings.setup_completed);

        let second_legacy = LegacySettings {
            server_url: Some("https://other.example.test".to_string()),
            allow_insecure_http: false,
            workspace_folder: Some("/tmp/other".to_string()),
        };
        let second = StudioSettings::migrate_legacy(&path, &home, &second_legacy).expect("second");
        assert!(!second.migrated);
        assert_eq!(second.settings.server_url, "https://pdm.example.test");
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn unwritable_workspace_folder_is_rejected() {
        use std::os::unix::fs::PermissionsExt;
        let root = temp_root("unwritable");
        let home = root.join("home");
        let readonly = root.join("readonly");
        fs::create_dir_all(&home).expect("home");
        fs::create_dir_all(&readonly).expect("readonly");
        fs::set_permissions(&readonly, fs::Permissions::from_mode(0o555)).expect("chmod");
        let path = settings_path_in_home(&home);
        let settings = StudioSettings {
            version: 1,
            server_url: "https://pdm.example.test".to_string(),
            allow_insecure_http: false,
            workspace_folder: readonly.to_string_lossy().to_string(),
            setup_completed: true,
        };
        let error = settings.save(&path, &home).expect_err("unwritable");
        assert_eq!(error.code(), "workspace_folder_unwritable");
        let _ = fs::set_permissions(&readonly, fs::Permissions::from_mode(0o755));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn server_url_validation_reuses_config_codes() {
        let root = temp_root("server-validation");
        let home = root.join("home");
        fs::create_dir_all(&home).expect("home");
        let path = settings_path_in_home(&home);
        let settings = StudioSettings {
            version: 1,
            server_url: "http://pdm.example.test".to_string(),
            allow_insecure_http: false,
            workspace_folder: "~/Parametron".to_string(),
            setup_completed: true,
        };
        let error = settings.save(&path, &home).expect_err("http rejected");
        assert_eq!(error.code(), "insecure_http_rejected");
        let _ = fs::remove_dir_all(root);
    }
}
