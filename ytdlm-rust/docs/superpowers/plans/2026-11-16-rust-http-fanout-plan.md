# Rust HTTP stream fanout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve concurrent identical playback requests from one Rust `AudioStream` while keeping Node out of the audio fanout path when a public Rust gateway is configured.

**Architecture:** Add a disk-spooled active-stream registry behind the existing Axum route. Each subscriber replays the file from offset zero and follows watch-channel byte progress with bounded reads; RAII removes its subscriber, and the last disconnect cancels the producer. Wavebox opts into direct Rust playback only with an explicit public gateway URL and no API key.

**Tech Stack:** Rust 2024, Tokio, Axum, `bytes::Bytes`, Tokio watch channels, `tempfile`, Node.js/Fastify integration tests.

**Spec:** `docs/superpowers/specs/2026-11-16-rust-http-fanout-design.md`

## Global Constraints

- Preserve the existing Rust 2024/MSRV 1.89 workspace configuration.
- Keep audio buffering bounded in memory; spool shared history to one temporary file per active source.
- Keep `HEAD /stream` metadata-only and preserve existing response headers and API-key middleware.
- Never expose `YTDLM_API_KEY` in a client-visible URL.
- Keep npm YTDLM and the Wavebox Node stream as fallbacks when direct Rust serving is not explicitly configured.
- Do not rerun the 500/1000 live benchmark during implementation; the user is gaming and has supplied those measurements.

## Review Focus

- **Late subscriber:** receives byte zero and no gaps after joining an active stream; cover in Task 1.
- **Option isolation:** different formats, speed, offsets, guest/auth choices do not share audio; cover in Task 1.
- **Cancellation:** one disconnect leaves the producer alive; the last disconnect cancels it and removes the spool; cover in Task 1.
- **Failure cleanup:** upstream and spool errors reach bodies and remove registry entries/files; cover in Task 1.
- **Gateway security and routing:** direct playback requires an explicit public URL and no API key; Node fallback remains; cover in Task 3.

---

### Task 1: Build the shared, disk-spooled stream registry

**Files:**
- Create: `sdks/rust/src/server/shared_stream.rs`
- Modify: `sdks/rust/src/server.rs`
- Test: unit tests in `sdks/rust/src/server/shared_stream.rs`

**Interfaces:**
- `SharedStreamRegistry::subscribe(key, open_stream) -> Result<SharedAudioSubscription, SharedStreamError>` coalesces producers by a typed key.
- `open_stream` resolves `(TrackInfo, AudioStream)` once; subscriptions expose cloned `TrackInfo` and a bounded `Stream<Item = Result<Bytes, io::Error>>`.
- `SharedStreamKey` includes target and normalized output-affecting options; explicit access-token streams are not eligible.

- [x] **Step 1: Write failing synthetic-stream tests** for one producer across two subscribers, byte-zero replay for a late subscriber, differing keys, and subscriber cleanup.
- [x] **Step 2: Run the shared-stream unit tests** and confirm the missing registry behavior fails the expected assertions.
- [x] **Step 3: Implement a temporary-file-backed producer and watch-driven readers** with 64 KiB reads, one upstream owner, typed key isolation, RAII file cleanup, and last-subscriber cancellation.
- [x] **Step 4: Run shared-stream unit tests** and verify all byte, cancellation, error, and cleanup assertions pass.

### Task 2: Route single-track Rust HTTP streams through the registry

**Files:**
- Modify: `sdks/rust/src/server.rs`
- Test: `sdks/rust/tests/server.rs`

**Interfaces:**
- `server_router` keeps its current public signature and stores `YtdlmClient` plus the shared registry in thread-safe app state.
- Single-track GET requests share only identical normalized playback options; playlists and HEAD requests retain current handlers.

- [x] **Step 1: Add router-level tests** that issue two identical requests against a local synthetic source and assert identical first bytes and a single producer invocation.
- [x] **Step 2: Run the focused server tests** and verify the new route behavior fails before registry wiring.
- [x] **Step 3: Wire shared subscriptions into `GET /stream`** and preserve existing audio headers, CORS, API-key checks, and safe stream errors.
- [x] **Step 4: Run `cargo test -p ytdlm-rs --features server --test server`** and confirm existing routes and new fanout behavior pass.

### Task 3: Send configured Wavebox playback directly to Rust

**Files:**
- Modify: `C:/Users/dark/Desktop/muzikdinlemev1-main/server/src/server.js`
- Test: `C:/Users/dark/Desktop/muzikdinlemev1-main/server/tests/download-lifecycle.test.js`
- Modify benchmark copy: `%TEMP%/wavebox-rust-ytdlm-bench-20261115/fresh-audio-bench-rust-fresh.mjs`

**Interfaces:**
- `YTDLM_RUST_GATEWAY_URL` remains the server-to-server URL used by the Node cache download.
- New `YTDLM_RUST_PUBLIC_GATEWAY_URL` is the browser-reachable URL; only use it when `YTDLM_API_KEY` is unset.
- Direct links use the same ID/itag/guest options as the cache download; all other setups return the existing `/api/stream/:id` URL.

- [x] **Step 1: Write failing tests** for direct Rust URL selection, API-key-protected and missing-public-URL fallbacks, and Node stream fallback.
- [x] **Step 2: Run the focused Node tests** and verify the expected direct-route behavior is absent.
- [x] **Step 3: Implement opt-in direct URL selection** without changing cached-file URLs or exposing API keys.
- [x] **Step 4: Update the temporary benchmark** to send followers to the Rust public URL, follow no redirect, assert a successful audio status, and record the Rust gateway selection marker.
- [x] **Step 5: Run the focused Node tests and one 5-listener live playback check**; verify a real Chromium `playing` event and that all clients read from Rust.

### Task 4: Verify and report

**Files:**
- Verify: all Rust workspace tests and Wavebox backend tests touched by this work.

- [x] **Step 1: Run `cargo test --workspace --all-features`** and inspect the full summary.
- [x] **Step 2: Run Wavebox backend tests serially** and inspect the full summary.
- [x] **Step 3: Report the live 5-listener result and assess the user's corrected 5–1000-listener results after rebuild.**

### Follow-up: Reduce first-byte fanout work

- [x] Retain the first source chunk as a shared, bounded in-memory prefix (maximum 64 KiB).
- [x] Defer opening and seeking each subscriber's spool reader until after its prefix is consumed.
- [x] Verify capped prefix replay, spool continuation, and stream cleanup with focused Rust tests.
- [x] User supplied a new 5–1000-listener run after rebuilding. Rust serve led first-cluster time at every level; detailed follower p95/p99 was 387/392 ms at 500 and 666/669 ms at 1000 with 0 errors. No additional load run was started.
- [x] Defer the Node background cache queue drain until after the direct Rust `/api/resolve` response; retain immediate queue admission errors and the normal Node fallback timing.
- [x] Verify the queue deferral with a regression test and all serial Wavebox backend tests.
