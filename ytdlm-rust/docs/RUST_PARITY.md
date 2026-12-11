# Rust feature parity

This document maps the native Rust workspace to the checked-in ytdlm engine, CLI, HTTP gateway,
and Discord music-manager behavior. The JavaScript package and Python/Java client examples remain
available; the Rust API provides the underlying media and playback behavior without a required
Discord framework.

## Engine and library

| Capability | Rust implementation |
| --- | --- |
| YouTube IDs, URLs, and search queries | `extract_video_id`, `search_videos`, and `YtdlmClient::get_info` |
| Guest audio formats and Premium 774 | `AudioFormat` and `InnertubeClient`, with OAuth device authorization and per-call tokens |
| Rotating guest visitors | TTL-bounded pool with background replenishment and a hard pool limit |
| Current player build and `n` transform | iframe player discovery, signature timestamp extraction, bounded QuickJS sandbox, and validated caches |
| SABR/UMP playback | Bounded protobuf/UMP parsing, playback-cookie handling, safe redirects, and missing-range recovery |
| WebM/Opus output | Incremental WebM stream assembly, seekable file output, and optional in-memory `DownloadBuffer` |
| Speed and pitch | Container speed adjustment or optional FFmpeg, including per-call executable selection |
| Progress and looping | Stream/download callbacks, continuous track progress, latest loop state, and per-loop notifications |
| Continuous track lists | `stream_continuous_tracks` loops by default; the `_with_loop` method makes the choice explicit |
| Multi-guild music state | `GuildMusicManager` handles queues, loop modes, seek, speed, radio providers, skip, and guild cleanup |

`GuildMusicManager` is voice-backend-neutral. An adapter calls `advance`, creates an audio stream from
the returned `PlaybackRequest`, calls `mark_started` when playback begins, and applies later seek/speed
requests to its player. The core crate does not pull in Serenity, Songbird, or Twilight.

## CLI and gateway

The Rust CLI supports explicit `stream`, `download`, `info`, `search`, `serve`, and `auth` commands.
Without a command, a target downloads by default, `-o -` streams, and `-j` resolves JSON info.
Common yt-dlp aliases are accepted, including `--rate`, `--start-ms`, `--infinite`,
`--max-downloads`, `--no-warnings`, `--no-playlist`, `--extract-audio`, and `-x`.

The optional HTTP gateway keeps the `/`, `/health`, `/search`, `/info`, and `/stream` routes, accepts
legacy query aliases, reads `YTDLM_HOST`, `YTDLM_PORT`, and `YTDLM_API_KEY`, and returns JSON errors
for unknown routes. `YtdlmClient::get_stream_url_with_options` builds URLs with format, speed,
start offset, loop, pitch, and speed-mode options.

## Compatibility notes

- Authentication is stored at `$YTDLM_CONFIG_DIR/auth.json` or `~/.ytdlm/auth.json`; OAuth client
  values can be overridden with `YTDLM_OAUTH_CLIENT_ID` and `YTDLM_OAUTH_CLIENT_SECRET`.
- `FFMPEG_PATH` and the legacy `YTDLM_FFMPEG` environment variable can select FFmpeg. Per-call
  Rust options and the CLI `--ffmpeg-path` take precedence.
- Normal streaming and file downloads remain bounded. `DownloadBuffer` intentionally retains the
  complete output in memory because callers explicitly request that result type.
- Live YouTube availability, Premium account state, and installed FFmpeg are external conditions.
  A metadata-only guest lookup of the README sample succeeded after matching browser classic-script
  semantics in the player sandbox. A bounded six-second guest playback through FFplay completed
  after accepting the full WebM Segment size in the shorter SABR initialization prefix. Authenticated
  Premium behavior remains unverified.

## Local verification

Before the player-script follow-up, the full local suite passed: 82 tests, 0 failures. The follow-up
passed all decipher tests, CLI error-detail tests, and eight WebM integration tests, including the
SABR initialization regression test. The live metadata lookup and six-second guest FFplay playback
completed. The full workspace suite was not rerun after these fixes; authenticated Premium behavior
remains unverified.

```powershell
cargo test --workspace --all-features
```
