# ADR 0004: Local Content-Addressed Cache with Integrity and Pin-Aware GC

- Status: Accepted
- Date: 2026-12-26

## Context

Studio must avoid re-downloading unchanged CAD binaries and artifacts on every
open. The PDM design contract defines a local SHA-256 content cache at
`~/.parametron/cache/<sha256>`. The cache must be fast, crash-safe, safe under
concurrent downloads, verify integrity before use/promotion, detect/repair
corruption, support checkout hit/miss reporting, and reclaim bounded disk space
without deleting files used by active workspaces.

## Decision

- **Layout/config (`CacheConfig`, `ContentCache` in `crates/studio-core/src/cache.rs`):**
  - Canonical root is `<home>/.parametron/cache` (`HOME`/`USERPROFILE`), with
    `cache_root_in_home`/`default_cache_root` helpers and explicit
    `CacheConfig::new(root)` override for tests/config.
  - Object path is `<root>/<64-lowercase-hex-sha256>`; invalid digests fail
    `invalid_cache_digest`.
  - Bounded defaults: `max_bytes = 10 GiB` (`DEFAULT_CACHE_MAX_BYTES`) and
    stale temp age `24h` (`DEFAULT_TEMP_MAX_AGE`), overridable via
    `CacheConfig`/`GcOptions`.
- **Atomic integrity writes:**
  - Objects are written to `.tmp-*` temp files in the same cache root, hashed
    with SHA-256 while streaming/writing, verified for expected size/digest,
    `fsync`ed, atomically renamed into `<root>/<sha256>`, and parent directory
    `fsync`ed where supported.
  - `put_bytes` verifies digest before promotion; `ensure_downloaded` streams
    presigned GET chunks through `PdmClient::presigned_get_stream` directly to
    the temp file (no whole-object buffering), verifying size/digest before
    promotion. Failures and interrupted downloads remove temp state via guard.
  - Existing valid entries are immutable and returned without overwrite;
    corrupt entries are detected by size/SHA-256 verification, removed, and
    repaired by `ensure_downloaded`.
  - Per-digest `tokio::sync::Mutex` locks serialize concurrent put/download
    operations for the same digest without blocking unrelated objects.
- **Lookup/stat/read/reporting:**
  - `lookup` verifies existing entries and returns `Hit`, `Miss`, or
    `CorruptRemoved`; `stat` exposes metadata without hashing; `read` returns
    verified bytes or deterministic `cache_entry_not_found`/`corrupt_cache_entry`.
  - `present_digests` reports verified cached SHA list sorted deterministically
    for checkout flows (corrupt entries removed/omitted); `ensure_downloaded`
    returns `CacheDownloadOutcome { entry, hit, repaired_corrupt, bytes_downloaded }`.
  - PDM presigned transfer helper retains no bearer auth and redacts URLs/query
    strings from errors; cache errors preserve underlying stable PDM codes via
    `CacheError::Download`.
- **Cleaning (Studio #95):**
  - **When:** the desktop app calls `gc` in the background when it starts, and
    after each checkout, also one that failed or that appended files. Never twice
    at once: a wish that comes meanwhile is answered by one more run. Nothing
    waits for it.
  - **What goes:** the entries that were not used for the longest time, until
    `max_bytes` is met, and `.tmp-*` files older than the temp age. The modified
    time of an entry is the time of its last use: a verified hit sets it.
  - **Files in use stay:** `ensure_downloaded` keeps its entry from GC from
    before the lookup until the returned `CacheDownloadOutcome` is dropped. A
    checkout, a preview and an attachment download keep it until the file has
    been copied or read. This is in memory only, so nothing is left after a
    crash. A checkout can be larger than the limit: the cache is above it for
    that time.
  - **Cheap:** `gc` decides by size and time and reads no entry. A damaged entry
    is found when it is used.
  - **Problems:** a file that cannot be removed is counted in `failed_removals`
    and left for the next time. The app writes the number to the diagnostics log.
  - **Limit:** a second Studio of the same user does not know what the first one
    uses. Files that were just downloaded are the last to go, so this only
    matters when a running checkout alone fills the cache.
- **Pins:**
  - Digests can be pinned via `pin`/`pin_many`/`unpin`; the app does not use
    this. Pins are persisted atomically in
    `<root>/.parametron-cache-pins.json` (ignored by
    object stats/GC) so pins survive restarts; invalid pin files fail closed
    with `invalid_cache_pin_file`.
  - Pinned entries are never deleted even if they alone exceed the bound
    (reported via `skipped_pinned`).
  - `stats` and `CacheGcReport` expose deterministic entry/byte/pin/temp counts
    and removal counters.
- **Tests:** hermetic cache unit tests cover canonical root/path resolution,
  atomic writes, checksum/size mismatch rejection without final/temp residue,
  corruption detection/removal/repair, concurrent writers, presigned download
  hit/miss/repair without bearer headers, interrupted-download cleanup, GC
  retention/last use/files in use/pinning/temp cleanup and pin persistence, invalid pin file
  fail-closed, present-digest reporting, and a 2 MiB streaming/performance
  sanity check (generous threshold; detailed budgets remain T10).

## Consequences and boundaries

Cache is local-file-only, does not own PDM storage/S3 signing or object
mutation, and does not implement checkout/check-in UI (T6) or future viewers.
Working folders have their own copies and are never touched by GC. Cache root
configuration and quota policy are owned here; detailed desktop performance budgets/benchmarks
remain T10.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Local Development](../development/local-development.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0002: Typed PDM API Client, Configuration, and Error Boundary](0002-pdm-api-client-boundary.md)
- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
