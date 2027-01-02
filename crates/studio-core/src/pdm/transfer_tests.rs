//! Time rules of uploads and downloads with signed URLs, against a local server
//! that is slow, stands still, or refuses. Also the longer limit for the answer
//! to a check-in and a merge.

use std::collections::HashMap;
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use sha2::{Digest, Sha256};

use crate::auth::static_token_provider;
use crate::cache::ContentCache;
use crate::config::PdmClientConfig;
use crate::error::PdmError;
use crate::pdm::model::{CheckinRequest, CheckoutRequest, ReleasePullRequestRequest};
use crate::pdm::tests::{FakeResponse, FakeServer};
use crate::pdm::{FileUploadError, PdmClient};

const REQUEST_LIMIT: Duration = Duration::from_millis(300);
const STALL_LIMIT: Duration = Duration::from_millis(600);
/// Windows tries a closed local port for about 2 seconds before it gives up.
const REFUSED_LIMIT: Duration = Duration::from_secs(10);
const ANSWER_LIMIT: Duration = Duration::from_millis(1800);
/// Only ends a test that hangs. A busy computer is allowed to be slow.
const HANG_LIMIT: Duration = Duration::from_secs(60);
const STEP: Duration = Duration::from_millis(20);

/// One accepted request: the headers are read, the body is still in the socket.
struct Connection {
    stream: TcpStream,
    headers: HashMap<String, String>,
    early_body: Vec<u8>,
}

impl Connection {
    fn content_length(&self) -> usize {
        self.headers["content-length"].parse().expect("length")
    }

    /// Read the body in pieces with a pause before each one. Returns what came.
    fn read_body(&mut self, piece: usize, pause: Duration) -> Vec<u8> {
        let mut body = std::mem::take(&mut self.early_body);
        let length = self.content_length();
        let mut buffer = vec![0u8; piece];
        while body.len() < length {
            thread::sleep(pause);
            let wanted = piece.min(length - body.len());
            match self.stream.read(&mut buffer[..wanted]) {
                Ok(0) | Err(_) => break,
                Ok(read) => body.extend_from_slice(&buffer[..read]),
            }
        }
        body
    }

    fn answer(&mut self, status: &str, body: &[u8]) {
        let head = format!(
            "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let _ = self.stream.write_all(head.as_bytes());
        let _ = self.stream.write_all(body);
    }
}

/// Serve exactly one connection with `handle` and give its result back.
fn serve_once<T: Send + 'static>(
    handle: impl FnOnce(Connection) -> T + Send + 'static,
) -> (String, mpsc::Receiver<T>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let base_url = format!("http://{}", listener.local_addr().expect("address"));
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let (mut stream, _) = listener.accept().expect("accept");
        let mut data = Vec::new();
        let mut buffer = [0u8; 4096];
        let end = loop {
            if let Some(end) = data.windows(4).position(|window| window == b"\r\n\r\n") {
                break end;
            }
            let read = stream.read(&mut buffer).expect("read head");
            assert!(read > 0, "request ended inside its headers");
            data.extend_from_slice(&buffer[..read]);
        };
        let head = String::from_utf8_lossy(&data[..end]).to_string();
        let mut lines = head.split("\r\n");
        let _request_line = lines.next();
        let headers = lines
            .filter_map(|line| line.split_once(':'))
            .map(|(name, value)| (name.to_ascii_lowercase(), value.trim().to_string()))
            .collect();
        let result = handle(Connection {
            stream,
            headers,
            early_body: data[end + 4..].to_vec(),
        });
        let _ = sender.send(result);
    });
    (base_url, receiver)
}

fn client(base_url: &str) -> PdmClient {
    client_with_stall_limit(base_url, STALL_LIMIT)
}

fn client_with_stall_limit(base_url: &str, stall_limit: Duration) -> PdmClient {
    let config = PdmClientConfig::builder(base_url)
        .allow_insecure_http(true)
        .request_timeout(REQUEST_LIMIT)
        .transfer_stall_timeout(stall_limit)
        .upload_answer_timeout(ANSWER_LIMIT)
        .long_answer_timeout(ANSWER_LIMIT)
        .build()
        .expect("config");
    PdmClient::new(config, static_token_provider("pdp_api_transfer")).expect("client")
}

fn content(size: usize) -> Vec<u8> {
    (0..size).map(|index| (index % 251) as u8).collect()
}

fn sha(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn signed_url(base_url: &str) -> String {
    format!("{base_url}/object?signature=secret-value")
}

fn assert_no_secret(error: &(impl std::fmt::Display + std::fmt::Debug)) {
    let text = format!("{error} {error:?}");
    assert!(!text.contains("signature"), "{text}");
    assert!(!text.contains("secret-value"), "{text}");
    assert!(!text.contains("127.0.0.1"), "{text}");
}

struct TestDir(PathBuf);

impl TestDir {
    fn new(tag: &str) -> Self {
        let path = std::env::temp_dir().join(format!(
            "parametron-studio-transfer-{tag}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create test dir");
        Self(path)
    }

    fn file(&self, bytes: &[u8]) -> PathBuf {
        let path = self.0.join("part.FCStd");
        fs::write(&path, bytes).expect("write file");
        path
    }
}

impl Drop for TestDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

async fn put_file(
    base_url: &str,
    path: &Path,
    sha256: &str,
    size: usize,
) -> Result<(), FileUploadError> {
    client(base_url)
        .presigned_put_file(&signed_url(base_url), path, sha256, size as u64, None)
        .await
}

#[tokio::test]
async fn slow_upload_that_keeps_moving_outlives_the_request_limit() {
    let bytes = content(16 * 1024 * 1024);
    let (base_url, received) = serve_once(|mut connection| {
        let body = connection.read_body(256 * 1024, STEP);
        connection.answer("200 OK", b"{}");
        body
    });
    let started = Instant::now();
    client(&base_url)
        .presigned_put(&signed_url(&base_url), &bytes, None)
        .await
        .expect("slow upload");
    assert!(started.elapsed() > REQUEST_LIMIT * 2);
    assert!(received.recv().expect("body") == bytes);
}

#[tokio::test]
async fn slow_download_that_keeps_moving_outlives_the_request_limit() {
    let bytes = content(40 * 1024);
    let sent = bytes.clone();
    let (base_url, _done) = serve_once(move |mut connection| {
        let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", sent.len());
        connection.stream.write_all(head.as_bytes()).expect("head");
        for piece in sent.chunks(1024) {
            thread::sleep(STEP);
            if connection.stream.write_all(piece).is_err() {
                return;
            }
        }
    });
    let started = Instant::now();
    let downloaded = client(&base_url)
        .presigned_get(&signed_url(&base_url))
        .await
        .expect("slow download");
    assert!(started.elapsed() > REQUEST_LIMIT * 2);
    assert!(downloaded == bytes);
}

#[tokio::test]
async fn slow_file_upload_is_streamed_with_its_exact_length_and_no_token() {
    let dir = TestDir::new("slow-file");
    let bytes = content(16 * 1024 * 1024 + 7);
    let path = dir.file(&bytes);
    let (base_url, received) = serve_once(|mut connection| {
        let body = connection.read_body(256 * 1024, STEP);
        connection.answer("200 OK", b"{}");
        (connection.headers, body)
    });
    let started = Instant::now();
    put_file(&base_url, &path, &sha(&bytes), bytes.len())
        .await
        .expect("slow file upload");
    assert!(started.elapsed() > REQUEST_LIMIT * 2);
    let (headers, body) = received.recv().expect("request");
    assert_eq!(headers["content-length"], bytes.len().to_string());
    assert!(!headers.contains_key("transfer-encoding"));
    assert!(!headers.contains_key("authorization"));
    assert!(body == bytes);
}

#[tokio::test]
async fn empty_file_is_uploaded_with_content_length_zero() {
    let dir = TestDir::new("empty");
    let path = dir.file(b"");
    let (base_url, received) = serve_once(|mut connection| {
        connection.answer("200 OK", b"{}");
        connection.headers
    });
    put_file(&base_url, &path, &sha(b""), 0)
        .await
        .expect("empty upload");
    let headers = received.recv().expect("headers");
    assert_eq!(headers["content-length"], "0");
    assert!(!headers.contains_key("transfer-encoding"));
}

#[tokio::test(flavor = "multi_thread")]
async fn upload_that_stands_still_stops_and_frees_the_connection() {
    let dir = TestDir::new("stalled-upload");
    let bytes = content(16 * 1024 * 1024);
    let path = dir.file(&bytes);
    let (go_on, wait) = mpsc::channel::<()>();
    let (base_url, received) = serve_once(move |mut connection| {
        // Nothing is read until the client has given up.
        let _ = wait.recv();
        connection.read_body(1024 * 1024, Duration::ZERO).len()
    });
    let started = Instant::now();
    let digest = sha(&bytes);
    let upload = put_file(&base_url, &path, &digest, bytes.len());
    let error = tokio::time::timeout(HANG_LIMIT, upload)
        .await
        .expect("the upload stops")
        .expect_err("stalled upload");
    let FileUploadError::Transfer(error) = error else {
        panic!("unexpected error: {error:?}");
    };
    assert!(started.elapsed() >= STALL_LIMIT);
    // The code says that it was this limit and not the one for the answer.
    assert_eq!(error.code(), "transfer_stalled");
    assert!(error.to_string().starts_with("The upload stopped"));
    assert_no_secret(&error);
    go_on.send(()).expect("server");
    let read = received
        .recv_timeout(HANG_LIMIT)
        .expect("the connection is closed");
    assert!(read < bytes.len());
}

#[tokio::test]
async fn download_that_stands_still_stops_and_leaves_no_file() {
    let dir = TestDir::new("stalled-download");
    let bytes = content(64 * 1024);
    let sent = bytes[..32 * 1024].to_vec();
    let (base_url, _done) = serve_once(move |mut connection| {
        let head = "HTTP/1.1 200 OK\r\nContent-Length: 65536\r\n\r\n";
        connection.stream.write_all(head.as_bytes()).expect("head");
        connection.stream.write_all(&sent).expect("half");
        let _ = connection.stream.read(&mut [0u8; 1]);
    });
    let cache = ContentCache::with_root(dir.0.join("cache")).expect("cache");
    let started = Instant::now();
    let error = cache
        .ensure_downloaded(
            &client(&base_url),
            &sha(&bytes),
            Some(bytes.len() as u64),
            &signed_url(&base_url),
        )
        .await
        .expect_err("stalled download");
    assert!(started.elapsed() >= STALL_LIMIT);
    assert_eq!(error.code(), "transfer_stalled");
    assert!(error.to_string().contains("The download stopped"));
    assert_no_secret(&error);
    assert_eq!(fs::read_dir(cache.root()).expect("cache").count(), 0);
}

#[tokio::test]
async fn download_without_any_answer_stops() {
    let (base_url, _done) = serve_once(|mut connection| {
        let _ = connection.stream.read(&mut [0u8; 1]);
    });
    let error = client(&base_url)
        .presigned_get(&signed_url(&base_url))
        .await
        .expect_err("no answer");
    assert_eq!(error.code(), "transfer_stalled");
}

#[tokio::test]
async fn answer_to_an_upload_has_its_own_limit() {
    let late = |pause: Duration| {
        serve_once(move |mut connection| {
            connection.read_body(1024, Duration::ZERO);
            thread::sleep(pause);
            connection.answer("200 OK", b"{}");
        })
    };
    let (base_url, _done) = late(STALL_LIMIT + Duration::from_millis(300));
    client(&base_url)
        .presigned_put(&signed_url(&base_url), b"small", None)
        .await
        .expect("answer after the stall limit");

    let (base_url, _done) = late(ANSWER_LIMIT * 2);
    let error = client(&base_url)
        .presigned_put(&signed_url(&base_url), b"small", None)
        .await
        .expect_err("no answer in time");
    assert_eq!(
        error,
        PdmError::UploadAnswerTimeout {
            limit: ANSWER_LIMIT
        }
    );
    assert_eq!(error.code(), "upload_answer_timeout");
    assert_no_secret(&error);
}

#[tokio::test]
async fn transfers_stop_when_the_connection_cannot_be_made() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let base_url = format!("http://{}", listener.local_addr().expect("address"));
    drop(listener);
    let url = signed_url(&base_url);
    let client = client_with_stall_limit(&base_url, REFUSED_LIMIT);
    let upload = client.presigned_put(&url, b"data", None).await;
    let download = client.presigned_get(&url).await;
    for error in [upload.expect_err("upload"), download.expect_err("download")] {
        assert_eq!(error.code(), "presigned_transfer_failed");
        assert!(error.is_retryable());
        assert_no_secret(&error);
    }
}

#[tokio::test]
async fn file_that_no_longer_matches_is_never_sent_completely() {
    let dir = TestDir::new("changed");
    let before = content(300 * 1024);
    let mut same_size = before.clone();
    same_size[299 * 1024] ^= 1;
    let mut longer = before.clone();
    longer.push(1);
    let shorter = before[..200 * 1024].to_vec();
    for after in [same_size, longer, shorter] {
        let path = dir.file(&after);
        let (base_url, received) =
            serve_once(|mut connection| connection.read_body(64 * 1024, Duration::ZERO).len());
        let error = put_file(&base_url, &path, &sha(&before), before.len()).await;
        assert_eq!(error, Err(FileUploadError::Changed));
        // The client can stop before its headers are out. Then nothing arrived.
        assert!(received.recv().unwrap_or(0) < before.len());
    }
    let missing = dir.0.join("missing.FCStd");
    // The server waits until the client has closed the connection.
    let (base_url, _done) =
        serve_once(|mut connection| connection.read_body(1024, Duration::ZERO).len());
    assert_eq!(
        put_file(&base_url, &missing, &sha(&before), before.len()).await,
        Err(FileUploadError::Read(ErrorKind::NotFound))
    );
}

/// Highest memory use of this process so far, in bytes.
#[cfg(target_os = "linux")]
fn peak_memory() -> u64 {
    let status = fs::read_to_string("/proc/self/status").expect("status");
    let line = status
        .lines()
        .find(|line| line.starts_with("VmHWM:"))
        .expect("VmHWM");
    let kib: u64 = line
        .split_whitespace()
        .nth(1)
        .and_then(|value| value.parse().ok())
        .expect("KiB");
    kib * 1024
}

/// Answers every request after `delay`, as a server that works on it.
fn slow_server(delay: Duration) -> FakeServer {
    FakeServer::start(move |request| {
        let body = if request.path.ends_with("/checkin") {
            serde_json::json!({
                "repo_id": 7, "branch": "main", "base_commit_sha": "base-1",
                "commit_sha": "commit-2", "request_hash": "hash",
                "idempotency_key": "key", "changed_paths": ["a.FCStd"]
            })
        } else {
            serde_json::json!({
                "id": 201, "repo_id": 7, "number": 5, "kind": "pr",
                "title": "Brake fix", "state": "released"
            })
        };
        FakeResponse::json(200, body).delayed(delay)
    })
}

fn checkin_request() -> CheckinRequest {
    CheckinRequest {
        branch: Some("main".to_string()),
        base_commit_sha: "base-1".to_string(),
        idempotency_key: "key".to_string(),
        changes: Vec::new(),
        request_hash: None,
        message: None,
    }
}

#[tokio::test]
async fn slow_answers_to_a_checkin_and_a_merge_are_waited_for() {
    let server = slow_server(REQUEST_LIMIT * 3);
    let client = client(&server.base_url);
    let checkin = client.checkin(7, &checkin_request()).await;
    assert_eq!(checkin.expect("slow check-in").commit_sha, "commit-2");
    let merge = client
        .release_pull_request(7, 5, &ReleasePullRequestRequest { resolution: None })
        .await;
    assert_eq!(merge.expect("slow merge").state, "released");
}

#[tokio::test]
async fn a_checkin_without_an_answer_ends_at_its_own_limit() {
    let server = slow_server(ANSWER_LIMIT * 2);
    let started = Instant::now();
    let error = client(&server.base_url)
        .checkin(7, &checkin_request())
        .await
        .expect_err("no answer");
    assert_eq!(error.code(), "request_timeout");
    assert!(started.elapsed() >= ANSWER_LIMIT);
    assert!(started.elapsed() < ANSWER_LIMIT * 2);
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn other_requests_keep_the_short_limit() {
    let server = slow_server(REQUEST_LIMIT * 3);
    let request = CheckoutRequest {
        scope: None,
        branch: None,
        paths: Vec::new(),
        partial: None,
        create_branch: None,
        start_point: None,
    };
    let started = Instant::now();
    let error = client(&server.base_url)
        .checkout(7, &request)
        .await
        .expect_err("short limit");
    assert_eq!(error.code(), "request_timeout");
    assert!(started.elapsed() < REQUEST_LIMIT * 3);
}

/// Run alone and optimized; see docs/development/testing-strategy.md.
#[cfg(target_os = "linux")]
#[tokio::test]
#[ignore = "opt-in; requires PARAMETRON_LARGE_TRANSFER=1 and about 2 GiB of disk space"]
async fn large_file_moves_in_both_directions_with_flat_memory() {
    const SIZE: u64 = 1536 * 1024 * 1024;
    const PIECE: usize = 1024 * 1024;
    if std::env::var("PARAMETRON_LARGE_TRANSFER").as_deref() != Ok("1") {
        return;
    }
    let dir = TestDir::new("large");
    let path = dir.0.join("large.FCStd");
    fs::File::create(&path)
        .and_then(|file| file.set_len(SIZE))
        .expect("sparse file");
    let mut hasher = Sha256::new();
    let zeros = vec![0u8; PIECE];
    for _ in 0..SIZE / PIECE as u64 {
        hasher.update(&zeros);
    }
    let digest = hex::encode(hasher.finalize());
    let before = peak_memory();

    let (base_url, received) = serve_once(|mut connection| {
        let mut left = connection.content_length() - connection.early_body.len();
        let mut buffer = vec![0u8; PIECE];
        while left > 0 {
            match connection.stream.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(read) => left -= read,
            }
        }
        connection.answer("200 OK", b"{}");
        left
    });
    put_file(&base_url, &path, &digest, SIZE as usize)
        .await
        .expect("large upload");
    assert_eq!(received.recv().expect("left"), 0);

    let (base_url, _done) = serve_once(|mut connection| {
        let head = format!("HTTP/1.1 200 OK\r\nContent-Length: {SIZE}\r\n\r\n");
        connection.stream.write_all(head.as_bytes()).expect("head");
        let zeros = vec![0u8; PIECE];
        for _ in 0..SIZE / PIECE as u64 {
            connection.stream.write_all(&zeros).expect("piece");
        }
    });
    let cache = ContentCache::with_root(dir.0.join("cache")).expect("cache");
    let outcome = cache
        .ensure_downloaded(
            &client(&base_url),
            &digest,
            Some(SIZE),
            &signed_url(&base_url),
        )
        .await
        .expect("large download");
    assert_eq!(outcome.bytes_downloaded, SIZE);

    let growth = peak_memory() - before;
    println!("memory growth: {} KiB", growth / 1024);
    assert!(growth < 32 * 1024 * 1024, "memory grew by {growth} bytes");
}
