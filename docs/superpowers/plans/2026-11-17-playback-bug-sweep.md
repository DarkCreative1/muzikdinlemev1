# Playback Bug Sweep Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find and fix reproducible audio playback and related media-selection bugs across the existing app.

**Architecture:** Audit five independent layers: browser player state, HTTP playback delivery, download/cache lifecycle, search result matching, and upstream media providers. Keep fixes local to each layer and add regression coverage using the repository's existing test style.

**Tech Stack:** React, Node.js, Fastify, native `node:test`, repository `.mjs` regression scripts.

**Spec:** User request in this Codex conversation: autonomously identify and fix bugs similar to tracks stopping early; use several agents and test thoroughly.

## Global Constraints

- Investigate and reproduce before changing behavior.
- Add a regression test and observe it fail before the production fix.
- Do not overwrite or remove the recent WebM duration metadata fix in `src/context/PlayerContext.jsx` and `server/src/audioDownloader.js`.
- Avoid edits outside each assigned layer; generated `dist/` is not a source of truth.
- Report only findings confirmed by a regression test or a concrete reproduction.

## Review Focus

- Track change, seek, and queue transitions do not leave stale player state — `tests/player-store.mjs`.
- Partial/ranged requests return correct bytes and headers — `server/tests/backend-regressions.test.js`.
- Cached and freshly downloaded media have consistent duration and lifecycle behavior — `server/tests/download-lifecycle.test.js`.
- Search filters respect Turkish Unicode word boundaries and parse YouTube lockup durations without confusing titles — `server/tests/youtube-search-regressions.test.js`.
- Provider duration units are normalized before source matching — `server/tests/provider-resolution-regressions.test.js`.

## Work Units

1. Browser player: `src/context/PlayerContext.jsx`, `src/store/playerReducer.js`, `src/components/player/*`; player-store regression test.
2. HTTP playback: `server/src/server.js`, `server/src/playbackRouting.js`, `server/src/r2Storage.js`; backend regression test.
3. Download/cache lifecycle: `server/src/audioDownloader.js`, `server/src/downloadState.js`; lifecycle regression test. Preserve the existing WebM-duration fix.
4. Search matching: `server/src/youtubeSearch.js`, `server/src/searchFilters.js`; focused YouTube search regression tests.
5. Provider resolution: `server/src/rustYtdlmGateway.js`, `server/src/spotifyService.js`, `server/src/soundcloudService.js`, `server/src/deezerService.js`, `server/src/rapidApi.js`; focused provider regression tests.

Each unit must independently verify its regression test. After integration, run the full `npm test` suite and inspect all reported file changes.

## Second Pass

Continue the autonomous bug sweep in five previously unexamined areas, with disjoint file ownership:

1. Search UI request races: `src/lib/api.js`, `src/hooks/useDebouncedSearch.js`, `src/pages/SearchPage.jsx`; dedicated search-flow regression test.
2. Library/playlist state: `src/context/LibraryContext.jsx`, `src/pages/LibraryPage.jsx`, `src/pages/PlaylistPage.jsx`, playlist dialogs; `tests/ui-regressions.mjs`.
3. Client track/stream normalization: `src/lib/track.js`, `src/lib/streamAvailability.js`, `src/lib/mediaKey.js`, `src/lib/catalogSelectors.js`, `src/pages/TrackPage.jsx`; no confirmed fix was required.
4. Database integrity: `server/src/db.js`; `server/tests/database-regressions.test.js`.
5. Authentication/session transitions: `src/context/AuthContext.jsx`, `src/pages/AuthPage.jsx`, auth routes in `server/src/server.js`; `tests/auth-session-regressions.mjs`, preserving the stream-route behavior from the first pass.

Keep only findings reproduced by a test or a concrete local flow. Integrate any new regression files into the existing `npm test` commands, then rerun both root and backend suites.
