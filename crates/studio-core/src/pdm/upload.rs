//! Request bodies for uploads with signed URLs: read piece by piece, with an
//! exact length, and with a record of when data last moved.

use std::fs::File;
use std::io::{self, ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::{ready, Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use http_body::{Body, Frame, SizeHint};
use sha2::{Digest, Sha256};
use tokio::sync::mpsc;
use tokio::time::Instant;

use crate::error::PdmError;

const CHUNK_BYTES: usize = 64 * 1024;
/// Pieces that may wait between the disk and the network.
const CHUNKS_AHEAD: usize = 2;

/// Why a file could not be uploaded.
#[derive(Debug, Clone, PartialEq)]
pub enum FileUploadError {
    Transfer(PdmError),
    /// The file no longer has the size or SHA-256 it had before the upload.
    Changed,
    Read(ErrorKind),
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Failure of the file behind an upload. The network only sees a broken body.
#[derive(Debug, Clone, Default)]
pub(super) struct FileFailure(Arc<Mutex<Option<FileUploadError>>>);

impl FileFailure {
    pub(super) fn take(&self) -> Option<FileUploadError> {
        lock(&self.0).take()
    }
}

/// When the network last took a piece, and whether it took the last one.
#[derive(Debug, Clone)]
pub(super) struct UploadProgress(Arc<Mutex<(Instant, bool)>>);

/// What an upload waits for now: until when, and the error after that.
pub(super) struct Waiting {
    pub(super) deadline: Instant,
    pub(super) error: PdmError,
}

impl UploadProgress {
    fn moved(&self, finished: bool) {
        *lock(&self.0) = (Instant::now(), finished);
    }

    pub(super) fn waiting(&self, stall: Duration, answer: Duration) -> Waiting {
        let (moved, finished) = *lock(&self.0);
        if finished {
            Waiting {
                deadline: moved + answer,
                error: PdmError::UploadAnswerTimeout { limit: answer },
            }
        } else {
            Waiting {
                deadline: moved + stall,
                error: PdmError::TransferStalled {
                    operation: "upload",
                    limit: stall,
                },
            }
        }
    }
}

enum Source {
    Memory(Bytes),
    File(mpsc::Receiver<Bytes>),
}

pub(super) struct UploadBody {
    source: Source,
    remaining: u64,
    progress: UploadProgress,
}

impl UploadBody {
    fn new(source: Source, size: u64) -> Self {
        Self {
            source,
            remaining: size,
            progress: UploadProgress(Arc::new(Mutex::new((Instant::now(), size == 0)))),
        }
    }

    pub(super) fn from_bytes(bytes: Bytes) -> Self {
        let size = bytes.len() as u64;
        Self::new(Source::Memory(bytes), size)
    }

    /// Read `size` bytes of a file on a blocking thread, a few pieces ahead of
    /// the network. The last piece is only given out when the whole file still
    /// has the expected SHA-256 and size.
    pub(super) fn from_file(path: &Path, sha256: &str, size: u64) -> (Self, FileFailure) {
        let failure = FileFailure::default();
        let (sender, receiver) = mpsc::channel(CHUNKS_AHEAD);
        if size > 0 {
            let (path, sha256) = (path.to_path_buf(), sha256.to_string());
            let failure = failure.clone();
            tokio::task::spawn_blocking(move || {
                // The failure is stored before the sender goes away.
                if let Err(error) = send_file(path, &sha256, size, &sender) {
                    *lock(&failure.0) = Some(error);
                }
            });
        }
        (Self::new(Source::File(receiver), size), failure)
    }

    pub(super) fn remaining(&self) -> u64 {
        self.remaining
    }

    pub(super) fn progress(&self) -> UploadProgress {
        self.progress.clone()
    }
}

fn send_file(
    path: PathBuf,
    sha256: &str,
    size: u64,
    sender: &mpsc::Sender<Bytes>,
) -> Result<(), FileUploadError> {
    let failed = |error: io::Error| FileUploadError::Read(error.kind());
    let mut file = File::open(path).map_err(failed)?;
    let mut hasher = Sha256::new();
    let mut left = size;
    while left > 0 {
        let mut chunk = Vec::with_capacity(CHUNK_BYTES);
        let read = (&mut file)
            .take(left.min(CHUNK_BYTES as u64))
            .read_to_end(&mut chunk)
            .map_err(failed)?;
        if read == 0 {
            return Err(FileUploadError::Changed);
        }
        hasher.update(&chunk);
        left -= read as u64;
        if left == 0 {
            let longer = file.read(&mut [0u8; 1]).map_err(failed)? > 0;
            if longer || hex::encode(hasher.finalize_reset()) != sha256 {
                return Err(FileUploadError::Changed);
            }
        }
        if sender.blocking_send(Bytes::from(chunk)).is_err() {
            // The upload ended for another reason; that one is reported.
            return Ok(());
        }
    }
    Ok(())
}

impl Body for UploadBody {
    type Data = Bytes;
    type Error = io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, io::Error>>> {
        if self.remaining == 0 {
            return Poll::Ready(None);
        }
        let chunk = match &mut self.source {
            Source::Memory(bytes) => bytes.split_to(bytes.len().min(CHUNK_BYTES)),
            Source::File(chunks) => match ready!(chunks.poll_recv(context)) {
                Some(chunk) => chunk,
                None => return Poll::Ready(Some(Err(io::Error::other("upload file failed")))),
            },
        };
        self.remaining = self.remaining.saturating_sub(chunk.len() as u64);
        self.progress.moved(self.remaining == 0);
        Poll::Ready(Some(Ok(Frame::data(chunk))))
    }

    fn is_end_stream(&self) -> bool {
        self.remaining == 0
    }

    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.remaining)
    }
}
