# Backend Audit and Safe Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix verified backend correctness, download-state lifecycle, and cache-limit bugs, preserve configured upstream credentials, and update vulnerable backend dependencies without altering the public API or SQLite schema.

**Architecture:** Keep the existing Fastify and service structure. Add focused Node.js built-in regression tests for cache-key isolation, configured SoundCloud client ID use, terminal download-state lifecycle, and download-cache quota enforcement. Update only dependencies already allowed by the server package’s semver ranges; inspect SQLite read-only and leave schema changes for a separate approval.

**Tech Stack:** Node.js 20 ESM, Fastify 5, better-sqlite3, Node.js `node:test`, npm lockfile.

**Spec:** `C:\Users\dark\.codex\attachments\172100e6-ad27-45f0-88cc-1338361123fc\goal-objective.md`

## Global Constraints

- “Mevcut kullanıcı verilerini kaybetme.”
- “Üretim veritabanında otomatik migration çalıştırma.”
- “Şema veya index değişikliklerini önce raporla; onay almadan uygulama.”
- “Frontend Next.js kullanıyor ve mevcut tasarımı korunmalı.”
- “Güvenli, küçük ve geri alınabilir değişiklikleri otomatik uygula.”
- Preserve the existing API response contract and use isolated temporary database/cache paths in tests.
- Do not print environment secrets, cookie values, or user database rows during the audit.

## Review Focus

- Search `limit` values 1 and 5 must not share cached results; assert exact returned item counts.
- A configured `SC_CLIENT_ID` must be used without discovery calls; assert both returned results and the requested client ID.
- Cache insertions near or above `MAX_CACHE_BYTES`, including when only partial/protected files remain, must evict only when the new file can fit; failed insertions preserve existing cache entries.
- An older terminal-state timeout must not erase a later queued or downloading state for the same track.
- SQLite query plans must continue using the existing user-scoped indexes; do not mutate the on-disk database.
- Authentication, authorization, input validation, and outbound URL paths must remain unchanged by the behavior fixes.

---

### Task 1: Keep Spotify search cache limits distinct

**Files:**
- Modify: `server/src/spotifyService.js`
- Create: `server/tests/backend-regressions.test.js`
- Modify: `server/package.json`

**Interfaces:**
- Consumes: exported `spotifyService.search(query, limit)`.
- Produces: separate cached results for each effective limit from 1 through 50.

- [x] Add a test that requests the same query with limits 1 then 5 and 5 then 1, asserting result lengths match each request.
- [x] Run the new test and confirm it fails because limits 1–4 currently share the `|5` cache key.
- [x] Use the exact normalized effective limit in the cache key.
- [x] Run the focused test and the backend regression test file.

### Task 2: Honor an explicitly configured SoundCloud client ID

**Files:**
- Modify: `server/src/soundcloudService.js`
- Modify: `server/tests/backend-regressions.test.js`

**Interfaces:**
- Consumes: `SC_CLIENT_ID` resolved by `server/src/config.js`.
- Produces: `searchSoundCloudTracks()` uses the configured ID until its normal cache refresh is needed.

- [x] Stub `fetch` and verify a configured client ID reaches the SoundCloud search URL without requesting the homepage or JS bundles.
- [x] Run the focused test and confirm it fails against the current zero-valued cache timestamp.
- [x] Initialize the configured ID’s cache timestamp as fresh, without changing cookie or discovery fallbacks.
- [x] Run the focused test and the backend regression test file.

### Task 3: Enforce the local download-cache byte cap

**Files:**
- Modify: `server/src/audioDownloader.js`
- Modify: `server/tests/backend-regressions.test.js`

**Interfaces:**
- Consumes: existing `MAX_CACHE_BYTES`, `evictCache(requiredBytes, protectedTrackId)`, and `registerCachedFile(file)`.
- Produces: accepting a completed download evicts enough old cache files or rejects the new file without exceeding the configured cap.

- [x] Seed an isolated cache directory near its configured cap, register a new file, and assert the old entry is evicted and total tracked bytes remain within the cap.
- [x] Run the focused test and confirm it fails because completed downloads are registered without reserving their actual size.
- [x] Reject a file larger than the entire cap before eviction and assert existing cache files remain.
- [x] Preflight non-evictable partial/protected bytes so an impossible insertion does not evict eligible files first.
- [x] Make cache registration enforce the actual completed file size; remove and report the new file if the remaining cache cannot fit it.
- [x] Run the focused test and the backend regression test file.

### Task 4: Keep newer download states safe from older timers

**Files:**
- Create: `server/src/downloadState.js`
- Modify: `server/src/audioDownloader.js`
- Modify: `server/tests/backend-regressions.test.js`

**Interfaces:**
- Consumes: the existing `activeDownloads` map and terminal-state TTL.
- Produces: state updates cancel earlier terminal timers; expiry removes only the terminal state instance that scheduled it.

- [x] Add a timer-mocked regression test that completes and requeues one track, then advances past the old expiry.
- [x] Confirm the test fails before the state helper exists.
- [x] Move state and timer handling into a small helper that clears stale timers and guards expiry by state identity.
- [x] Keep `activeDownloads` re-exported from `audioDownloader.js` for existing consumers.
- [x] Run the focused test and the backend regression test file.

### Task 5: Patch vulnerable backend dependencies

**Files:**
- Modify: `server/package-lock.json`

**Interfaces:**
- Consumes: direct dependency ranges in `server/package.json`.
- Produces: patched Fastify/static and transitive dependency versions without `--force` or direct dependency range changes.

- [x] Apply `npm audit fix --omit=dev` in `server/` after confirming it leaves direct dependency ranges unchanged.
- [x] Run the backend regression tests and `npm audit --omit=dev`; expect the backend audit to report zero vulnerabilities.
- [x] Record the Node engine mismatch without claiming it was fixed.

### Task 6: Finish read-only backend review

**Files:**
- No production file changes expected.

- [x] Review API routes, auth/session flows, SQLite queries, download lifecycle, outbound fetches, and serialization/logging paths.
- [x] Inspect query plans through a read-only SQLite connection only.
- [x] Report redundant or missing indexes and any required schema changes without applying them.
- [x] Run available verification commands and document repository test scripts that cannot run because their files are absent.
