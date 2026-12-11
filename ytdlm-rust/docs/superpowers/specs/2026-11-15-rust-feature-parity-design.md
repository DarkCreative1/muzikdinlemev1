# Rust Feature Parity Addendum

## Intent

Close the concrete compatibility gaps found after the first native Rust port: restore the existing HTTP gateway's response contract and provide Rust users with progress and loop notifications while preserving idiomatic Rust APIs.

## Goals

- Make `/`, `/health`, `/search`, `/info`, and `/stream` wire responses compatible with the existing gateway, while preserving already-used Rust response fields.
- Return complete resolved audio metadata (`url`, duration, MIME type, bitrate, sample rate, channels, speed, pitch mode, filter, filename) and an `/info` `streamUrl`.
- Accept the existing query aliases and `0`/`1` boolean values, including `url`, `query`, `rate`, `startTimeMs`, `preservePitch`, `guest`, `loop`, and `tape`.
- Restore stream metadata headers and add a Rust progress callback plus a subscribable stream event channel for progress and loop events.
- Restore `OPTIONS` CORS preflight, `HEAD /stream` metadata responses, and comma-separated multi-track streaming through the existing continuous provider.
- Keep bounded, cancellable stream behavior and avoid blocking the async worker on progress listeners.

## Non-goals

- Reproduce JavaScript object, callback, or EventEmitter syntax in Rust.
- Port language-specific Discord SDK examples into the Rust library.
- Claim live YouTube compatibility from local fixtures; live service behavior remains externally dependent.

## Approaches

1. Mirror JavaScript signatures and event methods exactly. This would make a Rust API awkward and still could not provide source-level Node compatibility.
2. Preserve HTTP wire compatibility and offer idiomatic Rust callbacks/events. **Chosen:** this keeps existing gateway consumers working and gives Rust consumers typed progress and loop events.
3. Fix only response headers. This would leave metadata payloads, aliases, search/health response shapes, and streaming notifications inconsistent.

## Design

Add the missing metadata to `TrackInfo`, serialize it with the existing camelCase convention, and build gateway payloads and headers from resolved metadata. Parse legacy query spellings without losing Rust's current aliases. Progress is reported as typed `AudioProgress` through a coalescing latest-value watch channel and an optional callback on a dedicated blocking worker; `AudioStream::subscribe_loop_events` exposes loop counts through a separate watch channel so a slow progress consumer cannot starve loop state. Existing stream bytes remain unchanged. The gateway adapts the existing continuous stream for comma-separated targets and resolves metadata without consuming audio for HEAD requests.

## Constraints

- Keep media bytes on stdout and diagnostic output on stderr.
- Preserve the 512 KiB default bounded audio queue and cancellation on drop.
- Use no shell execution and add no mandatory runtime dependency.
- Verify with local mock servers and synthetic WebM/UMP fixtures; do not rely on live YouTube for deterministic tests.
