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
- **Pins and GC:**
  - Active-workspace digests are pinned via `pin`/`pin_many`/`unpin`,
    persisted atomically in `<root>/.parametron-cache-pins.json` (ignored by
    object stats/GC) so pins survive restarts; invalid pin files fail closed
    with `invalid_cache_pin_file`.
  - `gc` removes stale `.tmp-*` files, removes unpinned corrupt entries, and
    evicts oldest-unpinned entries (modified-time order, digest tiebreak) until
    `max_bytes`/configured bound is met. Pinned entries are never deleted even
    if they alone exceed the bound (reported via `skipped_pinned`).
  - `stats` and `CacheGcReport` expose deterministic entry/byte/pin/temp counts
    and removal counters.
- **Tests:** hermetic cache unit tests cover canonical root/path resolution,
  atomic writes, checksum/size mismatch rejection without final/temp residue,
  corruption detection/removal/repair, concurrent writers, presigned download
  hit/miss/repair without bearer headers, interrupted-download cleanup, GC
  retention/pinning/corrupt/temp cleanup and pin persistence, invalid pin file
  fail-closed, present-digest reporting, and a 2 MiB streaming/performance
  sanity check (generous threshold; detailed budgets remain T10).

## Consequences and boundaries

Cache is local-file-only, does not own PDM storage/S3 signing or object
mutation, and does not implement checkout/check-in UI (T6) or future viewers.
Checkout flows must pin active workspace digests before GC can run; manual/GC
eviction respects pins and active workspace safety. Cache root configuration
and quota policy are owned here; detailed desktop performance budgets/benchmarks
remain T10.

## Related architecture

- [Architecture and Invariants](../development/architecture.md)
- [Local Development](../development/local-development.md)
- [Testing Strategy](../development/testing-strategy.md)
- [ADR 0002: Typed PDM API Client, Configuration, and Error Boundary](0002-pdm-api-client-boundary.md)
- [PDM Design Manifest](https://github.com/parametron-io/parametron-docs/blob/main/docs/pdm/manifest.md)
