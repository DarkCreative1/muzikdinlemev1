# Backend Audit and Audio Latency Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find and safely fix backend correctness, security, and measured performance issues while reducing first-audio latency without losing existing user data or changing the frontend design.

**Architecture:** Trace request flow from Fastify routes through services, SQLite, download/cache, and R2. Use isolated tests and stage timings to identify bottlenecks, then make small, reversible fixes in their owning modules.

**Tech Stack:** Node.js 20, Fastify 5, better-sqlite3, yt-dlp, Cloudflare R2-compatible storage, Node test runner.

**Spec:** `C:\Users\dark\.codex\attachments\172100e6-ad27-45f0-88cc-1338361123fc\goal-objective.md`

## Global Constraints

- Preserve current user data; never delete or reset the SQLite database.
- Do not run production migrations or make schema/index changes without approval.
- Keep the existing frontend visual design and API contracts.
- Only claim measured performance improvements when before/after measurements support them.
- Test against isolated fixtures; avoid aggressive external-provider traffic.
- Keep safe fixes small, backward compatible, and reversible.

## Review Focus

- Cold YouTube source resolution is slow or rejected: capture resolve, connect, first-byte, metadata, and cache/R2 timings on one controlled request.
- Aborted source races leave processes, partial files, or listeners: exercise winner, loser cancellation, and timeout paths.
- SQLite state changes race or lock: inspect transaction boundaries, pragmas, indexes, and query plans without altering the live DB.
- Auth or ownership checks leak library data: trace every route from user input through authorization to SQL and response.
- External URL/config handling leaks credentials or allows unexpected outbound destinations: trace validation and serialization/logging sinks.

---

### Task 1: Establish current backend baseline and playback flow

**Files:**
- Inspect: `server/src/server.js`, `server/src/audioDownloader.js`, `server/src/r2Storage.js`, `server/src/warmYtdlp.js`, `server/src/youtubeSearch.js`
- Test: `server/tests/download-lifecycle.test.js`, `server/tests/piped-latency.test.js`, `server/tests/backend-regressions.test.js`

**Interfaces:**
- Trace `/api/resolve/:trackId` and `/api/stream/:trackId` through downloader and cache behavior.
- Record current runtime config state without printing secret values.

- [x] Inspect route-to-provider flow and cache/R2 precedence.
- [x] Run the existing isolated backend regression suite and capture failures before changes.
- [x] Measure a bounded, non-cache-mutation timing trace where provider access permits; do not repeatedly hit YouTube. R2/Piped are unconfigured here, so the real-provider trace is unavailable and is explicitly not claimed.

### Task 2: Fix measured playback latency or lifecycle defects

**Files:**
- Modify only the confirmed bottleneck owner among `server/src/audioDownloader.js`, `server/src/youtubeSearch.js`, `server/src/r2Storage.js`, `server/src/warmYtdlp.js`
- Test: `server/tests/download-lifecycle.test.js`

**Interfaces:**
- Preserve the existing download, stream, and R2 contracts.
- Use injectable providers/URLs in tests; never require a public Piped endpoint for deterministic tests.
- `fetchR2ToFile(trackId, destDir, maxBytes, preferredExt = '')` should use a validated persisted file extension for one full-object request, then retain the existing multi-extension fallback when the hint is absent or stale.

- [x] Add `R2 lookup uses the persisted extension in one request` and verify the current two-stage probe fails the one-request assertion.
- [x] Implement a timeout-bounded preferred-extension GET with fallback to the existing probe, then run the focused test.
- [x] Pass `path.extname(trackData.file_name || trackData.file_path || '')` from `downloadTrackSync` and verify persisted downloaded tracks use the single-request path.
- [x] Re-run playback lifecycle tests and compare stage timings under matching conditions. The controlled 50 ms fetch fixture changed median R2 restore time from 129.57 ms/8 requests to 60.57 ms/1 request; real R2 timing is unavailable.

### Task 3: Audit SQLite correctness and performance

**Files:**
- Inspect: `server/src/db.js`, route call sites in `server/src/server.js`, existing database tests.
- Modify only after findings are proven; no live schema or index changes without approval.

**Interfaces:**
- Preserve exported DB methods and existing rows.

- [x] Review SQLite connection pragmas, query parameters, transaction boundaries, indexes, and pagination.
- [x] Use isolated in-memory/temp databases for any query or locking regression tests. Query plans were collected from a disposable database.
- [x] Report query-plan and migration risks separately from applied fixes; no schema or index changes were needed.

### Task 4: Audit backend security, auth, and secret handling

**Files:**
- Inspect: `server/src/server.js`, `server/src/config.js`, provider services, `server/src/db.js`, relevant security tests.
- Test: existing security and auth suites; add targeted regressions for confirmed bugs.

**Interfaces:**
- Preserve API response contracts and avoid logging credential values.

- [x] Trace authentication/authorization, input validation, CORS, rate limits, outbound requests, file paths, and logs.
- [x] Confirm exploitability and framework protections before reporting or changing code.
- [x] Apply small fixes with failing-first tests and verify the affected route; malformed numeric concurrency/size configuration now falls back to safe defaults.

### Task 5: Full verification and evidence-backed report

**Files:**
- Inspect all changed files and `package.json` scripts.

- [ ] Run the complete repository test command and build after fixes.
- [ ] Re-run relevant measurements; state exact sample count and median/range where applicable.
- [ ] Report changed files, confirmed findings, test output, unverified items, and approval-gated database changes.

