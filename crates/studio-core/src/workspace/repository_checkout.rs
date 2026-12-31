//! Check out a whole repository, also into a folder that was used before.
//!
//! The record of the last checkout tells which files were changed on this
//! computer. Files that were not changed follow the server. Changed files stay
//! when the server still has the version they are based on, and otherwise move
//! to a folder outside the repository. The record is replaced last, so a
//! checkout that stops halfway can be started again. What such a checkout did
//! already is written down in [`PROGRESS_FILE`].

use super::*;

pub(super) const PROGRESS_FILE: &str = ".parametron-checkout.json";
/// Lies in the workspace folder. No project has this name: a project slug has
/// no spaces and no capital letters.
const KEPT_FILES_DIR: &str = "Kept files";

/// A file of the person that made room for the version of the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KeptFile {
    /// Path in the repository.
    pub path: String,
    /// Where the file is now.
    pub location: PathBuf,
}

/// What a checkout has done, or was about to do, before it was finished.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct Progress {
    version: u32,
    repo_id: i64,
    #[serde(default)]
    branch: String,
    /// The branch was created by this checkout.
    #[serde(default)]
    created_branch: bool,
    /// The lock to give back before the next try.
    #[serde(default)]
    lock_group_id: String,
    /// Contents that Studio put in place, by path.
    #[serde(default)]
    written: BTreeMap<String, BTreeSet<String>>,
    /// Files that Studio took away.
    #[serde(default)]
    removed: BTreeSet<String>,
    #[serde(default)]
    kept: Vec<KeptFile>,
}

enum ProgressState {
    None,
    Found(Progress),
    /// Nobody can tell any more which files Studio has changed.
    Unreadable,
}

impl Progress {
    fn path(root: &Path) -> PathBuf {
        root.join(PROGRESS_FILE)
    }

    fn load(root: &Path) -> Result<ProgressState, WorkspaceError> {
        let data = match fs::read(Self::path(root)) {
            Ok(data) => data,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(ProgressState::None)
            }
            Err(error) => return Err(io_error("read checkout progress", error)),
        };
        Ok(match serde_json::from_slice::<Self>(&data) {
            Ok(progress) if progress.version == METADATA_VERSION => ProgressState::Found(progress),
            _ => ProgressState::Unreadable,
        })
    }

    fn save(&self, root: &Path) -> Result<(), WorkspaceError> {
        let encoded =
            serde_json::to_vec_pretty(self).map_err(|_| WorkspaceError::InvalidMetadata)?;
        write_atomically(root, &Self::path(root), &encoded)
    }

    /// The person's files that were moved. One that was only about to be moved
    /// is still in the repository folder.
    fn kept_files(&self) -> Vec<KeptFile> {
        self.kept
            .iter()
            .filter(|kept| fs::symlink_metadata(&kept.location).is_ok())
            .cloned()
            .collect()
    }
}

/// The checkout is finished: forget how far an earlier one came.
pub(super) fn forget_progress(root: &Path) {
    let _ = fs::remove_file(Progress::path(root));
}

/// What to do with the files, by path.
#[derive(Default)]
struct Plan {
    /// Take the server's version. The stamp is the file it may replace.
    write: BTreeMap<String, Option<FileStamp>>,
    /// Not changed here, and the branch does not have it.
    remove: BTreeMap<String, FileStamp>,
    /// Changed here, but not based on what the server has now.
    keep_outside: BTreeSet<String>,
    /// Already as on the server.
    same: BTreeSet<String>,
    /// Changed here, based on what the server has now.
    preserved: BTreeSet<String>,
}

/// Decide for every file. `base` is the last checkout, `None` without a record.
fn plan(
    server: &BTreeMap<String, CheckoutFile>,
    base: Option<&WorkspaceMetadata>,
    progress: &Progress,
    local: &BTreeMap<String, ScannedFile>,
) -> Plan {
    let recorded: BTreeMap<&str, &str> = base
        .into_iter()
        .flat_map(|record| &record.files)
        .map(|file| (file.path.as_str(), file.sha256.as_str()))
        .collect();
    let mut paths: BTreeSet<&str> = recorded.keys().copied().collect();
    paths.extend(server.keys().map(String::as_str));
    paths.extend(local.keys().map(String::as_str));

    let mut plan = Plan::default();
    for path in paths {
        let on_server = server.get(path).map(|file| file.sha256.as_str());
        let based_on = recorded.get(path).copied();
        let written = progress.written.get(path);
        let removed = progress.removed.contains(path);
        let Some(file) = local.get(path) else {
            // Deleted by the person only if Studio did not do it.
            let deleted_here = based_on.is_some() && written.is_none() && !removed;
            if on_server.is_none() {
                continue;
            } else if deleted_here && based_on == on_server {
                plan.preserved.insert(path.to_string());
            } else {
                plan.write.insert(path.to_string(), None);
            }
            continue;
        };
        let sha256 = file.sha256.as_str();
        if on_server == Some(sha256) {
            plan.same.insert(path.to_string());
        } else if based_on == Some(sha256) || written.is_some_and(|all| all.contains(sha256)) {
            if on_server.is_some() {
                plan.write
                    .insert(path.to_string(), Some(file.stamp.clone()));
            } else {
                plan.remove.insert(path.to_string(), file.stamp.clone());
            }
        } else {
            // After a stopped checkout the person may have changed the version
            // of the record or the one that Studio put there.
            let base_is_current = based_on == on_server
                && !(removed && on_server.is_some())
                && written
                    .into_iter()
                    .flatten()
                    .all(|sha256| on_server == Some(sha256.as_str()));
            if base_is_current {
                plan.preserved.insert(path.to_string());
            } else {
                plan.keep_outside.insert(path.to_string());
                if on_server.is_some() {
                    plan.write.insert(path.to_string(), None);
                }
            }
        }
    }

    // A file and a folder cannot have the same name.
    let in_the_way: Vec<String> = plan
        .preserved
        .iter()
        .filter(|path| local.contains_key(*path))
        .filter(|path| {
            plan.write
                .keys()
                .any(|other| is_below(other, path) || is_below(path, other))
        })
        .cloned()
        .collect();
    for path in in_the_way {
        plan.preserved.remove(&path);
        plan.keep_outside.insert(path);
    }
    plan
}

fn is_below(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder)
        .is_some_and(|rest| rest.starts_with('/'))
}

/// All working files. The scan leaves out backup files, but the server or the
/// record can have a file with such a name.
fn scan_with_tracked(
    memory: &WorkingFileMemory,
    files_root: &Path,
    tracked: &BTreeSet<String>,
) -> Result<BTreeMap<String, ScannedFile>, WorkspaceError> {
    let folder = memory.folder(files_root);
    let mut folder = folder.lock().unwrap_or_else(PoisonError::into_inner);
    let mut local = folder.scan(files_root, &SystemTime::now, &hash_file)?;
    for path in tracked {
        if !path.split('/').any(is_ignored_workspace_path) {
            continue;
        }
        let file = local_path(files_root, path);
        if fs::symlink_metadata(&file).is_ok_and(|metadata| metadata.is_file()) {
            let stamp = FileStamp::read(&file)?;
            let (sha256, size_bytes) = hash_file(&file)?;
            local.insert(
                path.clone(),
                ScannedFile {
                    sha256,
                    size_bytes,
                    stamp,
                },
            );
        }
    }
    Ok(local)
}

fn local_path(files_root: &Path, repo_path: &str) -> PathBuf {
    let mut path = files_root.to_path_buf();
    path.extend(repo_path.split('/'));
    path
}

/// Carries out a [`Plan`].
struct FolderUpdate {
    root: PathBuf,
    kept_folder: PathBuf,
    progress: Progress,
}

impl FolderUpdate {
    fn run(
        &mut self,
        plan: &Plan,
        server: &BTreeMap<String, CheckoutFile>,
        cached: &BTreeMap<String, CacheDownloadOutcome>,
        repository_locked: bool,
    ) -> Result<(), WorkspaceError> {
        // Written down first: a later try must not take these for changes of
        // the person.
        for path in plan.write.keys() {
            if let Some(file) = server.get(path) {
                self.progress
                    .written
                    .entry(path.clone())
                    .or_default()
                    .insert(file.sha256.clone());
            }
        }
        let gone = plan.keep_outside.iter().filter(|path| {
            // Also when the server never had it.
            !server.contains_key(*path)
        });
        self.progress.removed.extend(gone.cloned());
        self.progress.removed.extend(plan.remove.keys().cloned());
        self.progress.save(&self.root)?;

        for path in &plan.keep_outside {
            self.move_outside(path)?;
        }
        for (path, stamp) in &plan.remove {
            self.remove(path, stamp)?;
        }
        for (path, stamp) in &plan.write {
            let (Some(file), Some(cached)) = (server.get(path), cached.get(path)) else {
                return Err(WorkspaceError::InvalidMetadata);
            };
            self.write(file, stamp.as_ref(), &cached.entry.path)?;
        }
        for path in plan.same.iter().chain(&plan.preserved) {
            let writable = server
                .get(path)
                .map_or(repository_locked, |file| file.writable);
            let target = local_path(&self.root, path);
            // A file the person deleted stays away. A folder, or a file in
            // place of its folder, can have the name now.
            if fs::symlink_metadata(&target).is_ok_and(|found| found.is_file()) {
                set_file_writable(&target, writable)?;
            }
        }
        Ok(())
    }

    fn remove(&mut self, path: &str, stamp: &FileStamp) -> Result<(), WorkspaceError> {
        let target = local_path(&self.root, path);
        if symlink_metadata_optional(&target)?.is_none() {
            return Ok(());
        }
        if FileStamp::read(&target)? != *stamp {
            return self.move_outside(path);
        }
        // Windows does not remove or replace a read-only file.
        set_file_writable(&target, true)?;
        fs::remove_file(&target).map_err(|error| io_error("remove workspace file", error))?;
        self.remove_empty_parents(&target);
        Ok(())
    }

    fn write(
        &mut self,
        file: &CheckoutFile,
        replaces: Option<&FileStamp>,
        cached: &Path,
    ) -> Result<(), WorkspaceError> {
        let target = local_path(&self.root, &file.path);
        self.make_room(&file.path, replaces)?;
        copy_cache_to_workspace(
            &self.root,
            &target,
            &file.path,
            cached,
            &file.sha256,
            file.size_bytes.max(0) as u64,
        )?;
        set_file_writable(&target, file.writable)
    }

    /// Nothing but the file that is meant to be replaced may be lost.
    fn make_room(
        &mut self,
        path: &str,
        replaces: Option<&FileStamp>,
    ) -> Result<(), WorkspaceError> {
        for (end, _) in path.match_indices('/') {
            let folder = &path[..end];
            match symlink_metadata_optional(&local_path(&self.root, folder))? {
                Some(found) if found.is_file() => self.move_outside(folder)?,
                Some(found) if !found.is_dir() => {
                    return Err(WorkspaceError::UnsafeWorkspacePath {
                        path: folder.to_string(),
                    })
                }
                Some(_) => {}
                None => return Ok(()),
            }
        }
        let target = local_path(&self.root, path);
        match symlink_metadata_optional(&target)? {
            None => Ok(()),
            Some(found) if found.is_file() => {
                if replaces.is_some() && replaces == FileStamp::read(&target).ok().as_ref() {
                    set_file_writable(&target, true)
                } else {
                    self.move_outside(path)
                }
            }
            Some(found) if found.is_dir() => {
                if remove_empty_folder(&target) {
                    Ok(())
                } else {
                    self.move_outside(path)
                }
            }
            Some(_) => Err(WorkspaceError::UnsafeWorkspacePath {
                path: path.to_string(),
            }),
        }
    }

    /// Move something of the person out of the repository folder.
    fn move_outside(&mut self, path: &str) -> Result<(), WorkspaceError> {
        let source = local_path(&self.root, path);
        let location = self.free_location(path)?;
        if let Some(parent) = location.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| io_error("create folder for kept files", error))?;
        }
        self.progress.kept.push(KeptFile {
            path: path.to_string(),
            location: location.clone(),
        });
        self.progress.save(&self.root)?;
        let is_file = fs::symlink_metadata(&source)
            .map_err(|error| io_error("keep local file", error))?
            .is_file();
        match fs::rename(&source, &location) {
            Err(error) if is_file && error.kind() == std::io::ErrorKind::CrossesDevices => {
                copy_and_remove(&source, &location)
            }
            result => result,
        }
        .map_err(|error| io_error("keep local file", error))?;
        if is_file {
            set_file_writable(&location, true)?;
        }
        sync_parent_dir(&location);
        self.remove_empty_parents(&source);
        Ok(())
    }

    /// A place in the folder for kept files where nothing is yet.
    fn free_location(&self, path: &str) -> Result<PathBuf, WorkspaceError> {
        let wanted = local_path(&self.kept_folder, path);
        let name = path.rsplit('/').next().unwrap_or(path);
        let mut location = wanted.clone();
        let mut number = 2;
        while symlink_metadata_optional(&location)?.is_some() {
            location = wanted.with_file_name(format!("{number} {name}"));
            number += 1;
        }
        Ok(location)
    }

    /// The server knows no folders, so one that lost its last file goes too.
    fn remove_empty_parents(&self, path: &Path) {
        for folder in path.ancestors().skip(1) {
            if folder == self.root || fs::remove_dir(folder).is_err() {
                return;
            }
        }
    }
}

fn copy_and_remove(source: &Path, location: &Path) -> std::io::Result<()> {
    let mut reader = File::open(source)?;
    let mut writer = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(location)?;
    std::io::copy(&mut reader, &mut writer)?;
    writer.sync_all()?;
    drop(reader);
    fs::remove_file(source)
}

/// Remove a folder that has no file in it, at any depth.
fn remove_empty_folder(folder: &Path) -> bool {
    let Ok(entries) = fs::read_dir(folder) else {
        return false;
    };
    for entry in entries {
        let is_empty_folder = entry.is_ok_and(|entry| {
            entry.file_type().is_ok_and(|kind| kind.is_dir()) && remove_empty_folder(&entry.path())
        });
        if !is_empty_folder {
            return false;
        }
    }
    fs::remove_dir(folder).is_ok()
}

/// `<workspace folder>/Kept files/<project>/<repo>/<UTC date and time>`, a new
/// one for every checkout.
fn new_kept_folder(
    workspace_folder: &Path,
    project_slug: &str,
    repo_slug: &str,
    now: OffsetDateTime,
) -> Result<PathBuf, WorkspaceError> {
    let parent = workspace_folder
        .join(KEPT_FILES_DIR)
        .join(project_slug)
        .join(repo_slug);
    let name = format!(
        "{:04}-{:02}-{:02} {:02}-{:02}-{:02}",
        now.year(),
        u8::from(now.month()),
        now.day(),
        now.hour(),
        now.minute(),
        now.second()
    );
    let mut folder = parent.join(&name);
    let mut number = 2;
    while symlink_metadata_optional(&folder)?.is_some() {
        folder = parent.join(format!("{name} {number}"));
        number += 1;
    }
    Ok(folder)
}

impl WorkspaceService {
    /// Check out a whole repository into `<workspace_folder>/<project>/<repo>`
    /// with working files directly under that repository folder. The folder may
    /// have been checked out before, but must not have a lock.
    pub async fn checkout_repository(
        &self,
        workspace_folder: impl AsRef<Path>,
        project_slug: &str,
        repo_slug: &str,
        repo_id: i64,
        mut request: CheckoutRequest,
        labels: WorkspaceLabels,
    ) -> Result<WorkspaceCheckoutOutcome, WorkspaceError> {
        validate_slug_component(project_slug)?;
        validate_slug_component(repo_slug)?;
        let folder = validate_root(workspace_folder.as_ref())?;
        let root = validate_root(&folder.join(project_slug).join(repo_slug))?;
        ensure_cache_separation(&root, self.cache.root())?;
        let mut record = None;
        if Workspace::metadata_exists(&root) {
            let metadata = Workspace::load(&root)?.metadata;
            if !metadata.lock_group_id.trim().is_empty() {
                return Err(WorkspaceError::WorkspaceExists);
            }
            // A record of something else says nothing about these files.
            record = (metadata.repo_id == repo_id && metadata.files_layout == LAYOUT_ROOT)
                .then_some(metadata);
        }
        let mut progress = match Progress::load(&root)? {
            ProgressState::Found(progress) if progress.repo_id == repo_id => progress,
            ProgressState::None => Progress::default(),
            ProgressState::Found(_) | ProgressState::Unreadable => {
                record = None;
                Progress::default()
            }
        };
        progress.version = METADATA_VERSION;
        progress.repo_id = repo_id;

        // Finds a folder that cannot be read before the server gives a lock.
        let memory = WorkingFileMemory::default();
        let (first_memory, first_root) = (memory.clone(), root.clone());
        run_blocking(move || scan_with_tracked(&first_memory, &first_root, &BTreeSet::new()))
            .await?;

        self.give_back_lock(repo_id, &mut progress).await;
        let same_branch = request.branch.as_deref() == Some(progress.branch.as_str());
        if progress.created_branch && same_branch {
            // The stopped checkout has created it already.
            request.create_branch = Some(false);
        }
        let result = self.client.checkout(repo_id, &request).await?;
        progress.created_branch =
            request.create_branch == Some(true) || (progress.created_branch && same_branch);
        progress.branch = result.branch.clone();
        progress.lock_group_id = result.lock_group_id.clone();

        let kept_folder =
            new_kept_folder(&folder, project_slug, repo_slug, OffsetDateTime::now_utc());
        let mut update = FolderUpdate {
            root: root.clone(),
            kept_folder: PathBuf::new(),
            progress,
        };
        let finished = match kept_folder {
            Ok(kept_folder) => {
                update.kept_folder = kept_folder;
                self.fill_folder(&mut update, record, &memory, &result, labels)
                    .await
            }
            Err(error) => Err(error),
        };
        match finished {
            Ok(outcome) => {
                forget_progress(&root);
                Ok(outcome)
            }
            Err(error) => {
                // PDM refuses a second lock, also to the same person.
                self.give_back_lock(repo_id, &mut update.progress).await;
                let _ = update.progress.save(&root);
                match update.progress.kept_files().last() {
                    Some(_) => Err(WorkspaceError::CheckoutStopped {
                        error: Box::new(error),
                        kept_files: update.progress.kept_files(),
                    }),
                    None => Err(error),
                }
            }
        }
    }

    /// Give back the lock of a checkout that was not finished. When that fails
    /// it stays written down for the next try.
    async fn give_back_lock(&self, repo_id: i64, progress: &mut Progress) {
        if progress.lock_group_id.is_empty() {
            return;
        }
        match self
            .client
            .release_lock_group(repo_id, &progress.lock_group_id)
            .await
        {
            Ok(_) => progress.lock_group_id.clear(),
            Err(error) if error.code() == "not_found" => progress.lock_group_id.clear(),
            Err(_) => {}
        }
    }

    async fn fill_folder(
        &self,
        update: &mut FolderUpdate,
        record: Option<WorkspaceMetadata>,
        memory: &WorkingFileMemory,
        result: &CheckoutResult,
        labels: WorkspaceLabels,
    ) -> Result<WorkspaceCheckoutOutcome, WorkspaceError> {
        update.progress.save(&update.root)?;
        let metadata = normalize_metadata(metadata_from_checkout_result(
            result,
            labels,
            None,
            LAYOUT_ROOT,
        ));
        validate_metadata(&metadata)?;
        let server: BTreeMap<String, CheckoutFile> = result
            .files
            .iter()
            .map(|file| (file.path.clone(), file.clone()))
            .collect();
        let tracked: BTreeSet<String> = record
            .iter()
            .flat_map(|record| &record.files)
            .map(|file| file.path.clone())
            .chain(server.keys().cloned())
            .collect();

        // Everything is in the cache before the first file in the folder
        // changes. Downloads take long, so the folder is looked at again after
        // them; only files that changed are read a second time.
        let mut cached = BTreeMap::new();
        let plan = loop {
            let (memory, root) = (memory.clone(), update.root.clone());
            let tracked = tracked.clone();
            let local = run_blocking(move || scan_with_tracked(&memory, &root, &tracked)).await?;
            let plan = plan(&server, record.as_ref(), &update.progress, &local);
            let missing: Vec<&CheckoutFile> = plan
                .write
                .keys()
                .filter(|path| !cached.contains_key(*path))
                .filter_map(|path| server.get(path))
                .collect();
            if missing.is_empty() {
                break plan;
            }
            for file in missing {
                let download = self.download_checkout_file(&metadata, file).await?;
                cached.insert(file.path.clone(), download);
            }
        };

        let mut files = Vec::with_capacity(server.len());
        let mut local_conflicts = Vec::new();
        for (path, file) in &server {
            let download = cached.get(path).filter(|_| plan.write.contains_key(path));
            let status = if download.is_some() {
                MaterializeStatus::Materialized
            } else if plan.preserved.contains(path) {
                local_conflicts.push(path.clone());
                MaterializeStatus::PreservedModified
            } else {
                MaterializeStatus::AlreadyMaterialized
            };
            files.push(WorkspaceMaterializedFile {
                path: path.clone(),
                sha256: file.sha256.clone(),
                size_bytes: file.size_bytes,
                locked: file.locked,
                writable: file.writable,
                lock_id: file.lock_id,
                status,
                cache_hit: download.is_some_and(|download| download.hit),
                repaired_corrupt: download.is_some_and(|download| download.repaired_corrupt),
                bytes_downloaded: download.map_or(0, |download| download.bytes_downloaded),
            });
        }

        let mut work = FolderUpdate {
            root: update.root.clone(),
            kept_folder: update.kept_folder.clone(),
            progress: update.progress.clone(),
        };
        let new_record = metadata.clone();
        let (progress, done) = run_blocking(move || {
            let locked = !new_record.lock_group_id.is_empty();
            let done = work
                .run(&plan, &server, &cached, locked)
                .and_then(|()| save_metadata(&work.root, &new_record));
            Ok((work.progress, done))
        })
        .await?;
        update.progress = progress;
        done?;
        Ok(WorkspaceCheckoutOutcome {
            metadata,
            files,
            local_conflicts,
            kept_files: update.progress.kept_files(),
        })
    }
}

#[cfg(test)]
mod tests;
