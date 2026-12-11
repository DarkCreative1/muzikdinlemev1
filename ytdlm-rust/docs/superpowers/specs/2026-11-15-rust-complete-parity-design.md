# ytdlm Complete Rust Behavior Parity

## Intent

Complete the native Rust implementation of the user-visible ytdlm behavior in the checked-out JavaScript engine, CLI, HTTP gateway, verification suite, and Discord music manager. This expands the earlier Rust-port design after the user explicitly asked to port every remaining feature. The JavaScript implementation remains as a reference and as a separately usable legacy package.

## Goals

- Match the JavaScript resolver's player discovery, signature timestamp, guest visitor rotation, OAuth storage, metadata fallback, and audio format behavior.
- Match SABR streaming and downloads, including gap recovery, safe redirects, URL query replacement, optional FFmpeg configuration, bitrate/VBR/application settings, download-to-memory, and progress notifications.
- Match continuous playback behavior, including looping lists by default, per-track progress and errors, and one loop notification per completed loop.
- Match the CLI's default command selection, documented and yt-dlp compatibility aliases, JSON fields, progress output, output paths, and auth behavior.
- Match gateway configuration environment variables, route/error response shapes, URL options, and the existing health/search/info/stream contracts.
- Port the operational behavior of the JavaScript multi-guild Discord music manager into an idiomatic Rust manager that callers can connect to Songbird, Serenity, Twilight, or another voice backend.
- Keep all public Rust APIs safe, asynchronous where needed, bounded for normal streaming, and compatible with existing callers where practical.

## Non-goals

- Reproduce JavaScript's CommonJS/ESM syntax or maintain the npm package through Rust; the checked-in JavaScript package remains independently usable.
- Recreate Python or Java APIs as separate Rust crates. Their useful engine and gateway behaviors are exposed by the Rust library and CLI.
- Add a mandatory Discord/voice dependency to the default Rust build. The Rust music manager is voice-backend-neutral.
- Remove the JavaScript source, publish packages, or push changes to a remote.

## Approaches

1. **Rust-native behavior parity (selected).** Preserve each user-visible behavior through idiomatic Rust types and methods. This keeps bounded streaming and native cancellation, while matching the upstream CLI and wire behavior.
2. **Literal JavaScript API emulation.** Reproduce Node `Readable`, event emitter, and package entrypoint shapes in Rust. Rust has no compatible runtime surface, so this would create an awkward wrapper without improving behavior parity.
3. **Keep the current partial Rust port.** This avoids changes but leaves documented CLI, resolver, recovery, and manager behavior missing, contrary to the user's request.

## Constraints and decisions

- Rust 2024, MSRV 1.89, Tokio async runtime, and current workspace/package layout.
- Keep guest playback isolated from OAuth credentials and account headers.
- No unbounded buffering of live clusters or downloaded media unless a caller explicitly requests an in-memory download result.
- Preserve existing Rust API signatures when adding richer option-based variants; retain compatibility wrappers.
- Use local Axum fixtures for protocol, API, gateway, CLI, and manager behavior. Live YouTube checks remain opt-in because they depend on external network/account state.
- Keep CLI stdout reserved for media/structured data and send progress and diagnostics to stderr.
- The requested all-features scope includes the source bot manager's queue, track/queue loop modes, seek, speed changes, radio provider, skip, and guild cleanup, represented without binding the engine to a particular Discord crate.

## Rust feature mapping

| Upstream surface | Rust surface |
| --- | --- |
| `src/innertube.js`, `src/decipher.js` | `innertube.rs`, `decipher.rs`, auth store and player cache |
| `src/protobuf.js`, `src/sabr-stream.js` | `protocol.rs`, `sabr/session.rs`, `sabr/stream.rs`, `sabr/download.rs`, `continuous.rs` |
| `src/webm.js`, `src/transcode.js` | `webm/`, `speed.rs`, `transcode.rs` |
| `src/index.js`, `src/index.mjs` | `YtdlmClient` and public Rust exports |
| `bin/ytdlm.js` | `crates/ytdlm-cli` |
| `src/server.js` | optional `server` feature and Axum routes |
| `sdks/javascript/discord-js-bot.js` | backend-neutral `GuildMusicManager` for Rust voice integrations |
| `test/verify.js` | deterministic Rust unit/integration fixtures plus opt-in live verification |

## Acceptance

- Every upstream core, CLI, HTTP, and Discord-manager feature listed in this design has a Rust equivalent and a test or documented external-verification limit.
- `cargo fmt`, the full workspace test suite, all-features check, release build, and CLI help/argument smoke checks pass.
- No live YouTube claim is made without a successful opt-in live run.
