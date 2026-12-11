# ytdlm Fast Path Implementation Plan

> **For agentic workers:** execute the tasks in order and verify each backend change.

**Goal:** Add `@ytdlm/ytdlm` as the first-byte YouTube audio path while retaining Piped and yt-dlp fallbacks.

**Architecture:** Stream ytdlm's WebM/Opus Readable directly into the existing partial-file and early-playback flow. Race it against configured Piped and the existing yt-dlp URL path; abort losing streams and use the established full-download yt-dlp path when the fast race fails.

**Tech Stack:** Node.js 20 ESM backend, `@ytdlm/ytdlm` 1.1.1, Node Readable streams, `node:test`.

**Spec:** User request to integrate the previously isolated benchmark winner into the project without losing reliability.

## Global Constraints

- Do not alter the frontend or R2 behavior.
- Preserve cookie, proxy, extractor-argument, and `YT_DISABLE` behavior.
- Do not write incomplete or failed streams into the completed-file cache.
- Retain the existing yt-dlp download path as the fallback.

## Review Focus

- ytdlm's first emitted bytes must reach the existing player-follow stream while being cached.
- Provider errors, empty streams, timeouts, and cancellation must remove partial files.
- When ytdlm fails, yt-dlp must remain available without waiting on a dead stream.
- ytdlm must not run when YouTube is disabled or transport settings it cannot honor are active.
- A missing Piped configuration must not disable ytdlm.

### Task 1: Dependency and streaming regression coverage

**Files:**
- Modify: `server/package.json`, `server/package-lock.json`
- Modify: `server/tests/download-lifecycle.test.js`

- [x] Add ytdlm 1.1.1 as an exact backend dependency.
- [x] Add tests for ytdlm-first-byte delivery with no Piped endpoint and yt-dlp fallback after ytdlm failure.
- [x] Run those focused tests and confirm they fail before the implementation.

### Task 2: Streaming integration

**Files:**
- Modify: `server/src/audioDownloader.js`

- [x] Import `streamAudio` and add a bounded Readable-to-part-file helper that supports abort, first-byte timing, size checks, player teeing, cleanup, and atomic rename.
- [x] Include ytdlm in the existing first-byte race independently of Piped configuration.
- [x] Preserve standard yt-dlp fallback and map ytdlm output to the existing YouTube cache validation path.
- [x] Run focused backend regressions and the backend test suite.

### Task 3: Review and report

- [x] Inspect the changed files and report measured benchmark context separately from the code change.
- [x] Report all executed checks and any unverified real-network behavior.
