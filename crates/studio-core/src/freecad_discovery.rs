//! Deterministic FreeCAD executable discovery for first-run setup.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

/// Inputs used for FreeCAD discovery. Explicit fields keep tests hermetic.
#[derive(Debug, Clone, Default)]
pub struct FreecadSearch<'a> {
    pub platform: &'a str,
    pub path_env: Option<&'a str>,
    pub home: Option<&'a Path>,
    pub program_files: Option<&'a Path>,
    pub local_app_data: Option<&'a Path>,
    pub system_dirs: &'a [PathBuf],
}

/// Search PATH, then usual installation locations for the current platform.
#[must_use]
pub fn search_freecad_executable(
    search: &FreecadSearch<'_>,
    exists: &dyn Fn(&Path) -> bool,
) -> Option<PathBuf> {
    let windows = search.platform.eq_ignore_ascii_case("windows");
    let path_names: &[&str] = if windows {
        &["FreeCAD.exe", "freecad.exe"]
    } else {
        &["freecad", "FreeCAD"]
    };
    if let Some(path_env) = search.path_env {
        let directories: Vec<PathBuf> = if windows {
            path_env
                .split(';')
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .collect()
        } else {
            std::env::split_paths(&OsString::from(path_env)).collect()
        };
        for directory in directories {
            for name in path_names {
                let candidate = directory.join(name);
                if exists(&candidate) {
                    return Some(candidate);
                }
            }
        }
    }
    if windows {
        let mut roots: Vec<PathBuf> = Vec::new();
        if let Some(program_files) = search.program_files {
            roots.push(program_files.to_path_buf());
        }
        if let Some(local_app_data) = search.local_app_data {
            roots.push(local_app_data.join("Programs"));
        }
        for root in roots {
            for version in ["1.1", "1.0", "0.21", "0.20", ""] {
                let folder = if version.is_empty() {
                    "FreeCAD".to_string()
                } else {
                    format!("FreeCAD {version}")
                };
                for candidate in [
                    root.join(&folder).join("bin").join("FreeCAD.exe"),
                    root.join(&folder).join("FreeCAD.exe"),
                ] {
                    if exists(&candidate) {
                        return Some(candidate);
                    }
                }
            }
        }
        return None;
    }
    for directory in search.system_dirs {
        for name in path_names {
            let candidate = directory.join(name);
            if exists(&candidate) {
                return Some(candidate);
            }
        }
    }
    if search.platform.eq_ignore_ascii_case("macos") {
        let candidate = Path::new("/Applications/FreeCAD.app/Contents/MacOS/FreeCAD");
        if exists(candidate) {
            return Some(candidate.to_path_buf());
        }
        return None;
    }
    if let Some(home) = search.home {
        for relative in [
            ".local/share/flatpak/exports/bin/org.freecad.FreeCAD",
            "snap/freecad/current/usr/bin/freecad",
        ] {
            let candidate = home.join(relative);
            if exists(&candidate) {
                return Some(candidate);
            }
        }
    }
    [
        PathBuf::from("/snap/bin/freecad"),
        PathBuf::from("/var/lib/flatpak/exports/bin/org.freecad.FreeCAD"),
        PathBuf::from("/usr/bin/freecad"),
        PathBuf::from("/usr/local/bin/freecad"),
        PathBuf::from("/usr/bin/FreeCAD"),
        PathBuf::from("/usr/local/bin/FreeCAD"),
    ]
    .into_iter()
    .find(|candidate| exists(candidate))
}

/// Discover FreeCAD from the current process environment.
#[must_use]
pub fn discover_freecad_executable() -> Option<PathBuf> {
    let platform = std::env::consts::OS;
    let path_env = std::env::var("PATH").ok();
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    let program_files = std::env::var_os("ProgramFiles").map(PathBuf::from);
    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let system_dirs = vec![
        PathBuf::from("/usr/bin"),
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/snap/bin"),
    ];
    let search = FreecadSearch {
        platform,
        path_env: path_env.as_deref(),
        home: home.as_deref(),
        program_files: program_files.as_deref(),
        local_app_data: local_app_data.as_deref(),
        system_dirs: &system_dirs,
    };
    search_freecad_executable(&search, &|path| path.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn temp_root(label: &str) -> PathBuf {
        let root = std::env::temp_dir().join(format!(
            "parametron-studio-freecad-discovery-{label}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).expect("root");
        root
    }

    #[test]
    fn finds_freecad_from_path_on_linux() {
        let root = temp_root("path-linux");
        let bin = root.join("bin");
        fs::create_dir_all(&bin).expect("bin");
        let executable = bin.join("freecad");
        fs::write(&executable, b"stub").expect("exe");
        let path_env = bin.to_string_lossy().to_string();
        let search = FreecadSearch {
            platform: "linux",
            path_env: Some(path_env.as_str()),
            ..FreecadSearch::default()
        };
        assert_eq!(
            search_freecad_executable(&search, &|path| path.is_file()),
            Some(executable)
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn finds_freecad_in_windows_program_files_location() {
        let root = temp_root("windows-program-files");
        let program_files = root.join("ProgramFiles");
        let bin = program_files.join("FreeCAD 1.0").join("bin");
        fs::create_dir_all(&bin).expect("bin");
        let executable = bin.join("FreeCAD.exe");
        fs::write(&executable, b"stub").expect("exe");
        let search = FreecadSearch {
            platform: "windows",
            program_files: Some(&program_files),
            ..FreecadSearch::default()
        };
        assert_eq!(
            search_freecad_executable(&search, &|path| path.is_file()),
            Some(executable)
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn returns_none_when_freecad_is_not_found() {
        let root = temp_root("not-found");
        let empty_bin = root.join("empty-bin");
        let empty_system = root.join("empty-system");
        fs::create_dir_all(&empty_bin).expect("bin");
        fs::create_dir_all(&empty_system).expect("system");
        let path_env = empty_bin.to_string_lossy().to_string();
        let search = FreecadSearch {
            platform: "windows",
            path_env: Some(path_env.as_str()),
            home: Some(&root),
            program_files: Some(&root),
            local_app_data: Some(&root),
            system_dirs: &[empty_system],
        };
        assert_eq!(
            search_freecad_executable(&search, &|path| path.is_file()),
            None
        );
        let _ = fs::remove_dir_all(root);
    }
}
