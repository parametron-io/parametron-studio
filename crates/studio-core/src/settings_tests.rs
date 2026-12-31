use super::*;
use crate::settings_file::{LEGACY_CAD_FILE, LEGACY_SETTINGS_FILE};

const LEGACY_JSON: &str = r#"{"version":1,"serverUrl":"https://pdm.example.test","allowInsecureHttp":false,"workspaceFolder":"~/Parametron","setupCompleted":true}"#;

struct Home {
    root: PathBuf,
}

impl Home {
    fn new(label: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-settings-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(settings_path_in_home(&root).parent().expect("parent")).expect("home");
        Self { root }
    }

    fn path(&self) -> PathBuf {
        settings_path_in_home(&self.root)
    }

    fn beside(&self, name: &str) -> PathBuf {
        self.path().with_file_name(name)
    }

    fn write(&self, text: &str) {
        fs::write(self.path(), text).expect("write settings");
    }

    fn text(&self) -> String {
        fs::read_to_string(self.path()).expect("settings text")
    }

    fn load(&self) -> SettingsLoad {
        StudioSettings::load(&self.path()).expect("load")
    }

    fn update(&self, update: SettingsUpdate) -> Result<StudioSettings, SettingsError> {
        StudioSettings::update(&self.path(), &self.root, &update)
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn server(url: &str) -> SettingsUpdate {
    SettingsUpdate {
        server_url: Some(url.to_string()),
        ..SettingsUpdate::default()
    }
}

#[test]
fn first_start_has_nothing_chosen_and_writes_nothing() {
    let home = Home::new("first");
    let loaded = home.load();
    assert_eq!(loaded.settings, StudioSettings::default());
    assert!(!loaded.damaged && !loaded.managed && loaded.warning.is_none());
    assert!(!home.path().exists());
}

#[test]
fn partial_saves_change_only_the_given_values() {
    let home = Home::new("partial");
    let saved = home
        .update(server("https://pdm.example.test/"))
        .expect("server");
    assert_eq!(
        saved.server_url.as_deref(),
        Some("https://pdm.example.test")
    );
    assert_eq!(saved.workspace_folder, None);
    home.update(SettingsUpdate {
        theme: Some(ThemePreference::Light),
        ..SettingsUpdate::default()
    })
    .expect("theme");
    home.update(SettingsUpdate {
        workspace_folder: Some("~/Work".to_string()),
        ..SettingsUpdate::default()
    })
    .expect("folder");
    assert!(home.root.join("Work").is_dir());
    assert_eq!(
        home.load().settings,
        StudioSettings {
            server_url: Some("https://pdm.example.test".to_string()),
            allow_insecure_http: false,
            workspace_folder: Some("~/Work".to_string()),
            theme: Some(ThemePreference::Light),
        }
    );
    assert_eq!(
        home.text(),
        "version = 1\ntheme = \"light\"\n\n[server]\nurl = \"https://pdm.example.test\"\nallow_insecure_http = false\n\n[workspace]\nfolder = \"~/Work\"\n"
    );
}

#[test]
fn comments_order_and_unknown_keys_survive_a_save() {
    let home = Home::new("comments");
    home.write(
        "# my settings\n[workspace]\nfolder = '~/Work'  # big disk\n\n[server]\nurl = \"https://old.example.test\" # office\nnickname = \"main\"\n\n[future]\nkey = [1, 2]\n",
    );
    home.update(server("https://new.example.test"))
        .expect("save");
    assert_eq!(
        home.text(),
        "# my settings\n[workspace]\nfolder = \"~/Work\"  # big disk\n\n[server]\nurl = \"https://new.example.test\" # office\nnickname = \"main\"\nallow_insecure_http = false\n\n[future]\nkey = [1, 2]\n"
    );
}

#[test]
fn a_refused_value_changes_nothing() {
    let home = Home::new("refused");
    home.update(server("https://pdm.example.test"))
        .expect("save");
    let before = home.text();
    let insecure = home
        .update(server("http://pdm.example.test"))
        .expect_err("insecure");
    assert_eq!(insecure.code(), "insecure_http_rejected");
    let missing = home.root.join("no-freecad").to_string_lossy().to_string();
    let freecad = home
        .update(SettingsUpdate {
            freecad_path: Some(missing),
            ..server("https://other.example.test")
        })
        .expect_err("freecad");
    assert_eq!(freecad.code(), "freecad_not_found");
    let relative = home
        .update(SettingsUpdate {
            workspace_folder: Some("relative".to_string()),
            ..SettingsUpdate::default()
        })
        .expect_err("folder");
    assert_eq!(relative.code(), "workspace_folder_invalid");
    assert_eq!(home.text(), before);
}

#[test]
fn settings_of_0_1_0_move_over_once_without_losing_a_cad_application() {
    let home = Home::new("move");
    fs::write(home.beside(LEGACY_SETTINGS_FILE), LEGACY_JSON).expect("legacy");
    let cad = r#"{"version":1,"applications":[
        {"id":"freecad","name":"FreeCAD","extensions":["fcstd"],"platforms":{
            "linux":{"command":"/usr/bin/freecad","args":["{file}"]},
            "windows":{"command":"C:\\FreeCAD\\freecad.exe","args":["--single","{file}"]}}},
        {"id":"inkscape","name":"Inkscape","extensions":["svg"],"platforms":{
            "default":{"command":"inkscape","args":[]}}}]}"#;
    fs::write(home.beside(LEGACY_CAD_FILE), cad).expect("legacy cad");
    let expected = CadLaunchConfig::parse_legacy_json(cad.as_bytes()).expect("legacy config");

    let loaded = home.load();
    assert_eq!(
        loaded.settings.server_url.as_deref(),
        Some("https://pdm.example.test")
    );
    assert_eq!(
        loaded.settings.workspace_folder.as_deref(),
        Some("~/Parametron")
    );
    assert!(loaded.warning.is_none());
    assert_eq!(CadLaunchConfig::load(home.path()).expect("cad"), expected);
    for name in [LEGACY_SETTINGS_FILE, LEGACY_CAD_FILE] {
        assert!(!home.beside(name).exists());
        assert!(home.beside(&format!("{name}.bak")).exists());
    }

    // A 0.1.0 file that appears later is ignored.
    home.update(server("https://new.example.test"))
        .expect("save");
    fs::write(home.beside(LEGACY_SETTINGS_FILE), LEGACY_JSON).expect("legacy again");
    assert_eq!(
        home.load().settings.server_url.as_deref(),
        Some("https://new.example.test")
    );
}

#[test]
fn unfinished_0_1_0_setup_counts_as_nothing_chosen() {
    let home = Home::new("unfinished");
    fs::write(
        home.beside(LEGACY_SETTINGS_FILE),
        LEGACY_JSON.replace("true}", "false}"),
    )
    .expect("legacy");
    assert_eq!(home.load().settings, StudioSettings::default());
}

#[test]
fn damaged_cad_list_stays_and_warns_while_the_rest_moves() {
    let home = Home::new("cad-damaged");
    fs::write(home.beside(LEGACY_SETTINGS_FILE), LEGACY_JSON).expect("legacy");
    fs::write(home.beside(LEGACY_CAD_FILE), "not json").expect("legacy cad");
    let loaded = home.load();
    assert!(loaded.settings.server_url.is_some());
    assert!(!loaded.damaged);
    assert!(loaded
        .warning
        .expect("warning")
        .contains("CAD applications"));
    assert!(home.beside(LEGACY_CAD_FILE).exists());
    assert!(home.load().warning.is_none());
}

#[cfg(unix)]
#[test]
fn a_failed_move_keeps_and_uses_the_old_files() {
    let home = Home::new("failed-move");
    fs::write(home.beside(LEGACY_SETTINGS_FILE), LEGACY_JSON).expect("legacy");
    // A dangling link cannot be written, whoever runs the test.
    std::os::unix::fs::symlink(home.root.join("missing/target"), home.path()).expect("link");
    let loaded = home.load();
    assert_eq!(
        loaded.settings.server_url.as_deref(),
        Some("https://pdm.example.test")
    );
    assert!(home.beside(LEGACY_SETTINGS_FILE).exists());
    assert_eq!(
        home.update(server("https://new.example.test"))
            .expect_err("save")
            .code(),
        "settings_io_failed"
    );
    // The next start finishes the move once the cause is gone.
    fs::remove_file(home.path()).expect("unlink");
    assert!(home.load().settings.server_url.is_some());
    assert!(home.path().exists());
    assert!(!home.beside(LEGACY_SETTINGS_FILE).exists());
}

#[test]
fn damaged_files_are_copied_and_studio_starts_with_nothing_chosen() {
    for text in [
        "not = = toml",
        "version = 2\n",
        "server = 3\n",
        "theme = \"pink\"\n",
        "[server]\nurl = 5\n",
    ] {
        let home = Home::new("damaged");
        home.write(text);
        let loaded = home.load();
        assert!(loaded.damaged, "{text}");
        assert_eq!(loaded.settings, StudioSettings::default());
        assert!(loaded.warning.expect("warning").contains("damaged"));
        let backup = PathBuf::from(loaded.backup_path.expect("backup"));
        assert_eq!(fs::read_to_string(&backup).expect("backup"), text);
        assert_eq!(home.text(), text, "loading must not replace the file");
        home.update(server("https://pdm.example.test"))
            .expect("save");
        assert!(!home.load().damaged);
        assert_eq!(fs::read_to_string(&backup).expect("backup"), text);
    }
}

#[test]
fn a_damaged_0_1_0_file_is_reported_until_new_settings_are_saved() {
    let home = Home::new("legacy-damaged");
    fs::write(home.beside(LEGACY_SETTINGS_FILE), "{damaged").expect("legacy");
    assert!(home.load().damaged);
    assert!(home.load().damaged);
    assert!(!home.path().exists());
    home.update(server("https://pdm.example.test"))
        .expect("save");
    assert!(!home.load().damaged);
}

#[test]
fn a_read_only_file_is_used_but_never_changed() {
    let home = Home::new("managed");
    let text = "[server]\nurl = \"https://pdm.example.test\"\n";
    home.write(text);
    let writable = fs::metadata(home.path()).expect("meta").permissions();
    let mut read_only = writable.clone();
    read_only.set_readonly(true);
    fs::set_permissions(home.path(), read_only).expect("read-only");
    let loaded = home.load();
    assert!(loaded.managed);
    assert_eq!(loaded.path, home.path());
    assert_eq!(
        loaded.settings.server_url.as_deref(),
        Some("https://pdm.example.test")
    );
    let error = home
        .update(server("https://new.example.test"))
        .expect_err("managed");
    assert_eq!(error.code(), "settings_managed");
    let cad = CadLaunchConfig::default()
        .save(home.path())
        .expect_err("managed cad");
    assert_eq!(cad.code(), "settings_managed");
    assert_eq!(home.text(), text);
    let _ = fs::set_permissions(home.path(), writable);
}

#[cfg(unix)]
#[test]
fn a_link_is_kept_and_its_target_is_written() {
    let home = Home::new("link");
    let target = home.root.join("dotfiles.toml");
    fs::write(&target, "# dotfiles\n").expect("target");
    std::os::unix::fs::symlink(&target, home.path()).expect("link");
    home.update(server("https://pdm.example.test"))
        .expect("save");
    assert!(fs::symlink_metadata(home.path())
        .expect("meta")
        .is_symlink());
    let text = fs::read_to_string(&target).expect("target text");
    assert!(text.contains("# dotfiles") && text.contains("pdm.example.test"));
}

#[test]
fn saves_at_the_same_time_do_not_lose_each_other() {
    let home = Home::new("parallel");
    home.update(server("https://pdm.example.test"))
        .expect("seed");
    std::thread::scope(|scope| {
        scope.spawn(|| {
            for _ in 0..10 {
                home.update(SettingsUpdate {
                    theme: Some(ThemePreference::Dark),
                    ..SettingsUpdate::default()
                })
                .expect("theme");
            }
        });
        scope.spawn(|| {
            for turn in 0..10 {
                home.update(server(&format!("https://pdm{turn}.example.test")))
                    .expect("server");
            }
        });
    });
    let settings = home.load().settings;
    assert_eq!(settings.theme, Some(ThemePreference::Dark));
    assert_eq!(
        settings.server_url.as_deref(),
        Some("https://pdm9.example.test")
    );
}

#[test]
fn freecad_is_written_shortly_and_removed_without_touching_other_entries() {
    let home = Home::new("freecad");
    home.write("[cad.freecad]\nnote = \"mine\"\n\n[cad.notes]\nextensions = [\"txt\"]\n");
    let stub = home.root.join("freecad");
    fs::write(&stub, "stub").expect("stub");
    let freecad = |path: String| SettingsUpdate {
        freecad_path: Some(path),
        ..SettingsUpdate::default()
    };
    home.update(freecad(stub.to_string_lossy().to_string()))
        .expect("set");
    let text = home.text();
    assert!(text.contains("path = "));
    assert!(!text.contains("name = ") && !text.contains("args = "));
    let config = CadLaunchConfig::load(home.path()).expect("config");
    assert_eq!(config.applications.len(), 1);
    assert_eq!(config.applications[0].name, "FreeCAD");
    assert_eq!(config.applications[0].extensions, ["fcstd"]);
    home.update(freecad(String::new())).expect("remove");
    assert!(CadLaunchConfig::load(home.path())
        .expect("config")
        .applications
        .is_empty());
    assert!(home.text().contains("note = \"mine\""));
    assert!(home.text().contains("[cad.notes]"));
}

#[test]
fn local_storage_values_are_taken_over_only_when_nothing_is_saved() {
    let home = Home::new("local-storage");
    let legacy = |url: &str| LegacySettings {
        server_url: Some(url.to_string()),
        allow_insecure_http: true,
        workspace_folder: Some("~/Parametron".to_string()),
    };
    let first = StudioSettings::migrate_legacy(
        &home.path(),
        &home.root,
        &legacy("http://pdm.example.test"),
    )
    .expect("first");
    assert!(first.migrated && first.settings.allow_insecure_http);
    let second = StudioSettings::migrate_legacy(
        &home.path(),
        &home.root,
        &legacy("http://other.example.test"),
    )
    .expect("second");
    assert!(!second.migrated);
    assert_eq!(second.settings, first.settings);
}

#[cfg(unix)]
#[test]
fn unwritable_workspace_folder_is_rejected() {
    use std::os::unix::fs::PermissionsExt;
    let home = Home::new("unwritable");
    let folder = home.root.join("readonly");
    fs::create_dir_all(&folder).expect("folder");
    fs::set_permissions(&folder, fs::Permissions::from_mode(0o555)).expect("chmod");
    let error = home
        .update(SettingsUpdate {
            workspace_folder: Some(folder.to_string_lossy().to_string()),
            ..SettingsUpdate::default()
        })
        .expect_err("unwritable");
    assert_eq!(error.code(), "workspace_folder_unwritable");
    let _ = fs::set_permissions(&folder, fs::Permissions::from_mode(0o755));
}

#[test]
fn a_work_folder_that_cannot_be_created_is_a_problem_of_the_folder() {
    let home = Home::new("not-created");
    fs::create_dir_all(&home.root).expect("home");
    fs::write(home.root.join("file"), b"x").expect("file");
    for (folder, code) in [
        ("~/file", "workspace_folder_not_directory"),
        ("~/file/below", "workspace_folder_unwritable"),
    ] {
        let error = home
            .update(SettingsUpdate {
                workspace_folder: Some(folder.to_string()),
                ..SettingsUpdate::default()
            })
            .expect_err("folder");
        assert_eq!(error.code(), code);
    }
    assert!(!home.path().exists());
}

#[test]
fn work_folder_and_freecad_are_saved_together_or_not_at_all() {
    let home = Home::new("together");
    fs::create_dir_all(&home.root).expect("home");
    fs::write(home.root.join("file"), b"x").expect("file");
    let freecad = home.root.join("freecad");
    fs::write(&freecad, b"stub").expect("freecad");
    let save = |folder: &str, freecad: &Path| {
        home.update(SettingsUpdate {
            workspace_folder: Some(folder.to_string()),
            freecad_path: Some(freecad.to_string_lossy().to_string()),
            ..SettingsUpdate::default()
        })
    };
    let error = save("~/Work", &home.root.join("missing")).expect_err("missing FreeCAD");
    assert_eq!(error.code(), "freecad_not_found");
    save("~/file", &freecad).expect_err("not a folder");
    assert!(!home.path().exists());
    save("~/Work", &freecad).expect("both");
    let text = home.text();
    assert!(text.contains("folder = \"~/Work\"") && text.contains("[cad.freecad]"));
}
