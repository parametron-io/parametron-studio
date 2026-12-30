//! `settings.toml` document access shared by settings and CAD applications.
//!
//! The file belongs to the user: comments, order, and unknown keys survive
//! every save. Writes are serialized, atomic (fsync+rename), and refused when
//! the file is read-only, for example when another tool generates it. Settings
//! from Studio 0.1.0 (`settings.json`, `cad-apps.json`) are moved over once.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, PoisonError};

use toml_edit::{DocumentMut, Item, Table, TableLike, Value};

use crate::cad_launch::CadLaunchConfig;
use crate::settings::{LegacySettingsFile, SettingsError, StudioSettings};

pub(crate) const LEGACY_SETTINGS_FILE: &str = "settings.json";
pub(crate) const LEGACY_CAD_FILE: &str = "cad-apps.json";
static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);
static WRITE_LOCK: Mutex<()> = Mutex::new(());

/// A readable settings document plus what happened while reading it.
pub(crate) struct LoadedDocument {
    pub(crate) document: DocumentMut,
    pub(crate) settings: StudioSettings,
    /// Damaged source file; the caller starts with nothing chosen.
    pub(crate) damaged: Option<PathBuf>,
    /// The previous CAD file could not be read and stays where it is.
    pub(crate) cad_skipped: bool,
    /// Files to rename once the document is safely stored.
    moved_from: Vec<PathBuf>,
}

pub(crate) fn io_error(operation: &'static str, error: std::io::Error) -> SettingsError {
    SettingsError::Io {
        operation,
        kind: error.kind(),
    }
}

fn new_document() -> DocumentMut {
    let mut document = DocumentMut::new();
    document.insert(
        "version",
        Item::Value(Value::from(i64::from(crate::settings::SETTINGS_VERSION))),
    );
    document
}

/// Whether the file exists but must not be replaced by Studio.
#[must_use]
pub(crate) fn is_read_only(path: &Path) -> bool {
    match fs::metadata(path) {
        Ok(metadata) if metadata.permissions().readonly() => true,
        Ok(_) => OpenOptions::new()
            .write(true)
            .open(path)
            .is_err_and(|error| {
                matches!(
                    error.kind(),
                    ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem
                )
            }),
        Err(_) => false,
    }
}

fn read_optional(path: &Path) -> Result<Option<Vec<u8>>, SettingsError> {
    match fs::read(path) {
        Ok(data) => Ok(Some(data)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(io_error("read settings", error)),
    }
}

fn parse(data: &[u8]) -> Option<(DocumentMut, StudioSettings)> {
    let document = std::str::from_utf8(data)
        .ok()?
        .parse::<DocumentMut>()
        .ok()?;
    let settings = StudioSettings::from_document(&document)?;
    Some((document, settings))
}

/// Read `settings.toml`, or build it in memory from the 0.1.0 files.
fn read(path: &Path) -> Result<LoadedDocument, SettingsError> {
    if let Some(data) = read_optional(path)? {
        let parsed = parse(&data);
        let damaged = parsed.is_none().then(|| path.to_path_buf());
        let (document, settings) =
            parsed.unwrap_or_else(|| (new_document(), StudioSettings::default()));
        return Ok(LoadedDocument {
            document,
            settings,
            damaged,
            cad_skipped: false,
            moved_from: Vec::new(),
        });
    }
    let mut loaded = LoadedDocument {
        document: new_document(),
        settings: StudioSettings::default(),
        damaged: None,
        cad_skipped: false,
        moved_from: Vec::new(),
    };
    let legacy_settings = path.with_file_name(LEGACY_SETTINGS_FILE);
    if let Some(data) = read_optional(&legacy_settings)? {
        match LegacySettingsFile::parse(&data) {
            Some(legacy) => {
                loaded.settings = legacy.into_settings();
                loaded.settings.write_to(&mut loaded.document)?;
            }
            None => loaded.damaged = Some(legacy_settings.clone()),
        }
        loaded.moved_from.push(legacy_settings);
    }
    let legacy_cad = path.with_file_name(LEGACY_CAD_FILE);
    if let Some(data) = read_optional(&legacy_cad)? {
        match CadLaunchConfig::parse_legacy_json(&data) {
            Ok(config) => {
                config.write_to(&mut loaded.document)?;
                loaded.moved_from.push(legacy_cad);
            }
            Err(_) => loaded.cad_skipped = true,
        }
    }
    Ok(loaded)
}

/// Load the document and finish the one-time move of the 0.1.0 files. A move
/// that fails keeps the old files, which are read again at the next start.
pub(crate) fn load(path: &Path) -> Result<LoadedDocument, SettingsError> {
    let _guard = WRITE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    let mut loaded = read(path)?;
    // A damaged 0.1.0 file stays in place until the user saves new settings.
    if loaded.damaged.is_none() && !loaded.moved_from.is_empty() {
        let moved_from = std::mem::take(&mut loaded.moved_from);
        if store(path, &loaded.document).is_ok() {
            retire(&moved_from);
        }
    }
    Ok(loaded)
}

/// Change the document in one atomic step. Nothing is written when `change`
/// fails. A damaged file is copied aside before it is replaced.
pub(crate) fn update<T>(
    path: &Path,
    change: impl FnOnce(&mut DocumentMut) -> Result<T, SettingsError>,
) -> Result<T, SettingsError> {
    let _guard = WRITE_LOCK.lock().unwrap_or_else(PoisonError::into_inner);
    if is_read_only(path) {
        return Err(SettingsError::Managed);
    }
    let mut loaded = read(path)?;
    let value = change(&mut loaded.document)?;
    if let Some(damaged) = &loaded.damaged {
        keep_copy(damaged);
    }
    store(path, &loaded.document)?;
    retire(&loaded.moved_from);
    Ok(value)
}

/// Copy a damaged file next to itself and return the copy.
pub(crate) fn keep_copy(path: &Path) -> Option<PathBuf> {
    let backup = crate::settings::corrupt_backup_path(path);
    fs::copy(path, &backup).is_ok().then_some(backup)
}

fn retire(files: &[PathBuf]) {
    for file in files {
        let mut backup = file.as_os_str().to_os_string();
        backup.push(".bak");
        // The new file wins from now on, so a failed rename is harmless.
        let _ = fs::rename(file, PathBuf::from(backup));
    }
}

/// Write, then read back and compare before anything else relies on the file.
fn store(path: &Path, document: &DocumentMut) -> Result<(), SettingsError> {
    let text = document.to_string();
    if parse(text.as_bytes()).is_none() {
        return Err(SettingsError::Invalid("settings could not be encoded"));
    }
    write_atomic(path, text.as_bytes())?;
    match fs::read(path) {
        Ok(stored) if stored == text.as_bytes() => Ok(()),
        Ok(_) => Err(SettingsError::Invalid("settings were not stored correctly")),
        Err(error) => Err(io_error("verify settings", error)),
    }
}

/// Atomic fsync+rename write. A symbolic link is kept: its target is written.
pub(crate) fn write_atomic(path: &Path, data: &[u8]) -> Result<(), SettingsError> {
    let is_link = fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_symlink());
    let target = if is_link {
        fs::canonicalize(path).map_err(|error| io_error("resolve settings link", error))?
    } else {
        path.to_path_buf()
    };
    let parent = target
        .parent()
        .ok_or(SettingsError::Invalid("settings path has no parent"))?;
    fs::create_dir_all(parent).map_err(|error| io_error("create settings dir", error))?;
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
    file.write_all(data)
        .and_then(|()| file.sync_all())
        .map_err(|error| io_error("write settings", error))?;
    if let Ok(metadata) = fs::metadata(&target) {
        let _ = file.set_permissions(metadata.permissions());
    }
    drop(file);
    fs::rename(&temp, &target).map_err(|error| io_error("rename settings", error))?;
    guard.armed = false;
    #[cfg(unix)]
    if let Ok(directory) = File::open(parent) {
        let _ = directory.sync_all();
    }
    Ok(())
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

/// Set a value but keep the comment and spacing around an existing one.
pub(crate) fn set_value(table: &mut dyn TableLike, key: &str, value: impl Into<Value>) {
    let mut value = value.into();
    if let Some(Item::Value(existing)) = table.get_mut(key) {
        *value.decor_mut() = existing.decor().clone();
        *existing = value;
    } else {
        table.insert(key, Item::Value(value));
    }
}

/// Get a sub-table, creating it when missing. A new `implicit` table prints no
/// header of its own.
pub(crate) fn sub_table<'a>(
    table: &'a mut dyn TableLike,
    key: &str,
    implicit: bool,
) -> Result<&'a mut dyn TableLike, SettingsError> {
    if !table.contains_key(key) {
        let mut created = Table::new();
        created.set_implicit(implicit);
        table.insert(key, Item::Table(created));
    }
    table
        .get_mut(key)
        .and_then(Item::as_table_like_mut)
        .ok_or(SettingsError::Invalid("a settings section is not a table"))
}
