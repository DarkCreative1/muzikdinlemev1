# Backend performance, security, and verification summary

## Scope and method

- Benchmarked with Node 24.18.0 on a loopback-only Fastify server using a fresh temporary SQLite database and a synthetic audio cache.
- Seeded 150 tracks, 90 favorites, 120 history rows, playlists, and 150 synthetic 32 KiB audio files. No production DB/cache was opened or modified.
- Auto-discovered and measured all 30 API route templates. Each scenario consumes response bodies and records average, p50, p95, p99, throughput, status/error counts, and serial plus concurrency-4 results. Login used 8 serial and 4 concurrent samples; registration used 5+5 to stay within its rate limit.
- External calls were fail-closed. Deterministic Spotify, SoundCloud, YouTube, and lyrics fixtures simulated 50 ms provider stages; the final report records 97 fixture calls and zero real provider traffic. Download-route timings cover cached-file fast paths; actual provider downloads and yt-dlp were not load-tested.
- Full route metrics and SQLite diagnostics are in [`backend-node24-comprehensive-after.json`](backend-node24-comprehensive-after.json). The final run records 30/30 routes, 0 errors, SQLite integrity `ok`, no foreign-key violations, 1,171 ms process CPU over the workload, 14.63% sampled CPU utilization, RSS 68.36→86.66 MiB, and sampled peak RSS 134.67 MiB.

## Matched before/after measurements

All timings are milliseconds. The library pair measures the database favorite N+1 removal. The search/login pair measures concurrent provider fan-out and asynchronous scrypt. Search and provider values include deterministic fixture latency, not live service latency.

| Scenario | Load | Before avg / p50 / p95 / p99 | After avg / p50 / p95 / p99 | Throughput before → after | Errors |
|---|---|---:|---:|---:|---:|
| Downloaded library, 150 tracks | Serial, 12 samples | 21.467 / 16.655 / 39.852 / 39.852 | 12.827 / 14.275 / 16.883 / 16.883 | 46.57 → 77.92 req/s | 0 → 0 |
| Downloaded library, 150 tracks | Concurrency 4, 12 samples | 26.279 / 29.347 / 31.432 / 31.432 | 14.025 / 15.481 / 17.831 / 17.831 | 134.11 → 255.20 req/s | 0 → 0 |
| Cold fixture-backed search | Serial, 10 samples | 29.321 / 15.132 / 185.449 / 185.449 | 29.668 / 15.981 / 154.037 / 154.037 | 34.10 → 33.70 req/s | 0 → 0 |
| Fixture-backed search | Concurrency 4, 10 samples | 9.023 / 4.121 / 17.954 / 17.954 | 8.877 / 4.511 / 17.376 / 17.376 | 416.96 → 423.21 req/s | 0 → 0 |
| Login, scrypt verification | Serial, 8 samples | 48.124 / 45.838 / 61.686 / 61.686 | 44.363 / 44.437 / 48.541 / 48.541 | 20.78 → 22.54 req/s | 0 → 0 |
| Login, scrypt verification | Concurrency 4, 4 samples | 92.162 / 76.868 / 137.174 / 137.174 | 57.112 / 55.888 / 62.051 / 62.051 | 29.06 → 64.07 req/s | 0 → 0 |

The library SQL change reduced serial average latency by about 40% and p95 by about 58%; concurrency-4 average fell about 47%, with throughput rising about 90%. It returns `is_favorite` through one SQL query with indexed `EXISTS` probes instead of issuing a favorite lookup for each track.

Search parallelization reduced the cold fixture request from 185.449 ms to 154.037 ms (about 17%). Mean and median were effectively flat because most samples were cached; the concurrency-4 p95 improved about 3%. This is a fixture-only result, not a claim about live Spotify or SoundCloud performance.

Async scrypt improved concurrency-4 login average by about 38%, p95 by about 55%, and throughput by about 120%. In the matched process snapshots, sampled peak RSS rose from 86.41 MiB to 146.58 MiB under concurrent KDF load. The CPU-bound work no longer blocks the event loop, with a transient memory cost.

The complete per-route p50/p95/p99 and throughput values are in the comprehensive JSON. Route behavior was measured on a small local sample, so these values are host-specific rather than production capacity estimates.

## SQLite

Verified on the isolated benchmark DB:

- `journal_mode=wal`, `synchronous=NORMAL`, `foreign_keys=1`, `busy_timeout=5000 ms`, `temp_store=MEMORY`, `mmap_size=256 MiB`.
- `integrity_check` returned `ok`; `foreign_key_check` returned no rows.
- Query plans use the downloaded-track index, user-leading favorites/history/playlist indexes, playlist-track position index, and session/token primary-key indexes. The library favorite check uses the covering `(user_id, track_id)` index.
- Playlist listing still uses temporary B-trees for `GROUP BY` and `ORDER BY` on the small seeded dataset.
- `idx_history_played_at` and `idx_history_played_id` were not selected by the current user-scoped history query. `idx_favorites_created` and `idx_playlists_updated` appear redundant beside their user-leading composite indexes for current scoped reads. These are review candidates only; no schema or index changes were made.

## Fixes and security

- Replaced per-track favorite database lookups in `/api/library` with one query that selects the favorite flag.
- Moved password scrypt work off the event loop and retained constant-work verification for unknown users. Registration duplicate behavior remains `409 EMAIL_IN_USE`.
- Started Spotify, SoundCloud, and YouTube search work concurrently; existing error/fallback behavior remains intact.
- Closed reader streams on disk/network failures, canceled R2 response readers on failed writes, removed partial artifacts, and cleared follow-stream timers/handles on client disconnect. R2 key probing now returns on its first hit, aborts sibling checks, and has a 5-second per-probe timeout. Tests cover fast-hit cancellation, all-probe timeout, same-track de-duplication, queue bounds, network failure, stale partials, cache-full rejection, ENOSPC, and terminal-state races.
- Test fixtures now set YouTube/Deezer disable flags to the exact value consumed by the downloader and assert those flags, preventing accidental real provider downloads from fixture-based tests.
- Redacted signed URLs, credentials, and local paths from downloader error logs. Security tests assert passwords and session tokens do not appear in captured server logs; playlist ownership/IDOR, URL validation, CORS, and response headers are also covered.
- Moved the unused `shadcn` CLI from runtime dependencies to development dependencies and applied non-major npm audit fixes. The root and server production-only audits now show zero advisories. Full root audit retains 6 low/moderate advisories (2 low, 4 moderate) in the `shadcn` development CLI graph; clearing them requires a breaking major change, so no forced downgrade was applied.

## Verification

- `npm test` passed on Node 20.20.2 and Node 24.18.0 after dependency and code updates. Each run covered all 13 root MJS tests, 17 backend tests, API/security/queue regressions, and the Vite production build.
- The project manifests declare Node 20.x. Wrangler (`>=22.12`) and server `content-disposition` (`>=22`) declare newer runtime requirements, so D1/Wrangler deploy or migration commands were not run. The tested root suite and backend suite work on Node 20.
- No frontend visual files, DB schema, indexes, or production data were changed.
- This workspace has no `.git` directory; a Git diff or clean/dirty state could not be established. The restored tests were written against the checked-out source behavior rather than copied from an unverified upstream revision.
- There is no API for canceling a queued/running background download; the lifecycle suite covers playback follow-stream disconnect and source-reader cancellation on failures. Adding download cancellation would require a new API contract and remains unimplemented. The Deezer-specific `downloadDeezerSync` write-error branch also lacks its own direct mock test, although equivalent direct-URL and R2 ENOSPC paths are covered.

## Artifacts

- `backend-node24-before.json` / `backend-node24-after.json`: matched library query before/after.
- `backend-node24-before-search-login-async.json` / `backend-node24-after-search-login-async.json`: matched search and login before/after.
- `backend-node24-comprehensive-after.json`: final all-route run, resource snapshots, fixture calls, SQLite pragmas and plans.

## Files changed

- Backend implementation: `server/src/audioDownloader.js`, `server/src/db.js`, `server/src/r2Storage.js`, `server/src/server.js`, `server/src/spotifyService.js`, `src/lib/streamAvailability.js`.
- Backend benchmark and fixtures: `server/scripts/backend-benchmark.mjs`, `server/scripts/perf-preload.mjs`.
- Backend tests: `server/tests/backend-regressions.test.js`, `server/tests/download-lifecycle.test.js`.
- Root test support and scripts: `tests/helpers/backend-fixture.mjs`, `tests/helpers/isolated-server.mjs`, `tests/api-smoke.mjs`, `tests/catalog-selectors.mjs`, `tests/frontend-architecture.mjs`, `tests/matching.mjs`, `tests/player-store.mjs`, `tests/queue-security.mjs`, `tests/radio-auth-gate.mjs`, `tests/radio-recommender.mjs`, `tests/regressions.mjs`, `tests/search-quality.mjs`, `tests/security-regressions.mjs`, `tests/source-audit.mjs`, `tests/ui-regressions.mjs`.
- Root scripts/dependencies/docs: `package.json`, `package-lock.json`, `README.md`, `docs/superpowers/plans/2026-11-14-backend-perf-verification.md`.
- Performance artifacts: all five JSON files listed above and this summary.
