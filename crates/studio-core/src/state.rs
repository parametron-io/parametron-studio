//! What Studio remembers by itself, in `~/.parametron/studio/state.json`.
//!
//! The user's own choices live in `settings.toml`. Deleting this file never
//! breaks a setting: a missing or damaged file means that nothing is
//! remembered. It never contains passwords, tokens, or setup codes.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::settings::{SettingsError, SETTINGS_DIR, SETTINGS_SUBDIR};
use crate::settings_file::write_atomic;

pub const STATE_VERSION: u32 = 1;
pub const STATE_FILE: &str = "state.json";

/// Stable state file error classification.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum StateError {
    #[error("state file could not be read: {0}")]
    Read(ErrorKind),
    #[error("state file could not be written: {0}")]
    Write(SettingsError),
    #[error("state could not be encoded")]
    Encode,
    #[error("home directory is unavailable for Studio state")]
    HomeUnavailable,
}

impl StateError {
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::Read(_) => "state_read_failed",
            Self::Write(_) | Self::Encode => "state_write_failed",
            Self::HomeUnavailable => "state_home_unavailable",
        }
    }
}

/// A repository checked out on this computer. `connection_key` names the
/// server and user it belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingOnEntry {
    pub connection_key: String,
    pub project_slug: String,
    pub repo_slug: String,
    pub repo_id: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_name: Option<String>,
    pub branch: String,
    pub workspace_path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock_group_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lock_expires_at: Option<String>,
    pub checked_out_at: String,
}

/// The newest selection in the repository browser. It is only valid for the
/// server and user in `connection_key`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSelection {
    pub connection_key: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repo_slug: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    pub mode: String,
    pub tree_path: String,
    pub selected_file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub commit_sha: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StudioState {
    pub working_on: Vec<WorkingOnEntry>,
    pub browser_selection: Option<BrowserSelection>,
    /// Addresses of the servers whose settings page was opened here.
    pub settings_seen: Vec<String>,
}

/// File layout of `state.json`.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StateFile {
    version: u32,
    #[serde(default)]
    working_on: Vec<WorkingOnEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    browser_selection: Option<BrowserSelection>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    settings_seen: Vec<String>,
}

impl StudioState {
    /// Read the file. `None` means that it is missing or damaged.
    pub fn load(path: &Path) -> Result<Option<Self>, StateError> {
        let data = match fs::read(path) {
            Ok(data) => data,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(StateError::Read(error.kind())),
        };
        Ok(serde_json::from_slice::<StateFile>(&data)
            .ok()
            .filter(|file| file.version == STATE_VERSION)
            .map(|file| Self {
                working_on: file.working_on,
                browser_selection: file.browser_selection,
                settings_seen: file.settings_seen,
            }))
    }

    /// Replace the file in one atomic step.
    pub fn save(self, path: &Path) -> Result<(), StateError> {
        let mut data = serde_json::to_vec_pretty(&StateFile {
            version: STATE_VERSION,
            working_on: self.working_on,
            browser_selection: self.browser_selection,
            settings_seen: self.settings_seen,
        })
        .map_err(|_| StateError::Encode)?;
        data.push(b'\n');
        write_atomic(path, &data).map_err(StateError::Write)
    }
}

/// State path under a home directory.
#[must_use]
pub fn state_path_in_home(home: impl AsRef<Path>) -> PathBuf {
    home.as_ref()
        .join(SETTINGS_DIR)
        .join(SETTINGS_SUBDIR)
        .join(STATE_FILE)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Home(PathBuf);

    impl Home {
        fn new(label: &str) -> Self {
            let root = std::env::temp_dir().join(format!(
                "parametron-studio-state-{label}-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).expect("home");
            Self(root)
        }

        fn path(&self) -> PathBuf {
            state_path_in_home(&self.0)
        }

        fn write(&self, text: &str) {
            fs::create_dir_all(self.path().parent().expect("parent")).expect("dir");
            fs::write(self.path(), text).expect("write state");
        }
    }

    impl Drop for Home {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn entry(user: &str) -> WorkingOnEntry {
        WorkingOnEntry {
            connection_key: format!("https://pdm.example.test|{user}"),
            project_slug: "alpha".into(),
            repo_slug: "part".into(),
            repo_id: 7,
            project_name: Some("Alpha".into()),
            repo_name: None,
            branch: "main".into(),
            workspace_path: format!("/work/{user}/alpha/part"),
            lock_group_id: None,
            lock_expires_at: None,
            checked_out_at: "2026-12-30T10:00:00Z".into(),
        }
    }

    fn state() -> StudioState {
        StudioState {
            working_on: vec![entry("alice"), entry("bob")],
            browser_selection: Some(BrowserSelection {
                connection_key: "https://pdm.example.test|alice".into(),
                project_slug: Some("alpha".into()),
                repo_slug: Some("part".into()),
                branch: Some("main".into()),
                mode: "files".into(),
                tree_path: "parts".into(),
                selected_file: "parts/a.FCStd".into(),
                commit_sha: None,
            }),
            settings_seen: vec!["https://pdm.example.test".into()],
        }
    }

    #[test]
    fn missing_file_is_empty_and_loading_writes_nothing() {
        let home = Home::new("missing");
        assert_eq!(StudioState::load(&home.path()), Ok(None));
        assert!(!home.path().exists());
    }

    #[test]
    fn saved_state_has_a_version_and_keeps_two_users_of_one_server_apart() {
        let home = Home::new("round-trip");
        state().save(&home.path()).expect("save");
        assert_eq!(StudioState::load(&home.path()), Ok(Some(state())));

        let text = fs::read_to_string(home.path()).expect("text");
        let json: serde_json::Value = serde_json::from_str(&text).expect("json");
        assert_eq!(json["version"], 1);
        assert_eq!(
            json["workingOn"][1]["connectionKey"],
            "https://pdm.example.test|bob"
        );
        assert_eq!(
            json["browserSelection"]["connectionKey"],
            "https://pdm.example.test|alice"
        );
        assert_eq!(json["settingsSeen"][0], "https://pdm.example.test");
    }

    #[test]
    fn file_of_an_older_studio_has_seen_no_settings() {
        let home = Home::new("older");
        home.write(r#"{"version":1,"workingOn":[]}"#);
        assert_eq!(
            StudioState::load(&home.path()),
            Ok(Some(StudioState::default()))
        );
    }

    #[test]
    fn deleted_file_is_empty_and_can_be_written_again() {
        let home = Home::new("deleted");
        state().save(&home.path()).expect("save");
        fs::remove_file(home.path()).expect("delete");
        assert_eq!(StudioState::load(&home.path()), Ok(None));
        state().save(&home.path()).expect("save again");
        assert_eq!(StudioState::load(&home.path()), Ok(Some(state())));
    }

    #[test]
    fn damaged_or_unknown_file_is_empty_and_can_be_replaced() {
        let home = Home::new("damaged");
        for text in [
            "",
            "{not json",
            r#"{"version":1,"workingOn":[{"repoId":"seven"}]}"#,
            r#"{"version":2,"workingOn":[]}"#,
        ] {
            home.write(text);
            assert_eq!(StudioState::load(&home.path()), Ok(None), "{text}");
        }
        state().save(&home.path()).expect("replace");
        assert_eq!(StudioState::load(&home.path()), Ok(Some(state())));
    }

    #[test]
    fn failed_write_is_reported_and_leaves_no_file() {
        let home = Home::new("failed-write");
        // A file where the directory should be makes every write fail.
        fs::write(home.0.join(SETTINGS_DIR), "in the way").expect("blocker");
        let error = state().save(&home.path()).expect_err("write must fail");
        assert_eq!(error.code(), "state_write_failed");
        assert!(!home.path().exists());
    }
}
