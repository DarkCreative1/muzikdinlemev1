# Native Rust Streaming Engine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Turn the existing `ytdlm-rs` SDK package into the native asynchronous SABR/UMP audio engine and Rust library used by the `ytdlm` CLI.

**Architecture:** Keep `sdks/rust` as the published `ytdlm-rs` package and expand its modules in place. Add a repository-root Cargo workspace and a separate `crates/ytdlm-cli` package; the second plan covers the CLI, HTTP gateway, and migration documentation after this engine exposes stable interfaces. The engine streams WebM/Opus clusters with bounded buffers, resolves guest/auth playback contexts, and assembles downloads through seekable temporary files.

**Tech Stack:** Rust 2024 (MSRV 1.89); Tokio; reqwest with rustls and streaming; serde/serde_json; bytes and futures; explicit protobuf/UMP and EBML/WebM parsers; embedded restricted QuickJS through `rquickjs`; optional FFmpeg subprocesses with argument arrays; optional Axum gateway.

**Spec:** [2026-11-15-rust-port-design.md](../specs/2026-11-15-rust-port-design.md)

## Global Constraints

- Live media memory must be bounded by the configured stream buffer plus the current response/cluster and protocol state, independent of track duration.
- Guest itag 251 requests must never include account credentials or cookies.
- The native CLI targets Windows, Linux, and macOS; the existing npm package remains available during the parity period.
- Use Rust edition 2024 with an MSRV of 1.89 or newer; project-owned unsafe code is denied.
- The default server bind is `127.0.0.1:8787`, speed is `1.0`, start offset is `0`, and search limit is `5`.
- Non-1.0x auto speed uses FFmpeg when available and otherwise falls back to WebM timestamp scaling with a visible mode diagnostic.
- DRM-protected media and DRM circumvention are out of scope.
- No tokens, cookies, personal credentials, or commercial copyrighted media identifiers may be committed.

## Review Focus

- Malformed protobuf/UMP lengths and truncated varints must return protocol errors without panicking or allocating based on unchecked lengths (Task 3).
- EBML unknown-size elements, truncated clusters, large offsets, and duration overflow must fail safely and preserve valid output bounds (Task 4).
- Player decipher code must not access process, filesystem, network, or host functions, and malformed player JS must return a decipher error (Task 6).
- Guest fallback after an unavailable 774 stream must create a fresh anonymous context; no account state can leak into the guest request (Task 5).
- Cancellation or downstream backpressure must stop upstream network reads and release the SABR task without retaining old clusters (Task 7).

---

### Task 1: Workspace and library foundations

**Files:**
- Create: `Cargo.toml`
- Modify: `sdks/rust/Cargo.toml`
- Modify: `sdks/rust/src/lib.rs`
- Create: `sdks/rust/src/error.rs`
- Create: `sdks/rust/src/model.rs`
- Create: `sdks/rust/src/config.rs`
- Create: `crates/ytdlm-cli/Cargo.toml`
- Create: `crates/ytdlm-cli/src/main.rs`
- Create: `sdks/rust/tests/model_defaults.rs`

**Interfaces:**
- `YtdlmError` is the shared `thiserror` error type with input, network, authentication, protocol, decipher, media, filesystem, and server variants.
- `TrackInfo` retains the existing serde camelCase fields: `video_id`, `title`, `author`, `duration_ms`, `effective_duration_ms`, `itag`, `is_guest`, `mode`, `speed`, and optional `thumbnail`.
- `ClientConfig` owns timeout, guest pool/cache bounds, optional token path, and stream buffer limits.
- `YtdlmClient::from_config(config: ClientConfig) -> Result<YtdlmClient, YtdlmError>` constructs the shared HTTP client and bounded state; `Default` uses documented defaults.

- [x] **Step 1: Create only the workspace/package manifests and minimal source stubs**

Add the workspace members `sdks/rust` and `crates/ytdlm-cli`, resolver 3, and make the CLI depend on the library by local path. Preserve the existing `ytdlm-rs` crate name, set edition 2024/MSRV 1.89, deny project-owned unsafe code, and add `server` Cargo features without pulling Axum into the default library build. Bump the Rust crate version to `2.0.0` for the native-engine/API expansion. Minimal source stubs are configuration scaffolding and may precede tests.

- [x] **Step 2: Write the model/config behavior tests first**

In `sdks/rust/tests/model_defaults.rs`, add `client_config_defaults_to_guest_251_speed_one_and_bounded_buffer` and `secret_debug_output_is_redacted`. Run `cargo test -p ytdlm-rs --test model_defaults`; expected: it fails because the planned configuration and secret types do not exist yet.

- [x] **Step 3: Add shared model, configuration, and structured error modules**

Implement `YtdlmError`, `TrackInfo`, `SearchResult`, `ClientConfig`, and builder defaults. Do not include access tokens in `Debug` output. Re-export stable public types from `lib.rs`.

- [x] **Step 4: Add minimal CLI package entry point**

Create a Clap-derived command skeleton with `stream`, `download`, `info`, `search`, `serve`, and `auth` subcommands; keep command execution as a placeholder until the engine interfaces exist.

- [x] **Step 5: Run the model tests and check the workspace**

Run: `cargo test -p ytdlm-rs --test model_defaults`
Expected: all three model/config behaviors pass.
Run: `cargo check --workspace`
Expected: both packages compile on the installed Windows Rust toolchain; no command implementation is required yet.

### Task 2: Input parsing, playback options, and speed rules

**Files:**
- Create: `sdks/rust/src/input.rs`
- Create: `sdks/rust/src/speed.rs`
- Create: `sdks/rust/tests/input_speed.rs`
- Modify: `sdks/rust/src/lib.rs`
- Modify: `sdks/rust/src/model.rs`

**Interfaces:**
- `extract_video_id(input: &str) -> Result<String, YtdlmError>` accepts 11-character IDs and standard YouTube watch, short, embed, and shorts URLs.
- `sanitize_filename(title: &str, author: &str, itag: u32) -> String` removes path separators/control characters and returns a nonempty filename.
- `normalize_speed(speed: f64) -> f64`, existing compatibility helper `parse_speed(input: &str) -> f64`, checked CLI helper `parse_speed_checked(input: &str) -> Result<f64, YtdlmError>`, and `build_atempo_filter(speed: f64) -> String` preserve the old SDK signatures and 0.10–4.00 range.
- `build_speed_filter(speed: f64, preserve_pitch: bool) -> String` returns either the pitch-preserving atempo chain or tape-mode `asetrate`/`aresample` filter.
- `AudioFormat::{Itag251, Itag774, BestAudio}` represents the format preference; `StreamOptions` contains `format`, `guest`, `strict_hq`, `start_time_ms`, `speed`, `preserve_pitch`, `speed_mode`, and `loop_track`.

- [x] **Step 1: Write URL and speed behavior tests**

In `sdks/rust/tests/input_speed.rs`, add `extracts_supported_youtube_id_forms`, `rejects_untrusted_hosts_and_bad_ids`, `sanitizes_file_names_and_windows_reserved_names`, `parses_comma_decimal_speed_and_keeps_compatibility_helper`, `normalizes_speed_bounds_to_two_places`, `builds_speed_filter_for_pitch_modes`, and `stream_options_default_to_guest_opus`. Run `cargo test -p ytdlm-rs --test input_speed`; expected: missing public APIs cause the new test target to fail.

- [x] **Step 2: Add validated URL/video ID and filename helpers**

Reject unsupported hosts and malformed IDs rather than treating arbitrary URLs as IDs. Keep user query strings for the search resolver rather than passing them through `extract_video_id`.

- [x] **Step 3: Add speed parsing, normalization, and filter construction**

Normalize to two decimal places, clamp valid numeric API inputs to 0.10–4.00 as the existing SDK does, accept `0,85` as `0.85`, and return parse errors for malformed CLI strings. Implement pitch-preserving `atempo` stages and tape-mode `asetrate`/`aresample` filter text.

- [x] **Step 4: Add stream and info option types with upstream defaults**

Default to `AudioFormat::Itag251`, guest mode, zero start offset, speed 1.0, preserve pitch, automatic speed selection, and no loop. `BestAudio` may use authenticated itag 774 and then isolated guest fallback; keep an explicit strict-HQ flag for callers that require 774.

- [x] **Step 5: Run focused tests and check the library and CLI**

Run: `cargo test -p ytdlm-rs --test input_speed`
Expected: all URL, filename, and speed assertions pass.
Run: `cargo check --workspace`
Expected: option types and helper modules compile and are exported.

### Task 3: Protobuf wire codec and UMP demultiplexer

**Files:**
- Create: `sdks/rust/src/protocol.rs`
- Create: `sdks/rust/tests/protocol.rs`
- Modify: `sdks/rust/src/lib.rs`

**Interfaces:**
- `read_varint(input: &[u8], offset: &mut usize) -> Result<u64, YtdlmError>` rejects truncation and overflow.
- `encode_varint(value: u64) -> Vec<u8>` and `wrap_length_delimited(field: u64, payload: &[u8]) -> Result<Bytes, YtdlmError>` encode request fields.
- `parse_fields(input: &[u8]) -> Result<Vec<ProtoField<'_>>, YtdlmError>` returns bounded borrowed protobuf values for wire types 0, 1, 2, and 5.
- `build_format_id_msg(itag: u32, last_modified: u64, xtags: Option<&str>) -> Result<Bytes, YtdlmError>` and `build_client_info_msg(client_version: &str, hl: &str, gl: &str, client_name_id: u32) -> Result<Bytes, YtdlmError>` encode session metadata.
- `build_abr_request(ustreamer_config: &[u8], format_id: &[u8], client_info: &[u8], has_init: bool, player_time_ms: u64, playback_cookie: Option<&[u8]>) -> Result<Bytes, YtdlmError>` writes the request fields needed by the upstream SABR flow.
- `demux_ump(input: Bytes, target_itag: u32) -> Result<UmpResponse, YtdlmError>` yields media segments, playback cookies, redirects, and SABR errors while slicing media from the original response buffer.
- `UmpSegment { itag: u32, is_init: bool, sequence: u64, start_ms: u64, duration_ms: u64, payload: Bytes }` and `UmpResponse { segments: Vec<UmpSegment>, next_playback_cookie: Option<Bytes>, redirect_url: Option<Url>, sabr_error: Option<String> }` are the demux output types.

Implementation note: the protobuf codec and UMP parser share `protocol.rs` to keep bounded parsing helpers private and cohesive. Redirect targets are restricted to HTTPS `googlevideo.com` hosts to prevent protocol data from redirecting the client to unrelated hosts.

- [x] **Step 1: Write wire-format boundary tests**

In `sdks/rust/tests/protocol.rs`, add `round_trips_protobuf_varint_boundaries`, `rejects_truncated_and_overflowing_varints`, `parses_length_delimited_fields_with_bounds`, and `demuxes_target_audio_and_redirect_parts`. Run `cargo test -p ytdlm-rs --test protocol`; expected: compile/assertion failures because the codec/demuxer is missing.

- [x] **Step 2: Implement bounded protobuf wire readers and writers**

Support varint, fixed32/fixed64 skip, and length-delimited fields. Validate every offset/length before slicing; reject unknown wire types and values exceeding configured response bounds.

- [x] **Step 3: Port format ID, client info, and ABR request encoders**

Use the exact field numbers and byte ordering from `src/protobuf.js`; keep protocol structs typed rather than passing ad hoc JSON.

- [x] **Step 4: Port UMP part framing and target-itag extraction**

Handle header/media/cookie/redirect/error parts. Preserve media segment init flags, start time, duration, and payload bytes without copying when possible.

- [x] **Step 5: Run protocol tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test protocol`
Expected: all valid wire cases decode and malformed lengths return `YtdlmError::Protocol`.
Run: `cargo check --workspace`
Expected: protocol modules compile without unchecked indexing or panicking conversions.

### Task 4: EBML/WebM parsing and streaming/file assembly

**Files:**
- Create: `sdks/rust/src/webm/mod.rs`
- Create: `sdks/rust/src/webm/ebml.rs`
- Create: `sdks/rust/src/webm/assembler.rs`
- Create: `sdks/rust/src/webm/seek.rs`
- Create: `sdks/rust/tests/webm.rs`
- Modify: `sdks/rust/src/lib.rs`

**Interfaces:**
- `read_ebml_vint(input: &[u8], offset: usize) -> Result<(u64, usize), YtdlmError>` returns the value and encoded width.
- `build_streaming_init(init: &[u8], duration_ms: u64, speed: f64) -> Result<Bytes, YtdlmError>` patches duration and uses an unknown-size Segment header.
- `WebmClusterAssembler::feed(&mut self, segment: &UmpSegment) -> Result<Vec<WebmEvent>, YtdlmError>` emits one init event and ordered cluster events.
- `copy_and_patch_seekable_webm(spool: &mut (impl AsyncRead + AsyncSeek + Unpin), init_range: Range<u64>, clusters: &[ClusterFileRange], destination: &mut (impl AsyncWrite + AsyncSeek + Unpin), duration_ms: u64, speed: f64) -> Result<SeekableWebmInfo, YtdlmError>` patches final metadata using cue offsets, not retained cluster payloads.
- `WebmEvent::{Init(Bytes), Cluster { timecode_ms: u64, duration_ms: u64, bytes: Bytes }}` and `ClusterFileRange { timecode_ms: u64, duration_ms: u64, offset: u64, length: u64 }` are shared assembly types.

- [x] **Step 1: Write WebM boundary and seek-index tests**

In `sdks/rust/tests/webm.rs`, add `reads_ebml_vint_widths`, `rejects_truncated_vints_and_clusters`, `patches_streaming_segment_to_unknown_size`, and `writes_seek_head_and_sorted_cues_for_synthetic_clusters`. Run `cargo test -p ytdlm-rs --test webm`; expected: compile/assertion failures because the parser is missing.

- [x] **Step 2: Add safe EBML ID/VINT readers and encoders**

Support element widths used by upstream WebM handling, unknown-size segments, unsigned integers, and 64-bit float duration. Return structured errors for invalid/truncated encodings.

- [x] **Step 3: Port init-segment parsing and live header patching**

Locate Segment, Info, Duration, Tracks, and Cluster boundaries; patch duration and the fixed 12-byte Segment header to the standard 8-byte unknown-size header for live output.

- [x] **Step 4: Implement incremental cluster assembly**

Accept UMP payload fragments, detect complete clusters, extract timecodes/durations, and emit events in order. Live mode must discard emitted cluster bytes immediately.

- [x] **Step 5: Implement seek head, cues, and seekable file patching**

Write cluster payloads to a temporary seekable file and track only `{timecode, file_offset}` entries. Build a 56-byte SeekHead and convergent Cue offsets, then write final Segment size and Duration.

- [x] **Step 6: Run WebM tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test webm`
Expected: all synthetic EBML/WebM assertions pass.
Run: `cargo check --workspace`
Expected: live and file assembly APIs compile and file assembly types do not own the media file contents.

### Task 5: InnerTube guest/auth resolution, metadata, and search

**Files:**
- Create: `sdks/rust/src/innertube.rs`
- Create: `sdks/rust/src/auth.rs`
- Create: `sdks/rust/tests/auth_policy.rs`
- Modify: `sdks/rust/src/config.rs`
- Modify: `sdks/rust/src/model.rs`
- Modify: `sdks/rust/src/lib.rs`

**Interfaces:**
- `InnertubeClient::search_videos(query: &str, limit: usize) -> Result<Vec<SearchResult>, YtdlmError>` runs guest search.
- `InnertubeClient::resolve_context(target: &str, options: &StreamOptions) -> Result<SabrContext, YtdlmError>` resolves ID/query, metadata, format, raw SABR URL, player JS URL, UMP config, client version, and session mode; URL deciphering remains in Task 7's session setup.
- `InnertubeClient::new(http: reqwest::Client, config: ClientConfig, auth: AuthStore) -> InnertubeClient` receives shared client state.
- `AuthStore::{load, save, clear}` stores token JSON under the platform config directory with restrictive permissions where supported.
- `SabrContext` contains `TrackInfo`, `raw_sabr_url: Url`, `player_js_url: Url`, `ustreamer_config: Bytes`, format metadata, and a redacted auth mode; it never formats token contents.

- [x] **Step 1: Write format/auth fallback policy tests**

In `sdks/rust/tests/auth_policy.rs`, add `bestaudio_falls_back_to_guest_after_hq_error`, `strict_774_reports_missing_token`, and `guest_context_never_contains_auth_headers`. Run `cargo test -p ytdlm-rs --test auth_policy`; expected: the resolver policy API is missing and the tests fail to compile.

- [x] **Step 2: Implement guest visitor data pool and metadata lookup**

Fetch/rotate anonymous visitor data with a bounded per-client pool, call TVHTML5 player endpoints without cookies/auth, fetch oEmbed data when title/author are missing, and enforce request timeouts.

- [x] **Step 3: Implement guest search and query resolution**

Parse `ytsearch:` prefixes, cap result count, deserialize only required response fields, and resolve freeform stream targets to the first search result.

- [x] **Step 4: Implement optional device authorization and token refresh**

Add device-code login polling, `YTDLM_TV_TOKEN` support, refresh-token renewal, status, and logout. Token refresh errors remain typed and token values never enter logs/errors.

- [x] **Step 5: Implement strict 774 and isolated 251 fallback policy**

For `bestaudio`, try authenticated 774 when available, then resolve 251 in a separate anonymous request if the premium context/format fails. Explicit strict 774 returns a missing-token, rejected-token, or missing-format error.

- [x] **Step 6: Run auth-policy tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test auth_policy`
Expected: non-strict fallback uses a guest context and strict 774 reports auth/format errors.
Run: `cargo check --workspace`
Expected: Innertube/auth interfaces compile with credentials held only in redacted secret-bearing types.

### Task 6: Restricted player deciphering

**Files:**
- Create: `sdks/rust/src/decipher.rs`
- Create: `sdks/rust/tests/player_decipher.rs`
- Modify: `sdks/rust/src/config.rs`
- Modify: `sdks/rust/src/innertube.rs`

**Interfaces:**
- `PlayerDecipher::decipher_sabr_url(&self, url: &Url, player_js_url: &Url) -> Result<Url, YtdlmError>` resolves the `n` challenge and signature transforms.
- `PlayerDecipher::cached_player(&self, player_url: &Url) -> Result<Arc<PlayerProgram>, YtdlmError>` uses a bounded disk/memory cache keyed by player URL/version.
- `PlayerProgram` contains only extracted transform source and metadata; JavaScript execution runs without host globals or filesystem/network access.

- [x] **Step 1: Write synthetic transform and sandbox tests**

In `sdks/rust/tests/player_decipher.rs`, add `executes_signature_transform_from_synthetic_player`, `deciphers_n_query_parameter`, `rejects_malformed_transform_program`, and `does_not_expose_host_process_global`. Run `cargo test -p ytdlm-rs --test player_decipher`; expected: the runtime/transform API is missing and compilation fails.

- [x] **Step 2: Port player script URL discovery and bounded cache**

Fetch player scripts with timeout and size cap; write cache entries atomically beneath the app cache directory and reject unsafe cache paths.

- [x] **Step 3: Port extraction of signature and `n` transform functions**

Follow `src/decipher.js` extraction rules, preserve helper function dependencies, and fail with a typed decipher error when patterns change.

- [x] **Step 4: Execute transforms in an embedded restricted runtime**

Evaluate only the extracted program using the chosen embedded JavaScript engine. Disable process, filesystem, network, module loading, and host function bindings; enforce execution limits where the runtime supports them.

- [x] **Step 5: Run decipher tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test player_decipher`
Expected: synthetic transforms work while malformed code and host-process access fail.
Run: `cargo check --workspace`
Expected: decipher implementation compiles on Windows and does not add a Node.js runtime dependency.

### Task 7: SABR transport and backpressure-aware live stream

**Files:**
- Create: `sdks/rust/src/sabr/mod.rs`
- Create: `sdks/rust/src/sabr/session.rs`
- Create: `sdks/rust/src/sabr/stream.rs`
- Create: `sdks/rust/tests/sabr_stream.rs`
- Modify: `sdks/rust/src/ump.rs`
- Modify: `sdks/rust/src/model.rs`

**Interfaces:**
- `SabrSession::open(context: SabrContext, client: reqwest::Client, decipher: PlayerDecipher, options: StreamOptions) -> Result<SabrSession, YtdlmError>` deciphers the URL and creates per-stream state.
- `SabrSession::next_events(&mut self) -> Result<Vec<WebmEvent>, YtdlmError>` sends one bounded ABR request, handles the response, and returns newly assembled events.
- `YtdlmClient::stream_audio(&self, target: &str, options: StreamOptions) -> Result<AudioStream, YtdlmError>` resolves metadata before returning a stream of `Bytes` chunks.
- `YtdlmClient::get_info(&self, target: &str) -> Result<TrackInfo, YtdlmError>` keeps the existing SDK call shape; `get_info_with_options(&self, target: &str, options: StreamOptions)` exposes format/speed selection.
- `AudioStream { pub info: TrackInfo, ... }` implements `Stream<Item = Result<Bytes, YtdlmError>>` and aborts the upstream task when dropped.

- [x] **Step 1: Write local-server stream, backpressure, and cancellation tests**

In `sdks/rust/tests/sabr_stream.rs`, add `streams_init_and_cluster_from_mock_ump_response`, `slow_consumer_bounds_queued_bytes`, `dropping_stream_cancels_upstream_request`, and `refresh_resumes_after_last_monotonic_cluster`. Use a local mock HTTP server and synthetic UMP bytes; run `cargo test -p ytdlm-rs --test sabr_stream`; expected: missing `AudioStream`/transport API causes compilation failures.

- [x] **Step 2: Implement SABR POST loop and per-stream cookie/redirect state**

Send protobuf ABR requests to deciphered SABR URLs, increment request numbers, preserve playback cookies, apply redirects, and decode UMP responses.

- [x] **Step 3: Implement error retry and session refresh**

Retry bounded transient failures; on expired URLs/network failures re-resolve at the last emitted timecode and preserve monotonic cluster emission.

- [x] **Step 4: Connect WebM events to a bounded consumer channel**

Use a bounded Tokio channel sized by config; await capacity before pulling more upstream UMP media so a slow consumer stops network reads.

- [x] **Step 5: Implement cancellation and track loop**

Dropping `AudioStream` cancels HTTP requests and worker tasks. `loop_track` restarts at zero only after EOF and emits an explicit loop event.

- [x] **Step 6: Run stream tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test sabr_stream`
Expected: stream data is ordered, bounded, cancellable, and refreshed without duplicate clusters.
Run: `cargo check --workspace`
Expected: stream APIs compile and channels are bounded by `ClientConfig`.

### Task 8: Seekable download pipeline

**Files:**
- Create: `sdks/rust/src/sabr/download.rs`
- Create: `sdks/rust/tests/download.rs`
- Modify: `sdks/rust/src/webm/seek.rs`
- Modify: `sdks/rust/src/lib.rs`

**Interfaces:**
- `YtdlmClient::download_audio(&self, target: &str, output: &Path, options: StreamOptions) -> Result<DownloadInfo, YtdlmError>` writes a seekable `.opus` WebM file.
- `DownloadInfo` returns `TrackInfo`, final path, source/effective duration, speed, cluster count, and byte count.

- [x] **Step 1: Write synthetic download-file tests**

In `sdks/rust/tests/download.rs`, add `writes_seekable_opus_without_retaining_clusters`, `uses_sanitized_default_filename`, and `removes_partial_temp_file_after_failure`. Run `cargo test -p ytdlm-rs --test download`; expected: download entry points do not exist yet.

- [x] **Step 2: Stream selected UMP clusters into a temporary file**

Do not collect `Vec<Bytes>` or a whole-file buffer. Record only cluster offsets/timecodes in the cue index while consuming `SabrSession` events.

- [x] **Step 3: Patch final WebM metadata and atomically finalize output**

Write SeekHead, Duration, Cues, and Segment size, flush the temporary file, then rename it to the requested destination. Clean up the temporary file on error/cancellation.

- [x] **Step 4: Run download tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test download`
Expected: output has a seek index, sanitized name, and no leftover partial file after failure.
Run: `cargo check --workspace`
Expected: download path returns metadata and no code path stores the complete downloaded payload in memory.

### Task 9: Library API, continuous streams, and existing SDK compatibility

**Files:**
- Modify: `sdks/rust/src/lib.rs`
- Create: `sdks/rust/src/continuous.rs`
- Modify: `sdks/rust/src/model.rs`
- Modify: `README.md`
- Create: `sdks/rust/tests/continuous.rs`

**Interfaces:**
- `YtdlmClient::{get_info, search_videos, stream_audio, download_audio}` are the primary async methods.
- `TrackProvider::next(&self, index: u64) -> BoxFuture<'_, Result<Option<String>, YtdlmError>>` supports async track selection.
- `YtdlmClient::stream_continuous(provider: Arc<dyn TrackProvider>, options: StreamOptions) -> Result<ContinuousAudioStream, YtdlmError>` streams tracks sequentially with bounded memory.
- `VecTrackProvider::new(items: Vec<String>, loop_playlist: bool) -> VecTrackProvider` adapts a fixed playlist to `TrackProvider`.
- Preserve `YtdlmClient::new(binary_path, default_itag, force_guest)`, `normalize_speed`, `parse_speed`, `build_atempo_filter`, `TrackInfo`, and HTTP URL helper concepts from the old SDK; deprecated subprocess helpers remain temporarily available behind a compatibility feature.

- [x] **Step 1: Write provider and compatibility API tests**

In `sdks/rust/tests/continuous.rs`, add `vec_provider_loops_only_when_enabled`, `async_provider_returns_next_target`, and `legacy_speed_helpers_keep_their_signatures`. Run `cargo test -p ytdlm-rs --test continuous`; expected: the native stream/provider API is absent and the tests fail to compile.

- [x] **Step 2: Expose stable direct APIs and re-export compatibility helpers**

Keep old method names where practical and mark subprocess-specific helpers deprecated instead of silently changing their semantics.

- [x] **Step 3: Implement continuous stream provider and track lifecycle events**

Resolve one track at a time, emit `TrackStart`, `TrackEnd`, `TrackError`, skip a failed item with bounded delay, and cancel the current substream when the consumer drops the output.

- [x] **Step 4: Update Rust library usage docs**

Document direct library streaming and continuous provider usage for Songbird/Twilight integrations, including the default loopback server URL helper.

- [x] **Step 5: Run provider tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test continuous`
Expected: playlist and async-provider selection follows the configured loop behavior.
Run: `cargo check --workspace`
Expected: both old helper names and direct stream APIs compile and are visible from the crate root.

### Task 10: Optional FFmpeg speed processing

**Files:**
- Create: `sdks/rust/src/transcode.rs`
- Modify: `sdks/rust/src/sabr/stream.rs`
- Modify: `sdks/rust/src/sabr/download.rs`
- Modify: `sdks/rust/Cargo.toml`
- Create: `sdks/rust/tests/transcode.rs`

**Interfaces:**
- `resolve_ffmpeg(custom_path: Option<&Path>) -> Result<Option<PathBuf>, YtdlmError>` validates availability with a bounded `-version` invocation.
- `transcode_stream(input: AudioStream, speed: f64, preserve_pitch: bool, ffmpeg: &Path) -> Result<AudioStream, YtdlmError>` pipes through FFmpeg without a shell and kills child processes on cancellation.
- `transcode_file(input: &Path, output: &Path, speed: f64, preserve_pitch: bool, ffmpeg: &Path) -> Result<(), YtdlmError>` transcodes through temporary files rather than buffering the complete file in memory.
- `SpeedMode::{Auto, Ffmpeg, Container}` matches the current library option.

- [x] **Step 1: Write speed-filter and unsafe-path tests**

In `sdks/rust/tests/transcode.rs`, add `rejects_shell_metacharacters_in_ffmpeg_path`, `uses_atempo_filter_for_pitch_preservation`, `uses_asetrate_filter_for_tape_mode`, and `container_speed_does_not_spawn_ffmpeg`. Run `cargo test -p ytdlm-rs --test transcode`; expected: transcode helpers are missing and tests fail to compile.

- [x] **Step 2: Implement no-shell FFmpeg discovery and child lifecycle**

Use `tokio::process::Command`, argument arrays, timeout, bounded stderr capture, and explicit child cleanup. Reject unsafe custom paths and do not interpolate them into a shell.

- [x] **Step 3: Integrate auto/FFmpeg/container behavior**

Auto mode transcodes when FFmpeg exists; otherwise use WebM timestamp scaling and attach a diagnostic. Container mode never spawns FFmpeg. Explicit FFmpeg mode reports missing binary or processing errors.

- [x] **Step 4: Run transcode tests and check workspace compilation**

Run: `cargo test -p ytdlm-rs --test transcode`
Expected: filter modes and unsafe binary paths match their documented behavior.
Run: `cargo check --workspace`
Expected: speed modes compile without making FFmpeg a required build/runtime dependency.

