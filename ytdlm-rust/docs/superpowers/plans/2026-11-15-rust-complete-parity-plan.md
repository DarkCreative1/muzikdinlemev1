# Complete Rust Behavior Parity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close all identified behavior gaps between the Rust workspace and the checked-in ytdlm engine, CLI, gateway, test harness, and Discord music manager.

**Architecture:** Keep the async Rust engine and its bounded streaming architecture. Align resolver/protocol semantics, add compatible option-based APIs, and expose progress and manager events without requiring a Discord runtime in the default build.

**Tech Stack:** Rust 2024, Tokio, reqwest, Axum, Clap, embedded QuickJS, existing WebM/UMP modules.

**Spec:** `docs/superpowers/specs/2026-11-15-rust-complete-parity-design.md`

## Global Constraints

- Preserve Rust 2024 and MSRV 1.89.
- Do not add a mandatory runtime dependency.
- Keep normal live stream and download memory bounded by configured buffers, current response/cluster, and cue metadata.
- Guest requests must not carry account tokens or cookies.
- Keep media/JSON output on stdout and progress/diagnostics on stderr.
- Keep the original JavaScript implementation in place; do not publish or push.

## Review Focus

- Player rotation and missing player metadata: send the current signature timestamp and resolve relative/fallback player URLs; test with synthetic `iframe_api` and TV responses.
- Authentication and guest isolation: legacy auth paths, env overrides, multi-token rotation, and no account headers on guest; test using local fixtures.
- Sparse or out-of-order SABR media: request missing time ranges and retain seekable download cues; test recovered clusters.
- User-facing compatibility: CLI routing/aliases/JSON, gateway env/errors, and stream URL options; test exact parser and router responses.
- Slow consumers and long playback: callbacks, continuous events, and loop notifications must not block media workers or silently collapse distinct lifecycle events; test coalescing only where the API promises state.

---

### Task 1: Close public model and option gaps

**Files:** `sdks/rust/src/model.rs`, `sdks/rust/src/lib.rs`, `sdks/rust/tests/model_defaults.rs`

- [x] Add URL to `SearchResult`, legacy 249/250 format choices/fallback semantics, per-call OAuth token and FFmpeg path options, and a public in-memory download result type.
- [x] Add tests for old JSON deserialization defaults, search URL serialization, and option secrecy/defaults.
- [x] Run the focused model tests and verify the new cases fail before implementation.
- [x] Implement the model/API types and keep existing `StreamOptions` callers source-compatible with `Default` updates.
- [x] Run focused model tests and `cargo check -p ytdlm-rs --all-features`.

### Task 2: Match Innertube, player discovery, guest pool, and auth behavior

**Files:** `sdks/rust/src/innertube.rs`, `sdks/rust/src/decipher.rs`, `sdks/rust/src/auth.rs`, `sdks/rust/tests/auth_policy.rs`, `sdks/rust/tests/player_decipher.rs`

- [x] Add local-fixture coverage for dynamic player STS and auth/guest request policy.
- [x] Confirm the dynamic-STS regression before implementing it.
- [x] Implement player discovery with current signature timestamp, bounded validated disk cache recovery, browser shims, parallel oEmbed metadata, guest pool replenishment, metadata fallback, and upstream-compatible auth config path/env values.
- [x] Run the auth/player test suite after implementation.

### Task 3: Match SABR recovery and HTTP transport semantics

**Files:** `sdks/rust/src/sabr/session.rs`, `sdks/rust/src/protocol.rs`, `sdks/rust/tests/protocol.rs`

- [ ] Add and run fixtures for HTTP 307 POST preservation, query replacement, nested format/timing fields, fragmented payloads, exact target-itag filtering, and missing-cluster recovery.
- [x] Implement safe googlevideo/loopback redirect handling, query replacement, earliest-missing-range recovery, and bounded out-of-order media buffering.
- [x] Run the full protocol/session suite after implementation; dedicated sparse-gap recovery fixture remains desirable.

### Task 4: Complete stream, continuous playback, download, and FFmpeg parity

**Files:** `sdks/rust/src/sabr/stream.rs`, `sdks/rust/src/sabr/download.rs`, `sdks/rust/src/continuous.rs`, `sdks/rust/src/transcode.rs`, `sdks/rust/src/lib.rs`

- [ ] Add and run tests for per-loop notifications, continuous playlist default looping, per-track progress/error context, buffer output, and FFmpeg arguments.
- [x] Implement progress, error target metadata, the in-memory download API, per-call FFmpeg path, and libopus bitrate/VBR/application arguments; preserve file-spooled behavior for normal downloads.
- [x] Run full workspace stream/download/transcode coverage; dedicated manager tests remain desirable.

### Task 5: Complete client URL, CLI, and gateway compatibility

**Files:** `sdks/rust/src/lib.rs`, `sdks/rust/src/server.rs`, `crates/ytdlm-cli/src/args.rs`, `crates/ytdlm-cli/src/commands.rs`, `crates/ytdlm-cli/tests/`

- [ ] Add and run CLI/gateway fixture tests for stream URLs, environment defaults, JSON errors, implicit routing, aliases, auth aliases, metadata fields, and stderr progress.
- [x] Implement option-rich client URLs, gateway defaults/error envelopes, CLI compatibility arguments/routing, metadata JSON fields, and progress without contaminating stdout.
- [x] Run full workspace CLI and gateway integration tests.

### Task 6: Port the multi-guild music manager behavior

**Files:** `sdks/rust/src/music.rs`, `sdks/rust/src/lib.rs`, `sdks/rust/tests/music.rs`, `README.md`

- [ ] Add and run manager tests for guild isolation, looping, seek/speed, radio advance, skip, and destruction.
- [x] Implement a voice-backend-neutral manager returning native Rust playback requests.
- [x] Document the adapter boundary without adding Discord runtime dependencies.

### Task 7: Port verification coverage and document the complete feature map

**Files:** `sdks/rust/tests/`, `crates/ytdlm-cli/tests/`, `README.md`, `docs/superpowers/plans/2026-11-15-rust-complete-parity-plan.md`, `.superpowers/sdd/2026-11-15-rust-complete-parity-plan/progress.md`

- [ ] Add an opt-in live verification test gated by an explicit environment variable; keep default CI deterministic.
- [x] Document Rust equivalents and compatibility decisions in `docs/RUST_PARITY.md`.
- [x] Run formatting and all-target/all-feature compile checks.
- [x] Run full workspace tests (`82 passed`).
- [x] Run release build, CLI help smoke check, and `git diff --check`.
- [x] Record the live YouTube/Premium/FFmpeg verification limits in the feature map.
