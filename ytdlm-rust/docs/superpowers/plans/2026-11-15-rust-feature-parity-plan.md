# Rust Feature Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore the identified JavaScript gateway contracts and expose Rust progress and loop notifications.

**Architecture:** Enrich `TrackInfo` from the already-resolved Innertube format, normalize legacy HTTP query values at the server boundary, and derive responses from shared helpers. Add coalescing Tokio watch channels for progress and loop state, plus a callback worker that cannot block the SABR task; preserve stream bytes and cancellation semantics.

**Tech Stack:** Rust 2024, Tokio, Axum, Serde, broadcast channels, existing mock HTTP tests.

**Spec:** `docs/superpowers/specs/2026-11-15-rust-feature-parity-design.md`

## Global Constraints

- Preserve the workspace's Rust 2024 edition and MSRV 1.89.
- Do not add a mandatory runtime dependency.
- Keep stream buffering bounded and cancellation responsive.
- Keep the existing Rust HTTP response fields while adding JavaScript-compatible fields.

## Review Focus

- Numeric booleans and aliases: `guest=1`, `loop=1`, `tape=1`, `rate=1.25`, `startTimeMs=500`; test parser behavior.
- Missing playback metadata: resolved fields must survive into `TrackInfo` JSON and HTTP headers; test complete metadata serialization and header derivation.
- Progress listener stalls: a slow callback must not block media streaming or grow an unbounded queue; test watch coalescing and callback delivery.
- Loop notifications: the latest successful loop count remains observable independently of progress updates; test loop state publication.
- Empty or unknown search query and root health path: return the documented status/shape; test local router responses.
- HEAD and OPTIONS requests: HEAD resolves metadata without consuming the media stream and OPTIONS bypasses API-key checks with the documented CORS headers; test router behavior.
- Multi-track stream targets: comma-separated targets emit only audio bytes while lifecycle events stay internal; test the adapter with synthetic events.

---

### Task 1: Restore gateway response compatibility

**Files:** `sdks/rust/src/model.rs`, `sdks/rust/src/innertube.rs`, `sdks/rust/src/server.rs`, `sdks/rust/tests/server.rs`, `sdks/rust/tests/model_defaults.rs`

**Interfaces:** `TrackInfo` gains URL, duration seconds, MIME type, bitrate, sample rate, channels, preserve-pitch, speed filter, and filename fields. Server query parsing accepts the legacy aliases; `/search` returns `{query, results}`, `/info` includes `streamUrl`, `/` aliases `/health`, and `/stream` includes the exact nine legacy audio metadata headers plus existing Rust headers. CORS is applied to every response, OPTIONS is handled before API-key checks, HEAD returns headers from resolved metadata, and comma-separated stream targets use `ContinuousAudioStream`.

- [x] Write failing tests for complete track metadata serialization, legacy boolean/query aliases, health/search response shapes, exact stream header values, CORS preflight, HEAD, and multi-track byte adaptation.
- [x] Run the focused tests and verify they fail on the missing fields/behavior.
- [x] Implement metadata derivation and shared server parsing/response helpers.
- [x] Run the focused tests and verify they pass.

### Task 2: Add Rust stream progress and loop events

**Files:** `sdks/rust/src/model.rs`, `sdks/rust/src/sabr/stream.rs`, `sdks/rust/src/sabr/mod.rs`, `sdks/rust/src/lib.rs`, `sdks/rust/src/transcode.rs`, `sdks/rust/tests/`

**Interfaces:** Add `AudioProgress`, `AudioLoopEvent`, `AudioStream::subscribe_progress`, `AudioStream::subscribe_loop_events`, and `YtdlmClient::stream_audio_with_progress<F>`. Progress reports source buffered time, source duration, integer percent, emitted bytes, and itag once per emitted cluster through a watch channel and optional callback worker. Loop events include the latest iteration number and resolved `TrackInfo` through an independent watch channel; transcoding preserves both senders.

- [x] Write failing tests for cluster progress values, callback delivery and coalescing, independent loop subscription, and loop iteration publication.
- [x] Run focused tests and verify they fail because the API and notifications are absent.
- [x] Implement the typed API and non-blocking event publication at the SABR worker's cluster and loop boundaries.
- [x] Run focused tests and verify they pass.

### Task 3: Document and verify compatibility

**Files:** `README.md`, `docs/superpowers/plans/2026-11-15-rust-feature-parity-plan.md`, `.superpowers/sdd/2026-11-15-rust-feature-parity-plan/progress.md`

- [x] Document the Rust progress callback, watch subscriptions, metadata fields, and compatible gateway query/response contract.
- [x] Run `cargo fmt --all -- --check`, `cargo test --workspace --all-features`, `cargo check --workspace --all-features`, and `cargo build --workspace --release`.
- [x] Record results and remaining limits, including lack of a deterministic live YouTube integration test.
