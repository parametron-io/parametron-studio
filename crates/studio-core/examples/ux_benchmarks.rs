//! Hermetic headless Studio UX/performance baseline benchmarks.
//!
//! Run with:
//!   nix develop --command cargo run --release -p studio-core --example ux_benchmarks
//!
//! Prints `BENCHMARK_JSON:` lines with measured values, units, budgets, and
//! pass/fail status; exits non-zero when any recorded budget is exceeded.
//! This measures headless Rust core workloads (configuration/cache startup,
//! cache integrity I/O, notification parsing, bounded diagnostics, workspace
//! scanning, and Linux RSS delta). Display/webview startup is measured by the
//! companion frontend interaction benchmark in
//! `apps/desktop/web/src/test/performance.test.tsx`.

#![allow(clippy::expect_used)]

use std::fs;
use std::time::Instant;

use serde_json::json;
use sha2::{Digest, Sha256};
use studio_core::pdm::model::WorkItem;
use studio_core::{
    CacheConfig, ContentCache, DiagnosticsLog, PdmClientConfig, Workspace, WorkspaceFileRecord,
    WorkspaceMetadata,
};

fn emit(name: &str, value: f64, unit: &str, budget: f64, passed: bool, extra: serde_json::Value) {
    let mut object = serde_json::Map::new();
    object.insert("metric".into(), json!(name));
    object.insert("value".into(), json!(value));
    object.insert("unit".into(), json!(unit));
    object.insert("budget".into(), json!(budget));
    object.insert("passed".into(), json!(passed));
    if let serde_json::Value::Object(map) = extra {
        for (key, value) in map {
            object.insert(key, value);
        }
    }
    println!("BENCHMARK_JSON:{}", serde_json::Value::Object(object));
}

fn rss_kb() -> Option<u64> {
    #[cfg(target_os = "linux")]
    {
        let status = fs::read_to_string("/proc/self/status").ok()?;
        for line in status.lines() {
            if let Some(rest) = line.strip_prefix("VmRSS:") {
                return rest
                    .split_whitespace()
                    .next()
                    .and_then(|value| value.parse().ok());
            }
        }
        None
    }
    #[cfg(not(target_os = "linux"))]
    {
        None
    }
}

fn temp_root(tag: &str) -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!(
        "parametron-studio-benchmark-{tag}-{}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&path);
    fs::create_dir_all(&path).expect("create benchmark dir");
    path
}

fn workspace_fixture(root: &std::path::Path, files: usize) -> std::path::PathBuf {
    let workspace_root = root.join("workspace");
    let mut records = Vec::with_capacity(files);
    for index in 0..files {
        let path = format!("parts/file-{index}.txt");
        let content = format!("benchmark file {index}");
        records.push(WorkspaceFileRecord {
            path: path.clone(),
            sha256: hex::encode(Sha256::digest(content.as_bytes())),
            size_bytes: content.len() as i64,
            base_commit_sha: "base".to_string(),
            locked: false,
            writable: false,
            lock_id: None,
            lock_group_id: String::new(),
        });
        let full = workspace_root.join("files").join(&path);
        if let Some(parent) = full.parent() {
            fs::create_dir_all(parent).expect("parent");
        }
        fs::write(full, content.as_bytes()).expect("write fixture");
    }
    Workspace::initialize(
        &workspace_root,
        WorkspaceMetadata {
            version: 1,
            project_id: 1,
            repo_id: 1,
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
            files: records,
            pending_checkin: None,
        },
    )
    .expect("workspace");
    workspace_root
}

#[tokio::main]
async fn main() {
    let root = temp_root("run");
    let mut failed = false;

    // Startup baseline: config validation + cache initialization + diagnostics init.
    let startup_started = Instant::now();
    let config = PdmClientConfig::builder("https://pdm.example.test")
        .build()
        .expect("config");
    let cache = ContentCache::new(
        CacheConfig::new(root.join("cache")).with_max_bytes(Some(256 * 1024 * 1024)),
    )
    .expect("cache");
    let diagnostics = DiagnosticsLog::default();
    let startup_ms = startup_started.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(config.base_url(), "https://pdm.example.test");
    assert_eq!(diagnostics.len(), 0);
    let startup_passed = startup_ms <= 100.0;
    failed |= !startup_passed;
    emit(
        "core_startup_ms",
        round2(startup_ms),
        "ms",
        100.0,
        startup_passed,
        json!({"scope": "config+cache_open+diagnostics"}),
    );

    let rss_before = rss_kb();

    // Cache integrity I/O throughput: 8 MiB atomic put + verified read.
    let payload = vec![0x5au8; 8 * 1024 * 1024];
    let digest = hex::encode(Sha256::digest(&payload));
    let cache_started = Instant::now();
    cache.put_bytes(&digest, &payload).await.expect("cache put");
    let read_back = cache
        .read(&digest, Some(payload.len() as u64))
        .expect("cache read");
    let cache_ms = cache_started.elapsed().as_secs_f64() * 1000.0;
    let cache_mib_per_sec = 16.0 / (cache_ms / 1000.0).max(0.000_001);
    assert_eq!(read_back.len(), payload.len());
    let cache_passed = cache_ms <= 2000.0 && cache_mib_per_sec >= 10.0;
    failed |= !cache_passed;
    emit(
        "cache_8mib_put_read_ms",
        round2(cache_ms),
        "ms",
        2000.0,
        cache_passed,
        json!({"throughput_mib_per_sec": round2(cache_mib_per_sec)}),
    );

    // Notification JSON parsing: 10k typed Notification decode.
    let notification_json = json!({
        "id": 42,
        "project_id": 1,
        "repo_id": 7,
        "recipient_user_id": 1,
        "event_type": "issue.opened",
        "actor_id": 2,
        "target_type": "work_item",
        "target_id": "42",
        "summary_payload": {"summary": "Issue 42 updated"},
        "is_read": false,
        "created_at": "2026-01-01T00:00:00Z"
    })
    .to_string();
    let parse_started = Instant::now();
    for _ in 0..10_000 {
        let parsed: studio_core::pdm::model::Notification =
            serde_json::from_str(&notification_json).expect("notification parse");
        assert_eq!(parsed.id, 42);
    }
    let parse_ms = parse_started.elapsed().as_secs_f64() * 1000.0;
    let parse_passed = parse_ms <= 1500.0;
    failed |= !parse_passed;
    emit(
        "notification_parse_10k_ms",
        round2(parse_ms),
        "ms",
        1500.0,
        parse_passed,
        json!({"iterations": 10_000}),
    );

    // Diagnostics bounded ring buffer + redacted export.
    let mut log = DiagnosticsLog::new(500);
    let diagnostics_started = Instant::now();
    for index in 0..10_000 {
        log.record(
            "error",
            "benchmark",
            &format!("code-{index}"),
            Some(
                "request failed https://pdm.example.test/x?signature=secret Bearer pdp_sess_token",
            ),
            Some("req-correlation"),
        );
    }
    let export_path = root.join("diagnostics-export.log");
    let export = log.export(&export_path).expect("diagnostics export");
    let diagnostics_ms = diagnostics_started.elapsed().as_secs_f64() * 1000.0;
    let exported_text = fs::read_to_string(&export_path).expect("read export");
    let diagnostics_safe = export.entries == 500
        && !exported_text.contains("pdp_sess_token")
        && !exported_text.contains("signature=secret");
    assert!(diagnostics_safe);
    let diagnostics_passed = diagnostics_ms <= 1000.0 && diagnostics_safe;
    failed |= !diagnostics_passed;
    emit(
        "diagnostics_10k_insert_export_ms",
        round2(diagnostics_ms),
        "ms",
        1000.0,
        diagnostics_passed,
        json!({"exported_entries": export.entries, "redacted": diagnostics_safe}),
    );

    // Workspace change detection over 1,000 tracked files.
    let workspace_root = workspace_fixture(&root, 1_000);
    let workspace_started = Instant::now();
    let workspace = Workspace::load(&workspace_root).expect("workspace load");
    let changes = workspace.detect_changes().expect("detect changes");
    let workspace_ms = workspace_started.elapsed().as_secs_f64() * 1000.0;
    assert!(changes.is_empty());
    let workspace_passed = workspace_ms <= 2000.0;
    failed |= !workspace_passed;
    emit(
        "workspace_detect_1000_files_ms",
        round2(workspace_ms),
        "ms",
        2000.0,
        workspace_passed,
        json!({"files": 1_000}),
    );

    // Large WorkItem JSON serialization sanity (1,000 items).
    let item = WorkItem {
        id: 1,
        repo_id: 1,
        number: 1,
        kind: "issue".to_string(),
        issue_type_slug: "defect".to_string(),
        title: "Benchmark".to_string(),
        body: "body".to_string(),
        state: "open".to_string(),
        author_id: 1,
        source_branch: String::new(),
        target_branch: String::new(),
        head_sha: String::new(),
        labels: vec!["mechanical".to_string()],
        fields: json!({"priority": "high"}),
        linked_paths: vec!["parts/a.FCStd".to_string()],
        attachments: Vec::new(),
        relations: Vec::new(),
        reviews: Vec::new(),
        mergeability: None,
        created_at: "now".to_string(),
        updated_at: "now".to_string(),
        closed_at: None,
    };
    let serialize_started = Instant::now();
    let serialized = serde_json::to_vec(&item).expect("serialize work item");
    for _ in 0..1_000 {
        let decoded: WorkItem = serde_json::from_slice(&serialized).expect("decode work item");
        assert_eq!(decoded.number, 1);
    }
    let serialize_ms = serialize_started.elapsed().as_secs_f64() * 1000.0;
    let serialize_passed = serialize_ms <= 1000.0;
    failed |= !serialize_passed;
    emit(
        "work_item_roundtrip_1000_ms",
        round2(serialize_ms),
        "ms",
        1000.0,
        serialize_passed,
        json!({"iterations": 1_000}),
    );

    match (rss_before, rss_kb()) {
        (Some(before), Some(after)) if after >= before => {
            let delta_kb = after - before;
            let passed = delta_kb <= 128 * 1024;
            failed |= !passed;
            emit(
                "rss_delta_kb",
                delta_kb as f64,
                "KiB",
                131_072.0,
                passed,
                json!({"scope": "headless-rust-core-benchmark", "rss_before_kb": before, "rss_after_kb": after}),
            );
        }
        _ => {
            emit(
                "rss_delta_kb",
                0.0,
                "KiB",
                131_072.0,
                true,
                json!({"scope": "unavailable-on-platform"}),
            );
        }
    }

    let _ = fs::remove_dir_all(&root);
    if failed {
        std::process::exit(1);
    }
}

fn round2(value: f64) -> f64 {
    (value * 100.0).round() / 100.0
}
