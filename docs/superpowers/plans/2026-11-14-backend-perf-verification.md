# Backend Test and Performance Verification Plan

> **For agentic workers:** Use `superpowers:executing-plans` or `superpowers:subagent-driven-development` to execute tasks in order. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore meaningful root test coverage, verify supported Node runtimes, and measure backend latency on isolated data before changing any performance-sensitive implementation.

**Architecture:** Preserve every existing package script's intended validation. Recover the original root tests only if their source revision matches this checkout; otherwise write substantive tests against current APIs and UI behavior, never placeholders. Benchmark local Fastify routes against a fresh SQLite database and synthetic audio files, with fixture-only upstream responses for search/download tests.

**Tech Stack:** Node.js built-in test runner, Fastify, better-sqlite3, Vite, PowerShell, loopback HTTP.

**Spec:** Active user goal in the current Codex thread (test restoration, Node 20 compatibility, isolated backend performance measurements, download edge cases, SQLite safety, and final verification).

## Global Constraints

- Do not delete or reset the production SQLite database, user data, or frontend assets.
- Use only a fresh temporary database and synthetic cache files for tests and benchmarks.
- Do not load-test Spotify, SoundCloud, or any external service; isolate provider latency from backend timing.
- Do not alter public API responses, frontend visual behavior, SQLite schema, or indexes without prior approval.
- Preserve all seven existing backend regressions.
- Never claim a performance gain without matched before/after measurements.

## Review Focus

- All 13 root script targets are currently missing; recover or replace them only with meaningful assertions of current behavior.
- Root and server manifests declare Node 20.x, but locked dependencies may require Node 22+; verify actual runtime behavior and engine declarations.
- Authenticated GET handlers perform user UPSERT work; label timings accordingly.
- Library lookups perform per-track disk checks and favorite lookups; use representative seeded tracks, not empty data.
- Search and download paths can trigger upstream requests, subprocesses, or prewarming; benchmark them only with fixtures and fail-closed outbound guards.
- Rate limits are per route and IP; keep warmup plus measured requests below configured limits.

---

### Task 1: Establish the test and runtime baseline

**Files:**
- Inspect: `package.json`, `server/package.json`, README, and every root test target.
- Modify: this plan only until a reliable test source or gap is established.

- [x] Confirm the root `tests/` directory is absent and `.gitignore` does not hide it.
- [x] Confirm the backend regression suite and frontend production build pass on the available Node 24 runtime.
- [x] No Git metadata/source revision is present in this checkout, so upstream tests could not be matched safely; substantive replacement tests were written against current source contracts.
- [x] Node 20.20.2 was obtained and the full suite passed; Node 24.18.0 was also verified. Wrangler and server `content-disposition` engine metadata require Node 22+, so D1/Wrangler commands remain unsupported on Node 20.

### Task 2: Restore root test validation

**Files:**
- Create or restore: `tests/*.mjs` corresponding to the 13 scripts in `package.json`.
- Modify: `package.json` only if a script path is demonstrably wrong or obsolete.

- [x] Preserved validation for source invariants, matching/search, player/radio state, catalog selection, frontend structure/UI, API, security, and queue behavior.
- [x] The root `npm test` chain runs each of the 13 root MJS test files and the backend test target; all passed on Node 20 and Node 24.
- [x] `npm test` reaches every configured check, backend tests, Vite production build, API/security checks, and queue checks.

### Task 3: Measure representative local backend routes

**Files:**
- Create: an isolated benchmark harness under `server/tests/` or a dedicated `server/scripts/` file.
- Do not modify: production code until measurements identify a specific bottleneck.

- [x] Start Fastify with a unique temporary DB/cache path, D1 and R2 disabled, and loopback-only binding.
- [x] Seed a test account, token, 150 tracks, 90 favorites, 120 history rows, playlists, and synthetic cached audio files.
- [x] Auto-discover and benchmark all 30 API route templates, including auth, provider-backed, download/cache, playlist, history, mutation, docs, and stream routes; response bodies/statuses are consumed.
- [x] Collect average, p50, p95, p99, throughput, error rate, process CPU, and memory at serial and concurrency-4 load. The final report has 30/30 route results and 0 route errors.
- [x] Use deterministic fixture-only Spotify, SoundCloud, YouTube, and lyrics responses; the final run recorded 97 fixture calls and zero real provider traffic. Download lifecycle failures use synthetic local streams/files.
- [x] Keep requests under per-route rate limits; registration uses 5+5 measured calls plus one fixture account, while expensive routes stay below their 30-call limit.

### Task 4: Exercise download failure and concurrency paths

**Files:**
- Create or extend: `server/tests/backend-regressions.test.js`.
- Modify production files only if a failing test demonstrates a reproducible defect.

- [x] Cover same-track active and queued de-duplication and verify only one logical job runs.
- [x] Cover partial files, client disconnect cancellation, cache-full rejection, network interruption, stale artifact cleanup, bounded queue state, first-hit R2 probes, and stalled-probe timeouts using isolated fixtures.
- [x] Cover ENOSPC disk-write failure for direct URL and R2 stream-cache paths without touching user cache or production data.
- [x] Assert relevant cache bytes, synthetic files, active/pending job counts, reader cancellation, and terminal state in the lifecycle tests. The root fixture also asserts YouTube/Deezer downloads are disabled with the exact expected flag values.

### Task 5: Inspect SQLite settings and plans safely

**Files:**
- Inspect: `server/src/db.js` and the actual prepared statements.
- No schema or index modifications without approval.

- [x] Confirm WAL, synchronous=NORMAL, 5000 ms busy timeout, foreign keys, and transaction use on an isolated DB.
- [x] Run representative `EXPLAIN QUERY PLAN` statements for track/library/favorite/history/playlist/session queries against isolated seeded data; integrity is `ok` and FK check is empty.
- [x] Report unused/redundant index candidates separately; no schema or index changes were applied.

### Task 6: Apply only measured safe fixes and finish verification

**Files:**
- Modify only files tied to a reproduced issue; retain before/after benchmark artifacts.

- [x] Fix reproducible issues with focused regression coverage and preserve the API contract, including `409 EMAIL_IN_USE`.
- [x] Re-run full tests and build on Node 20.20.2 and Node 24.18.0; rerun all 30-route benchmark scenarios on Node 24; root and server production-only audits report zero advisories.
- [x] Record runtime versions, route statistics, errors, resource use, unresolved engine/dev-tool notes, and modified files in `docs/performance/backend-performance-summary.md`.

## Final verification notes

- The workspace has no `.git` directory, so there is no base/head diff or reliable dirty-state report. Test replacements were authored against current source behavior.
- The root full audit still reports 6 low/moderate advisories confined to the `shadcn` development CLI dependency graph. The remaining fixes require a breaking `shadcn` major downgrade; root production-only and server production-only audits are clean.
- The benchmark is intentionally small, loopback-only, and host-specific. Provider latency is simulated with deterministic 50 ms fixtures; real Spotify/SoundCloud/YouTube/lyrics services received no traffic.
- Node 20 test/build succeeds, but Wrangler and `content-disposition@3` declare Node 22+ engine requirements; no D1 deploy/migration command was run.
- There is no API for canceling queued/running background downloads; client disconnect cleanup is covered for playback follow-streams. A new download-cancel route would be an API contract change. Deezer's dedicated ENOSPC path has no direct mock test; equivalent direct-URL and R2 write-failure paths are covered.
