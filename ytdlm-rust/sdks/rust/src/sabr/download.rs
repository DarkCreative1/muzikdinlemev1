use std::path::{Path, PathBuf};

use bytes::Bytes;
use tokio::sync::watch;
use tokio::{
    fs as async_fs,
    io::{AsyncSeekExt, AsyncWriteExt},
};

use crate::{
    InnertubeClient, PlayerDecipher, Result, StreamOptions, TrackInfo, YtdlmError,
    input::sanitize_filename,
    webm::{ClusterFileRange, WebmEvent, copy_and_patch_seekable_webm},
};

use super::SabrSession;

/// Metadata about a completed seekable WebM/Opus download.
#[derive(Debug, Clone)]
pub struct DownloadInfo {
    pub track: TrackInfo,
    pub path: PathBuf,
    pub source_duration_ms: u64,
    pub effective_duration_ms: u64,
    pub speed: f64,
    pub cluster_count: usize,
    pub bytes_written: u64,
}

/// A seekable WebM/Opus result returned in memory when the caller requests a buffer.
#[derive(Debug, Clone)]
pub struct DownloadBuffer {
    pub info: TrackInfo,
    pub buffer: Bytes,
    pub output_path: Option<PathBuf>,
    pub duration_ms: u64,
    pub source_duration_ms: u64,
    pub speed: f64,
    pub atempo_filter: String,
    pub cluster_count: usize,
    pub size_bytes: u64,
}

/// Downloads an audio track and atomically writes a seekable WebM/Opus file.
pub(crate) async fn download_audio(
    target: &str,
    output: &Path,
    options: StreamOptions,
    innertube: &InnertubeClient,
    http: reqwest::Client,
    decipher: PlayerDecipher,
) -> Result<DownloadInfo> {
    let context = innertube.resolve_context(target, &options).await?;
    download_context(context, output, options, http, decipher).await
}

pub(crate) async fn download_audio_with_progress<F>(
    target: &str,
    output: &Path,
    options: StreamOptions,
    innertube: &InnertubeClient,
    http: reqwest::Client,
    decipher: PlayerDecipher,
    callback: F,
) -> Result<DownloadInfo>
where
    F: Fn(crate::AudioProgress) + Send + Sync + 'static,
{
    let context = innertube.resolve_context(target, &options).await?;
    download_context_with_progress(context, output, options, http, decipher, callback).await
}

pub(crate) async fn download_context_with_progress<F>(
    context: crate::SabrContext,
    output: &Path,
    options: StreamOptions,
    http: reqwest::Client,
    decipher: PlayerDecipher,
    callback: F,
) -> Result<DownloadInfo>
where
    F: Fn(crate::AudioProgress) + Send + Sync + 'static,
{
    let (sender, receiver) = watch::channel(None);
    let callback_worker = super::stream::spawn_progress_callback(receiver, callback);
    let result = download_context_with_progress_sender(
        context,
        output,
        options,
        http,
        decipher,
        Some(sender),
    )
    .await;
    callback_worker.abort();
    result
}

pub(crate) async fn download_context(
    context: crate::SabrContext,
    output: &Path,
    options: StreamOptions,
    http: reqwest::Client,
    decipher: PlayerDecipher,
) -> Result<DownloadInfo> {
    download_context_with_progress_sender(context, output, options, http, decipher, None).await
}

async fn download_context_with_progress_sender(
    context: crate::SabrContext,
    output: &Path,
    options: StreamOptions,
    http: reqwest::Client,
    decipher: PlayerDecipher,
    progress: Option<watch::Sender<Option<crate::AudioProgress>>>,
) -> Result<DownloadInfo> {
    let speed = crate::normalize_speed(options.speed);
    let ffmpeg = if options.speed_mode == crate::SpeedMode::Container || speed == 1.0 {
        None
    } else {
        crate::resolve_ffmpeg(options.ffmpeg_path.as_deref()).await?
    };
    let use_ffmpeg =
        crate::transcode::should_transcode(speed, options.speed_mode, ffmpeg.is_some());
    if options.speed_mode == crate::SpeedMode::Ffmpeg && speed != 1.0 && ffmpeg.is_none() {
        return Err(YtdlmError::Media(
            "FFmpeg mode was requested but FFmpeg is not installed".into(),
        ));
    }
    if !use_ffmpeg {
        return download_context_raw(context, output, options, http, decipher, progress).await;
    }

    let parent = output
        .parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    async_fs::create_dir_all(parent).await?;
    let source = parent.join(format!(".ytdlm-source-{}.webm", uuid::Uuid::new_v4()));
    let mut container_options = options.clone();
    container_options.speed = 1.0;
    container_options.speed_mode = crate::SpeedMode::Container;
    let source_info = download_context_raw(
        context,
        &source,
        container_options,
        http,
        decipher,
        progress,
    )
    .await?;
    let transcode_result = crate::transcode::transcode_file_with_itag(
        &source,
        output,
        speed,
        options.preserve_pitch,
        ffmpeg.as_deref().expect("FFmpeg path exists when selected"),
        source_info.track.itag,
    )
    .await;
    let _ = async_fs::remove_file(&source).await;
    transcode_result?;
    let mut info = source_info;
    info.path = output.to_path_buf();
    info.speed = speed;
    info.effective_duration_ms = (info.source_duration_ms as f64 / speed).round() as u64;
    info.bytes_written = async_fs::metadata(output).await?.len();
    Ok(info)
}

async fn download_context_raw(
    context: crate::SabrContext,
    output: &Path,
    options: StreamOptions,
    http: reqwest::Client,
    decipher: PlayerDecipher,
    progress: Option<watch::Sender<Option<crate::AudioProgress>>>,
) -> Result<DownloadInfo> {
    let track = context.track.clone();
    let mut session =
        SabrSession::open_with_sabr_client(context, http, decipher, options.clone()).await?;
    let mut spool = WebmSpool::new()?;
    let mut emitted_bytes = 0_u64;
    while !session.is_finished() {
        for event in session.next_events().await? {
            emitted_bytes = emitted_bytes.saturating_add(match &event {
                WebmEvent::Init(bytes) | WebmEvent::Cluster { bytes, .. } => bytes.len() as u64,
            });
            if let WebmEvent::Cluster {
                timecode_ms,
                duration_ms,
                ..
            } = &event
                && let Some(progress) = &progress
            {
                progress.send_replace(Some(super::stream::cluster_progress(
                    &track,
                    *timecode_ms,
                    *duration_ms,
                    emitted_bytes,
                )));
            }
            spool.push(event).await?;
        }
    }
    let seek_info = spool
        .finalize(output, track.duration_ms, options.speed)
        .await?;
    Ok(DownloadInfo {
        track,
        path: output.to_path_buf(),
        source_duration_ms: seek_info.source_duration_ms,
        effective_duration_ms: seek_info.duration_ms,
        speed: crate::normalize_speed(options.speed),
        cluster_count: seek_info.cluster_count,
        bytes_written: seek_info.bytes_written,
    })
}

pub fn default_output_path(track: &TrackInfo, directory: &Path) -> PathBuf {
    directory.join(sanitize_filename(&track.title, &track.author, track.itag))
}

struct WebmSpool {
    file: tokio::fs::File,
    init_range: Option<std::ops::Range<u64>>,
    clusters: Vec<ClusterFileRange>,
    last_cluster_ms: Option<u64>,
}

impl WebmSpool {
    fn new() -> Result<Self> {
        let file = tempfile::tempfile()?;
        Ok(Self {
            file: tokio::fs::File::from_std(file),
            init_range: None,
            clusters: Vec::new(),
            last_cluster_ms: None,
        })
    }

    async fn push(&mut self, event: WebmEvent) -> Result<()> {
        match event {
            WebmEvent::Init(bytes) => {
                if self.init_range.is_none() {
                    let start = self.file.stream_position().await?;
                    self.file.write_all(&bytes).await?;
                    let end = self.file.stream_position().await?;
                    self.init_range = Some(start..end);
                }
            }
            WebmEvent::Cluster {
                timecode_ms,
                duration_ms,
                bytes,
            } => {
                if self.init_range.is_none() {
                    return Err(YtdlmError::Media(
                        "WebM cluster arrived before initialization".into(),
                    ));
                }
                if self.last_cluster_ms.is_some_and(|last| timecode_ms <= last) {
                    return Ok(());
                }
                let offset = self.file.stream_position().await?;
                self.file.write_all(&bytes).await?;
                self.clusters.push(ClusterFileRange {
                    timecode_ms,
                    duration_ms,
                    offset,
                    length: bytes.len() as u64,
                });
                self.last_cluster_ms = Some(timecode_ms);
            }
        }
        Ok(())
    }

    async fn finalize(
        mut self,
        output: &Path,
        duration_ms: u64,
        speed: f64,
    ) -> Result<crate::webm::SeekableWebmInfo> {
        let init_range = self.init_range.take().ok_or_else(|| {
            YtdlmError::Media("download ended before a WebM initialization segment".into())
        })?;
        self.file.flush().await?;
        let parent = output
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        async_fs::create_dir_all(parent).await?;
        let file_name = output
            .file_name()
            .ok_or_else(|| YtdlmError::Input("download output path must name a file".into()))?;
        if file_name.is_empty() {
            return Err(YtdlmError::Input(
                "download output path must name a file".into(),
            ));
        }
        let temporary = tempfile::NamedTempFile::new_in(parent)?;
        let temporary_path = temporary.into_temp_path();
        let mut destination = async_fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&temporary_path)
            .await?;
        let info = copy_and_patch_seekable_webm(
            &mut self.file,
            init_range,
            &self.clusters,
            &mut destination,
            duration_ms,
            speed,
        )
        .await?;
        destination.sync_all().await?;
        drop(destination);
        temporary_path
            .persist_noclobber(output)
            .map_err(|error| YtdlmError::Filesystem(error.error))?;
        Ok(info)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bytes::Bytes;

    fn element(id: &[u8], payload: &[u8]) -> Vec<u8> {
        let mut output = id.to_vec();
        output.push(0x80 | payload.len() as u8);
        output.extend(payload);
        output
    }

    fn init() -> Bytes {
        let mut output = vec![0x1a, 0x45, 0xdf, 0xa3, 0x80];
        output.extend([
            0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        ]);
        output.extend(element(
            &[0x15, 0x49, 0xa9, 0x66],
            &element(&[0x2a, 0xd7, 0xb1], &[0x0f, 0x42, 0x40]),
        ));
        let mut track = Vec::new();
        track.extend(element(&[0xd7], &[1]));
        track.extend(element(&[0x83], &[2]));
        track.extend(element(&[0x86], b"A_OPUS"));
        output.extend(element(
            &[0x16, 0x54, 0xae, 0x6b],
            &element(&[0xae], &track),
        ));
        Bytes::from(output)
    }

    fn cluster(timecode: u16) -> Bytes {
        let mut payload = vec![0xe7, 0x82];
        payload.extend(timecode.to_be_bytes());
        payload.extend([0xa3, 0x85, 0x81, 0x00, 0x00, 0x80, 0x11]);
        let mut output = vec![0x1f, 0x43, 0xb6, 0x75, 0x8b];
        output.extend(payload);
        Bytes::from(output)
    }

    fn track() -> TrackInfo {
        TrackInfo {
            video_id: "abcdefghijk".into(),
            url: "https://www.youtube.com/watch?v=abcdefghijk".into(),
            title: "Song: Live".into(),
            author: "Example Artist".into(),
            duration_sec: 1,
            duration_ms: 1_000,
            effective_duration_ms: 1_000,
            itag: 251,
            is_guest: true,
            mode: "guest".into(),
            mime_type: "audio/webm; codecs=opus".into(),
            bitrate: 135_000,
            sample_rate: 48_000,
            channels: 2,
            speed: 1.0,
            preserve_pitch: true,
            atempo_filter: "atempo=1.0".into(),
            filename: "Example Artist - Song Live.opus".into(),
            thumbnail: None,
        }
    }

    #[tokio::test]
    async fn writes_seekable_opus_and_reports_ranges() {
        let directory = tempfile::tempdir().unwrap();
        let output = directory.path().join("song.opus");
        let mut spool = WebmSpool::new().unwrap();
        spool.push(WebmEvent::Init(init())).await.unwrap();
        spool
            .push(WebmEvent::Cluster {
                timecode_ms: 0,
                duration_ms: 1_000,
                bytes: cluster(0),
            })
            .await
            .unwrap();
        let info = spool.finalize(&output, 1_000, 1.0).await.unwrap();
        let bytes = async_fs::read(&output).await.unwrap();
        assert!(
            bytes
                .windows(4)
                .any(|window| window == [0x11, 0x4d, 0x9b, 0x74])
        );
        assert!(
            bytes
                .windows(4)
                .any(|window| window == [0x1c, 0x53, 0xbb, 0x6b])
        );
        assert_eq!(info.cluster_count, 1);
        assert_eq!(info.bytes_written as usize, bytes.len());
    }

    #[test]
    fn chooses_a_sanitized_default_output_name() {
        let path = default_output_path(&track(), Path::new("downloads"));
        assert_eq!(
            path,
            Path::new("downloads/Example Artist - Song_ Live.opus")
        );
    }

    #[tokio::test]
    async fn failed_finalize_leaves_no_partial_output() {
        let directory = tempfile::tempdir().unwrap();
        let output = directory.path().join("partial.opus");
        let mut spool = WebmSpool::new().unwrap();
        spool.push(WebmEvent::Init(init())).await.unwrap();
        assert!(spool.finalize(&output, 1_000, 1.0).await.is_err());
        assert!(!output.exists());
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 0);
    }
}
