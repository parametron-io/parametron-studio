//! Safe local CAD application launching for checked-out workspace files.
//!
//! Configuration is non-secret and lives in the `[cad.<id>]` sections of
//! `settings.toml`. It maps file extensions and OS platforms to an executable
//! plus literal argument vector (`{file}` placeholder). Launch
//! uses direct `Command` execution (never a shell), detached stdio/process
//! group, cwd constrained to the workspace files tree, and a minimal environment
//! allowlist that never forwards PDM/Studio/Engine/cloud credentials.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::fmt;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};
use toml_edit::{Array, DocumentMut, Item, TableLike};

use crate::settings::SettingsError;
use crate::settings_file::{self, set_value, sub_table};
use crate::workspace::Workspace;

const CONFIG_VERSION: u32 = 1;
const FREECAD_ID: &str = "freecad";
const FREECAD_NAME: &str = "FreeCAD";
const FREECAD_EXTENSION: &str = "fcstd";
const FILE_PLACEHOLDER: &str = "{file}";

/// Minimal environment allowlist forwarded to launched CAD applications.
/// Credential-bearing variables (PARAMETRON_*, tokens, secrets, passwords,
/// cloud keys) are intentionally absent.
pub const ALLOWED_CHILD_ENVIRONMENT_KEYS: &[&str] = &[
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TZ",
    "DISPLAY",
    "WAYLAND_DISPLAY",
    "XAUTHORITY",
    "XDG_RUNTIME_DIR",
    "DBUS_SESSION_BUS_ADDRESS",
    "QT_QPA_PLATFORM",
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMFILES",
    "COMSPEC",
];

/// Stable CAD launch error classification. Error Display never includes
/// environment values, credentials, or shell-expanded argument vectors.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CadLaunchError {
    ConfigIo {
        operation: &'static str,
        kind: std::io::ErrorKind,
    },
    ConfigInvalid(&'static str),
    ConfigManaged,
    ConfigHomeUnavailable,
    WorkspaceFileNotCheckedOut,
    CadApplicationNotConfigured,
    CadApplicationNotFound,
    CadApplicationNotExecutable,
    FreecadNotFound,
    InvalidCommand,
    InvalidArgument,
    LaunchFailed {
        kind: std::io::ErrorKind,
    },
}

impl CadLaunchError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::ConfigIo { .. } => "cad_config_io_failed",
            Self::ConfigInvalid(_) => "cad_config_invalid",
            Self::ConfigManaged => "settings_managed",
            Self::ConfigHomeUnavailable => "cad_config_home_unavailable",
            Self::WorkspaceFileNotCheckedOut => "workspace_file_not_checked_out",
            Self::CadApplicationNotConfigured => "cad_application_not_configured",
            Self::CadApplicationNotFound => "cad_application_not_found",
            Self::CadApplicationNotExecutable => "cad_application_not_executable",
            Self::FreecadNotFound => "freecad_not_found",
            Self::InvalidCommand => "invalid_cad_command",
            Self::InvalidArgument => "invalid_cad_argument",
            Self::LaunchFailed { .. } => "cad_launch_failed",
        }
    }
}

impl fmt::Display for CadLaunchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::ConfigIo { kind, .. } => {
                write!(f, "the CAD settings could not be read or written: {kind}")
            }
            Self::ConfigInvalid(message) => {
                write!(f, "invalid CAD launch configuration: {message}")
            }
            Self::ConfigManaged => f.write_str("settings are managed by a read-only file"),
            Self::ConfigHomeUnavailable => {
                f.write_str("home directory is unavailable for the Studio CAD configuration")
            }
            Self::WorkspaceFileNotCheckedOut => {
                f.write_str("the selected workspace file is not checked out locally")
            }
            Self::CadApplicationNotConfigured => {
                f.write_str("no CAD application is configured for this file extension and OS")
            }
            Self::CadApplicationNotFound => f.write_str("configured CAD application was not found"),
            Self::CadApplicationNotExecutable => {
                f.write_str("configured CAD application is not executable")
            }
            Self::FreecadNotFound => {
                f.write_str("FreeCAD executable was not found at the selected path")
            }
            Self::InvalidCommand => f.write_str("configured CAD command is invalid"),
            Self::InvalidArgument => f.write_str("configured CAD argument is invalid"),
            Self::LaunchFailed { kind } => write!(f, "CAD application launch failed: {kind}"),
        }
    }
}

impl std::error::Error for CadLaunchError {}

impl From<SettingsError> for CadLaunchError {
    fn from(value: SettingsError) -> Self {
        match value {
            SettingsError::Cad(error) => error,
            SettingsError::Managed => Self::ConfigManaged,
            SettingsError::Io { operation, kind } => Self::ConfigIo { operation, kind },
            SettingsError::Invalid(message) => Self::ConfigInvalid(message),
            _ => Self::ConfigInvalid("settings could not be read"),
        }
    }
}

/// Platform-specific command configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CadCommandConfig {
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
}

/// One CAD application configured by file extension and OS platform.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CadApplicationConfig {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub extensions: Vec<String>,
    #[serde(default)]
    pub platforms: BTreeMap<String, CadCommandConfig>,
}

/// Non-secret CAD applications of this computer (`[cad.<id>]` in `settings.toml`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CadLaunchConfig {
    pub version: u32,
    #[serde(default)]
    pub applications: Vec<CadApplicationConfig>,
}

impl Default for CadLaunchConfig {
    fn default() -> Self {
        Self {
            version: CONFIG_VERSION,
            applications: Vec::new(),
        }
    }
}

fn invalid(message: &'static str) -> CadLaunchError {
    CadLaunchError::ConfigInvalid(message)
}

fn is_platform(platform: &str) -> bool {
    matches!(platform, "linux" | "macos" | "windows" | "default")
}

fn read_strings(table: &dyn TableLike, key: &str) -> Result<Option<Vec<String>>, CadLaunchError> {
    let Some(item) = table.get(key) else {
        return Ok(None);
    };
    item.as_array()
        .and_then(|values| {
            values
                .iter()
                .map(|value| value.as_str().map(str::to_string))
                .collect()
        })
        .map(Some)
        .ok_or(invalid("extensions and args must be lists of text"))
}

fn read_command(table: &dyn TableLike) -> Result<Option<CadCommandConfig>, CadLaunchError> {
    let Some(item) = table.get("path") else {
        return Ok(None);
    };
    let command = item
        .as_str()
        .ok_or(invalid("application path must be text"))?;
    Ok(Some(CadCommandConfig {
        command: command.to_string(),
        args: read_strings(table, "args")?.unwrap_or_else(|| vec![FILE_PLACEHOLDER.to_string()]),
    }))
}

fn write_strings(table: &mut dyn TableLike, key: &str, values: &[String], default: &[&str]) {
    if values == default {
        table.remove(key);
    } else {
        set_value(
            table,
            key,
            values.iter().map(String::as_str).collect::<Array>(),
        );
    }
}

fn write_command(table: &mut dyn TableLike, command: Option<&CadCommandConfig>) {
    if let Some(command) = command {
        set_value(table, "path", command.command.as_str());
        write_strings(table, "args", &command.args, &[FILE_PLACEHOLDER]);
    } else {
        table.remove("path");
        table.remove("args");
    }
}

/// Default name and extensions, which are not written to the file.
fn known_defaults(id: &str) -> (&str, &'static [&'static str]) {
    if id == FREECAD_ID {
        (FREECAD_NAME, &[FREECAD_EXTENSION])
    } else {
        (id, &[])
    }
}

impl CadLaunchConfig {
    /// Load the CAD applications from `settings.toml`; missing means none.
    pub fn load(path: impl AsRef<Path>) -> Result<Self, CadLaunchError> {
        Self::from_document(&settings_file::load(path.as_ref())?.document)
    }

    /// Save the CAD applications and leave all other settings alone.
    pub fn save(&self, path: impl AsRef<Path>) -> Result<(), CadLaunchError> {
        self.validate()?;
        settings_file::update(path.as_ref(), |document| Ok(self.write_to(document)?))?;
        Ok(())
    }

    /// `cad-apps.json` of Studio 0.1.0.
    pub(crate) fn parse_legacy_json(data: &[u8]) -> Result<Self, CadLaunchError> {
        let config: Self =
            serde_json::from_slice(data).map_err(|_| invalid("configuration JSON is invalid"))?;
        config.validate()?;
        Ok(config)
    }

    /// An entry without any `path` is not an error: it is simply not usable.
    pub(crate) fn from_document(document: &DocumentMut) -> Result<Self, CadLaunchError> {
        let mut config = Self::default();
        let Some(cad) = document.get("cad") else {
            return Ok(config);
        };
        let cad = cad.as_table_like().ok_or(invalid("cad must be a table"))?;
        for (id, item) in cad.iter() {
            let table = item
                .as_table_like()
                .ok_or(invalid("each CAD application must be a table"))?;
            let mut platforms = BTreeMap::new();
            if let Some(others) = table.get("platforms") {
                let others = others
                    .as_table_like()
                    .ok_or(invalid("platforms must be a table"))?;
                for (platform, item) in others.iter() {
                    let command = item
                        .as_table_like()
                        .ok_or(invalid("each platform must be a table"))?;
                    if let Some(command) = read_command(command)? {
                        platforms.insert(platform.to_string(), command);
                    }
                }
            }
            if let Some(command) = read_command(table)? {
                platforms.insert(current_cad_platform().to_string(), command);
            }
            if platforms.is_empty() {
                continue;
            }
            let (default_name, default_extensions) = known_defaults(id);
            let name = match table.get("name") {
                Some(name) => name
                    .as_str()
                    .ok_or(invalid("application name must be text"))?,
                None => default_name,
            };
            config.applications.push(CadApplicationConfig {
                id: id.to_string(),
                name: name.to_string(),
                extensions: read_strings(table, "extensions")?.unwrap_or_else(|| {
                    default_extensions.iter().map(ToString::to_string).collect()
                }),
                platforms,
            });
        }
        config.validate()?;
        Ok(config)
    }

    /// Make the `[cad]` section match this configuration. Unknown keys and
    /// entries Studio could not use stay in the file.
    pub(crate) fn write_to(&self, document: &mut DocumentMut) -> Result<(), CadLaunchError> {
        self.validate()?;
        let before = Self::from_document(document)?;
        if self.applications.is_empty() && before.applications.is_empty() {
            return Ok(());
        }
        let cad = sub_table(document.as_table_mut(), "cad", true)?;
        for old in &before.applications {
            if self.applications.iter().any(|app| app.id == old.id) {
                continue;
            }
            if let Some(table) = cad.get_mut(&old.id).and_then(Item::as_table_like_mut) {
                for key in ["name", "extensions", "path", "args", "platforms"] {
                    table.remove(key);
                }
                if table.is_empty() {
                    cad.remove(&old.id);
                }
            }
        }
        for app in &self.applications {
            let table = sub_table(cad, &app.id, false)?;
            let (default_name, default_extensions) = known_defaults(&app.id);
            if app.name == default_name {
                table.remove("name");
            } else {
                set_value(table, "name", app.name.as_str());
            }
            write_strings(table, "extensions", &app.extensions, default_extensions);
            write_command(table, app.platforms.get(current_cad_platform()));
            let others: Vec<_> = app
                .platforms
                .iter()
                .filter(|(platform, _)| platform.as_str() != current_cad_platform())
                .collect();
            if others.is_empty() {
                table.remove("platforms");
                continue;
            }
            let platforms = sub_table(table, "platforms", true)?;
            for platform in ["linux", "macos", "windows", "default"] {
                match app.platforms.get(platform) {
                    Some(command) if platform != current_cad_platform() => {
                        write_command(sub_table(platforms, platform, false)?, Some(command));
                    }
                    _ => {
                        platforms.remove(platform);
                    }
                }
            }
        }
        Ok(())
    }

    /// Validate all configured applications, extensions, platforms, and commands.
    pub fn validate(&self) -> Result<(), CadLaunchError> {
        if self.version != CONFIG_VERSION {
            return Err(CadLaunchError::ConfigInvalid("unsupported config version"));
        }
        let mut ids = BTreeSet::new();
        let mut extensions = BTreeSet::new();
        for application in &self.applications {
            let id = application.id.trim();
            if id.is_empty() || application.command_id_has_control() || !ids.insert(id.to_string())
            {
                return Err(CadLaunchError::ConfigInvalid(
                    "application id must be unique and non-empty",
                ));
            }
            if application.name.trim().is_empty() || application.name.chars().any(char::is_control)
            {
                return Err(CadLaunchError::ConfigInvalid(
                    "application name must be non-empty",
                ));
            }
            if application.extensions.is_empty() {
                return Err(CadLaunchError::ConfigInvalid(
                    "application must declare at least one extension",
                ));
            }
            for raw_extension in &application.extensions {
                let extension = normalize_extension(raw_extension)?;
                if !extensions.insert(extension) {
                    return Err(CadLaunchError::ConfigInvalid(
                        "file extensions must not be mapped to multiple applications",
                    ));
                }
            }
            if application.platforms.is_empty() {
                return Err(CadLaunchError::ConfigInvalid(
                    "application must declare at least one platform command",
                ));
            }
            for (platform, command) in &application.platforms {
                if !is_platform(platform) {
                    return Err(CadLaunchError::ConfigInvalid(
                        "platform must be linux, macos, windows, or default",
                    ));
                }
                validate_command_config(command)?;
            }
        }
        Ok(())
    }

    /// Update or add the FreeCAD application command for the given platform
    /// while preserving all other configured applications and platforms.
    pub fn set_freecad_executable(
        &mut self,
        executable: &str,
        platform: &str,
    ) -> Result<(), CadLaunchError> {
        let trimmed = executable.trim();
        if trimmed.is_empty() || trimmed != executable || trimmed.contains('\0') {
            return Err(CadLaunchError::InvalidCommand);
        }
        if !is_platform(platform) {
            return Err(CadLaunchError::ConfigInvalid(
                "platform must be linux, macos, windows, or default",
            ));
        }
        let existing_index = self
            .applications
            .iter()
            .position(|application| application.id.eq_ignore_ascii_case("freecad"))
            .or_else(|| {
                self.applications.iter().position(|application| {
                    application.extensions.iter().any(|extension| {
                        normalize_extension(extension)
                            .map(|normalized| normalized == "fcstd")
                            .unwrap_or(false)
                    })
                })
            });
        if let Some(index) = existing_index {
            let application = &mut self.applications[index];
            if !application
                .extensions
                .iter()
                .any(|extension| normalize_extension(extension).as_deref() == Ok("fcstd"))
            {
                application.extensions.push("fcstd".to_string());
            }
            if application.name.trim().is_empty() {
                application.name = "FreeCAD".to_string();
            }
            if application.id.trim().is_empty() {
                application.id = "freecad".to_string();
            }
            let args = application
                .platforms
                .get(platform)
                .map(|command| command.args.clone())
                .filter(|args| !args.is_empty())
                .unwrap_or_else(|| vec![FILE_PLACEHOLDER.to_string()]);
            application.platforms.insert(
                platform.to_string(),
                CadCommandConfig {
                    command: trimmed.to_string(),
                    args,
                },
            );
        } else {
            self.applications.push(CadApplicationConfig {
                id: "freecad".to_string(),
                name: "FreeCAD".to_string(),
                extensions: vec!["fcstd".to_string()],
                platforms: BTreeMap::from([(
                    platform.to_string(),
                    CadCommandConfig {
                        command: trimmed.to_string(),
                        args: vec![FILE_PLACEHOLDER.to_string()],
                    },
                )]),
            });
        }
        self.validate()
    }

    /// Remove the FreeCAD command for one platform while preserving other
    /// platforms and all unrelated configured applications.
    pub fn remove_freecad_executable(&mut self, platform: &str) -> Result<(), CadLaunchError> {
        if !is_platform(platform) {
            return Err(CadLaunchError::ConfigInvalid(
                "platform must be linux, macos, windows, or default",
            ));
        }
        if let Some(index) = find_freecad_application_index(&self.applications) {
            self.applications[index].platforms.remove(platform);
            if self.applications[index].platforms.is_empty() {
                self.applications.remove(index);
            }
        }
        self.validate()
    }

    fn resolve_freecad_application(
        &self,
        platform: &str,
    ) -> Result<(String, String, CadCommandConfig), CadLaunchError> {
        let index = find_freecad_application_index(&self.applications)
            .ok_or(CadLaunchError::CadApplicationNotConfigured)?;
        let application = &self.applications[index];
        let command = application
            .platforms
            .get(platform)
            .or_else(|| application.platforms.get("default"))
            .ok_or(CadLaunchError::CadApplicationNotConfigured)?;
        Ok((
            application.id.clone(),
            application.name.clone(),
            command.clone(),
        ))
    }

    fn resolve_application(
        &self,
        repo_path: &str,
        platform: &str,
    ) -> Result<(&CadApplicationConfig, &CadCommandConfig), CadLaunchError> {
        let extension = Path::new(repo_path)
            .extension()
            .and_then(|value| value.to_str())
            .map(|value| value.trim().to_ascii_lowercase())
            .filter(|value| !value.is_empty())
            .ok_or(CadLaunchError::CadApplicationNotConfigured)?;
        for application in &self.applications {
            let has_extension = application.extensions.iter().any(|raw| {
                normalize_extension(raw)
                    .map(|normalized| normalized == extension)
                    .unwrap_or(false)
            });
            if !has_extension {
                continue;
            }
            let Some(command) = application
                .platforms
                .get(platform)
                .or_else(|| application.platforms.get("default"))
            else {
                return Err(CadLaunchError::CadApplicationNotConfigured);
            };
            return Ok((application, command));
        }
        Err(CadLaunchError::CadApplicationNotConfigured)
    }
}

impl CadApplicationConfig {
    fn command_id_has_control(&self) -> bool {
        self.id.chars().any(char::is_control)
    }
}

/// Successful detached launch metadata (no environment or credentials).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CadLaunchOutcome {
    pub application_id: String,
    pub application_name: String,
    pub file_path: String,
    pub program: String,
    pub args: Vec<String>,
    pub pid: u32,
}

/// Safe workspace file CAD launcher.
#[derive(Debug, Clone)]
pub struct CadLaunchService {
    config: CadLaunchConfig,
    platform: String,
    environment: Option<Vec<(OsString, OsString)>>,
}

impl CadLaunchService {
    #[must_use]
    pub fn new(config: CadLaunchConfig) -> Self {
        Self {
            config,
            platform: std::env::consts::OS.to_string(),
            environment: None,
        }
    }

    /// Construct with explicit platform/environment source for hermetic tests.
    #[must_use]
    pub fn for_test_environment(
        config: CadLaunchConfig,
        platform: impl Into<String>,
        environment: Vec<(OsString, OsString)>,
    ) -> Self {
        Self {
            config,
            platform: platform.into(),
            environment: Some(environment),
        }
    }

    #[must_use]
    pub fn config(&self) -> &CadLaunchConfig {
        &self.config
    }

    /// Resolve the configured application/command for a path without launching.
    pub fn resolve_for_path(
        &self,
        repo_path: &str,
    ) -> Result<(String, String, CadCommandConfig), CadLaunchError> {
        self.config.validate()?;
        let (application, command) = self.config.resolve_application(repo_path, &self.platform)?;
        Ok((
            application.id.clone(),
            application.name.clone(),
            command.clone(),
        ))
    }

    /// Launch a checked-out workspace file in the configured local CAD app.
    pub fn launch_workspace_file(
        &self,
        workspace_root: impl AsRef<Path>,
        repo_path: &str,
    ) -> Result<CadLaunchOutcome, CadLaunchError> {
        self.launch_workspace_file_with_selection(
            workspace_root.as_ref(),
            repo_path,
            |config, path, platform| {
                config
                    .resolve_application(path, platform)
                    .map(|(application, command)| {
                        (
                            application.id.clone(),
                            application.name.clone(),
                            command.clone(),
                        )
                    })
            },
        )
    }

    /// Launch a checked-out workspace file in the configured FreeCAD command
    /// regardless of file extension. Uses the same safe launch boundary as
    /// extension-mapped CAD applications.
    pub fn launch_workspace_file_in_freecad(
        &self,
        workspace_root: impl AsRef<Path>,
        repo_path: &str,
    ) -> Result<CadLaunchOutcome, CadLaunchError> {
        self.launch_workspace_file_with_selection(
            workspace_root.as_ref(),
            repo_path,
            |config, _path, platform| config.resolve_freecad_application(platform),
        )
    }

    fn launch_workspace_file_with_selection<F>(
        &self,
        workspace_root: &Path,
        repo_path: &str,
        select: F,
    ) -> Result<CadLaunchOutcome, CadLaunchError>
    where
        F: FnOnce(
            &CadLaunchConfig,
            &str,
            &str,
        ) -> Result<(String, String, CadCommandConfig), CadLaunchError>,
    {
        self.config.validate()?;
        let workspace = Workspace::load(workspace_root)
            .map_err(|_| CadLaunchError::WorkspaceFileNotCheckedOut)?;
        let tracked = workspace
            .metadata()
            .files
            .iter()
            .any(|file| file.path == repo_path);
        if !tracked {
            return Err(CadLaunchError::WorkspaceFileNotCheckedOut);
        }
        let target = workspace
            .path_for(repo_path)
            .map_err(|_| CadLaunchError::WorkspaceFileNotCheckedOut)?;
        let metadata = fs::symlink_metadata(&target)
            .map_err(|_| CadLaunchError::WorkspaceFileNotCheckedOut)?;
        if metadata.file_type().is_symlink() || !metadata.is_file() {
            return Err(CadLaunchError::WorkspaceFileNotCheckedOut);
        }
        let files_root = fs::canonicalize(workspace.files_root())
            .map_err(|_| CadLaunchError::WorkspaceFileNotCheckedOut)?;
        let canonical_target =
            fs::canonicalize(&target).map_err(|_| CadLaunchError::WorkspaceFileNotCheckedOut)?;
        if !canonical_target.starts_with(&files_root) {
            return Err(CadLaunchError::WorkspaceFileNotCheckedOut);
        }
        let (application_id, application_name, command_config) =
            select(&self.config, repo_path, &self.platform)?;

        let program = resolve_executable(&command_config.command, self.environment.as_deref())?;
        let file_argument = canonical_target
            .to_str()
            .ok_or(CadLaunchError::InvalidArgument)?
            .to_string();
        let args = build_arguments(&command_config.args, &file_argument)?;

        let mut command = Command::new(&program);
        command
            .args(&args)
            .current_dir(&files_root)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .env_clear();
        let environment = self
            .environment
            .clone()
            .unwrap_or_else(|| std::env::vars_os().collect());
        for (key, value) in environment {
            let Some(key_str) = key.to_str() else {
                continue;
            };
            if ALLOWED_CHILD_ENVIRONMENT_KEYS.contains(&key_str) && !value_contains_nul(&value) {
                command.env(&key, &value);
            }
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            // DETACHED_PROCESS (0x8) | CREATE_NEW_PROCESS_GROUP (0x200)
            command.creation_flags(0x0000_0008 | 0x0000_0200);
        }
        let child = command.spawn().map_err(|error| match error.kind() {
            std::io::ErrorKind::NotFound => CadLaunchError::CadApplicationNotFound,
            std::io::ErrorKind::PermissionDenied => CadLaunchError::CadApplicationNotExecutable,
            kind => CadLaunchError::LaunchFailed { kind },
        })?;
        Ok(CadLaunchOutcome {
            application_id,
            application_name,
            file_path: repo_path.to_string(),
            program: program.to_string_lossy().to_string(),
            args,
            pid: child.id(),
        })
    }
}

fn find_freecad_application_index(applications: &[CadApplicationConfig]) -> Option<usize> {
    applications
        .iter()
        .position(|application| application.id.eq_ignore_ascii_case("freecad"))
        .or_else(|| {
            applications.iter().position(|application| {
                application.extensions.iter().any(|extension| {
                    normalize_extension(extension)
                        .map(|normalized| normalized == "fcstd")
                        .unwrap_or(false)
                })
            })
        })
}

/// Current OS platform key for `cad-apps.json`.
#[must_use]
pub fn current_cad_platform() -> &'static str {
    match std::env::consts::OS {
        "linux" => "linux",
        "macos" => "macos",
        "windows" => "windows",
        _ => "default",
    }
}

/// Validate a user-entered FreeCAD executable. Absolute paths must exist as a
/// file; bare command names remain resolvable at launch time.
pub fn validate_freecad_executable_input(executable: &str) -> Result<(), CadLaunchError> {
    let trimmed = executable.trim();
    if trimmed.is_empty()
        || trimmed != executable
        || trimmed.contains('\0')
        || trimmed.chars().any(char::is_control)
    {
        return Err(CadLaunchError::InvalidCommand);
    }
    let path = Path::new(trimmed);
    if path.is_absolute() && !path.is_file() {
        return Err(CadLaunchError::FreecadNotFound);
    }
    Ok(())
}

fn normalize_extension(raw: &str) -> Result<String, CadLaunchError> {
    let normalized = raw.trim().trim_start_matches('.').to_ascii_lowercase();
    if normalized.is_empty()
        || normalized.len() > 32
        || normalized
            .chars()
            .any(|c| c.is_control() || c == '/' || c == '\\' || c == '.' || c.is_whitespace())
    {
        return Err(CadLaunchError::ConfigInvalid(
            "extensions must be simple names without dots or separators",
        ));
    }
    Ok(normalized)
}

fn validate_command_config(command: &CadCommandConfig) -> Result<(), CadLaunchError> {
    let trimmed = command.command.trim();
    if trimmed.is_empty() || trimmed != command.command || trimmed.contains('\0') {
        return Err(CadLaunchError::ConfigInvalid(
            "application command must be non-empty",
        ));
    }
    if command.args.iter().any(|arg| arg.contains('\0')) {
        return Err(CadLaunchError::ConfigInvalid(
            "application arguments must not contain NUL bytes",
        ));
    }
    Ok(())
}

fn value_contains_nul(value: &OsString) -> bool {
    value.to_string_lossy().contains('\0')
}

fn resolve_executable(
    configured: &str,
    environment: Option<&[(OsString, OsString)]>,
) -> Result<PathBuf, CadLaunchError> {
    let trimmed = configured.trim();
    if trimmed.is_empty() || trimmed != configured || trimmed.contains('\0') {
        return Err(CadLaunchError::InvalidCommand);
    }
    let path = Path::new(trimmed);
    if path.is_absolute() || trimmed.contains('/') || trimmed.contains('\\') {
        if !path.is_absolute() {
            return Err(CadLaunchError::InvalidCommand);
        }
        return validate_executable(path);
    }
    let path_var = match environment {
        Some(variables) => variables
            .iter()
            .find(|(key, _)| key == "PATH")
            .and_then(|(_, value)| value.to_str().map(str::to_string)),
        None => std::env::var_os("PATH").and_then(|value| value.into_string().ok()),
    };
    if let Some(path_var) = path_var {
        for directory in std::env::split_paths(&OsString::from(path_var)) {
            let candidate = directory.join(trimmed);
            if candidate.exists() {
                return validate_executable(&candidate);
            }
        }
    }
    Err(CadLaunchError::CadApplicationNotFound)
}

fn validate_executable(path: &Path) -> Result<PathBuf, CadLaunchError> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(_) => return Err(CadLaunchError::CadApplicationNotFound),
    };
    let resolved_metadata = if metadata.file_type().is_symlink() {
        match fs::metadata(path) {
            Ok(metadata) => metadata,
            Err(_) => return Err(CadLaunchError::CadApplicationNotFound),
        }
    } else {
        metadata
    };
    if !resolved_metadata.is_file() {
        return Err(CadLaunchError::CadApplicationNotFound);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if resolved_metadata.permissions().mode() & 0o111 == 0 {
            return Err(CadLaunchError::CadApplicationNotExecutable);
        }
    }
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    Ok(canonical)
}

fn build_arguments(template: &[String], file_path: &str) -> Result<Vec<String>, CadLaunchError> {
    let mut args = Vec::with_capacity(template.len() + 1);
    let mut used_placeholder = false;
    for argument in template {
        if argument.contains('\0') {
            return Err(CadLaunchError::InvalidArgument);
        }
        if argument.contains(FILE_PLACEHOLDER) {
            used_placeholder = true;
            args.push(argument.replace(FILE_PLACEHOLDER, file_path));
        } else {
            args.push(argument.clone());
        }
    }
    if !used_placeholder {
        args.push(file_path.to_string());
    }
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use crate::workspace::{WorkspaceFileRecord, WorkspaceMetadata};
    use std::sync::atomic::{AtomicU64, Ordering};
    #[cfg(unix)]
    use std::time::{Duration, Instant};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TestDir {
        path: PathBuf,
    }
    impl TestDir {
        fn new(tag: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "parametron-studio-cad-{tag}-{}-{}",
                std::process::id(),
                TEST_COUNTER.fetch_add(1, Ordering::Relaxed)
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("test dir");
            Self { path }
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[cfg(unix)]
    fn workspace_with_file(root: &Path, repo_path: &str, content: &[u8]) -> PathBuf {
        let workspace_root = root.join("workspace");
        let metadata = WorkspaceMetadata {
            version: 1,
            project_id: 1,
            repo_id: 7,
            project_slug: None,
            repo_slug: None,
            branch: "main".to_string(),
            base_commit_sha: "base".to_string(),
            lock_scope: "file".to_string(),
            lock_group_id: String::new(),
            partial: false,
            files_layout: String::new(),
            lock_expires_at: None,
            lock_lost: false,
            conflicts: Vec::new(),
            excluded_paths: Vec::new(),
            files: vec![WorkspaceFileRecord {
                path: repo_path.to_string(),
                sha256: "a".repeat(64),
                size_bytes: content.len() as i64,
                base_commit_sha: "base".to_string(),
                locked: false,
                writable: false,
                lock_id: None,
                lock_group_id: String::new(),
            }],
            pending_checkin: None,
        };
        let workspace = Workspace::initialize(&workspace_root, metadata).expect("workspace");
        let target = workspace.path_for(repo_path).expect("path");
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        fs::write(&target, content).expect("write workspace file");
        workspace_root
    }

    #[cfg(unix)]
    fn fake_launcher(dir: &Path, output: &Path) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let script = dir.join("fake-cad.sh");
        let content = format!(
            "#!/bin/sh\n{{\n  printf 'CWD=%s\\n' \"$PWD\"\n  printf 'PID=%s\\n' \"$$\"\n  for arg in \"$@\"; do printf 'ARG=%s\\n' \"$arg\"; done\n  env | sort | sed 's/^/ENV=/'\n}} > '{}'\n",
            output.to_string_lossy()
        );
        fs::write(&script, content).expect("write script");
        let mut permissions = fs::metadata(&script).expect("meta").permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&script, permissions).expect("chmod");
        script
    }

    #[cfg(unix)]
    fn config_for(extension: &str, command: &Path, args: Vec<String>) -> CadLaunchConfig {
        let mut platforms = BTreeMap::new();
        platforms.insert(
            std::env::consts::OS.to_string(),
            CadCommandConfig {
                command: command.to_string_lossy().to_string(),
                args,
            },
        );
        CadLaunchConfig {
            version: 1,
            applications: vec![CadApplicationConfig {
                id: "freecad".to_string(),
                name: "FreeCAD".to_string(),
                extensions: vec![extension.to_string()],
                platforms,
            }],
        }
    }

    #[test]
    fn config_path_validation_roundtrip_and_duplicate_extension_rejection() {
        let dir = TestDir::new("config");
        let path = dir.path.join("config/settings.toml");
        let missing = CadLaunchConfig::load(&path).expect("missing default");
        assert_eq!(missing.applications.len(), 0);
        assert!(CadLaunchConfig::default().validate().is_ok());

        let config = CadLaunchConfig {
            version: 1,
            applications: vec![
                CadApplicationConfig {
                    id: "freecad".to_string(),
                    name: "FreeCAD".to_string(),
                    extensions: vec![".FCStd".to_string(), "step".to_string()],
                    platforms: BTreeMap::from([(
                        "linux".to_string(),
                        CadCommandConfig {
                            command: "/usr/bin/freecad".to_string(),
                            args: vec!["{file}".to_string()],
                        },
                    )]),
                },
                CadApplicationConfig {
                    id: "viewer".to_string(),
                    name: "Viewer".to_string(),
                    extensions: vec!["stl".to_string()],
                    platforms: BTreeMap::from([(
                        "default".to_string(),
                        CadCommandConfig {
                            command: "viewer".to_string(),
                            args: vec![],
                        },
                    )]),
                },
            ],
        };
        config.save(&path).expect("save");
        let loaded = CadLaunchConfig::load(&path).expect("load");
        assert_eq!(loaded, config);
        assert!(loaded.validate().is_ok());

        let mut duplicate = config.clone();
        duplicate.applications[1]
            .extensions
            .push(".fcstd".to_string());
        assert_eq!(
            duplicate.validate().expect_err("duplicate").code(),
            "cad_config_invalid"
        );
        let mut bad_version = config.clone();
        bad_version.version = 2;
        assert_eq!(
            bad_version.validate().expect_err("version").code(),
            "cad_config_invalid"
        );
        let mut bad_platform = config.clone();
        bad_platform.applications[0].platforms.insert(
            "beos".to_string(),
            CadCommandConfig {
                command: "x".to_string(),
                args: vec![],
            },
        );
        assert_eq!(
            bad_platform.validate().expect_err("platform").code(),
            "cad_config_invalid"
        );
        let mut bad_ext = config.clone();
        bad_ext.applications[0].extensions.push("../x".to_string());
        assert_eq!(
            bad_ext.validate().expect_err("ext").code(),
            "cad_config_invalid"
        );
        let invalid_file = dir.path.join("bad.toml");
        fs::write(&invalid_file, b"cad = 3\n").expect("write bad");
        assert_eq!(
            CadLaunchConfig::load(&invalid_file)
                .expect_err("cad section")
                .code(),
            "cad_config_invalid"
        );
    }

    #[cfg(unix)]
    #[test]
    fn launch_passes_safe_args_minimal_env_and_detaches_from_parent() {
        let dir = TestDir::new("launch");
        let output = dir.path.join("launch.txt");
        let script = fake_launcher(&dir.path, &output);
        // Include shell metacharacters and spaces in the filename to prove no shell interpolation.
        let repo_path = "parts/a;touch INJECTED.FCStd";
        let workspace_root = workspace_with_file(&dir.path, repo_path, b"cad-binary");
        let injection_marker = workspace_root.join("files/INJECTED.FCStd");
        let config = config_for(
            "fcstd",
            &script,
            vec![
                "--input".to_string(),
                "{file}".to_string(),
                "--label".to_string(),
                "value with spaces; echo pwned && rm -rf".to_string(),
            ],
        );
        let env = vec![
            (OsString::from("PATH"), OsString::from("/usr/bin:/bin")),
            (OsString::from("LANG"), OsString::from("C.UTF-8")),
            (OsString::from("DISPLAY"), OsString::from(":99")),
            (
                OsString::from("PARAMETRON_PDM_TOKEN"),
                OsString::from("pdp_sess_secret"),
            ),
            (
                OsString::from("PARAMETRON_STUDIO_ENGINE_TOKEN"),
                OsString::from("engine-secret"),
            ),
            (
                OsString::from("AWS_SECRET_ACCESS_KEY"),
                OsString::from("cloud-secret"),
            ),
            (
                OsString::from("PDM_PASSWORD"),
                OsString::from("password-secret"),
            ),
            (
                OsString::from("NORMAL_UNRELATED_VAR"),
                OsString::from("not-allowed"),
            ),
        ];
        let service = CadLaunchService::for_test_environment(config, std::env::consts::OS, env);
        let outcome = service
            .launch_workspace_file(&workspace_root, repo_path)
            .expect("launch");
        assert_eq!(outcome.application_id, "freecad");
        assert_eq!(outcome.application_name, "FreeCAD");
        assert_eq!(outcome.file_path, repo_path);
        assert!(outcome.pid > 0);
        assert_eq!(outcome.args[0], "--input");
        assert_eq!(
            outcome.args[1],
            workspace_root
                .join("files")
                .join(repo_path)
                .canonicalize()
                .expect("canonical")
                .to_string_lossy()
        );
        assert_eq!(outcome.args[3], "value with spaces; echo pwned && rm -rf");
        assert!(!format!("{outcome:?}").contains("secret"));

        let deadline = Instant::now() + Duration::from_secs(3);
        let captured = loop {
            if let Ok(text) = fs::read_to_string(&output) {
                if text.contains("ENV=") {
                    break text;
                }
            }
            assert!(
                Instant::now() < deadline,
                "fake launcher did not write output"
            );
            std::thread::sleep(Duration::from_millis(20));
        };
        assert!(captured.contains(&format!(
            "CWD={}",
            workspace_root
                .join("files")
                .canonicalize()
                .expect("cwd")
                .to_string_lossy()
        )));
        assert!(captured.contains(&format!("ARG={}", outcome.args[1])));
        assert!(captured.contains("ARG=value with spaces; echo pwned && rm -rf"));
        assert!(captured.contains("ENV=LANG=C.UTF-8"));
        assert!(captured.contains("ENV=DISPLAY=:99"));
        assert!(captured.contains("ENV=PATH=/usr/bin:/bin"));
        assert!(!captured.contains("PARAMETRON_"));
        assert!(!captured.contains("AWS_SECRET_ACCESS_KEY"));
        assert!(!captured.contains("PDM_PASSWORD"));
        assert!(!captured.contains("NORMAL_UNRELATED_VAR"));
        assert!(!captured.contains("secret"));
        assert!(!injection_marker.exists());
        assert!(!workspace_root.join("pwned").exists());
    }

    #[cfg(unix)]
    #[test]
    fn launch_appends_file_when_no_placeholder_and_returns_without_waiting_for_child() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new("detach");
        let done = dir.path.join("done.txt");
        let script = dir.path.join("slow-cad.sh");
        let content = format!(
            "#!/bin/sh\nsleep 1\nprintf done > '{}'\n",
            done.to_string_lossy()
        );
        fs::write(&script, content).expect("script");
        let mut permissions = fs::metadata(&script).expect("meta").permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&script, permissions).expect("chmod");
        let workspace_root = workspace_with_file(&dir.path, "parts/a.FCStd", b"cad");
        let config = config_for("fcstd", &script, vec!["--open".to_string()]);
        let service = CadLaunchService::for_test_environment(config, std::env::consts::OS, vec![]);
        let started = Instant::now();
        let outcome = service
            .launch_workspace_file(&workspace_root, "parts/a.FCStd")
            .expect("launch");
        assert!(started.elapsed() < Duration::from_millis(700));
        assert_eq!(outcome.args.len(), 2);
        assert_eq!(outcome.args[0], "--open");
        assert!(outcome.args[1].ends_with("parts/a.FCStd"));
        assert!(!done.exists());
        let _ = Command::new("kill").arg(outcome.pid.to_string()).status();
        let _ = std::process::Command::new("sh")
            .arg("-c")
            .arg("true")
            .status();
    }

    #[cfg(unix)]
    #[test]
    fn launch_errors_are_deterministic_for_missing_file_binary_config_and_extension() {
        let dir = TestDir::new("errors");
        let output = dir.path.join("out.txt");
        let script = fake_launcher(&dir.path, &output);
        let workspace_root = workspace_with_file(&dir.path, "parts/a.FCStd", b"cad");
        let config = config_for("fcstd", &script, vec!["{file}".to_string()]);
        let service = CadLaunchService::for_test_environment(config, std::env::consts::OS, vec![]);
        // Workspace folder without metadata.
        let missing_workspace = dir.path.join("no-workspace");
        assert_eq!(
            service
                .launch_workspace_file(&missing_workspace, "parts/a.FCStd")
                .expect_err("no workspace")
                .code(),
            "workspace_file_not_checked_out"
        );
        // Existing local file that is not tracked by metadata.
        fs::write(workspace_root.join("files/parts/untracked.FCStd"), b"x").expect("untracked");
        assert_eq!(
            service
                .launch_workspace_file(&workspace_root, "parts/untracked.FCStd")
                .expect_err("untracked")
                .code(),
            "workspace_file_not_checked_out"
        );
        // Tracked but local file was removed.
        fs::remove_file(workspace_root.join("files/parts/a.FCStd")).expect("remove");
        assert_eq!(
            service
                .launch_workspace_file(&workspace_root, "parts/a.FCStd")
                .expect_err("missing local")
                .code(),
            "workspace_file_not_checked_out"
        );
        // Restore and test extension/config/binary errors.
        fs::write(workspace_root.join("files/parts/a.FCStd"), b"cad").expect("restore");
        fs::write(workspace_root.join("files/parts/b.step"), b"step").expect("step");
        let mut workspace = Workspace::load(&workspace_root).expect("load");
        let mut metadata = workspace.metadata().clone();
        metadata.files.push(WorkspaceFileRecord {
            path: "parts/b.step".to_string(),
            sha256: "b".repeat(64),
            size_bytes: 4,
            base_commit_sha: "base".to_string(),
            locked: false,
            writable: false,
            lock_id: None,
            lock_group_id: String::new(),
        });
        workspace
            .update_metadata(metadata)
            .expect("update metadata");
        assert_eq!(
            service
                .launch_workspace_file(&workspace_root, "parts/b.step")
                .expect_err("extension")
                .code(),
            "cad_application_not_configured"
        );
        let missing_binary_config = config_for(
            "fcstd",
            Path::new("/nonexistent/dir/freecad"),
            vec!["{file}".to_string()],
        );
        let missing_binary =
            CadLaunchService::for_test_environment(missing_binary_config, "linux", vec![]);
        assert_eq!(
            missing_binary
                .launch_workspace_file(&workspace_root, "parts/a.FCStd")
                .expect_err("missing binary")
                .code(),
            "cad_application_not_found"
        );
        let relative_config = config_for("fcstd", Path::new("relative/freecad"), vec![]);
        let relative = CadLaunchService::for_test_environment(relative_config, "linux", vec![]);
        assert_eq!(
            relative
                .launch_workspace_file(&workspace_root, "parts/a.FCStd")
                .expect_err("relative")
                .code(),
            "invalid_cad_command"
        );
        let non_exec = dir.path.join("not-exec.sh");
        fs::write(&non_exec, b"#!/bin/sh\n").expect("non exec");
        let non_exec_config = config_for("fcstd", &non_exec, vec![]);
        let non_exec_service =
            CadLaunchService::for_test_environment(non_exec_config, "linux", vec![]);
        assert_eq!(
            non_exec_service
                .launch_workspace_file(&workspace_root, "parts/a.FCStd")
                .expect_err("not executable")
                .code(),
            "cad_application_not_executable"
        );

        // Platform resolution prefers specific OS over default, and invalid config is rejected.
        let mut platforms = BTreeMap::new();
        platforms.insert(
            "linux".to_string(),
            CadCommandConfig {
                command: "/linux/freecad".to_string(),
                args: vec![],
            },
        );
        platforms.insert(
            "default".to_string(),
            CadCommandConfig {
                command: "/default/freecad".to_string(),
                args: vec![],
            },
        );
        let platform_config = CadLaunchConfig {
            version: 1,
            applications: vec![CadApplicationConfig {
                id: "freecad".to_string(),
                name: "FreeCAD".to_string(),
                extensions: vec!["fcstd".to_string()],
                platforms,
            }],
        };
        let linux =
            CadLaunchService::for_test_environment(platform_config.clone(), "linux", vec![]);
        assert_eq!(
            linux.resolve_for_path("x.FCStd").expect("linux").2.command,
            "/linux/freecad"
        );
        let mac = CadLaunchService::for_test_environment(platform_config.clone(), "macos", vec![]);
        assert_eq!(
            mac.resolve_for_path("x.FCStd").expect("default").2.command,
            "/default/freecad"
        );
        let windows = CadLaunchService::for_test_environment(platform_config, "windows", vec![]);
        assert_eq!(
            windows
                .resolve_for_path("x.FCStd")
                .expect("default")
                .2
                .command,
            "/default/freecad"
        );

        let mut invalid = CadLaunchConfig {
            version: 1,
            applications: vec![],
        };
        invalid.applications.push(CadApplicationConfig {
            id: "bad".to_string(),
            name: "Bad".to_string(),
            extensions: vec!["fcstd".to_string()],
            platforms: BTreeMap::from([(
                "linux".to_string(),
                CadCommandConfig {
                    command: "bad\0command".to_string(),
                    args: vec![],
                },
            )]),
        });
        let bad_service = CadLaunchService::for_test_environment(invalid, "linux", vec![]);
        assert_eq!(
            bad_service
                .resolve_for_path("x.FCStd")
                .expect_err("invalid config")
                .code(),
            "cad_config_invalid"
        );
    }

    #[test]
    fn set_freecad_executable_preserves_other_applications() {
        let mut config = CadLaunchConfig {
            version: 1,
            applications: vec![
                CadApplicationConfig {
                    id: "freecad".to_string(),
                    name: "FreeCAD".to_string(),
                    extensions: vec!["fcstd".to_string()],
                    platforms: BTreeMap::from([
                        (
                            "linux".to_string(),
                            CadCommandConfig {
                                command: "/old/freecad".to_string(),
                                args: vec!["--gui".to_string(), "{file}".to_string()],
                            },
                        ),
                        (
                            "windows".to_string(),
                            CadCommandConfig {
                                command: "C:/Old/FreeCAD.exe".to_string(),
                                args: vec!["{file}".to_string()],
                            },
                        ),
                    ]),
                },
                CadApplicationConfig {
                    id: "inkscape".to_string(),
                    name: "Inkscape".to_string(),
                    extensions: vec!["svg".to_string()],
                    platforms: BTreeMap::from([(
                        "linux".to_string(),
                        CadCommandConfig {
                            command: "/usr/bin/inkscape".to_string(),
                            args: vec!["{file}".to_string()],
                        },
                    )]),
                },
            ],
        };
        config
            .set_freecad_executable("/opt/freecad/bin/freecad", "linux")
            .expect("update freecad");
        let freecad = config
            .applications
            .iter()
            .find(|application| application.id == "freecad")
            .expect("freecad app");
        assert_eq!(
            freecad.platforms["linux"].command,
            "/opt/freecad/bin/freecad"
        );
        assert_eq!(
            freecad.platforms["linux"].args,
            vec!["--gui".to_string(), "{file}".to_string()]
        );
        assert_eq!(freecad.platforms["windows"].command, "C:/Old/FreeCAD.exe");
        assert!(config
            .applications
            .iter()
            .any(|application| application.id == "inkscape"));

        let mut empty = CadLaunchConfig {
            version: 1,
            applications: vec![CadApplicationConfig {
                id: "other".to_string(),
                name: "Other".to_string(),
                extensions: vec!["step".to_string()],
                platforms: BTreeMap::from([(
                    "linux".to_string(),
                    CadCommandConfig {
                        command: "/usr/bin/other".to_string(),
                        args: vec!["{file}".to_string()],
                    },
                )]),
            }],
        };
        empty
            .set_freecad_executable("/usr/bin/freecad", "linux")
            .expect("add freecad");
        assert_eq!(empty.applications.len(), 2);
        assert!(empty
            .applications
            .iter()
            .any(|application| application.id == "other"));
        assert_eq!(
            empty
                .applications
                .iter()
                .find(|application| application.id == "freecad")
                .expect("freecad")
                .platforms["linux"]
                .args,
            vec!["{file}".to_string()]
        );
    }

    #[test]
    fn freecad_validation_rejects_missing_absolute_file_and_accepts_bare_command() {
        let root = std::env::temp_dir().join(format!(
            "parametron-freecad-validation-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("root");
        let missing = root.join("missing-freecad");
        let existing = root.join("freecad");
        std::fs::write(&existing, b"stub").expect("stub");
        assert_eq!(
            validate_freecad_executable_input(&missing.to_string_lossy())
                .expect_err("missing")
                .code(),
            "freecad_not_found"
        );
        assert!(validate_freecad_executable_input(&existing.to_string_lossy()).is_ok());
        assert!(validate_freecad_executable_input("freecad").is_ok());
        assert_eq!(
            validate_freecad_executable_input(" /usr/bin/freecad")
                .expect_err("leading space")
                .code(),
            "invalid_cad_command"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn remove_freecad_executable_removes_only_current_platform_and_preserves_others() {
        let mut platforms = BTreeMap::new();
        platforms.insert(
            "linux".to_string(),
            CadCommandConfig {
                command: "/usr/bin/freecad".to_string(),
                args: vec!["{file}".to_string()],
            },
        );
        platforms.insert(
            "windows".to_string(),
            CadCommandConfig {
                command: "C:/FreeCAD/FreeCAD.exe".to_string(),
                args: vec!["{file}".to_string()],
            },
        );
        let mut config = CadLaunchConfig {
            version: 1,
            applications: vec![
                CadApplicationConfig {
                    id: "freecad".to_string(),
                    name: "FreeCAD".to_string(),
                    extensions: vec!["fcstd".to_string()],
                    platforms,
                },
                CadApplicationConfig {
                    id: "inkscape".to_string(),
                    name: "Inkscape".to_string(),
                    extensions: vec!["svg".to_string()],
                    platforms: BTreeMap::from([(
                        "linux".to_string(),
                        CadCommandConfig {
                            command: "/usr/bin/inkscape".to_string(),
                            args: vec!["{file}".to_string()],
                        },
                    )]),
                },
            ],
        };
        config
            .remove_freecad_executable("linux")
            .expect("remove linux");
        let freecad = config
            .applications
            .iter()
            .find(|application| application.id == "freecad")
            .expect("freecad remains for windows");
        assert!(!freecad.platforms.contains_key("linux"));
        assert_eq!(
            freecad.platforms["windows"].command,
            "C:/FreeCAD/FreeCAD.exe"
        );
        assert!(config
            .applications
            .iter()
            .any(|application| application.id == "inkscape"));

        let mut single_platform = CadLaunchConfig {
            version: 1,
            applications: vec![
                CadApplicationConfig {
                    id: "freecad".to_string(),
                    name: "FreeCAD".to_string(),
                    extensions: vec!["fcstd".to_string()],
                    platforms: BTreeMap::from([(
                        "linux".to_string(),
                        CadCommandConfig {
                            command: "/usr/bin/freecad".to_string(),
                            args: vec!["{file}".to_string()],
                        },
                    )]),
                },
                CadApplicationConfig {
                    id: "inkscape".to_string(),
                    name: "Inkscape".to_string(),
                    extensions: vec!["svg".to_string()],
                    platforms: BTreeMap::from([(
                        "linux".to_string(),
                        CadCommandConfig {
                            command: "/usr/bin/inkscape".to_string(),
                            args: vec!["{file}".to_string()],
                        },
                    )]),
                },
            ],
        };
        single_platform
            .remove_freecad_executable("linux")
            .expect("remove sole freecad platform");
        assert_eq!(single_platform.applications.len(), 1);
        assert_eq!(single_platform.applications[0].id, "inkscape");
    }

    #[test]
    fn argument_builder_replaces_placeholders_and_appends_file_safely() {
        let args = build_arguments(
            &[
                "--input".to_string(),
                "{file}".to_string(),
                "{file}.bak".to_string(),
            ],
            "/tmp/ws/files/a; b.FCStd",
        )
        .expect("args");
        assert_eq!(
            args,
            vec![
                "--input",
                "/tmp/ws/files/a; b.FCStd",
                "/tmp/ws/files/a; b.FCStd.bak"
            ]
        );
        let appended =
            build_arguments(&["--flag".to_string()], "/tmp/ws/files/a.FCStd").expect("append");
        assert_eq!(appended, vec!["--flag", "/tmp/ws/files/a.FCStd"]);
    }
    #[cfg(unix)]
    #[test]
    fn freecad_launch_uses_configured_freecad_for_any_extension_and_reports_clear_errors() {
        let dir = TestDir::new("freecad-fallback");
        let output = dir.path.join("freecad-launch.txt");
        let script = fake_launcher(&dir.path, &output);
        let workspace_root = workspace_with_file(&dir.path, "parts/bracket.step", b"step-data");
        let config = config_for(
            "fcstd",
            &script,
            vec!["--single-instance".to_string(), "{file}".to_string()],
        );
        let service =
            CadLaunchService::for_test_environment(config, std::env::consts::OS, Vec::new());
        let mapped = service
            .launch_workspace_file(&workspace_root, "parts/bracket.step")
            .expect_err("extension mapping is intentionally fcstd-only");
        assert_eq!(mapped.code(), "cad_application_not_configured");
        let outcome = service
            .launch_workspace_file_in_freecad(&workspace_root, "parts/bracket.step")
            .expect("freecad fallback launch");
        assert_eq!(outcome.application_id, "freecad");
        assert_eq!(outcome.application_name, "FreeCAD");
        assert_eq!(outcome.file_path, "parts/bracket.step");
        assert_eq!(outcome.args[0], "--single-instance");
        assert_eq!(
            outcome.args[1],
            workspace_root
                .join("files/parts/bracket.step")
                .canonicalize()
                .expect("canonical")
                .to_string_lossy()
        );
        assert!(outcome.pid > 0);
        let deadline = Instant::now() + Duration::from_secs(3);
        // The file is there before the launcher has written all of it.
        let captured = loop {
            if let Ok(text) = fs::read_to_string(&output) {
                if text.contains("ENV=") {
                    break text;
                }
            }
            assert!(
                Instant::now() < deadline,
                "fake launcher did not write output"
            );
            std::thread::sleep(Duration::from_millis(20));
        };
        assert!(captured.contains(&format!("ARG={}", outcome.args[1])));

        let missing_binary = CadLaunchService::for_test_environment(
            config_for(
                "fcstd",
                Path::new("/nonexistent/freecad"),
                vec!["{file}".to_string()],
            ),
            std::env::consts::OS,
            Vec::new(),
        );
        assert_eq!(
            missing_binary
                .launch_workspace_file_in_freecad(&workspace_root, "parts/bracket.step")
                .expect_err("missing executable")
                .code(),
            "cad_application_not_found"
        );
        let unconfigured = CadLaunchService::for_test_environment(
            CadLaunchConfig::default(),
            std::env::consts::OS,
            Vec::new(),
        );
        assert_eq!(
            unconfigured
                .launch_workspace_file_in_freecad(&workspace_root, "parts/bracket.step")
                .expect_err("not configured")
                .code(),
            "cad_application_not_configured"
        );
        assert_eq!(
            service
                .launch_workspace_file_in_freecad(&workspace_root, "parts/missing.FCStd")
                .expect_err("missing tracked file")
                .code(),
            "workspace_file_not_checked_out"
        );
    }
}
