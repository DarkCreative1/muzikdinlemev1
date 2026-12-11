# Fast Uncached Playback Implementation Plan

> **For agentic workers:** Execute inline with `superpowers:executing-plans`; use `superpowers:test-driven-development` for every behavior change.

**Goal:** Lower first-audio latency for uncached direct YouTube playback using same-video resolver racing and direct streaming to the browser while caching.

**Architecture:** When trusted Piped endpoints are configured, start Piped metadata resolution and yt-dlp's no-download audio URL resolution together. Fetch each candidate into a separate partial file; the first valid media byte wins, streams to the active follow stream, and is tee-written to the normal cache path. Abort the loser; cap this race at 400 ms. With no endpoint configured, skip the race and keep the existing yt-dlp download path unchanged.

**Tech Stack:** Node.js 20, Fastify, native streams/fetch, Node test runner, existing Playwright isolated-server benchmark.

**Spec:** `docs/superpowers/specs/2026-11-14-first-audio-race-design.md`

## Global Constraints

- Preserve selected video identity; no audio pre-download, R2, cache-hit benchmark, UI/schema changes, or Rust migration.
- Maintain existing yt-dlp and cross-provider fallback behavior.
- Add no runtime dependency.

## Review Focus

- Piped and yt-dlp resolvers start concurrently; only the first valid media response is streamed into the cache.
- Only the selected video ID can be resolved; no title-based alternative can replace the selected track.
- Cancelled/failed endpoint requests close and do not leave audio partials.
- Piped data reaches the browser as it arrives and is still persisted and validated before cache registration.
- Empty/invalid endpoint configuration leaves the existing yt-dlp path unchanged.

## Tasks

### 1. Test resolver racing and endpoint health

- [x] Add red tests for same-ID Piped resolution across configured endpoints, fastest valid response selection, timeout/error cooldown, and legacy single-endpoint compatibility.
- [x] Implement endpoint parsing/racing and bounded health state.
- [x] Run focused resolver tests.

### 2. Test and implement first-audio candidate coordination

- [x] Add red tests for first-byte Piped/yt-dlp source arbitration, yt-dlp URL extraction, no-endpoint fallback, and endpoint race/cooldown.
- [x] Add first-byte callbacks without altering existing yt-dlp retry rules.
- [x] Run focused lifecycle tests.

### 3. Test and implement direct stream plus cache tee

- [x] Add a red test proving a slow multi-chunk direct response is visible to the follow stream before the download completes and the completed cache file matches the received bytes.
- [x] Implement an event-driven direct stream tee and preserve quota, partial cleanup, MIME, and minimum-size checks.
- [x] Run backend lifecycle tests. The isolated uncached browser benchmark remains unverified because no Piped endpoint is configured and the public endpoints tested did not return usable audio.

### 4. Verify end state

- [ ] Run the full project verification command and inspect every changed file.
- [ ] Report measured p50/range, winner path, cache completion, and limitations imposed by upstream/network variance.
