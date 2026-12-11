# Cold Playback Latency Hardening Plan

> **For agentic workers:** Execute inline with `superpowers:executing-plans`; use `superpowers:test-driven-development` for every behavior change.

**Goal:** Reduce first-audio delay on uncached playback by removing application-side waits that block a high-confidence primary source.

**Architecture:** Keep the current partial-file streaming and download/cache lifecycle. Start a directly selected YouTube item without searching backups first, and let a high-confidence YouTube candidate win the Spotify/curated discovery race while preserving Deezer preference for weaker matches. Search backups only when the primary attempt fails.

**Tech Stack:** Node.js 20, Fastify, `youtube-dl-exec`, Node test runner, Playwright CLI for the final isolated browser measurement.

**Spec:** User request in this conversation: lower first-audio delay for a genuinely fresh track, without relying on pre-download or a warm cache; keep the solution durable and verify it.

## Global Constraints

- Measure with an empty isolated SQLite database and download directory; disable R2.
- Do not expand prewarming or use cached playback as evidence of improvement.
- Preserve source identity, current candidate confidence thresholds, download fallback behavior, and cache/file cleanup.
- Do not alter UI design or SQLite schema.
- Treat external provider/network timing as variable; only claim measured results.

## Review Focus

- A direct YouTube source must still reach alternate candidates after the direct download fails.
- A weak YouTube title match must not replace an available Deezer catalog match.
- A high-confidence YouTube match must not wait for a slow Deezer search before its download starts.
- Candidate failures must leave no partial cache entry and must retain the existing cross-provider fallback path.
- Non-catalog source selection and the current progressive stream lifecycle must remain unchanged.

---

### Task 1: Pin down source-order behavior with regression tests

**Files:**
- Modify: `server/tests/download-lifecycle.test.js`
- Reference: `server/src/audioDownloader.js`

**Interfaces:**
- Consumes: exported `audioDownloader` singleton and its `findDownloadableSource` / `downloadTrackSync` methods.
- Produces: tests proving direct-source startup is independent of backup search, backup search still follows a primary failure, and catalog confidence ordering is preserved.

- [x] Add a failing test that a YouTube track with `source_id` returns its direct video candidate without awaiting backup search.
- [x] Add a failing test that backup candidate discovery runs only after the direct YouTube attempt fails, and that the backup can still complete the download.
- [x] Add a failing test that a high-confidence YouTube candidate is returned while Deezer discovery is still pending for Spotify/curated tracks.
- [x] Add a test that a weak YouTube candidate continues to defer to a Deezer catalog result.
- [x] Add failing tests that lazily discovered alternatives remain available to cross-provider fallbacks and that a pending Deezer lookup is reused after a YouTube failure.
- [x] Run focused tests red first, then `npm run test:backend` green after implementation (23 tests passed in the final suite).

### Task 2: Remove avoidable source-discovery waits

**Files:**
- Modify: `server/src/audioDownloader.js`
- Test: `server/tests/download-lifecycle.test.js`

**Interfaces:**
- Consumes: the regression tests from Task 1 and the existing `findYouTubeCandidates` confidence classification.
- Produces: immediate direct YouTube candidate selection; lazy backup discovery after a direct failure; catalog arbitration that accepts an already available high-confidence YouTube candidate without awaiting a slower Deezer lookup.

- [x] Make direct YouTube IDs produce the primary candidate without first searching for alternatives.
- [x] After a direct candidate fails, search for and try alternate YouTube candidates before continuing the existing cross-provider fallback path.
- [x] Preserve the existing strict confidence threshold for letting a YouTube match outrank Deezer on Spotify/curated tracks; retain Deezer preference for weaker matches.
- [x] Retain lazily discovered alternatives for Rapid/Piped fallback and reuse pending Deezer lookup work after an early YouTube selection.
- [x] Run the focused backend tests and verify all Task 1 cases pass.

### Task 3: Verify uncached first audio and the full regression suite

**Files:**
- No product files expected; use the existing isolated-server helper and browser tooling.

**Interfaces:**
- Consumes: the source-order behavior implemented in Task 2.
- Produces: fresh before/after first-`playing` measurement and full-suite verification.

- [x] Run the browser measurement against an isolated server with R2 disabled, empty DB/cache, and no homepage route that triggers prewarming.
- [x] Use a unique track ID and confirm `/api/resolve` reports `is_downloaded: false` before measuring `playing`.
- [x] Record resolve, browser `loadeddata`/`playing`, and completion timings; compare with the recorded 3.478-second cold baseline, noting live-network variance.
- [x] Run `npm test` (all checks, backend tests, build, API and security checks passed).

**Measured result:** Same Kevin MacLeod “Carefree” YouTube video, fresh isolated database/cache, R2 disabled: first `playing` moved from 3.478 s to 2.476 s (1.002 s faster, about 29%). A second post-change run measured 2.750 s. Resolve took 6 ms before and 11 ms in the final run; the final download completed at 100% and produced a 4,108,080-byte file. One baseline and two post-change live runs; provider/network variance remains.

**Plan note:** This repository has no `.git` directory, so implementation is in-place and commit steps are omitted. External provider latency is outside the application's control; acceptance is based on eliminating blocking application-side waits and measured cold-path results, not promising a fixed wall-clock time for every network request.
