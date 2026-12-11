# ytdlm Rust Port — Design Proposal

## Intent

Replace the JavaScript ytdlm engine with a fast, native Rust library and `ytdlm` CLI while keeping the documented stream, download, metadata, search, server, authentication, and playback-speed behavior available. The Rust port should support applications such as Discord bots directly through its library and through the HTTP gateway.

The upstream repository is checked out at `568ab63bb47da69ce53e436152cd2f725c607ece`. Its engine is in `src/` and `bin/ytdlm.js`; `sdks/rust` is a small subprocess/HTTP client and does not implement the engine.

## Goals

- Provide an asynchronous Rust library and a native `ytdlm` executable.
- Port InnerTube resolution, anonymous guest sessions, SABR/UMP requests and demultiplexing, player URL deciphering, and WebM/EBML processing.
- Preserve low-latency, backpressure-aware live WebM/Opus streaming with bounded per-stream memory.
- Produce seekable Opus/WebM downloads with correct duration and cue/seek metadata without keeping the full media file in RAM.
- Keep the documented CLI commands (`stream`, `download`, `info`, `search`, `serve`, and `auth`) and yt-dlp-style common invocation/JSON output.
- Keep the existing Rust SDK's useful API concepts while letting Rust callers use the engine directly without spawning Node.js.
- Preserve guest isolation for itag 251, optional itag 774 authentication behavior, and the documented 0.10x–4.00x speed modes.
- Port the `streamContinuous` library API for playlist arrays and async providers, including track lifecycle events and recovery from individual track errors.
- Preserve the HTTP gateway endpoints `/stream`, `/info`, `/search`, and `/health`, with optional API-key authentication.

## Non-goals

- Porting the Python, Java, or JavaScript Discord bot examples into Rust; they remain examples for their respective ecosystems.
- Adding support for DRM-protected media or circumventing DRM.
- Requiring Node.js at runtime after the Rust engine is complete.
- Re-encoding normal 1.0x streams or changing the WebM/Opus output format.

## Anti-goals

- Unbounded buffering of stream clusters or complete downloads in memory.
- Sending account credentials/cookies with guest itag 251 requests.
- Shell interpolation when launching optional FFmpeg processing.
- Quietly swallowing malformed protocol data, invalid speed values, authentication failures, or expired stream URLs.

## Constraints and compatibility

- The source project is MIT licensed and its contributor guidance prohibits DRM circumvention, committed personal tokens/cookies, and commercial copyrighted media in examples or validation material.
- Use Rust edition 2024 with an MSRV of 1.89 or newer; keep project-owned unsafe code disallowed unless a reviewed platform requirement proves it necessary.
- The current Rust SDK exposes speed normalization/filter helpers, `TrackInfo`, `YtdlmClient`, metadata lookup, stream subprocess support, and HTTP URL construction. The port should retain compatible concepts and document any signature changes needed for direct library streaming.
- CLI spellings and defaults should follow the upstream help/README where practical: itag 251, guest mode by default, speed 1.0, start offset 0, server bind `127.0.0.1:8787`, and five search results.
- `bestaudio` may attempt authenticated itag 774 when a valid token is available, then fall back to an isolated guest itag 251 request if 774 cannot be used; an explicit strict `774` request must return a visible missing-token, rejected-token, or unavailable-format error instead of silently changing quality.
- The native CLI is built and installed through Cargo, with Windows, Linux, and macOS as the intended targets. Existing npm JavaScript entry points remain available as the legacy reference during the parity period; maintaining npm CJS/ESM API compatibility is not a requirement of the Rust port.
- Live streaming is the memory-sensitive path. Seekable download assembly must use temporary files or seekable output and a compact cue index so memory does not grow with media duration.
- The existing JavaScript source should remain in place as a behavioral reference while Rust parity is built. Removal or archival of the reference implementation is a later migration decision after parity is established.

## Approaches considered

1. **Complete native Rust port — selected proposal.** Implement the engine, library, CLI, and gateway in Rust. This matches the request and removes the Node.js runtime requirement, while requiring the most protocol and compatibility work.
2. **Native core first, gateway and advanced options later.** Implement streaming, downloads, metadata, search, and the core CLI first, then add server/auth/advanced speed behavior. This creates a usable intermediate release sooner, but leaves visible feature gaps and requires the full design to span multiple stages.
3. **Rust wrapper around the Node.js program.** Reuse upstream behavior through subprocess calls. This is the smallest change, but keeps Node.js as a runtime dependency and does not port the engine, so it does not meet the stated goal.

The complete native port is the proposed choice. Delivery should still be staged internally so protocol parsing and streaming can be validated before the CLI and gateway are switched over.

## Proposed architecture

Add a Cargo workspace at the repository root, extending the existing publishable Rust package rather than creating a second package with the same crate name:

- `sdks/rust` (`ytdlm-rs`): asynchronous library containing shared types, request resolution, guest/auth session management, search and metadata, player deciphering, protobuf/UMP, SABR transport, WebM assembly, download support, and an optional HTTP gateway feature. This expands the existing crate in place so its crate name and crates.io publishing directory remain stable.
- `crates/ytdlm-cli` (`ytdlm-cli`): the `ytdlm` binary, depending on the library and exposing the documented command/flag surface. The `serve` command enables the library's server feature. The existing `sdks/rust` API is folded into or re-exported by the library so Rust applications can call it without launching a child process.

The implementation should use Tokio and an async HTTP client for cancellation and streaming backpressure, Clap for argument parsing, and a small HTTP server framework for gateway routes. Protocol varints, protobuf wire handling, UMP demuxing, and EBML/WebM patching should stay in explicit, bounded modules rather than buffering opaque responses. The YouTube player decipher path should execute only the extracted transform in an embedded, restricted JavaScript runtime or an equivalently isolated implementation; it must not expose host process, filesystem, or network APIs. Dependency and runtime selection is left to the implementation plan after checking current crate support and Windows build behavior.

Live streams should yield the patched WebM initialization data and each selected Opus cluster as soon as they arrive, blocking upstream reads when the downstream consumer is behind. Downloads should write clusters to a temporary/seekable file, retain only cue offsets and timing metadata, and patch final duration/SeekHead/Cues without retaining the complete media payload in RAM. For non-1.0x speed, auto mode should use FFmpeg for pitch-preserving or tape resampling when available and otherwise fall back to WebM timestamp scaling, matching upstream behavior while reporting the selected mode. An explicit FFmpeg-only mode should fail clearly if FFmpeg is unavailable or fails. FFmpeg must be invoked with an argument vector and no shell.

## Feature scope

- Resolve YouTube URLs, video IDs, and `ytsearch:` queries; fetch guest visitor data; request TVHTML5 playback metadata; fetch oEmbed metadata; select audio itags 251/774; and preserve the documented guest fallback rule.
- Decode the required protobuf/UMP fields and handle media, response headers, cookies, redirects, retries, and refreshed SABR sessions.
- Parse and patch EBML/WebM initialization, live unknown-length segments, cluster timing, seek head, duration, and cue indexes.
- Support stream, seek offset, looping, download, metadata JSON, search, and playback-speed options in the CLI and library.
- Support continuous multi-track streams from a list or async provider, with track start/end/error notifications and bounded retry/skip behavior for a failed item.
- Support optional TV device authorization and local token storage with restrictive file permissions where supported; secrets must never appear in debug output.
- Serve stream/info/search/health routes and optionally require an API key, comparing credentials without logging them.
- Keep errors structured by stage (input, network, protocol, decipher, media, filesystem, authentication, server) and render concise CLI diagnostics.

## Performance and reliability requirements

- Live media memory should be bounded by the configured stream buffer plus the current response/cluster and protocol state, independent of track duration.
- Concurrent streams must not share mutable guest-session or decipher state unsafely; caches should be bounded and synchronized.
- Network requests need explicit timeouts, cancellation propagation, and bounded retry/refresh behavior.
- File output should use safe path handling and finalize atomically where possible so interruption does not leave a seemingly complete corrupt file.
- Release builds should use standard Rust optimization settings; performance work should follow measured bottlenecks rather than adding unsafe code preemptively.
- The migration can be validated with deterministic protocol/media fixtures and live guest-mode checks using the documented Creative Commons benchmark. Live authenticated itag 774 checks must use credentials supplied by the operator and must never block local builds or place secrets in the repository.

## Delivery sequence

1. Establish workspace/package layout and port input parsing, metadata types, speed normalization, protobuf wire helpers, and UMP demux behavior.
2. Port guest InnerTube resolution and deciphering, then implement SABR streaming with cancellation, backpressure, and session refresh.
3. Port WebM live initialization and streaming assembly; add seekable file assembly using temporary files and cue indexes.
4. Expose direct Rust library APIs and update the Rust SDK surface for metadata, streams, downloads, and URL construction.
5. Implement the compatible CLI commands, JSON output, progress/error handling, and optional FFmpeg speed processing.
6. Add the HTTP gateway and optional API-key handling; document build, use, configuration, and migration from the Node.js CLI.
7. Make Cargo the documented native install/build path after implementation checks and manual CLI smoke checks succeed; keep the existing npm package and JavaScript reference during the parity period, without promising a Rust-backed npm API.

## Decisions left to the builder

- Choose and pin actively maintained Rust crates compatible with the installed Rust toolchain and Windows, especially for the embedded decipher runtime and HTTP streaming.
- Define exact Rust library stream types and cancellation semantics while keeping ergonomic use with Tokio/Discord voice consumers.
- Set practical request timeouts, retry limits, cache bounds, temporary-file placement, and server concurrency limits.
- Map upstream CLI JSON fields exactly where documented and record any unavoidable compatibility differences.
- Decide whether the gateway is always compiled or enabled behind a Cargo feature; default packaging should keep the CLI small without omitting documented functionality.

## Approval status

The user authorized implementation of the complete native Rust port in the current checkout. The Rust workspace foundation, input/speed helpers, and protobuf/UMP protocol layer are implemented; remaining work continues through the delivery sequence above.
