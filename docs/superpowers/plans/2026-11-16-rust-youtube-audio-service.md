# Rust YouTube audio service integration

## Goal

Make the Rust `ytdlm serve` binary the backend's only YouTube audio extractor. Remove the Node `@ytdlm/ytdlm` and `youtube-dl-exec` runtime paths, including the yt-dlp search fallback and warm worker.

## Implementation

1. Add a Rust gateway lifecycle module. It accepts an explicitly configured gateway URL or starts one long-lived local Rust binary, waits for `/health`, reports startup failures, and shuts down only the process it owns.
2. Route YouTube audio requests and candidate retries through the Rust `/stream` endpoint. Keep unrelated catalog sources, direct SoundCloud progressive streams, R2 storage, and optional Piped/Rapid fallbacks intact.
3. Remove yt-dlp-only SoundCloud HLS handling and stop selecting HLS when a direct progressive stream is unavailable.
4. Remove both npm dependencies and stale worker/search/download code; document Rust binary and gateway configuration.
5. Update backend tests for Rust-only extraction and run the backend regression suite.

## Verification

- Test gateway URL validation, health readiness, child-process startup/exit, streaming query parameters, and abort propagation using local fixtures.
- Run `npm test` from `server` and inspect dependency manifests for any remaining runtime imports of the removed packages.
