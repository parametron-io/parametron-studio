//! Local content-addressed cache (`~/.parametron/cache/<sha256>`).
//!
//! Objects are immutable once promoted, verified by SHA-256/size before use,
//! written atomically through a same-filesystem temp file + fsync + rename,
//! protected by per-digest async locks, and reclaimed by GC: what was not used for
//! the longest time goes first, and what an action needs right now stays.

use std::collections::{BTreeSet, HashMap};
use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::Mutex as AsyncMutex;

use crate::error::PdmError;
use crate::pdm::PdmClient;

/// Default retained cache size (10 GiB) when a configuration does not override it.
pub const DEFAULT_CACHE_MAX_BYTES: u64 = 10 * 1024 * 1024 * 1024;
/// Default age before stale `.tmp-*` files are removed by GC.
pub const DEFAULT_TEMP_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);
const PIN_FILE_NAME: &str = ".parametron-cache-pins.json";
const STREAM_BUFFER_BYTES: usize = 64 * 1024;

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Stable cache error classification. Errors never include raw object bytes or
/// presigned URLs; underlying PDM errors remain redacted.
#[derive(Debug, Clone, PartialEq)]
pub enum CacheError {
    HomeUnavailable,
    InvalidDigest(String),
    SizeMismatch {
        expected: u64,
        actual: u64,
    },
    DigestMismatch {
        expected: String,
        actual: String,
    },
    CorruptEntry {
        digest: String,
    },
    EntryNotFound {
        digest: String,
    },
    InvalidPinFile,
    Io {
        operation: &'static str,
        kind: std::io::ErrorKind,
    },
    Download(PdmError),
}

impl CacheError {
    #[must_use]
    pub fn code(&self) -> &str {
        match self {
            Self::HomeUnavailable => "cache_home_unavailable",
            Self::InvalidDigest(_) => "invalid_cache_digest",
            Self::SizeMismatch { .. } => "cache_size_mismatch",
            Self::DigestMismatch { .. } => "cache_checksum_mismatch",
            Self::CorruptEntry { .. } => "corrupt_cache_entry",
            Self::EntryNotFound { .. } => "cache_entry_not_found",
            Self::InvalidPinFile => "invalid_cache_pin_file",
            Self::Io { .. } => "cache_io_failed",
            Self::Download(error) => error.code(),
        }
    }
}

impl fmt::Display for CacheError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::HomeUnavailable => {
                f.write_str("home directory is unavailable for the Studio cache")
            }
            Self::InvalidDigest(digest) => {
                write!(f, "cache digest is not a lowercase SHA-256: {digest}")
            }
            Self::SizeMismatch { expected, actual } => {
                write!(
                    f,
                    "cache object size mismatch: expected {expected}, got {actual}"
                )
            }
            Self::DigestMismatch { expected, actual } => {
                write!(
                    f,
                    "cache object checksum mismatch: expected {expected}, got {actual}"
                )
            }
            Self::CorruptEntry { digest } => {
                write!(f, "cached object is corrupt and was removed: {digest}")
            }
            Self::EntryNotFound { digest } => write!(f, "cached object is missing: {digest}"),
            Self::InvalidPinFile => f.write_str("cache pin file is invalid"),
            Self::Io { operation, kind } => {
                write!(f, "cache I/O failed during {operation}: {kind}")
            }
            Self::Download(error) => write!(f, "cache download failed: {error}"),
        }
    }
}

impl std::error::Error for CacheError {}

impl From<PdmError> for CacheError {
    fn from(value: PdmError) -> Self {
        Self::Download(value)
    }
}

fn io_error(operation: &'static str, error: std::io::Error) -> CacheError {
    CacheError::Io {
        operation,
        kind: error.kind(),
    }
}

/// Cache root, size bound, and stale-temp retention configuration.
#[derive(Debug, Clone)]
pub struct CacheConfig {
    root: PathBuf,
    max_bytes: Option<u64>,
    temp_max_age: Duration,
}

impl CacheConfig {
    /// Configure a cache at an explicit root with bounded defaults.
    #[must_use]
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self {
            root: root.into(),
            max_bytes: Some(DEFAULT_CACHE_MAX_BYTES),
            temp_max_age: DEFAULT_TEMP_MAX_AGE,
        }
    }

    /// Configure the canonical `<home>/.parametron/cache` root.
    pub fn default_location() -> Result<Self, CacheError> {
        Ok(Self::new(default_cache_root()?))
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    #[must_use]
    pub fn max_bytes(&self) -> Option<u64> {
        self.max_bytes
    }

    #[must_use]
    pub fn temp_max_age(&self) -> Duration {
        self.temp_max_age
    }

    #[must_use]
    pub fn with_max_bytes(mut self, max_bytes: Option<u64>) -> Self {
        self.max_bytes = max_bytes;
        self
    }

    #[must_use]
    pub fn with_temp_max_age(mut self, temp_max_age: Duration) -> Self {
        self.temp_max_age = temp_max_age;
        self
    }
}

/// Canonical cache root under a home directory (`~/.parametron/cache`).
#[must_use]
pub fn cache_root_in_home(home: impl AsRef<Path>) -> PathBuf {
    home.as_ref().join(".parametron").join("cache")
}

/// Resolve the canonical Studio cache root from the OS home environment.
pub fn default_cache_root() -> Result<PathBuf, CacheError> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or(CacheError::HomeUnavailable)?;
    Ok(cache_root_in_home(home))
}

/// Metadata for one cached object.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CacheEntry {
    pub digest: String,
    pub size_bytes: u64,
    pub path: PathBuf,
}

/// Result of a verified cache lookup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CacheLookup {
    Hit(CacheEntry),
    Miss,
    /// An existing entry failed size/SHA-256 verification and was removed.
    CorruptRemoved {
        digest: String,
    },
}

/// Result of ensuring one object is cached from a presigned URL. GC does not
/// remove the object while this value or a clone of it exists, so keep it until
/// the file has been copied or read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CacheDownloadOutcome {
    pub entry: CacheEntry,
    pub hit: bool,
    pub repaired_corrupt: bool,
    pub bytes_downloaded: u64,
    in_use: InUse,
}

/// Deterministic cache inventory and limits snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheStats {
    pub entries: u64,
    pub bytes: u64,
    pub pinned_digests: u64,
    pub pinned_present: u64,
    pub temp_files: u64,
    pub max_bytes: Option<u64>,
}

/// GC/retention options. `None` falls back to the cache configuration.
#[derive(Debug, Clone)]
pub struct GcOptions {
    pub max_bytes: Option<u64>,
    pub now: SystemTime,
    pub temp_max_age: Option<Duration>,
}

impl Default for GcOptions {
    fn default() -> Self {
        Self {
            max_bytes: None,
            now: SystemTime::now(),
            temp_max_age: None,
        }
    }
}

/// Deterministic GC outcome counters.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheGcReport {
    pub removed_entries: u64,
    pub removed_bytes: u64,
    pub skipped_pinned: u64,
    pub skipped_in_use: u64,
    /// Objects and temp files that could not be removed this time.
    pub failed_removals: u64,
    pub removed_temp_files: u64,
    pub remaining_entries: u64,
    pub remaining_bytes: u64,
}

#[derive(Debug, Serialize, Deserialize)]
struct PinFile {
    version: u32,
    digests: Vec<String>,
}

/// Shared local content-addressed cache handle.
#[derive(Clone)]
pub struct ContentCache {
    config: CacheConfig,
    pins: Arc<Mutex<BTreeSet<String>>>,
    /// How many running actions need an object.
    in_use: Arc<Mutex<HashMap<String, usize>>>,
    digest_locks: Arc<Mutex<HashMap<String, Arc<AsyncMutex<()>>>>>,
}

impl fmt::Debug for ContentCache {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ContentCache")
            .field("root", &self.config.root())
            .field("max_bytes", &self.config.max_bytes())
            .finish_non_exhaustive()
    }
}

impl ContentCache {
    /// Open/create the cache root and load persisted workspace pins.
    pub fn new(config: CacheConfig) -> Result<Self, CacheError> {
        fs::create_dir_all(config.root()).map_err(|error| io_error("create root", error))?;
        let pins = load_pins(config.root())?;
        Ok(Self {
            config,
            pins: Arc::new(Mutex::new(pins)),
            in_use: Arc::new(Mutex::new(HashMap::new())),
            digest_locks: Arc::new(Mutex::new(HashMap::new())),
        })
    }

    /// Convenience constructor using explicit root and bounded defaults.
    pub fn with_root(root: impl Into<PathBuf>) -> Result<Self, CacheError> {
        Self::new(CacheConfig::new(root))
    }

    #[must_use]
    pub fn root(&self) -> &Path {
        self.config.root()
    }

    #[must_use]
    pub fn config(&self) -> &CacheConfig {
        &self.config
    }

    /// Canonical path for a digest (`<root>/<sha256>`).
    pub fn path_for(&self, digest: &str) -> Result<PathBuf, CacheError> {
        validate_digest(digest)?;
        Ok(self.config.root().join(digest))
    }

    fn lock_for(&self, digest: &str) -> Arc<AsyncMutex<()>> {
        let mut locks = self
            .digest_locks
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        Arc::clone(
            locks
                .entry(digest.to_string())
                .or_insert_with(|| Arc::new(AsyncMutex::new(()))),
        )
    }

    fn pins(&self) -> std::sync::MutexGuard<'_, BTreeSet<String>> {
        self.pins
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Pin a digest so GC never removes it (for active workspaces).
    pub fn pin(&self, digest: &str) -> Result<(), CacheError> {
        validate_digest(digest)?;
        let mut pins = self.pins();
        if !pins.insert(digest.to_string()) {
            return Ok(());
        }
        persist_pins(self.config.root(), &pins)
    }

    /// Pin multiple digests atomically.
    pub fn pin_many(&self, digests: &[String]) -> Result<(), CacheError> {
        for digest in digests {
            validate_digest(digest)?;
        }
        let mut pins = self.pins();
        let before = pins.clone();
        for digest in digests {
            pins.insert(digest.clone());
        }
        if *pins == before {
            return Ok(());
        }
        persist_pins(self.config.root(), &pins)
    }

    /// Unpin a digest so it is eligible for GC again.
    pub fn unpin(&self, digest: &str) -> Result<(), CacheError> {
        validate_digest(digest)?;
        let mut pins = self.pins();
        if !pins.remove(digest) {
            return Ok(());
        }
        persist_pins(self.config.root(), &pins)
    }

    #[must_use]
    pub fn pinned_digests(&self) -> Vec<String> {
        self.pins().iter().cloned().collect()
    }

    /// Metadata-only stat (does not hash object bytes).
    pub fn stat(&self, digest: &str) -> Result<Option<CacheEntry>, CacheError> {
        let path = self.path_for(digest)?;
        match fs::metadata(&path) {
            Ok(metadata) if metadata.is_file() => Ok(Some(CacheEntry {
                digest: digest.to_string(),
                size_bytes: metadata.len(),
                path,
            })),
            Ok(_) => Ok(None),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(io_error("stat entry", error)),
        }
    }

    /// Verify and look up one cached object. Corrupt entries are removed
    /// symmetrically and reported as `CorruptRemoved`.
    pub fn lookup(
        &self,
        digest: &str,
        expected_size: Option<u64>,
    ) -> Result<CacheLookup, CacheError> {
        let path = self.path_for(digest)?;
        let metadata = match fs::metadata(&path) {
            Ok(metadata) if metadata.is_file() => metadata,
            Ok(_) => return Ok(CacheLookup::Miss),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(CacheLookup::Miss)
            }
            Err(error) => return Err(io_error("stat entry", error)),
        };
        let size = metadata.len();
        let size_ok = expected_size.is_none_or(|expected| expected == size);
        let digest_ok = if size_ok {
            hash_file(&path).map(|hash| hash == digest).unwrap_or(false)
        } else {
            false
        };
        if size_ok && digest_ok {
            mark_used(&path);
            return Ok(CacheLookup::Hit(CacheEntry {
                digest: digest.to_string(),
                size_bytes: size,
                path,
            }));
        }
        match fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(io_error("remove corrupt entry", error)),
        }
        Ok(CacheLookup::CorruptRemoved {
            digest: digest.to_string(),
        })
    }

    /// Read one verified cached object into memory.
    pub fn read(&self, digest: &str, expected_size: Option<u64>) -> Result<Vec<u8>, CacheError> {
        validate_digest(digest)?;
        let _in_use = self.hold(digest);
        match self.lookup(digest, expected_size)? {
            CacheLookup::Hit(entry) => {
                fs::read(&entry.path).map_err(|error| io_error("read entry", error))
            }
            CacheLookup::Miss => Err(CacheError::EntryNotFound {
                digest: digest.to_string(),
            }),
            CacheLookup::CorruptRemoved { digest } => Err(CacheError::CorruptEntry { digest }),
        }
    }

    /// Report which of the requested digests are present and verified. Returned
    /// digests are sorted deterministically for checkout SHA-list reporting;
    /// corrupt entries are removed and omitted.
    pub fn present_digests(&self, digests: &[String]) -> Result<Vec<String>, CacheError> {
        let mut present = BTreeSet::new();
        for digest in digests {
            if let CacheLookup::Hit(_) = self.lookup(digest, None)? {
                present.insert(digest.clone());
            }
        }
        Ok(present.into_iter().collect())
    }

    /// Atomically store an in-memory object after verifying its SHA-256.
    pub async fn put_bytes(&self, digest: &str, bytes: &[u8]) -> Result<CacheEntry, CacheError> {
        validate_digest(digest)?;
        let _guard = self.lock_for(digest).lock_owned().await;
        match self.lookup(digest, Some(bytes.len() as u64))? {
            CacheLookup::Hit(entry) => return Ok(entry),
            CacheLookup::Miss | CacheLookup::CorruptRemoved { .. } => {}
        }
        let actual = hex::encode(Sha256::digest(bytes));
        if actual != digest {
            return Err(CacheError::DigestMismatch {
                expected: digest.to_string(),
                actual,
            });
        }
        let (mut file, temp, mut guard) = create_temp_file(self.config.root(), digest)?;
        write_all_sync(&mut file, bytes, "write temp entry")?;
        drop(file);
        promote_temp(&temp, &self.config.root().join(digest))?;
        guard.armed = false;
        Ok(CacheEntry {
            digest: digest.to_string(),
            size_bytes: bytes.len() as u64,
            path: self.config.root().join(digest),
        })
    }

    /// Ensure an object is cached, downloading from a presigned URL only when
    /// missing. Concurrent callers for the same digest serialize on a per-digest
    /// lock; a corrupt existing entry is removed and repaired from PDM.
    pub async fn ensure_downloaded(
        &self,
        client: &PdmClient,
        digest: &str,
        expected_size: Option<u64>,
        presigned_url: &str,
    ) -> Result<CacheDownloadOutcome, CacheError> {
        validate_digest(digest)?;
        let _guard = self.lock_for(digest).lock_owned().await;
        // From here on GC leaves the object alone.
        let in_use = self.hold(digest);
        // Reads the whole cached file, so it runs away from the async threads.
        let cache = self.clone();
        let wanted = digest.to_string();
        let found = tokio::task::spawn_blocking(move || cache.lookup(&wanted, expected_size))
            .await
            .map_err(|_| CacheError::Io {
                operation: "read entry",
                kind: std::io::ErrorKind::Other,
            })??;
        let repaired_corrupt = match found {
            CacheLookup::Hit(entry) => {
                return Ok(CacheDownloadOutcome {
                    entry,
                    hit: true,
                    repaired_corrupt: false,
                    bytes_downloaded: 0,
                    in_use,
                })
            }
            CacheLookup::Miss => false,
            CacheLookup::CorruptRemoved { .. } => true,
        };
        let (mut file, temp, mut temp_guard) = create_temp_file(self.config.root(), digest)?;
        let mut hasher = Sha256::new();
        let mut downloaded = 0u64;
        let mut write_error: Option<CacheError> = None;
        let stream_result = client
            .presigned_get_stream(presigned_url, |chunk| {
                hasher.update(chunk);
                downloaded += chunk.len() as u64;
                if let Err(error) = file.write_all(chunk) {
                    write_error = Some(io_error("write temp entry", error));
                    return Err(PdmError::PresignedTransfer {
                        operation: "download",
                        status: None,
                        retryable: false,
                    });
                }
                Ok(())
            })
            .await;
        if let Some(error) = write_error {
            return Err(error);
        }
        if let Err(error) = stream_result {
            return Err(CacheError::Download(error));
        }
        if let Some(expected) = expected_size {
            if downloaded != expected {
                return Err(CacheError::SizeMismatch {
                    expected,
                    actual: downloaded,
                });
            }
        }
        file.sync_all()
            .map_err(|error| io_error("sync temp entry", error))?;
        drop(file);
        let actual_digest = hex::encode(hasher.finalize());
        if actual_digest != digest {
            return Err(CacheError::DigestMismatch {
                expected: digest.to_string(),
                actual: actual_digest,
            });
        }
        promote_temp(&temp, &self.config.root().join(digest))?;
        temp_guard.armed = false;
        Ok(CacheDownloadOutcome {
            entry: CacheEntry {
                digest: digest.to_string(),
                size_bytes: downloaded,
                path: self.config.root().join(digest),
            },
            hit: false,
            repaired_corrupt,
            bytes_downloaded: downloaded,
            in_use,
        })
    }

    /// Remove one cached object if present.
    pub fn remove(&self, digest: &str) -> Result<bool, CacheError> {
        let path = self.path_for(digest)?;
        match fs::remove_file(&path) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(io_error("remove entry", error)),
        }
    }

    /// Current inventory and limits snapshot.
    pub fn stats(&self) -> Result<CacheStats, CacheError> {
        let mut entries = 0u64;
        let mut bytes = 0u64;
        let mut temp_files = 0u64;
        for item in
            fs::read_dir(self.config.root()).map_err(|error| io_error("read root", error))?
        {
            let item = item.map_err(|error| io_error("read directory entry", error))?;
            let name = item.file_name().to_string_lossy().to_string();
            let file_type = item
                .file_type()
                .map_err(|error| io_error("read entry type", error))?;
            if !file_type.is_file() {
                continue;
            }
            if name.starts_with(".tmp-") {
                temp_files += 1;
                continue;
            }
            if validate_digest(&name).is_err() {
                continue;
            }
            let metadata = item
                .metadata()
                .map_err(|error| io_error("stat entry", error))?;
            entries += 1;
            bytes += metadata.len();
        }
        let pins = self.pins();
        let pinned_digests = pins.len() as u64;
        let pinned_present = pins
            .iter()
            .filter(|digest| self.path_for(digest).is_ok_and(|path| path.is_file()))
            .count() as u64;
        Ok(CacheStats {
            entries,
            bytes,
            pinned_digests,
            pinned_present,
            temp_files,
            max_bytes: self.config.max_bytes(),
        })
    }

    /// Bring the cache within its limit: remove the objects that were not used
    /// for the longest time, and temp files of downloads that never finished.
    /// Objects that are pinned or in use stay. This decides by size and time and
    /// reads no object. A file that cannot be removed is counted and left for
    /// the next time.
    pub fn gc(&self, options: &GcOptions) -> Result<CacheGcReport, CacheError> {
        self.gc_with(options, |path| fs::remove_file(path))
    }

    fn gc_with(
        &self,
        options: &GcOptions,
        remove: impl Fn(&Path) -> std::io::Result<()>,
    ) -> Result<CacheGcReport, CacheError> {
        struct Candidate {
            digest: String,
            path: PathBuf,
            size_bytes: u64,
            used: SystemTime,
        }
        let now = options.now;
        let temp_age = options
            .temp_max_age
            .unwrap_or_else(|| self.config.temp_max_age());
        let max_bytes = options.max_bytes.or(self.config.max_bytes());
        let pins = self.pins().clone();
        let mut report = CacheGcReport::default();
        let mut candidates = Vec::new();

        for item in
            fs::read_dir(self.config.root()).map_err(|error| io_error("read root", error))?
        {
            let item = item.map_err(|error| io_error("read directory entry", error))?;
            // A finished download renames its temp file, so an entry of the
            // listing can be gone by now.
            let Ok(metadata) = item.metadata() else {
                continue;
            };
            if !metadata.is_file() {
                continue;
            }
            let name = item.file_name().to_string_lossy().to_string();
            let changed = metadata.modified().unwrap_or(now);
            if name.starts_with(".tmp-") {
                if now.duration_since(changed).is_ok_and(|age| age >= temp_age) {
                    match remove(&item.path()) {
                        Ok(()) => report.removed_temp_files += 1,
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                        Err(_) => report.failed_removals += 1,
                    }
                }
            } else if validate_digest(&name).is_ok() {
                report.remaining_entries += 1;
                report.remaining_bytes += metadata.len();
                candidates.push(Candidate {
                    digest: name,
                    path: item.path(),
                    size_bytes: metadata.len(),
                    used: changed,
                });
            }
        }

        let Some(limit) = max_bytes else {
            return Ok(report);
        };
        candidates.sort_by(|left, right| {
            left.used
                .cmp(&right.used)
                .then_with(|| left.digest.cmp(&right.digest))
        });
        for candidate in candidates {
            if report.remaining_bytes <= limit {
                break;
            }
            if pins.contains(&candidate.digest) {
                report.skipped_pinned += 1;
                continue;
            }
            // Held while the file goes: nobody can begin to use it in between.
            let in_use = self.in_use();
            if in_use.contains_key(&candidate.digest) {
                report.skipped_in_use += 1;
                continue;
            }
            match remove(&candidate.path) {
                Ok(()) => {
                    report.removed_entries += 1;
                    report.removed_bytes += candidate.size_bytes;
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(_) => {
                    report.failed_removals += 1;
                    continue;
                }
            }
            report.remaining_entries -= 1;
            report.remaining_bytes -= candidate.size_bytes;
        }
        Ok(report)
    }

    fn in_use(&self) -> std::sync::MutexGuard<'_, HashMap<String, usize>> {
        self.in_use
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Keep an object from GC until the returned value and its clones are gone.
    fn hold(&self, digest: &str) -> InUse {
        *self.in_use().entry(digest.to_string()).or_insert(0) += 1;
        InUse(Arc::new(Hold {
            digest: digest.to_string(),
            in_use: Arc::clone(&self.in_use),
        }))
    }
}

/// Keeps one object from GC while an action needs it.
#[derive(Clone)]
struct InUse(Arc<Hold>);

impl fmt::Debug for InUse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_tuple("InUse").field(&self.0.digest).finish()
    }
}

impl PartialEq for InUse {
    fn eq(&self, other: &Self) -> bool {
        self.0.digest == other.0.digest
    }
}

impl Eq for InUse {}

struct Hold {
    digest: String,
    in_use: Arc<Mutex<HashMap<String, usize>>>,
}

impl Drop for Hold {
    fn drop(&mut self) {
        let mut in_use = self
            .in_use
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(count) = in_use.get_mut(&self.digest) {
            *count -= 1;
            if *count == 0 {
                in_use.remove(&self.digest);
            }
        }
    }
}

/// Using an object makes it the youngest one for GC. Without the new time it
/// only goes earlier, so a failure does not matter.
fn mark_used(path: &Path) {
    if let Ok(file) = OpenOptions::new().write(true).open(path) {
        let _ = file.set_modified(SystemTime::now());
    }
}

fn validate_digest(digest: &str) -> Result<(), CacheError> {
    if digest.len() == 64
        && digest
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    {
        Ok(())
    } else {
        Err(CacheError::InvalidDigest(digest.to_string()))
    }
}

fn load_pins(root: &Path) -> Result<BTreeSet<String>, CacheError> {
    let path = root.join(PIN_FILE_NAME);
    let data = match fs::read(&path) {
        Ok(data) => data,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(BTreeSet::new()),
        Err(error) => return Err(io_error("read pin file", error)),
    };
    let parsed: PinFile = serde_json::from_slice(&data).map_err(|_| CacheError::InvalidPinFile)?;
    if parsed.version != 1 {
        return Err(CacheError::InvalidPinFile);
    }
    let mut pins = BTreeSet::new();
    for digest in parsed.digests {
        validate_digest(&digest).map_err(|_| CacheError::InvalidPinFile)?;
        pins.insert(digest);
    }
    Ok(pins)
}

fn persist_pins(root: &Path, pins: &BTreeSet<String>) -> Result<(), CacheError> {
    let encoded = serde_json::to_vec(&PinFile {
        version: 1,
        digests: pins.iter().cloned().collect(),
    })
    .map_err(|_| CacheError::InvalidPinFile)?;
    let (mut file, temp, mut guard) = create_temp_file(root, "pins")?;
    write_all_sync(&mut file, &encoded, "write pin file")?;
    drop(file);
    promote_temp(&temp, &root.join(PIN_FILE_NAME))?;
    guard.armed = false;
    Ok(())
}

fn create_temp_file(root: &Path, tag: &str) -> Result<(File, PathBuf, TempGuard), CacheError> {
    for _ in 0..64 {
        let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let path = root.join(format!(".tmp-{tag}-{}-{counter}", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((file, path.clone(), TempGuard { path, armed: true })),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(io_error("create temp file", error)),
        }
    }
    Err(CacheError::Io {
        operation: "create temp file",
        kind: std::io::ErrorKind::AlreadyExists,
    })
}

fn write_all_sync(
    file: &mut File,
    bytes: &[u8],
    operation: &'static str,
) -> Result<(), CacheError> {
    file.write_all(bytes)
        .map_err(|error| io_error(operation, error))?;
    file.sync_all()
        .map_err(|error| io_error("sync temp file", error))
}

fn promote_temp(temp: &Path, target: &Path) -> Result<(), CacheError> {
    match fs::rename(temp, target) {
        Ok(()) => sync_parent(target),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            // Windows cannot rename over an existing file. Keep a valid cache
            // entry immutable; replace only a corrupt entry.
            if hash_file(target).is_ok_and(|digest| {
                target
                    .file_name()
                    .is_some_and(|name| digest == name.to_string_lossy())
            }) {
                let _ = fs::remove_file(temp);
                return Ok(());
            }
            fs::remove_file(target)
                .map_err(|remove_err| io_error("remove corrupt target", remove_err))?;
            fs::rename(temp, target)
                .map_err(|rename_err| io_error("promote temp entry", rename_err))?;
            sync_parent(target)
        }
        Err(error) => Err(io_error("promote temp entry", error)),
    }
}

fn sync_parent(path: &Path) -> Result<(), CacheError> {
    #[cfg(unix)]
    {
        if let Some(parent) = path.parent() {
            if let Ok(directory) = File::open(parent) {
                let _ = directory.sync_all();
            }
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
    Ok(())
}

fn hash_file(path: &Path) -> Result<String, CacheError> {
    let mut file = File::open(path).map_err(|error| io_error("open entry", error))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; STREAM_BUFFER_BYTES];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| io_error("read entry", error))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex::encode(hasher.finalize()))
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::static_token_provider;
    use crate::config::PdmClientConfig;
    use crate::pdm::tests::{FakeResponse, FakeServer};
    use std::io::Read;
    use std::sync::atomic::AtomicU64;

    static TEST_DIR_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TestDir {
        path: PathBuf,
    }

    impl TestDir {
        fn new() -> Self {
            let counter = TEST_DIR_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "parametron-studio-cache-test-{}-{counter}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&path);
            Self { path }
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn sha(content: &[u8]) -> String {
        hex::encode(Sha256::digest(content))
    }

    fn file_names(root: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(root)
            .expect("read root")
            .map(|item| {
                item.expect("entry")
                    .file_name()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        names.sort();
        names
    }

    #[test]
    fn canonical_root_path_and_path_for_contract() {
        let dir = TestDir::new();
        let home = dir.path.join("home");
        assert_eq!(
            cache_root_in_home(&home),
            home.join(".parametron").join("cache")
        );
        let cache = ContentCache::with_root(home.join(".parametron/cache")).expect("cache");
        let content = b"cad-binary";
        let digest = sha(content);
        assert_eq!(
            cache.path_for(&digest).expect("path"),
            home.join(".parametron/cache").join(&digest)
        );
        assert_eq!(
            cache.path_for("ABC").expect_err("invalid").code(),
            "invalid_cache_digest"
        );
    }

    #[tokio::test]
    async fn atomic_put_verify_lookup_read_and_corruption_detection() {
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let content = b"atomic-cache-content";
        let digest = sha(content);
        let entry = cache.put_bytes(&digest, content).await.expect("put");
        assert_eq!(entry.size_bytes, content.len() as u64);
        assert_eq!(file_names(&dir.path), vec![digest.clone()]);
        assert_eq!(
            cache
                .lookup(&digest, Some(content.len() as u64))
                .expect("lookup"),
            CacheLookup::Hit(entry.clone())
        );
        assert_eq!(
            cache
                .read(&digest, Some(content.len() as u64))
                .expect("read"),
            content
        );
        assert!(cache.stat(&digest).expect("stat").is_some());
        assert_eq!(cache.stats().expect("stats").entries, 1);

        // Digest mismatch is rejected before any final/temp object is promoted.
        let wrong = format!("{}00", &digest[..62]);
        let error = cache
            .put_bytes(&wrong, b"other")
            .await
            .expect_err("mismatch");
        assert_eq!(error.code(), "cache_checksum_mismatch");

        // Corrupt an existing entry: lookup removes it and reports corruption.
        let path = cache.path_for(&digest).expect("path");
        fs::write(&path, b"corrupted").expect("corrupt");
        assert_eq!(
            cache
                .lookup(&digest, Some(content.len() as u64))
                .expect("corrupt lookup"),
            CacheLookup::CorruptRemoved {
                digest: digest.clone()
            }
        );
        assert!(!path.exists());
        assert_eq!(
            cache.read(&digest, None).expect_err("missing").code(),
            "cache_entry_not_found"
        );
        cache.put_bytes(&digest, content).await.expect("repair");
        assert_eq!(cache.read(&digest, None).expect("repaired"), content);
        assert!(file_names(&dir.path)
            .iter()
            .all(|name| !name.starts_with(".tmp-")));
    }

    #[tokio::test]
    async fn concurrent_writers_serialize_and_leave_one_valid_entry() {
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let content = b"concurrent-object-content".repeat(1024);
        let digest = sha(&content);
        let mut tasks = Vec::new();
        for _ in 0..8 {
            let cache = cache.clone();
            let digest = digest.clone();
            let content = content.clone();
            tasks.push(tokio::spawn(async move {
                cache.put_bytes(&digest, &content).await
            }));
        }
        for task in tasks {
            let entry = task.await.expect("join").expect("put");
            assert_eq!(entry.digest, digest);
            assert_eq!(entry.size_bytes, content.len() as u64);
        }
        assert_eq!(cache.read(&digest, None).expect("read"), content);
        let names = file_names(&dir.path);
        assert_eq!(names, vec![digest]);
        let stats = cache.stats().expect("stats");
        assert_eq!(stats.entries, 1);
        assert_eq!(stats.bytes, content.len() as u64);
    }

    #[tokio::test]
    async fn ensure_downloaded_reports_hit_miss_repair_and_uses_presigned_stream() {
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let content = b"downloaded-object-content";
        let digest = sha(content);
        let server = FakeServer::start(move |request| {
            if request.method == "GET" && request.path.starts_with("/api/v1/objects/") {
                FakeResponse::text(200, "downloaded-object-content")
            } else {
                FakeResponse::text(404, "not found")
            }
        });
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        let client =
            PdmClient::new(config, static_token_provider("pdp_api_token")).expect("client");
        let presigned = format!(
            "{}/api/v1/objects/{digest}?expires=1&signature=secret",
            server.base_url
        );
        let first = cache
            .ensure_downloaded(&client, &digest, Some(content.len() as u64), &presigned)
            .await
            .expect("download");
        assert!(!first.hit);
        assert!(!first.repaired_corrupt);
        assert_eq!(first.bytes_downloaded, content.len() as u64);
        assert_eq!(cache.read(&digest, None).expect("read"), content);
        let second = cache
            .ensure_downloaded(&client, &digest, Some(content.len() as u64), &presigned)
            .await
            .expect("hit");
        assert!(second.hit);
        assert_eq!(second.bytes_downloaded, 0);
        let requests = server.requests();
        assert_eq!(requests.len(), 1);
        assert!(!requests[0].headers.contains_key("authorization"));
        assert!(
            cache
                .present_digests(&[digest.clone(), sha(b"missing")])
                .expect("present")
                == vec![digest.clone()]
        );

        // Corrupt then ensure: cache removes and repairs from PDM (another GET).
        fs::write(cache.path_for(&digest).expect("path"), b"bad").expect("corrupt");
        let repaired = cache
            .ensure_downloaded(&client, &digest, Some(content.len() as u64), &presigned)
            .await
            .expect("repair");
        assert!(!repaired.hit);
        assert!(repaired.repaired_corrupt);
        assert_eq!(repaired.bytes_downloaded, content.len() as u64);
        assert_eq!(server.requests().len(), 2);

        // Size mismatch from server is rejected and leaves no final/temp file.
        let mismatch_digest = sha(b"different");
        let mismatch = cache
            .ensure_downloaded(&client, &mismatch_digest, Some(1), &presigned)
            .await
            .expect_err("size mismatch");
        assert_eq!(mismatch.code(), "cache_size_mismatch");
        let checksum_mismatch = cache
            .ensure_downloaded(&client, &mismatch_digest, None, &presigned)
            .await
            .expect_err("checksum mismatch");
        assert_eq!(checksum_mismatch.code(), "cache_checksum_mismatch");
        assert!(file_names(&dir.path)
            .iter()
            .all(|name| !name.starts_with(".tmp-")));
        assert!(!cache.path_for(&mismatch_digest).expect("path").exists());
    }

    #[tokio::test]
    async fn interrupted_download_cleans_temp_and_leaves_no_final_entry() {
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = listener.local_addr().expect("addr");
        let server = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut request = [0u8; 512];
                let _ = stream.read(&mut request);
                // Declare a larger body then close mid-stream.
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\npartial",
                );
                let _ = stream.flush();
            }
        });
        let config = PdmClientConfig::builder(format!("http://{addr}"))
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(2))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        let client = PdmClient::new(config, static_token_provider("token")).expect("client");
        let digest = sha(b"partial-object");
        let result = cache
            .ensure_downloaded(
                &client,
                &digest,
                Some(100),
                &format!("http://{addr}/api/v1/objects/{digest}"),
            )
            .await;
        assert!(result.is_err());
        server.join().expect("server thread");
        assert!(!cache.path_for(&digest).expect("path").exists());
        assert!(file_names(&dir.path)
            .iter()
            .all(|name| !name.starts_with(".tmp-")));
    }

    #[tokio::test]
    async fn gc_respects_pins_retention_and_temp_cleanup() {
        let dir = TestDir::new();
        let cache =
            ContentCache::new(CacheConfig::new(&dir.path).with_max_bytes(Some(6))).expect("cache");
        let entries: [&[u8]; 3] = [b"aaa", b"bbb", b"ccc"];
        let digests: Vec<String> = entries.iter().map(|content| sha(content)).collect();
        for (content, digest) in entries.iter().zip(&digests) {
            cache.put_bytes(digest, content).await.expect("put");
        }
        cache.pin(&digests[0]).expect("pin");
        assert_eq!(cache.pinned_digests(), vec![digests[0].clone()]);
        // Oldest unpinned entry is evicted; pinned entry survives.
        let old = SystemTime::now() - Duration::from_secs(120);
        let anchor = std::fs::File::options()
            .write(true)
            .open(cache.path_for(&digests[1]).expect("path"))
            .expect("open");
        anchor
            .set_modified(old - Duration::from_secs(120))
            .expect("mtime");
        let report = cache
            .gc(&GcOptions {
                now: SystemTime::now(),
                temp_max_age: Some(Duration::from_secs(1)),
                ..GcOptions::default()
            })
            .expect("gc");
        assert_eq!(report.removed_entries, 1);
        assert_eq!(report.removed_bytes, 3);
        assert_eq!(report.remaining_entries, 2);
        assert_eq!(report.remaining_bytes, 6);
        assert!(cache.path_for(&digests[0]).expect("pinned").exists());
        assert!(!cache.path_for(&digests[1]).expect("evicted").exists());
        assert!(cache.path_for(&digests[2]).expect("kept").exists());

        // Pinned entry is never deleted even if it exceeds the size bound, and
        // pinned state survives reopening the cache from the pin file.
        let pinned_report = cache
            .gc(&GcOptions {
                max_bytes: Some(1),
                now: SystemTime::now(),
                temp_max_age: Some(Duration::from_secs(1)),
            })
            .expect("gc pinned bound");
        assert!(pinned_report.skipped_pinned >= 1);
        assert!(cache.path_for(&digests[0]).expect("pinned").exists());

        let reopened = ContentCache::with_root(&dir.path).expect("reopen");
        assert_eq!(reopened.pinned_digests(), vec![digests[0].clone()]);

        // Stale temp files are removed.
        fs::write(dir.path.join(".tmp-stale-1"), b"d").expect("temp");
        let report = cache
            .gc(&GcOptions {
                now: SystemTime::now() + Duration::from_secs(10),
                temp_max_age: Some(Duration::from_secs(1)),
                ..GcOptions::default()
            })
            .expect("gc temp");
        assert!(report.removed_temp_files >= 1);
        assert!(fs::read_dir(&dir.path).expect("root").all(|item| !item
            .expect("item")
            .file_name()
            .to_string_lossy()
            .starts_with(".tmp-")));

        // Invalid pin file fails closed on open.
        fs::write(dir.path.join(PIN_FILE_NAME), b"not-json").expect("invalid pins");
        let error = ContentCache::with_root(&dir.path).expect_err("invalid pin file");
        assert_eq!(error.code(), "invalid_cache_pin_file");
    }

    /// A cache with objects of 3 bytes, the first one used the longest ago.
    async fn cache_with(dir: &TestDir, max_bytes: u64, contents: &[&str]) -> ContentCache {
        let config = CacheConfig::new(&dir.path).with_max_bytes(Some(max_bytes));
        let cache = ContentCache::new(config).expect("cache");
        for (index, content) in contents.iter().enumerate() {
            let digest = sha(content.as_bytes());
            let entry = cache.put_bytes(&digest, content.as_bytes()).await;
            let hours = (contents.len() - index) as u64;
            OpenOptions::new()
                .write(true)
                .open(entry.expect("put").path)
                .and_then(|file| {
                    file.set_modified(SystemTime::now() - Duration::from_secs(hours * 3600))
                })
                .expect("time");
        }
        cache
    }

    fn left<'a>(cache: &ContentCache, contents: &[&'a str]) -> Vec<&'a str> {
        contents
            .iter()
            .copied()
            .filter(|content| {
                cache
                    .stat(&sha(content.as_bytes()))
                    .expect("stat")
                    .is_some()
            })
            .collect()
    }

    const CONTENTS: [&str; 4] = ["aaa", "bbb", "ccc", "ddd"];

    #[tokio::test]
    async fn gc_keeps_what_was_used_last() {
        let dir = TestDir::new();
        let cache = cache_with(&dir, 6, &CONTENTS).await;
        // The oldest download is used again, once from a file in the cache.
        let server = FakeServer::start(|_| FakeResponse::text(500, "unused"));
        let client = PdmClient::new(
            PdmClientConfig::builder(&server.base_url)
                .allow_insecure_http(true)
                .build()
                .expect("config"),
            static_token_provider("test"),
        )
        .expect("client");
        let used = cache
            .ensure_downloaded(&client, &sha(b"aaa"), Some(3), "/unused")
            .await
            .expect("hit");
        assert!(used.hit);
        drop(used);

        let report = cache.gc(&GcOptions::default()).expect("gc");
        assert_eq!(left(&cache, &CONTENTS), ["aaa", "ddd"]);
        assert_eq!(
            report,
            CacheGcReport {
                removed_entries: 2,
                removed_bytes: 6,
                remaining_entries: 2,
                remaining_bytes: 6,
                ..CacheGcReport::default()
            }
        );

        // Within the limit nothing goes.
        let report = cache.gc(&GcOptions::default()).expect("gc");
        assert_eq!(report.removed_entries, 0);
    }

    #[tokio::test]
    async fn gc_keeps_what_is_in_use() {
        let dir = TestDir::new();
        let cache = cache_with(&dir, 0, &CONTENTS).await;
        let first = cache.hold(&sha(b"bbb"));
        let second = cache.hold(&sha(b"bbb"));
        let report = cache.gc(&GcOptions::default()).expect("gc");
        assert_eq!(report.skipped_in_use, 1);
        assert_eq!(left(&cache, &CONTENTS), ["bbb"]);

        // Two actions need it: it stays until both are done.
        drop(first);
        cache.gc(&GcOptions::default()).expect("gc");
        assert_eq!(left(&cache, &CONTENTS), ["bbb"]);
        drop(second);
        cache.gc(&GcOptions::default()).expect("gc");
        assert!(left(&cache, &CONTENTS).is_empty());
        assert!(cache.in_use().is_empty());
    }

    #[tokio::test]
    async fn gc_goes_on_after_a_file_that_cannot_be_removed() {
        let dir = TestDir::new();
        let cache = cache_with(&dir, 3, &CONTENTS).await;
        fs::write(dir.path.join(".tmp-old"), b"x").expect("temp");
        let stuck = [
            cache.path_for(&sha(b"aaa")).expect("path"),
            dir.path.join(".tmp-old"),
        ];
        let options = GcOptions {
            temp_max_age: Some(Duration::ZERO),
            ..GcOptions::default()
        };
        let report = cache
            .gc_with(&options, |path| {
                if stuck.iter().any(|stuck| stuck == path) {
                    return Err(std::io::ErrorKind::PermissionDenied.into());
                }
                fs::remove_file(path)
            })
            .expect("gc");
        assert_eq!(report.failed_removals, 2);
        assert_eq!(report.removed_entries, 3);
        assert_eq!(report.remaining_bytes, 3);
        assert_eq!(left(&cache, &CONTENTS), ["aaa"]);

        // The next time it can be removed.
        let options = GcOptions {
            max_bytes: Some(0),
            ..options
        };
        let report = cache.gc(&options).expect("gc");
        assert_eq!(report.failed_removals, 0);
        assert_eq!((report.removed_entries, report.removed_temp_files), (1, 1));
    }

    /// Another program has the file open and does not share it.
    #[cfg(windows)]
    #[tokio::test]
    async fn gc_goes_on_after_a_file_that_another_program_has_open() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = TestDir::new();
        let cache = cache_with(&dir, 3, &CONTENTS).await;
        let open = OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(cache.path_for(&sha(b"aaa")).expect("path"))
            .expect("open");
        let report = cache.gc(&GcOptions::default()).expect("gc");
        assert_eq!(report.failed_removals, 1);
        drop(open);
        assert_eq!(left(&cache, &CONTENTS), ["aaa"]);
    }

    #[tokio::test]
    async fn gc_does_not_read_the_files() {
        let dir = TestDir::new();
        let cache = cache_with(&dir, 12, &CONTENTS).await;
        let damaged = cache.path_for(&sha(b"ccc")).expect("path");
        fs::write(&damaged, b"bad").expect("damage");
        cache.gc(&GcOptions::default()).expect("gc");
        assert!(damaged.exists());
        // It is found when it is used, as before.
        let error = cache.read(&sha(b"ccc"), Some(3)).expect_err("damaged");
        assert_eq!(error.code(), "corrupt_cache_entry");
        assert!(!damaged.exists());
    }

    #[tokio::test]
    async fn large_object_streaming_and_put_performance_sanity() {
        let dir = TestDir::new();
        let cache = ContentCache::with_root(&dir.path).expect("cache");
        // 2 MiB synthetic CAD-like payload, streamed from fake server.
        let content = vec![b'x'; 2 * 1024 * 1024];
        let digest = sha(&content);
        let body = String::from_utf8(content.clone()).expect("ascii");
        let server = FakeServer::start(move |_| FakeResponse::text(200, &body));
        let config = PdmClientConfig::builder(&server.base_url)
            .allow_insecure_http(true)
            .request_timeout(Duration::from_secs(10))
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        let client = PdmClient::new(config, static_token_provider("token")).expect("client");
        let started = std::time::Instant::now();
        let outcome = cache
            .ensure_downloaded(
                &client,
                &digest,
                Some(content.len() as u64),
                &format!("{}/api/v1/objects/{digest}", server.base_url),
            )
            .await
            .expect("large download");
        assert_eq!(outcome.bytes_downloaded, content.len() as u64);
        assert_eq!(
            cache
                .read(&digest, Some(content.len() as u64))
                .expect("read"),
            content
        );
        // Generous sanity threshold; avoids flaky absolute performance assertions.
        assert!(started.elapsed() < Duration::from_secs(10));
    }
}
