# Native Rust CLI and HTTP Gateway Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Expose the native `ytdlm-rs` engine through a compatible Rust CLI, HTTP gateway, and build/install documentation.

**Architecture:** Add `crates/ytdlm-cli` as the workspace binary package. Keep argument parsing and output formatting separate from command execution. Add Axum routes behind the library's `server` feature so CLI-only consumers can omit server dependencies.

**Tech Stack:** Rust 2024 (MSRV 1.89); Clap; Tokio; Axum; `http-body-util`; `tokio-util`; serde/serde_json; the `ytdlm-rs` crate from `sdks/rust`.

**Spec:** [2026-11-15-rust-port-design.md](../specs/2026-11-15-rust-port-design.md)

## Global Constraints

- Keep documented commands `stream`, `download`, `info`, `search`, `serve`, and `auth`.
- Keep CLI defaults: speed `1.0`, start offset `0`, guest itag `251`, server bind `127.0.0.1:8787`, search result limit `5`.
- `stream` sends media bytes only to stdout; diagnostics and progress use stderr.
- The gateway exposes `/stream`, `/info`, `/search`, and `/health`; API-key auth is optional via `YTDLM_API_KEY`.
- Stream responses must preserve backpressure and cancel the engine if the HTTP client disconnects.
- Do not log or serialize API keys, OAuth tokens, cookies, or authorization headers.
- Cargo is the native install path for Windows, Linux, and macOS; npm remains the existing JavaScript distribution during parity work.
- Use Rust edition 2024 with an MSRV of 1.89 or newer; project-owned unsafe code is denied.

## Review Focus

- Shell metacharacters and option-looking URLs must remain data and never become shell commands (Task 1).
- Binary stdout streaming must not include progress bars, logs, or JSON (Task 2).
- Client disconnects and stalled HTTP consumers must cancel or backpressure the engine instead of buffering an unbounded response (Task 3).
- Missing, malformed, and rejected API keys must return a consistent unauthorized response without leaking expected values (Task 3).
- Cargo builds from the repository root and from documented install commands must select the intended binary/package across supported OS targets (Task 4).

---

### Task 1: CLI argument model and help surface

**Files:**
- Create: `crates/ytdlm-cli/src/args.rs`
- Create: `crates/ytdlm-cli/src/lib.rs`
- Create: `crates/ytdlm-cli/tests/args.rs`
- Create: `crates/ytdlm-cli/tests/args.rs`
- Modify: `crates/ytdlm-cli/src/main.rs`
- Modify: `crates/ytdlm-cli/Cargo.toml`

**Interfaces:**
- `Cli` is the top-level Clap parser with `command: Option<Command>` and global `quiet`/`version` options.
- `Command::{Stream, Download, Info, Search, Serve, Auth}` represents the six documented commands; no explicit subcommand plus a target is the compatible stream form.
- `CommonOptions` provides `--format`, `--guest`, `--speed`, `--start`, `--loop`, `--no-preserve-pitch`/`--tape`, and `--output` where applicable.
- `parse_cli() -> Cli` owns no network or filesystem side effects.

- [x] **Step 1: Write CLI parsing behavior tests**

In `crates/ytdlm-cli/tests/args.rs`, add `parses_all_documented_subcommands`, `defaults_plain_target_to_stream`, `parses_common_yt_dlp_aliases`, and `rejects_invalid_speed_before_network_access`. Run `cargo test -p ytdlm-cli --test args`; expected: missing parser types/functions produce a compilation failure.

- [x] **Step 2: Define Clap structs and enums for documented commands**

Preserve common aliases (`-f`, `-o`, `-j`, `-n`, `-p`, `-q`, `-v`, `-h`), yt-dlp-style positional target syntax, comma decimal speeds, and no-subcommand `ytdlm <target> -o ...` streaming. `--format` accepts `251`, `774`, and `bestaudio`. Validate incompatible/missing values before engine calls.

- [x] **Step 3: Wire the parser to the library client**

Construct `ClientConfig` once, then dispatch to one command handler. Keep all engine logic in `ytdlm-rs` and all serialization/progress presentation in the CLI.

- [x] **Step 4: Run parser tests, check workspace, and inspect help output**

Run: `cargo test -p ytdlm-cli --test args`
Expected: all subcommands, aliases, and validation assertions pass.
Run: `cargo check --workspace`
Run: `cargo run -p ytdlm-cli -- --help`
Expected: help lists the six commands and their key options without performing network requests.

### Task 2: Stream, download, info, search, and auth commands

**Files:**
- Create: `crates/ytdlm-cli/src/commands.rs`
- Modify: `crates/ytdlm-cli/src/lib.rs`
- Create: `crates/ytdlm-cli/tests/output.rs`
- Modify: `crates/ytdlm-cli/src/main.rs`
- Modify: `crates/ytdlm-cli/src/args.rs`

**Interfaces:**
- `async fn run_command(client: &YtdlmClient, command: Command) -> Result<ExitCode, CliError>` dispatches commands.
- `async fn run_stream(client: &YtdlmClient, args: StreamArgs) -> Result<ExitCode, CliError>` writes `AudioStream` chunks to a selected file or stdout.
- `async fn run_info(client: &YtdlmClient, args: InfoArgs) -> Result<ExitCode, CliError>` supports yt-dlp-compatible JSON fields.
- `async fn run_search(client: &YtdlmClient, args: SearchArgs) -> Result<ExitCode, CliError>` renders text or JSON.

- [x] **Step 1: Write stdout/JSON formatting tests**

In `crates/ytdlm-cli/tests/output.rs`, add `info_json_contains_ytdlp_fields`, `search_json_is_stable`, and `media_progress_is_not_written_to_stdout`. Run `cargo test -p ytdlm-cli --test output`; expected: the formatters are missing.

- [x] **Step 2: Implement stream and download handlers**

Use Tokio async I/O, write raw chunks to stdout only when output is `-`, send logs/progress to stderr, honor quiet mode, and cancel the stream on broken pipe or output errors.

- [x] **Step 3: Implement info and search rendering**

Map fields to `id`, `videoId`, `title`, `uploader`, `duration`, `durationMs`, `webpage_url`, `thumbnail`, `format_id`, `abr`, `asr`, `audio_channels`, `isGuest`, `mode`, `speed`, and `filename`; print stable JSON without secrets.

- [x] **Step 4: Implement auth login/status/logout**

Call the engine's device-code auth API, display the verification URL/code, poll until success/timeout, and print only status and token file location.

- [x] **Step 5: Run formatting tests and offline CLI smoke commands**

Run: `cargo test -p ytdlm-cli --test output`
Expected: JSON contains the specified fields and stream data remains separate from diagnostics.
Run: `cargo check --workspace`
Run: `cargo run -p ytdlm-cli -- --version`
Run: `cargo run -p ytdlm-cli -- info --help`
Expected: version/help work without network access and output streams are routed correctly by construction.

### Task 3: Optional HTTP gateway

**Files:**
- Create: `sdks/rust/src/server.rs`
- Create: `sdks/rust/tests/server.rs`
- Modify: `sdks/rust/Cargo.toml`
- Modify: `sdks/rust/src/lib.rs`
- Modify: `crates/ytdlm-cli/src/commands.rs`

**Interfaces:**
- `pub async fn start_server(client: YtdlmClient, config: ServerConfig) -> Result<ServerHandle, YtdlmError>` binds the configured address.
- `ServerConfig { host: IpAddr, port: u16, api_key: Option<SecretString> }` defaults to `127.0.0.1:8787` and reads `YTDLM_API_KEY` when not explicitly provided.
- Routes: `GET /health`, `/search?q=&limit=`, `/info?v=&itag=&speed=`, and `/stream?v=&itag=&guest=&start=&loop=&speed=&tape=`.
- `/stream` returns `Body::from_stream` over `AudioStream`, preserving backpressure and drop cancellation.

- [x] **Step 1: Write route/auth behavior tests**

In `sdks/rust/tests/server.rs`, add `health_route_returns_ok`, `api_key_middleware_rejects_missing_and_wrong_keys`, `api_key_accepts_header_and_bearer_forms`, and `stream_body_cancels_when_dropped`. Use a local Axum router and synthetic engine stream; run `cargo test -p ytdlm-rs --features server --test server`; expected: server module/API is missing.

- [x] **Step 2: Add an optional `server` Cargo feature**

Gate Axum and server-only dependencies behind `server`, enabled by the CLI package for its `serve` command and omitted from the library's default feature set.

- [x] **Step 3: Implement health, search, info, and stream routes**

Validate query parameters, return structured JSON errors, preserve `audio/webm; codecs="opus"` on streams, and set the documented metadata headers.

- [x] **Step 4: Add API-key middleware and disconnect cancellation**

Accept `X-API-Key` or bearer auth, compare without logging values, reject absent/invalid credentials consistently, and let response body drop cancel the upstream stream.

- [x] **Step 5: Run route tests and inspect command help**

Run: `cargo test -p ytdlm-rs --features server --test server`
Expected: health, authorization, and disconnect behavior pass.
Run: `cargo check --workspace --all-features`
Run: `cargo run -p ytdlm-cli -- serve --help`
Expected: server feature compiles and serve help exposes host/port without starting a listener.

### Task 4: Primary Rust documentation and build workflow

**Files:**
- Modify: `README.md`
- Modify: `.github/workflows/publish.yml`
- Modify: `sdks/rust/Cargo.toml`
- Create: `.github/workflows/rust-build.yml`
- Modify: `CONTRIBUTING.md`

**Interfaces:**
- README's primary install/build examples use `cargo install --path crates/ytdlm-cli` and `cargo run -p ytdlm-cli -- ...`.
- Keep npm package metadata and existing JavaScript entry points unchanged until feature parity/release migration is decided.
- Rust build workflow checks and release-builds the workspace on Windows, Linux, and macOS without running the JavaScript verification suite.

- [x] **Step 1: Rewrite primary README CLI/library/server sections for Rust**

Document Cargo build/install, direct Rust APIs, all commands, speed fallback, optional FFmpeg, server endpoints, auth storage, platform prerequisites, and the fact the old npm package remains the legacy JavaScript distribution during migration. Keep other language SDK examples where they remain valid.

- [x] **Step 2: Update contribution guidance**

Update README and contributor instructions to point to Cargo commands for the native engine while retaining MIT/license and no-DRM rules. Leave npm package metadata and source unchanged during parity work.

- [x] **Step 3: Add cross-platform Rust build workflow and update crates publishing**

Run `cargo test --workspace --all-features`, `cargo check --workspace --all-features`, and `cargo build --workspace --release` for Windows, Linux, and macOS; publish the existing `sdks/rust` package from its stable path.

- [x] **Step 4: Verify documented commands and inspect the final diff**

Run: `cargo check --workspace --all-features`
Run: `cargo build --workspace --release`
Run: `cargo run -p ytdlm-cli -- --help`
Expected: focused Rust tests pass, commands match README, and the native executable builds on the current platform.

