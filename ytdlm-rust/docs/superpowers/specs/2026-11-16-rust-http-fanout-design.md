# Rust HTTP stream fanout design

## Goal

Reduce high-concurrency playback latency by letting the Rust gateway deliver one active YouTube source stream to many identical playback requests, without routing every audio response through the Wavebox Node fanout.

## Evidence

The 2026-11-16 six-level run confirms the Rust gateway is selected. At 1000 listeners, Rust produces the first WebM cluster at about 430 ms and uses about 0.11 CPU seconds; the Node backend uses about 2.05 CPU seconds and reaches about 272 MiB RSS. Browser `playing` is 1141 ms and follower p95 is 1405 ms. The remaining delay is downstream fanout, not source startup.

The latest user-provided run shows `src → playing` favors Rust serve at 5–100 listeners (55–123 ms Rust versus 232–616 ms Node). Node is ahead by 130 ms at 500 listeners and 66 ms at 1000. Rust still emits the first piece 265–588 ms earlier than Node at 50–1000 listeners, while follower p95/p99 rises from 759/761 ms at 500 to 1405/1419 ms at 1000. This points to fanout delivery and connection scheduling as the remaining high-concurrency bottleneck. A follow-up now retains one bounded 64 KiB copy of the first source chunk in the shared session and defers each subscriber's spool-file open until after it has consumed that prefix. This shifts file work behind the first response bytes; it needs a new high-load measurement before any speedup claim.

The follow-up measurement now shows Rust serve's first WebM cluster fastest at all six listener counts, and `resolve → playing` fastest at five of six. In the detailed run, follower first-byte p95/p99 fell from 759/761 ms to 387/392 ms at 500 listeners and from 1405/1419 ms to 666/669 ms at 1000; all follower responses succeeded. The 50-listener `resolve → playing` outlier is isolated before the audio source starts: Node `/api/resolve` took 699 ms, while browser `src → playing` was 18.8 ms and Rust follower p99 was 29.9 ms. The other listener levels' resolve calls took about 27–32 ms. Treat the 50-listener resolve delay as a one-run Node/event-loop or synchronous setup outlier pending repetition; it does not indicate slow Rust audio delivery.

After deferring cache queue draining until the resolve response was sent, a single 50-listener live run measured `/api/resolve` at 3.1 ms, down from the prior 699 ms observation. `resolve → playing` was 901.7 ms, while `src → playing` was 369.1 ms, the first cache cluster was observed at 895.1 ms, and follower p95/p99 was 341/342 ms with 0 errors. The resolve path improved, but source timing varied substantially in this one run; do not treat it as a stable stream-latency improvement. The report is `%TEMP%/wavebox-backend-only-audio-N6YIt5/results.md`.

## Design

- The Rust HTTP server coalesces active single-track `GET /stream` requests only when target and every output-affecting playback option match. Requests with explicit access tokens and continuous playlists remain independent.
- One producer owns the `AudioStream`. It writes each emitted `Bytes` chunk once to a temporary spool file and publishes the completed byte length and terminal state through a Tokio watch channel.
- Each HTTP subscriber begins with the shared in-memory prefix (at most 64 KiB), then lazily opens an independent spool-file cursor and follows the remaining bytes in bounded 64 KiB chunks. Watch updates wake readers when more bytes arrive; per-client network backpressure does not block the upstream producer. The temporary file is removed by RAII after the producer and all subscribers release it.
- Disconnecting one client removes only that subscriber. The upstream stream is cancelled when the last subscriber leaves. Source and spool errors terminate all remaining bodies consistently, and registry entries are removed on completion or failure.
- Wavebox may return a direct Rust stream URL only when both an internal gateway and an explicitly reachable public gateway URL are configured and no gateway API key is enabled. Otherwise it keeps the existing Node stream route. The Node background download remains a subscriber, so browser clients and the cache download share the same Rust producer.
- When direct Rust playback is selected, Wavebox queues its background cache job but drains that queue only after the `/api/resolve` response finishes (or closes). The queue admission check remains synchronous, so queue-full/shutdown errors retain their HTTP behavior; Node fallback playback still starts cache work immediately.

## Compatibility and safety

- `HEAD /stream`, health, metadata, search, authentication, response headers, and non-identical stream options retain their current behavior.
- Direct URLs carry only the video ID and playback options; API keys are never placed in a browser URL.
- Temporary media data is not promoted into the persistent audio cache and is cleaned up after the active session ends.
- Deterministic tests use synthetic byte streams and local HTTP servers. A low-concurrency live playback check verifies the direct Rust route; high-concurrency live tests are left to the user’s existing reports to avoid extra load.

## Acceptance criteria

1. Two concurrent identical requests invoke the source factory once and both receive identical bytes beginning at byte zero, including when the second request joins after data has been written.
2. Requests with different output options do not share a producer.
3. A disconnected subscriber does not stop other subscribers; the last subscriber cancels the source and releases the spool file.
4. Producer and file-write failures reach subscribers and remove the registry entry and temporary file.
5. Wavebox direct playback is opt-in, omits API-key-protected gateways, and keeps the Node fallback when no public Rust URL is configured.
6. The corrected benchmark sends follower HTTP requests to the Rust gateway and verifies audio response status/bytes rather than timing a redirect body.
