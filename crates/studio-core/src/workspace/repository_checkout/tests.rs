use super::super::tests::{service, sha, TestDir};
use super::*;
use crate::cache::{CacheConfig, GcOptions};
use crate::pdm::tests::{FakeResponse, FakeServer};
use serde_json::json;

/// What the fake PDM has: files by branch, and at most one lock.
#[derive(Default)]
struct Remote {
    branches: BTreeMap<String, BTreeMap<String, String>>,
    /// Contents that storage gives, by SHA-256.
    objects: BTreeMap<String, String>,
    /// Contents that storage does not give.
    broken: BTreeSet<String>,
    lock: Option<String>,
    locks_given: usize,
    commits: usize,
    refuse_release: bool,
    /// Every request gets this status and code.
    refuse_all: Option<(u16, &'static str)>,
    /// The lock has run out but is not cleaned up yet.
    lock_ran_out: bool,
    /// This cache is cleaned each time that storage is asked for a file.
    clean: Option<ContentCache>,
}

impl Remote {
    fn answer(&mut self, method: &str, path: &str, body: &str) -> FakeResponse {
        let refused = |status, code: &str| {
            FakeResponse::json(status, json!({"error": {"code": code, "message": code}}))
        };
        let body: serde_json::Value = serde_json::from_str(body).unwrap_or_default();
        if let Some((status, code)) = self.refuse_all {
            return refused(status, code);
        }
        if let Some(cache) = self
            .clean
            .as_ref()
            .filter(|_| path.starts_with("/objects/"))
        {
            cache.gc(&GcOptions::default()).expect("gc");
        }
        match (method, path) {
            ("GET", "/api/v1/repos/7/locks") => {
                let locks: Vec<_> = self
                    .lock
                    .iter()
                    .filter(|_| !self.lock_ran_out)
                    .map(|group| {
                        json!({
                            "id": 1, "lock_group_id": group, "scope": "repo",
                            "holder": {"id": 1, "username": "alice"}
                        })
                    })
                    .collect();
                FakeResponse::json(200, json!({"locks": locks}))
            }
            ("POST", "/api/v1/repos/7/locks/heartbeat") => match &self.lock {
                None => refused(404, "not_found"),
                Some(group) => {
                    let extended: &[&str] = if self.lock_ran_out { &[] } else { &["*"] };
                    FakeResponse::json(
                        200,
                        json!({
                            "repo_id": 7, "lock_group_id": group, "extended_paths": extended,
                            "expires_at": "2099-01-01T00:00:00Z"
                        }),
                    )
                }
            },
            ("POST", "/api/v1/repos/7/checkin") if self.lock.is_none() || self.lock_ran_out => {
                refused(409, "lock_not_held")
            }
            ("POST", "/api/v1/repos/7/checkout") => {
                assert_eq!(body["scope"], "repo");
                // Like PDM: also the holder does not get a second lock.
                if self.lock.is_some() {
                    return refused(409, "lock_conflict");
                }
                let branch = body["branch"].as_str().expect("branch").to_string();
                if body["create_branch"] == true {
                    if self.branches.contains_key(&branch) {
                        return refused(409, "branch_exists");
                    }
                    let files = self.branches["main"].clone();
                    self.branches.insert(branch.clone(), files);
                }
                self.locks_given += 1;
                let group = format!("group-{}", self.locks_given);
                self.lock = Some(group.clone());
                let files: Vec<_> = self.branches[&branch]
                    .iter()
                    .map(|(path, content)| {
                        json!({
                            "path": path,
                            "sha256": sha(content.as_bytes()),
                            "size_bytes": content.len(),
                            "base_commit_sha": format!("commit-{}", self.commits),
                            "locked": true,
                            "writable": true,
                            "lock_id": 1,
                            "lock_group_id": group,
                            "download_url": format!("/objects/{}", sha(content.as_bytes())),
                        })
                    })
                    .collect();
                FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7, "project_id": 3, "branch": branch,
                        "base_commit_sha": format!("commit-{}", self.commits),
                        "lock_scope": "repo", "lock_group_id": group, "files": files,
                        "partial": false, "conflicts": [], "excluded_paths": []
                    }),
                )
            }
            ("POST", "/api/v1/repos/7/objects") => FakeResponse::json(
                200,
                json!({
                    "sha256": body["sha256"], "size_bytes": body["size_bytes"],
                    "upload_url": "/unused", "expires_at": "2099-01-01T00:00:00Z",
                    "already_present": true
                }),
            ),
            ("POST", "/api/v1/repos/7/checkin") => {
                self.commits += 1;
                self.lock = None;
                FakeResponse::json(
                    200,
                    json!({
                        "repo_id": 7, "branch": body["branch"],
                        "base_commit_sha": body["base_commit_sha"],
                        "commit_sha": format!("commit-{}", self.commits),
                        "request_hash": "hash", "idempotency_key": body["idempotency_key"],
                        "changed_paths": []
                    }),
                )
            }
            ("DELETE", _) if self.refuse_release => refused(500, "internal"),
            ("DELETE", _) => match self.lock.take_if(|group| path.ends_with(group.as_str())) {
                Some(group) => FakeResponse::json(
                    200,
                    json!({"repo_id": 7, "lock_group_id": group, "released_paths": ["*"]}),
                ),
                None => refused(404, "not_found"),
            },
            ("GET", _) => match path.strip_prefix("/objects/") {
                Some(object) if !self.broken.contains(object) => {
                    FakeResponse::text(200, &self.objects[object])
                }
                _ => refused(500, "storage_failed"),
            },
            _ => refused(404, "not_found"),
        }
    }
}

struct Trial {
    dir: TestDir,
    _server: FakeServer,
    service: WorkspaceService,
    remote: Arc<Mutex<Remote>>,
}

impl Trial {
    fn new(tag: &str, main: &[(&str, &str)]) -> Self {
        let dir = TestDir::new(tag);
        let remote = Arc::new(Mutex::new(Remote::default()));
        let answers = remote.clone();
        let server = FakeServer::start(move |request| {
            let mut remote = answers.lock().expect("remote");
            remote.answer(&request.method, &request.path, &request.body)
        });
        let trial = Self {
            service: service(&server, &dir.path),
            dir,
            _server: server,
            remote,
        };
        trial.push("main", main);
        trial
    }

    fn remote(&self) -> std::sync::MutexGuard<'_, Remote> {
        self.remote.lock().expect("remote")
    }

    /// Someone else gives a branch exactly these files.
    fn push(&self, branch: &str, files: &[(&str, &str)]) {
        let mut remote = self.remote();
        remote.commits += 1;
        let mut tree = BTreeMap::new();
        for (path, content) in files {
            tree.insert(path.to_string(), content.to_string());
            remote
                .objects
                .insert(sha(content.as_bytes()), content.to_string());
        }
        remote.branches.insert(branch.to_string(), tree);
    }

    fn break_download(&self, content: &str) {
        self.remote().broken.insert(sha(content.as_bytes()));
    }

    fn repair_downloads(&self) {
        self.remote().broken.clear();
    }

    fn folder(&self) -> PathBuf {
        self.dir.path.join("work")
    }

    fn root(&self) -> PathBuf {
        self.folder().join("alpha").join("part")
    }

    async fn try_check_out(
        &self,
        branch: &str,
        create_branch: bool,
    ) -> Result<WorkspaceCheckoutOutcome, WorkspaceError> {
        self.service
            .checkout_repository(
                self.folder(),
                "alpha",
                "part",
                7,
                CheckoutRequest {
                    scope: Some("repo".to_string()),
                    branch: Some(branch.to_string()),
                    paths: Vec::new(),
                    partial: Some(false),
                    create_branch: Some(create_branch),
                    start_point: None,
                },
                WorkspaceLabels::default(),
            )
            .await
    }

    async fn check_out(&self, branch: &str) -> WorkspaceCheckoutOutcome {
        self.try_check_out(branch, false).await.expect("checkout")
    }

    async fn release(&self) {
        self.service
            .release_locks(self.root())
            .await
            .expect("release");
    }

    /// Check out `main` and give the lock back: every file is read-only.
    async fn check_out_and_release(&self) {
        self.check_out("main").await;
        self.release().await;
        for path in self.files().keys() {
            assert!(self.is_read_only(path), "{path}");
        }
    }

    /// Change a file as the person would, and leave it read-only again.
    fn edit(&self, path: &str, content: &str) {
        let target = local_path(&self.root(), path);
        fs::create_dir_all(target.parent().expect("parent")).expect("folder");
        if target.exists() {
            set_file_writable(&target, true).expect("writable");
        }
        fs::write(&target, content).expect("edit");
        set_file_writable(&target, false).expect("read-only");
    }

    fn delete(&self, path: &str) {
        let target = local_path(&self.root(), path);
        set_file_writable(&target, true).expect("writable");
        fs::remove_file(target).expect("delete");
    }

    fn is_read_only(&self, path: &str) -> bool {
        fs::metadata(local_path(&self.root(), path))
            .expect("metadata")
            .permissions()
            .readonly()
    }

    fn files(&self) -> BTreeMap<String, String> {
        walk_working_files(&self.root(), &mut |_, path| {
            let content = fs::read_to_string(path).expect("content");
            Ok(ScannedFile {
                sha256: content,
                size_bytes: 0,
                stamp: FileStamp::read(path)?,
            })
        })
        .expect("files")
        .into_iter()
        .map(|(path, file)| (path, file.sha256))
        .collect()
    }

    fn assert_files(&self, expected: &[(&str, &str)]) {
        let expected: BTreeMap<String, String> = expected
            .iter()
            .map(|(path, content)| (path.to_string(), content.to_string()))
            .collect();
        assert_eq!(self.files(), expected);
        // A checked-out folder is there to be worked in.
        for path in expected.keys() {
            assert!(!self.is_read_only(path), "{path}");
        }
        assert!(!Progress::path(&self.root()).exists());
    }

    fn changes(&self) -> Vec<String> {
        Workspace::load(self.root())
            .expect("load")
            .detect_changes()
            .expect("changes")
            .into_iter()
            .map(|change| {
                assert!(change.writable, "{}", change.path);
                format!("{} {}", change.action, change.path)
            })
            .collect()
    }

    /// The kept files, all outside the repository folder.
    fn kept(&self, files: &[KeptFile]) -> Vec<(String, String)> {
        files
            .iter()
            .map(|kept| {
                assert!(!kept.location.starts_with(self.root()));
                assert!(kept
                    .location
                    .starts_with(self.folder().join("Kept files").join("alpha").join("part")));
                assert!(!fs::metadata(&kept.location)
                    .expect("kept")
                    .permissions()
                    .readonly());
                (
                    kept.path.clone(),
                    fs::read_to_string(&kept.location).expect("kept content"),
                )
            })
            .collect()
    }
}

fn pairs(files: &[(&str, &str)]) -> Vec<(String, String)> {
    files
        .iter()
        .map(|(path, content)| (path.to_string(), content.to_string()))
        .collect()
}

#[tokio::test]
async fn old_files_do_not_come_back_after_a_release() {
    let trial = Trial::new("again", &[("a.FCStd", "a1"), ("gone.FCStd", "gone")]);
    trial.check_out_and_release().await;
    trial.push("main", &[("a.FCStd", "a2")]);

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a.FCStd", "a2")]);
    assert_eq!(trial.changes(), Vec::<String>::new());
    assert_eq!(outcome.kept_files, Vec::new());
}

#[tokio::test]
async fn what_was_checked_in_here_counts_as_not_changed() {
    let trial = Trial::new("after-checkin", &[("a", "a1"), ("sub/b", "b1")]);
    trial.check_out("main").await;
    trial.edit("a", "a2");
    trial.edit("sub/new", "new");
    trial
        .service
        .check_in(trial.root(), WorkspaceCheckinOptions::default())
        .await
        .expect("check in");
    assert!(trial.is_read_only("a"));
    trial.push("main", &[("a", "a3"), ("sub/b", "b1")]);

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a", "a3"), ("sub/b", "b1")]);
    assert_eq!(trial.changes(), Vec::<String>::new());
    assert_eq!(outcome.kept_files, Vec::new());
}

/// Table, row 1.
#[tokio::test]
async fn unchanged_files_follow_the_other_branch() {
    let trial = Trial::new("row1", &[("a", "a1"), ("only/main", "m"), ("same", "s")]);
    trial.push("other", &[("a", "a2"), ("only-other", "o"), ("same", "s")]);
    trial.check_out_and_release().await;

    let outcome = trial.check_out("other").await;

    trial.assert_files(&[("a", "a2"), ("only-other", "o"), ("same", "s")]);
    assert!(!trial.root().join("only").exists());
    assert_eq!(trial.changes(), Vec::<String>::new());
    assert_eq!(outcome.kept_files, Vec::new());
    assert_eq!(outcome.metadata.branch, "other");
}

/// Table, row 2.
#[tokio::test]
async fn changes_based_on_the_servers_version_stay() {
    for branch in ["main", "other"] {
        let files = [("changed", "c1"), ("deleted", "d"), ("moves", "1")];
        let trial = Trial::new("row2", &files);
        trial.check_out_and_release().await;
        trial.edit("changed", "mine");
        trial.edit("new", "new");
        trial.delete("deleted");
        trial.push(
            branch,
            &[("changed", "c1"), ("deleted", "d"), ("moves", "2")],
        );

        let outcome = trial.check_out(branch).await;

        trial.assert_files(&[("changed", "mine"), ("moves", "2"), ("new", "new")]);
        assert_eq!(
            trial.changes(),
            ["modify changed", "delete deleted", "add new"]
        );
        assert_eq!(outcome.kept_files, Vec::new());
    }
}

/// Table, row 3.
#[tokio::test]
async fn changes_based_on_an_older_version_are_kept_outside() {
    for branch in ["main", "other"] {
        let trial = Trial::new("row3", &[("a", "a1"), ("sub/gone", "g1")]);
        trial.check_out_and_release().await;
        trial.edit("a", "my a");
        trial.edit("sub/gone", "my gone");
        trial.push(branch, &[("a", "a2")]);

        let outcome = trial.check_out(branch).await;

        trial.assert_files(&[("a", "a2")]);
        assert_eq!(trial.changes(), Vec::<String>::new());
        assert_eq!(
            trial.kept(&outcome.kept_files),
            pairs(&[("a", "my a"), ("sub/gone", "my gone")])
        );
    }
}

/// Table, row 4.
#[tokio::test]
async fn a_deleted_file_comes_back_when_the_server_has_another_version() {
    for branch in ["main", "other"] {
        let trial = Trial::new("row4", &[("a", "a1"), ("both", "b")]);
        trial.check_out_and_release().await;
        trial.delete("a");
        trial.delete("both");
        trial.push(branch, &[("a", "a2")]);

        let outcome = trial.check_out(branch).await;

        trial.assert_files(&[("a", "a2")]);
        assert_eq!(trial.changes(), Vec::<String>::new());
        assert_eq!(outcome.kept_files, Vec::new());
    }
}

/// Table, row 5.
#[tokio::test]
async fn a_new_file_makes_room_for_one_with_the_same_name() {
    for branch in ["main", "other"] {
        let trial = Trial::new("row5", &[("a", "a1")]);
        trial.check_out_and_release().await;
        trial.edit("new", "mine");
        trial.edit("equal", "equal");
        trial.push(
            branch,
            &[("a", "a1"), ("equal", "equal"), ("new", "theirs")],
        );

        let outcome = trial.check_out(branch).await;

        trial.assert_files(&[("a", "a1"), ("equal", "equal"), ("new", "theirs")]);
        assert_eq!(trial.changes(), Vec::<String>::new());
        assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("new", "mine")]));
    }
}

#[tokio::test]
async fn a_file_and_a_folder_with_the_same_name() {
    let trial = Trial::new("file-folder", &[("a", "a1")]);
    trial.check_out_and_release().await;
    trial.edit("part/mine", "in a folder");
    trial.edit("part/mine.FCBak", "backup");
    trial.edit("name", "a file");
    trial.push("main", &[("a", "a1"), ("name/theirs", "n"), ("part", "p")]);

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a", "a1"), ("name/theirs", "n"), ("part", "p")]);
    assert_eq!(trial.changes(), Vec::<String>::new());
    let kept: Vec<_> = outcome
        .kept_files
        .iter()
        .map(|file| file.path.as_str())
        .collect();
    assert_eq!(kept, ["name", "part/mine", "part"]);
    assert_eq!(
        fs::read_to_string(outcome.kept_files[2].location.join("mine.FCBak")).expect("backup"),
        "backup"
    );
}

/// Both changes are based on what the server still has, so both stay.
#[tokio::test]
async fn a_deleted_file_can_be_replaced_by_a_folder_of_the_same_name() {
    let trial = Trial::new("file-to-folder", &[("a", "a1"), ("d", "d1")]);
    trial.check_out_and_release().await;
    trial.delete("d");
    trial.edit("d/y", "mine");

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a", "a1"), ("d/y", "mine")]);
    assert_eq!(trial.changes(), ["delete d", "add d/y"]);
    assert_eq!(outcome.kept_files, Vec::new());
}

#[tokio::test]
async fn a_deleted_folder_can_be_replaced_by_a_file_of_the_same_name() {
    let trial = Trial::new("folder-to-file", &[("a", "a1"), ("d/y", "y1")]);
    trial.check_out_and_release().await;
    trial.delete("d/y");
    fs::remove_dir(trial.root().join("d")).expect("empty folder");
    trial.edit("d", "mine");

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a", "a1"), ("d", "mine")]);
    assert_eq!(trial.changes(), ["add d", "delete d/y"]);
    assert_eq!(outcome.kept_files, Vec::new());
}

#[tokio::test]
async fn an_unchanged_folder_becomes_a_file_and_the_other_way_round() {
    let trial = Trial::new("unchanged-file-folder", &[("x/y", "1"), ("z", "2")]);
    trial.check_out_and_release().await;
    trial.push("main", &[("x", "3"), ("z/y", "4")]);
    let outcome = trial.check_out("main").await;
    trial.assert_files(&[("x", "3"), ("z/y", "4")]);
    assert_eq!(outcome.kept_files, Vec::new());
}

#[tokio::test]
async fn without_a_record_files_that_differ_are_kept_outside() {
    let trial = Trial::new("no-record", &[("a", "a1"), ("same", "s")]);
    trial.edit("a", "mine");
    trial.edit("same", "s");
    trial.edit("new", "new");

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a", "a1"), ("new", "new"), ("same", "s")]);
    assert_eq!(trial.changes(), ["add new"]);
    assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("a", "mine")]));
}

#[tokio::test]
async fn a_record_of_another_repository_does_not_count() {
    let trial = Trial::new("other-repo", &[("a", "a1"), ("only-there", "x")]);
    trial.check_out_and_release().await;
    let mut workspace = Workspace::load(trial.root()).expect("load");
    let mut record = workspace.metadata().clone();
    record.repo_id = 8;
    workspace.update_metadata(record).expect("record");
    trial.push("main", &[("a", "a2")]);

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a", "a2"), ("only-there", "x")]);
    assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("a", "a1")]));
}

#[tokio::test]
async fn a_folder_with_a_lock_is_not_checked_out_again() {
    let trial = Trial::new("locked", &[("a", "a1")]);
    trial.check_out("main").await;
    let error = trial.try_check_out("main", false).await.expect_err("lock");
    assert_eq!(error.code(), "workspace_exists");
    assert_eq!(trial.remote().locks_given, 1);
}

#[tokio::test]
async fn a_file_of_a_kind_that_is_not_scanned_follows_the_server_too() {
    let trial = Trial::new("ignored", &[("a.bak", "1"), ("b.bak", "1"), ("c.bak", "1")]);
    trial.check_out("main").await;
    trial.release().await;
    trial.edit("b.bak", "mine");
    trial.push("main", &[("a.bak", "2"), ("b.bak", "2")]);
    let outcome = trial.check_out("main").await;
    let read = |path: &str| fs::read_to_string(trial.root().join(path)).ok();
    assert_eq!(read("a.bak").as_deref(), Some("2"));
    assert_eq!(read("b.bak").as_deref(), Some("2"));
    assert_eq!(read("c.bak"), None);
    assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("b.bak", "mine")]));
}

#[tokio::test]
async fn a_checkout_that_stops_while_downloading_changes_nothing_and_starts_again() {
    let trial = Trial::new("stop-download", &[("a", "a1"), ("b", "b1"), ("gone", "g")]);
    trial.check_out_and_release().await;
    trial.edit("b", "mine");
    trial.push("main", &[("a", "a2"), ("b", "b2")]);
    trial.break_download("b2");
    let record = fs::read(Workspace::metadata_path(&trial.root())).expect("record");

    trial
        .try_check_out("main", false)
        .await
        .expect_err("stopped");

    let files: BTreeMap<_, _> = pairs(&[("a", "a1"), ("b", "mine"), ("gone", "g")])
        .into_iter()
        .collect();
    assert_eq!(trial.files(), files);
    assert_eq!(
        fs::read(Workspace::metadata_path(&trial.root())).expect("record"),
        record
    );
    assert_eq!(trial.remote().lock, None);

    trial.repair_downloads();
    let outcome = trial.check_out("main").await;
    trial.assert_files(&[("a", "a2"), ("b", "b2")]);
    assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("b", "mine")]));
}

/// No file system takes a name this long, so the checkout stops there, after
/// the files before it.
fn too_long() -> String {
    "z".repeat(300)
}

#[tokio::test]
async fn a_checkout_that_stops_halfway_loses_no_file_and_starts_again() {
    let first = [("a", "a1"), ("b", "b1"), ("c", "c1"), ("gone", "g")];
    let long = too_long();
    let half = [("a", "a2"), ("b", "b2"), ("c", "c1"), (long.as_str(), "z")];

    // Then the same branch without the problem, and another branch that has the
    // versions of the record: what Studio did is not a change of the person.
    for (branch, end) in [("other", &half[..3]), ("main", &first[..])] {
        let trial = Trial::new("stop-halfway", &first);
        trial.check_out_and_release().await;
        trial.edit("b", "mine");
        trial.edit("c", "my c");
        trial.push("other", &half);
        let record = fs::read(Workspace::metadata_path(&trial.root())).expect("record");

        let error = trial
            .try_check_out("other", false)
            .await
            .expect_err("stopped");

        assert_eq!(error.code(), "workspace_io_failed");
        let WorkspaceError::CheckoutStopped { kept_files, .. } = &error else {
            panic!("no kept files: {error}");
        };
        assert_eq!(trial.kept(kept_files), pairs(&[("b", "mine")]));
        assert!(error
            .to_string()
            .contains(&kept_files[0].location.display().to_string()));
        let files: BTreeMap<_, _> = pairs(&[("a", "a2"), ("b", "b2"), ("c", "my c")])
            .into_iter()
            .collect();
        assert_eq!(trial.files(), files);
        assert_eq!(
            fs::read(Workspace::metadata_path(&trial.root())).expect("record"),
            record
        );
        assert_eq!(trial.remote().lock, None);

        trial.push("other", &half[..3]);
        let outcome = trial.check_out(branch).await;

        let mut expected = end.to_vec();
        expected[2] = ("c", "my c");
        trial.assert_files(&expected);
        assert_eq!(trial.changes(), ["modify c"]);
        assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("b", "mine")]));
    }
}

#[tokio::test]
async fn a_change_made_after_a_checkout_stopped_is_not_lost() {
    let trial = Trial::new("stop-then-edit", &[("a", "a1")]);
    trial.check_out_and_release().await;
    let long = too_long();
    trial.push("other", &[("a", "a2"), (long.as_str(), "z")]);
    trial
        .try_check_out("other", false)
        .await
        .expect_err("stopped");
    // Based on "a2", which `main` does not have.
    trial.edit("a", "mine");

    let outcome = trial.check_out("main").await;

    trial.assert_files(&[("a", "a1")]);
    assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("a", "mine")]));
}

#[tokio::test]
async fn a_stopped_checkout_of_a_new_branch_starts_again() {
    let trial = Trial::new("stop-new-branch", &[("a", "a1")]);
    trial.break_download("a1");
    trial
        .try_check_out("feature", true)
        .await
        .expect_err("stopped");
    assert!(!Workspace::metadata_exists(&trial.root()));
    trial.repair_downloads();
    let outcome = trial.try_check_out("feature", true).await.expect("again");
    assert_eq!(outcome.metadata.branch, "feature");
    trial.assert_files(&[("a", "a1")]);
}

#[tokio::test]
async fn a_lock_that_could_not_be_given_back_is_given_back_later() {
    let trial = Trial::new("stop-lock", &[("a", "a1")]);
    trial.break_download("a1");
    trial.remote().refuse_release = true;
    trial
        .try_check_out("main", false)
        .await
        .expect_err("stopped");
    assert_eq!(trial.remote().lock.as_deref(), Some("group-1"));
    trial.repair_downloads();
    trial.remote().refuse_release = false;
    trial.check_out("main").await;
    trial.assert_files(&[("a", "a1")]);
    assert_eq!(trial.remote().lock.as_deref(), Some("group-2"));
}

#[tokio::test]
async fn unreadable_progress_keeps_every_file_that_differs() {
    let trial = Trial::new("bad-progress", &[("a", "a1"), ("b", "b1")]);
    trial.check_out_and_release().await;
    fs::write(Progress::path(&trial.root()), b"{").expect("progress");
    trial.push("main", &[("a", "a2")]);
    let outcome = trial.check_out("main").await;
    trial.assert_files(&[("a", "a2"), ("b", "b1")]);
    assert_eq!(trial.kept(&outcome.kept_files), pairs(&[("a", "a1")]));
}

/// The folder can change between the look at it and the work on it.
#[test]
fn a_file_changed_at_the_last_moment_is_kept_outside() {
    let dir = TestDir::new("last-moment");
    let root = dir.path.join("repo");
    fs::create_dir_all(&root).expect("folder");
    let cached = dir.path.join("cached");
    fs::write(&cached, "theirs").expect("cached");
    fs::write(root.join("a"), "old").expect("a");
    fs::write(root.join("b"), "old").expect("b");
    let old_a = FileStamp::read(&root.join("a")).expect("stamp");
    let old_b = FileStamp::read(&root.join("b")).expect("stamp");
    for path in ["a", "b", "c"] {
        fs::write(root.join(path), format!("my new {path}")).expect("edit");
    }
    let file: CheckoutFile = serde_json::from_value(json!({
        "path": "a", "sha256": sha(b"theirs"), "size_bytes": 6, "locked": true, "writable": true,
        "download_url": "",
    }))
    .expect("file");
    let mut update = FolderUpdate {
        root: root.clone(),
        kept_folder: dir.path.join("kept"),
        progress: Progress::default(),
    };

    update.write(&file, Some(&old_a), &cached).expect("a");
    update.remove("b", &old_b).expect("b");
    let new_here = CheckoutFile {
        path: "c".to_string(),
        ..file
    };
    update.write(&new_here, None, &cached).expect("c");

    let read = |path: PathBuf| fs::read_to_string(path).ok();
    assert_eq!(read(root.join("a")).as_deref(), Some("theirs"));
    assert_eq!(read(root.join("b")), None);
    assert_eq!(read(root.join("c")).as_deref(), Some("theirs"));
    for path in ["a", "b", "c"] {
        let kept = read(dir.path.join("kept").join(path));
        assert_eq!(kept, Some(format!("my new {path}")));
    }
}

#[test]
fn kept_files_never_replace_each_other() {
    let dir = TestDir::new("kept-names");
    let now = OffsetDateTime::UNIX_EPOCH;
    let first = new_kept_folder(&dir.path, "alpha", "part", now).expect("folder");
    assert!(first.ends_with(Path::new("alpha").join("part").join("1970-01-01 00-00-00")));
    fs::create_dir_all(&first).expect("create");
    let second = new_kept_folder(&dir.path, "alpha", "part", now).expect("folder");
    assert!(second.ends_with("1970-01-01 00-00-00 2"));

    let update = FolderUpdate {
        root: dir.path.join("repo"),
        kept_folder: first.clone(),
        progress: Progress::default(),
    };
    fs::write(first.join("a"), "kept before").expect("kept");
    assert_eq!(
        update.free_location("a").expect("location"),
        first.join("2 a")
    );
}

#[derive(Debug, Clone, Copy)]
enum Action {
    Heartbeat,
    Release,
    CheckIn,
}

const ACTIONS: [Action; 3] = [Action::Heartbeat, Action::Release, Action::CheckIn];

impl Trial {
    async fn act(&self, action: Action) -> Result<WorkspaceMetadata, WorkspaceError> {
        let root = self.root();
        match action {
            Action::Heartbeat => self.service.heartbeat(root).await.map(|done| done.metadata),
            Action::Release => self
                .service
                .release_locks(root)
                .await
                .map(|done| done.metadata),
            Action::CheckIn => self
                .service
                .check_in(root, WorkspaceCheckinOptions::default())
                .await
                .map(|done| done.metadata),
        }
    }

    fn record(&self) -> WorkspaceMetadata {
        Workspace::load(self.root()).expect("load").metadata
    }

    /// Checked out, with a file that the person changed.
    async fn with_a_change(tag: &str) -> Self {
        let trial = Self::new(tag, &[("a", "a1"), ("b", "b1")]);
        trial.check_out("main").await;
        fs::write(trial.root().join("a"), "mine").expect("edit");
        trial
    }

    async fn assert_goes_on(&self, action: Action) {
        let answer = self.act(action).await;
        match (action, answer) {
            (Action::Release, answer) => assert!(answer.expect("released").lock_lost),
            (_, answer) => {
                let error = answer.expect_err("lock lost");
                assert_eq!(error, WorkspaceError::LockLost, "{action:?}");
                assert_eq!(error.code(), "lock_lost");
            }
        }
        let record = self.record();
        assert!(record.lock_lost);
        assert_eq!(record.lock_group_id, "");
        assert_eq!(record.lock_expires_at, None);
        assert!(record
            .files
            .iter()
            .all(|file| !file.writable && !file.locked));
        assert_eq!(record.files[0].sha256, sha(b"a1"));
        assert!(self.is_read_only("a") && self.is_read_only("b"));
        assert_eq!(self.remote().commits, 1);

        // The change is still there and can be checked in.
        self.remote().lock_ran_out = false;
        self.remote().lock = None;
        let outcome = self.check_out("main").await;
        assert!(!outcome.metadata.lock_lost);
        self.assert_files(&[("a", "mine"), ("b", "b1")]);
        assert_eq!(self.changes(), ["modify a"]);
        self.act(Action::CheckIn).await.expect("check in");
        assert_eq!(self.remote().commits, 2);
        assert!(!self.record().lock_lost);
    }
}

#[tokio::test]
async fn a_lock_that_was_removed_on_the_server_is_noticed() {
    for action in ACTIONS {
        let trial = Trial::with_a_change("lock-removed").await;
        trial.remote().lock = None;
        trial.assert_goes_on(action).await;
    }
}

#[tokio::test]
async fn a_lock_that_ran_out_on_the_server_is_noticed() {
    for action in [Action::Heartbeat, Action::CheckIn] {
        let trial = Trial::with_a_change("lock-ran-out").await;
        trial.remote().lock_ran_out = true;
        trial.assert_goes_on(action).await;
    }
}

/// The record says that the lock ran out while the computer was off.
#[tokio::test]
async fn a_check_in_after_the_recorded_expiry_asks_the_server() {
    let trial = Trial::with_a_change("recorded-expiry").await;
    let mut workspace = Workspace::load(trial.root()).expect("load");
    let mut record = workspace.metadata().clone();
    record.lock_expires_at = Some("2020-01-01T00:00:00Z".to_string());
    workspace.update_metadata(record).expect("record");

    let error = trial.act(Action::CheckIn).await.expect_err("expired");
    assert_eq!(error.code(), "lock_expired");
    assert!(!trial.record().lock_lost);

    trial.remote().lock = None;
    trial.assert_goes_on(Action::CheckIn).await;
}

#[tokio::test]
async fn other_answers_do_not_count_as_a_lost_lock() {
    for action in ACTIONS {
        let trial = Trial::with_a_change("lock-kept").await;
        let before = trial.record();
        // `not_found` for everything: the repository is gone or not visible.
        for (status, code) in [
            (404, "not_found"),
            (403, "forbidden"),
            (401, "session_expired"),
            (500, "internal"),
        ] {
            trial.remote().refuse_all = Some((status, code));
            let error = trial.act(action).await.expect_err(code);
            assert_eq!(error.code(), code, "{action:?}");
            let mut after = trial.record();
            after.pending_checkin = None;
            assert_eq!(after, before, "{action:?} {code}");
            assert!(!trial.is_read_only("a"));
        }
        trial.remote().refuse_all = None;
        trial.act(action).await.expect("the lock is still there");
    }
}

#[tokio::test]
async fn no_answer_does_not_count_as_a_lost_lock() {
    for action in ACTIONS {
        let mut trial = Trial::with_a_change("no-answer").await;
        trial.remote().lock = None;
        let unreachable = crate::config::PdmClientConfig::builder("http://127.0.0.1:1")
            .allow_insecure_http(true)
            .retry_policy(0, Duration::from_millis(1))
            .build()
            .expect("config");
        trial.service.client =
            PdmClient::new(unreachable, crate::auth::static_token_provider("test"))
                .expect("client");
        trial.act(action).await.expect_err("no answer");
        assert!(!trial.record().lock_lost);
        assert_ne!(trial.record().lock_group_id, "");
    }
}

/// A heartbeat can get its answer after a check-in has given the lock back.
#[tokio::test]
async fn a_late_answer_does_not_touch_a_newer_record() {
    let trial = Trial::with_a_change("late-answer").await;
    let mut before = Workspace::load(trial.root()).expect("load");
    trial.act(Action::CheckIn).await.expect("check in");
    let record = trial.record();
    trial
        .service
        .note_lost_lock(&mut before)
        .expect("late answer");
    assert_eq!(trial.record(), record);
    assert!(!record.lock_lost);
}

/// Cleaning runs all the time, and nothing fits into the cache.
#[tokio::test]
async fn a_checkout_larger_than_the_cache_works() {
    let mut trial = Trial::new(
        "larger-than-cache",
        &[("a", "a1"), ("b", "b1"), ("c", "c1")],
    );
    let config = CacheConfig::new(trial.dir.path.join("small-cache")).with_max_bytes(Some(1));
    let cache = ContentCache::new(config).expect("cache");
    trial.service.cache = cache.clone();
    trial.remote().clean = Some(cache.clone());

    trial.check_out("main").await;
    trial.assert_files(&[("a", "a1"), ("b", "b1"), ("c", "c1")]);
    assert_eq!(cache.stats().expect("stats").entries, 3);

    let report = cache.gc(&GcOptions::default()).expect("gc");
    assert_eq!((report.removed_entries, report.remaining_bytes), (3, 0));
    trial.assert_files(&[("a", "a1"), ("b", "b1"), ("c", "c1")]);
}
