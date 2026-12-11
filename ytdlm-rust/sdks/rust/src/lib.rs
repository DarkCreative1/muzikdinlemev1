//! # `ytdlm-rs` — Real-Time `YouTube` SABR UMP Audio Streamer for Rust & Discord Bots
//!
//! Integrates `ytdlm` with Rust Discord voice libraries (`songbird`, `serenity`, `twilight`):
//! 1. **Subprocess Live Pipe (`spawn_stream` / `spawn_stream_with_speed`)**: Spawns `ytdlm stream <url> -o -`
//!    and yields an async `tokio::process::Child` whose `stdout` emits live WebM/Opus audio chunks immediately.
//! 2. **HTTP Stream Gateway (`get_stream_url` / `get_stream_url_with_speed`)**: Returns an HTTP URL
//!    (`http://127.0.0.1:8787/stream?v=...&speed=1.25`) that can be passed directly to
//!    `songbird::input::HttpRequest::new(client, stream_url)`.
//! 3. **Real-Time Speed Control (`0.10x` to `4.00x`)**: Supports fine-grained 2-decimal float speeds
//!    (`0.10`, `0.11`, ..., `4.00`).

mod auth;
mod config;
mod continuous;
mod decipher;
mod error;
mod innertube;
mod input;
mod model;
mod music;
pub mod protocol;
pub mod sabr;
#[cfg(feature = "server")]
mod server;
mod speed;
mod transcode;
pub mod webm;
mod youtube_auth;

pub(crate) use auth::unix_time_ms;
pub use auth::{AuthStore, AuthTokens};
pub use config::ClientConfig;
pub use continuous::{
    ContinuousAudioEvent, ContinuousAudioStream, TrackProvider, VecTrackProvider,
};
pub use decipher::{PlayerDecipher, PlayerProgram};
pub use error::{Result, YtdlmError};
pub use innertube::{AuthMode, DeviceCodeInfo, FormatMetadata, InnertubeClient, SabrContext};
pub use input::{extract_video_id, sanitize_filename};
pub use model::{
    AudioFormat, AudioLoopEvent, AudioProgress, SearchResult, StreamOptions, TrackInfo,
};
pub use music::{GuildMusicManager, LoopMode, PlaybackRequest};
pub use protocol::{ProtoField, ProtoValue, UmpResponse, UmpSegment};
use sabr::RefreshSpec;
pub use sabr::{AudioStream, DownloadBuffer, DownloadInfo, SabrSession};
#[cfg(feature = "server")]
pub use server::{ServerConfig, ServerHandle, server_router, start_server};
pub use speed::{
    MAX_PLAYBACK_SPEED, MIN_PLAYBACK_SPEED, SpeedMode, build_atempo_filter, build_speed_filter,
    normalize_speed, parse_speed, parse_speed_checked,
};
pub use transcode::{
    resolve_ffmpeg, transcode_buffer, transcode_buffer_with_itag, transcode_file, transcode_stream,
};

use bytes::Bytes;
use std::process::Stdio;
use std::{fmt, io, path::Path, sync::Arc};
use tokio::process::{Child, Command};

#[derive(Clone)]
pub struct YtdlmClient {
    pub binary_path: String,
    pub server_url: String,
    pub default_itag: u32,
    pub force_guest: bool,
    pub default_speed: f64,
    config: ClientConfig,
    http: reqwest::Client,
    sabr_http: reqwest::Client,
    innertube: Arc<InnertubeClient>,
    decipher: PlayerDecipher,
}

impl fmt::Debug for YtdlmClient {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("YtdlmClient")
            .field("binary_path", &self.binary_path)
            .field("server_url", &self.server_url)
            .field("default_itag", &self.default_itag)
            .field("force_guest", &self.force_guest)
            .field("default_speed", &self.default_speed)
            .field("config", &self.config)
            .finish_non_exhaustive()
    }
}

impl Default for YtdlmClient {
    fn default() -> Self {
        Self::from_config(ClientConfig::default())
            .expect("default ytdlm configuration should be valid")
    }
}

impl YtdlmClient {
    pub fn new(binary_path: impl Into<String>, default_itag: u32, force_guest: bool) -> Self {
        let config = ClientConfig {
            default_itag,
            force_guest,
            ..ClientConfig::default()
        };
        let mut client =
            Self::from_config(config).expect("default ytdlm configuration should be valid");
        client.binary_path = binary_path.into();
        client
    }

    pub fn from_config(config: ClientConfig) -> Result<Self> {
        let http = reqwest::Client::builder()
            .timeout(config.request_timeout)
            .user_agent(concat!("ytdlm-rs/", env!("CARGO_PKG_VERSION")))
            .build()?;
        let sabr_http = sabr::new_sabr_http_client(config.request_timeout)?;

        let auth_store = config
            .auth_file
            .clone()
            .map(AuthStore::new)
            .unwrap_or_default();
        let decipher = PlayerDecipher::new(http.clone(), config.clone());
        let innertube = Arc::new(InnertubeClient::with_player_decipher(
            http.clone(),
            config.clone(),
            auth_store,
            decipher.clone(),
        ));

        Ok(Self {
            binary_path: "ytdlm".to_string(),
            server_url: "http://127.0.0.1:8787".to_string(),
            default_itag: config.default_itag,
            force_guest: config.force_guest,
            default_speed: normalize_speed(config.default_speed),
            config,
            http,
            sabr_http,
            innertube,
            decipher,
        })
    }

    pub fn config(&self) -> &ClientConfig {
        &self.config
    }

    pub fn http_client(&self) -> &reqwest::Client {
        &self.http
    }

    pub fn innertube_client(&self) -> &InnertubeClient {
        &self.innertube
    }

    /// Warms the YouTube player and, for guest playback, one anonymous visitor identifier.
    pub async fn prewarm(&self) -> Result<()> {
        let player = self.decipher.player_context().await?;
        let probe_url =
            url::Url::parse("https://r1.googlevideo.com/videoplayback?n=ytdlm-prewarm-probe")
                .expect("static SABR probe URL is valid");
        self.decipher
            .decipher_sabr_url(&probe_url, &player.player_js_url)
            .await?;
        if self.force_guest || self.config.youtube_cookie_file.is_none() {
            self.innertube.prewarm_guest_visitor().await;
        }
        Ok(())
    }

    /// Keeps the player connection reusable and refreshes player metadata when available.
    pub async fn keep_player_warm(&self) -> Result<()> {
        self.decipher.keep_player_warm().await
    }

    /// Searches YouTube and returns anonymous Innertube results.
    pub async fn search_videos(&self, query: &str, limit: usize) -> Result<Vec<SearchResult>> {
        self.innertube.search_videos(query, limit).await
    }

    /// Resolves track information through Innertube without starting a stream.
    pub async fn get_info(&self, target: &str) -> Result<TrackInfo> {
        self.get_info_with_options(target, StreamOptions::default())
            .await
    }

    pub async fn get_info_with_options(
        &self,
        target: &str,
        mut options: StreamOptions,
    ) -> Result<TrackInfo> {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        let context = self.innertube.resolve_context(target, &options).await?;
        Ok(context.track)
    }

    /// Resolves a track and returns a bounded, cancellable stream of WebM/Opus bytes.
    pub async fn stream_audio(
        &self,
        target: &str,
        mut options: StreamOptions,
    ) -> Result<AudioStream> {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        let speed_mode = options.speed_mode;
        let speed = options.speed;
        let preserve_pitch = options.preserve_pitch;
        let ffmpeg = if speed_mode == SpeedMode::Container || speed == 1.0 {
            None
        } else {
            resolve_ffmpeg(options.ffmpeg_path.as_deref()).await?
        };
        let use_ffmpeg = transcode::should_transcode(speed, speed_mode, ffmpeg.is_some());
        if speed_mode == SpeedMode::Ffmpeg && speed != 1.0 && ffmpeg.is_none() {
            return Err(YtdlmError::Media(
                "FFmpeg mode was requested but FFmpeg is not installed".into(),
            ));
        }
        let context = self.innertube.resolve_context(target, &options).await?;
        let mut session_options = options.clone();
        if use_ffmpeg {
            session_options.speed = 1.0;
        }
        let refresh = RefreshSpec {
            innertube: Arc::clone(&self.innertube),
            target: target.to_owned(),
            http: self.sabr_http.clone(),
            decipher: self.decipher.clone(),
            options: session_options.clone(),
        };
        let stream = sabr::open_audio_stream(
            context,
            self.sabr_http.clone(),
            self.decipher.clone(),
            session_options,
            self.config.stream_buffer_bytes,
            Some(refresh),
        )
        .await?;
        if use_ffmpeg {
            transcode::transcode_stream_with_capacity(
                stream,
                speed,
                preserve_pitch,
                ffmpeg.as_deref().expect("FFmpeg path exists when selected"),
                self.config.stream_buffer_bytes,
            )
            .await
        } else {
            Ok(stream)
        }
    }

    /// Streams audio and invokes `on_progress` from a dedicated blocking worker.
    ///
    /// Progress updates are coalesced to the latest cluster while the callback is busy, so a
    /// slow callback cannot block or grow the audio stream's bounded queues.
    pub async fn stream_audio_with_progress<F>(
        &self,
        target: &str,
        options: StreamOptions,
        on_progress: F,
    ) -> Result<AudioStream>
    where
        F: Fn(AudioProgress) + Send + Sync + 'static,
    {
        let mut stream = self.stream_audio(target, options).await?;
        stream.with_progress_callback(on_progress);
        Ok(stream)
    }

    /// Downloads audio into a seekable WebM/Opus container at `output`.
    pub async fn download_audio(
        &self,
        target: &str,
        output: &Path,
        mut options: StreamOptions,
    ) -> Result<DownloadInfo> {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        sabr::download_audio(
            target,
            output,
            options,
            &self.innertube,
            self.sabr_http.clone(),
            self.decipher.clone(),
        )
        .await
    }

    /// Downloads a seekable WebM/Opus result into memory.
    ///
    /// The full output is retained in the returned `DownloadBuffer`; use file downloads for
    /// long tracks when bounded memory is more important than direct byte access.
    pub async fn download_audio_to_buffer(
        &self,
        target: &str,
        mut options: StreamOptions,
    ) -> Result<DownloadBuffer> {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        let temp_dir = tempfile::tempdir()?;
        let output = temp_dir.path().join("audio.webm");
        let result = sabr::download_audio(
            target,
            &output,
            options,
            &self.innertube,
            self.sabr_http.clone(),
            self.decipher.clone(),
        )
        .await?;
        let buffer = Bytes::from(tokio::fs::read(&output).await?);
        Ok(DownloadBuffer {
            info: result.track.clone(),
            buffer,
            output_path: None,
            duration_ms: result.effective_duration_ms,
            source_duration_ms: result.source_duration_ms,
            speed: result.speed,
            atempo_filter: result.track.atempo_filter.clone(),
            cluster_count: result.cluster_count,
            size_bytes: result.bytes_written,
        })
    }

    /// Downloads a file and reports coalesced per-cluster progress on a worker task.
    pub async fn download_audio_with_progress<F>(
        &self,
        target: &str,
        output: &Path,
        mut options: StreamOptions,
        on_progress: F,
    ) -> Result<DownloadInfo>
    where
        F: Fn(AudioProgress) + Send + Sync + 'static,
    {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        sabr::download_audio_with_progress(
            target,
            output,
            options,
            &self.innertube,
            self.sabr_http.clone(),
            self.decipher.clone(),
            on_progress,
        )
        .await
    }

    /// Downloads to a filename derived from the resolved artist and title.
    pub async fn download_audio_default(
        &self,
        target: &str,
        directory: &Path,
        mut options: StreamOptions,
    ) -> Result<DownloadInfo> {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        let context = self.innertube.resolve_context(target, &options).await?;
        let output = sabr::default_output_path(&context.track, directory);
        sabr::download_context(
            context,
            &output,
            options,
            self.sabr_http.clone(),
            self.decipher.clone(),
        )
        .await
    }

    /// Downloads to a derived filename and reports coalesced per-cluster progress.
    pub async fn download_audio_default_with_progress<F>(
        &self,
        target: &str,
        directory: &Path,
        mut options: StreamOptions,
        on_progress: F,
    ) -> Result<DownloadInfo>
    where
        F: Fn(AudioProgress) + Send + Sync + 'static,
    {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        let context = self.innertube.resolve_context(target, &options).await?;
        let output = sabr::default_output_path(&context.track, directory);
        sabr::download_context_with_progress(
            context,
            &output,
            options,
            self.sabr_http.clone(),
            self.decipher.clone(),
            on_progress,
        )
        .await
    }

    /// Streams tracks sequentially from an asynchronous provider.
    pub async fn stream_continuous(
        &self,
        provider: Arc<dyn TrackProvider>,
        mut options: StreamOptions,
    ) -> Result<ContinuousAudioStream> {
        options.speed = normalize_speed(options.speed);
        options.guest |= self.force_guest;
        let queue_capacity = self
            .config
            .stream_buffer_bytes
            .div_ceil(64 * 1024)
            .clamp(1, 32);
        Ok(continuous::spawn_continuous_stream(
            self.clone(),
            provider,
            options,
            queue_capacity,
        ))
    }

    /// Streams a list continuously, looping the list by default for radio-style playback.
    pub async fn stream_continuous_tracks(
        &self,
        tracks: Vec<String>,
        options: StreamOptions,
    ) -> Result<ContinuousAudioStream> {
        self.stream_continuous(Arc::new(VecTrackProvider::new(tracks, true)), options)
            .await
    }

    /// Streams a list with an explicit playlist loop setting.
    pub async fn stream_continuous_tracks_with_loop(
        &self,
        tracks: Vec<String>,
        loop_playlist: bool,
        options: StreamOptions,
    ) -> Result<ContinuousAudioStream> {
        self.stream_continuous(
            Arc::new(VecTrackProvider::new(tracks, loop_playlist)),
            options,
        )
        .await
    }

    /// Compatibility access to the configured player cache directory.
    pub fn with_player_cache_dir(mut self, path: impl AsRef<Path>) -> Self {
        self.decipher = self.decipher.clone().with_cache_dir(path);
        self.innertube = Arc::new(
            self.innertube
                .as_ref()
                .clone()
                .with_decipher(self.decipher.clone()),
        );
        self
    }

    pub fn with_server_url(mut self, server_url: impl Into<String>) -> Self {
        self.server_url = server_url.into().trim_end_matches('/').to_string();
        self
    }

    pub fn with_default_speed(mut self, speed: f64) -> Self {
        self.default_speed = normalize_speed(speed);
        self.config.default_speed = self.default_speed;
        self
    }

    /// Returns a live HTTP streaming URL (`Content-Type: audio/webm; codecs="opus"`)
    /// suitable for `songbird::input::HttpRequest::new(http_client, url)`.
    pub fn get_stream_url(&self, url_or_query: &str, start_ms: u64) -> String {
        self.get_stream_url_with_speed(url_or_query, start_ms, self.default_speed)
    }

    /// Returns a live HTTP streaming URL with custom playback speed in `[0.10, 4.00]`.
    pub fn get_stream_url_with_speed(
        &self,
        url_or_query: &str,
        start_ms: u64,
        speed: f64,
    ) -> String {
        let options = StreamOptions {
            format: audio_format_for_itag(self.default_itag),
            guest: self.force_guest,
            start_time_ms: start_ms,
            speed: normalize_speed(speed),
            ..StreamOptions::default()
        };
        self.get_stream_url_with_options(url_or_query, &options)
    }

    /// Returns a gateway stream URL with the supported per-request playback options.
    pub fn get_stream_url_with_options(
        &self,
        url_or_query: &str,
        options: &StreamOptions,
    ) -> String {
        let encoded_v = urlencoding::encode(url_or_query);
        let itag = options.format.itag().unwrap_or(self.default_itag);
        let guest_flag = if options.guest || self.force_guest {
            "1"
        } else {
            "0"
        };
        let preserve_pitch = if options.preserve_pitch { "1" } else { "0" };
        let loop_flag = if options.loop_track { "1" } else { "0" };
        let speed_mode = match options.speed_mode {
            SpeedMode::Auto => "auto",
            SpeedMode::Ffmpeg => "ffmpeg",
            SpeedMode::Container => "container",
        };
        format!(
            "{}/stream?v={}&itag={}&guest={}&start={}&speed={:.2}&preservePitch={}&loop={}&speedMode={}",
            self.server_url,
            encoded_v,
            itag,
            guest_flag,
            options.start_time_ms,
            normalize_speed(options.speed),
            preserve_pitch,
            loop_flag,
            speed_mode,
        )
    }

    /// Fetches track metadata through the legacy `ytdlm` subprocess.
    #[deprecated(note = "use get_info or get_info_with_options for native Rust resolution")]
    pub async fn get_info_legacy(&self, url_or_query: &str) -> io::Result<TrackInfo> {
        let mut cmd = self.base_command();
        cmd.args([
            "info",
            url_or_query,
            "-f",
            &self.default_itag.to_string(),
            "--speed",
            &format!("{:.2}", self.default_speed),
            "-j",
            "-q",
        ]);
        if self.force_guest {
            cmd.arg("--guest");
        }

        let output = cmd.output().await?;
        if !output.status.success() {
            let err_str = String::from_utf8_lossy(&output.stderr);
            return Err(io::Error::new(
                io::ErrorKind::Other,
                format!("ytdlm info failed: {}", err_str),
            ));
        }

        serde_json::from_slice::<TrackInfo>(&output.stdout)
            .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
    }

    /// Spawns a live real-time WebM/Opus stream on `Child.stdout`.
    /// Starts emitting patched WebM Init + Clusters within ~300ms.
    pub fn spawn_stream(&self, url_or_query: &str, start_ms: u64) -> io::Result<Child> {
        self.spawn_stream_with_speed(url_or_query, start_ms, self.default_speed)
    }

    /// Spawns a live real-time WebM/Opus stream on `Child.stdout` with custom playback speed in `[0.10, 4.00]`.
    pub fn spawn_stream_with_speed(
        &self,
        url_or_query: &str,
        start_ms: u64,
        speed: f64,
    ) -> io::Result<Child> {
        let mut cmd = self.base_command();
        let spd = normalize_speed(speed);
        cmd.args([
            "stream",
            url_or_query,
            "-f",
            &self.default_itag.to_string(),
            "--start",
            &start_ms.to_string(),
            "--speed",
            &format!("{:.2}", spd),
            "-o",
            "-",
            "-q",
        ]);
        if self.force_guest {
            cmd.arg("--guest");
        }

        cmd.stdout(Stdio::piped()).stderr(Stdio::null()).spawn()
    }

    fn base_command(&self) -> Command {
        if self.binary_path.ends_with(".js") {
            let mut c = Command::new("node");
            c.arg(&self.binary_path);
            c
        } else {
            Command::new(&self.binary_path)
        }
    }
}

fn audio_format_for_itag(itag: u32) -> AudioFormat {
    match itag {
        774 => AudioFormat::Itag774,
        249 => AudioFormat::Itag249,
        250 => AudioFormat::Itag250,
        _ => AudioFormat::Itag251,
    }
}
