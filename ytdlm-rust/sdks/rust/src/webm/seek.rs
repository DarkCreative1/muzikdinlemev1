use std::ops::Range;

use bytes::{Bytes, BytesMut};
use tokio::io::{
    AsyncRead, AsyncReadExt, AsyncSeek, AsyncSeekExt, AsyncWrite, AsyncWriteExt, SeekFrom,
};

use crate::{Result, YtdlmError, normalize_speed};

use super::ebml::{
    MAX_INIT_BYTES, append_element_header, encode_uint_element, encode_vint, id_bytes,
    parse_init_parts,
};

const SEEK_HEAD_BYTES: u64 = 56;
const COPY_BUFFER_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClusterFileRange {
    pub timecode_ms: u64,
    pub duration_ms: u64,
    pub offset: u64,
    pub length: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SeekableWebmInfo {
    pub source_duration_ms: u64,
    pub duration_ms: u64,
    pub bytes_written: u64,
    pub cluster_count: usize,
    pub cue_count: usize,
}

/// Writes a seekable WebM from a small init range and cluster ranges in a seekable spool file.
/// Cluster contents are copied in fixed-size chunks and are never retained as a whole file buffer.
pub async fn copy_and_patch_seekable_webm<R, W>(
    spool: &mut R,
    init_range: Range<u64>,
    clusters: &[ClusterFileRange],
    destination: &mut W,
    duration_ms: u64,
    speed: f64,
) -> Result<SeekableWebmInfo>
where
    R: AsyncRead + AsyncSeek + Unpin,
    W: AsyncWrite + AsyncSeek + Unpin,
{
    if clusters.is_empty() {
        return Err(media_error("cannot build a seekable WebM without clusters"));
    }
    let init_length = init_range
        .end
        .checked_sub(init_range.start)
        .ok_or_else(|| media_error("WebM init spool range is reversed"))?;
    let init_length = usize::try_from(init_length)
        .map_err(|_| media_error("WebM init range exceeds addressable memory"))?;
    if init_length == 0 || init_length > MAX_INIT_BYTES {
        return Err(media_error(
            "WebM init range is empty or exceeds the size limit",
        ));
    }

    spool.seek(SeekFrom::Start(init_range.start)).await?;
    let mut init = vec![0_u8; init_length];
    spool.read_exact(&mut init).await?;
    let speed = normalize_speed(speed);
    let source_duration_ms = if duration_ms > 0 {
        duration_ms
    } else {
        clusters
            .iter()
            .try_fold(0_u64, |end, cluster| {
                cluster
                    .timecode_ms
                    .checked_add(cluster.duration_ms)
                    .map(|cluster_end| end.max(cluster_end))
            })
            .ok_or_else(|| media_error("WebM duration overflow"))?
    };
    let parts = parse_init_parts(&init, source_duration_ms, speed)?;

    let mut sorted_clusters = clusters.to_vec();
    sorted_clusters.sort_by_key(|cluster| cluster.timecode_ms);
    let total_cluster_bytes = sorted_clusters
        .iter()
        .try_fold(0_u64, |sum, cluster| {
            if cluster.length == 0 {
                return None;
            }
            cluster.offset.checked_add(cluster.length)?;
            sum.checked_add(cluster.length)
        })
        .ok_or_else(|| media_error("WebM cluster file range or total length overflow"))?;
    let other_length = parts
        .other
        .iter()
        .try_fold(0_u64, |sum, part| sum.checked_add(part.len() as u64))
        .ok_or_else(|| media_error("WebM metadata size overflow"))?;

    if destination.seek(SeekFrom::End(0)).await? != 0 {
        return Err(media_error("seekable WebM destination must be empty"));
    }

    let info_offset = SEEK_HEAD_BYTES;
    let tracks_offset = info_offset
        .checked_add(parts.info.len() as u64)
        .ok_or_else(|| media_error("WebM metadata offset overflow"))?;
    let cues_offset = tracks_offset
        .checked_add(parts.tracks.len() as u64)
        .and_then(|offset| offset.checked_add(other_length))
        .ok_or_else(|| media_error("WebM Cues offset overflow"))?;
    let seek_head = build_seek_head(info_offset, tracks_offset, cues_offset)?;

    let mut cues_length = 0_u64;
    let mut cues = Bytes::new();
    let mut converged = false;
    for _ in 0..8 {
        let cluster_base = cues_offset
            .checked_add(cues_length)
            .ok_or_else(|| media_error("WebM Cluster cue offset overflow"))?;
        cues = build_cues(
            &sorted_clusters,
            cluster_base,
            parts.timecode_scale_ns,
            parts.track_number,
        )?;
        let next_length = cues.len() as u64;
        if next_length == cues_length {
            converged = true;
            break;
        }
        cues_length = next_length;
    }
    if !converged {
        return Err(media_error("WebM Cue offsets did not converge"));
    }

    let segment_size = cues_offset
        .checked_add(cues.len() as u64)
        .and_then(|size| size.checked_add(total_cluster_bytes))
        .ok_or_else(|| media_error("WebM Segment size overflow"))?;
    let segment_header = segment_header(segment_size)?;
    let fixed_prefix_length = (parts.ebml_header.len() as u64)
        .checked_add(segment_header.len() as u64)
        .and_then(|length| length.checked_add(seek_head.len() as u64))
        .and_then(|length| length.checked_add(parts.info.len() as u64))
        .and_then(|length| length.checked_add(parts.tracks.len() as u64))
        .and_then(|length| length.checked_add(other_length))
        .and_then(|length| length.checked_add(cues.len() as u64))
        .ok_or_else(|| media_error("WebM output size overflow"))?;

    destination.seek(SeekFrom::Start(0)).await?;
    destination.write_all(&parts.ebml_header).await?;
    destination.write_all(&segment_header).await?;
    destination.write_all(&seek_head).await?;
    destination.write_all(&parts.info).await?;
    destination.write_all(&parts.tracks).await?;
    for part in &parts.other {
        destination.write_all(part).await?;
    }
    destination.write_all(&cues).await?;

    let mut buffer = vec![0_u8; COPY_BUFFER_BYTES];
    let mut written_clusters = 0_u64;
    for cluster in &sorted_clusters {
        spool.seek(SeekFrom::Start(cluster.offset)).await?;
        let mut remaining = cluster.length;
        while remaining > 0 {
            let count = remaining.min(buffer.len() as u64) as usize;
            let read = spool.read(&mut buffer[..count]).await?;
            if read == 0 {
                return Err(media_error("WebM cluster spool range is truncated"));
            }
            destination.write_all(&buffer[..read]).await?;
            remaining -= read as u64;
            written_clusters = written_clusters
                .checked_add(read as u64)
                .ok_or_else(|| media_error("WebM output byte count overflow"))?;
        }
    }
    destination.flush().await?;

    let total_bytes = fixed_prefix_length
        .checked_add(written_clusters)
        .ok_or_else(|| media_error("WebM final output size overflow"))?;
    let effective_duration_ms = (source_duration_ms as f64 / speed).round() as u64;
    Ok(SeekableWebmInfo {
        source_duration_ms,
        duration_ms: effective_duration_ms,
        bytes_written: total_bytes,
        cluster_count: sorted_clusters.len(),
        cue_count: sorted_clusters.len(),
    })
}

fn build_seek_head(info_offset: u64, tracks_offset: u64, cues_offset: u64) -> Result<Bytes> {
    let mut payload = BytesMut::new();
    for (target_id, offset) in [
        (0x1549_a966_u64, info_offset),
        (0x1654_ae6b_u64, tracks_offset),
        (0x1c53_bb6b_u64, cues_offset),
    ] {
        let position = u32::try_from(offset)
            .map_err(|_| media_error("WebM SeekHead offsets exceed the supported 4 GiB range"))?;
        let mut entry_payload = BytesMut::new();
        let id_bytes = id_bytes(target_id)?;
        append_element_header(&mut entry_payload, 0x53ab, id_bytes.len() as u64)?;
        entry_payload.extend_from_slice(&id_bytes);
        append_element_header(&mut entry_payload, 0x53ac, 4)?;
        entry_payload.extend_from_slice(&position.to_be_bytes());
        append_element_header(&mut payload, 0x4dbb, entry_payload.len() as u64)?;
        payload.extend_from_slice(&entry_payload);
    }
    let mut head = BytesMut::new();
    append_element_header(&mut head, 0x114d_9b74, payload.len() as u64)?;
    head.extend_from_slice(&payload);
    if head.len() as u64 != SEEK_HEAD_BYTES {
        return Err(media_error("internal SeekHead size mismatch"));
    }
    Ok(head.freeze())
}

fn build_cues(
    clusters: &[ClusterFileRange],
    cluster_base: u64,
    timecode_scale_ns: u64,
    track_number: u64,
) -> Result<Bytes> {
    let mut points = BytesMut::new();
    let mut cluster_offset = cluster_base;
    for cluster in clusters {
        let timecode_ticks = (u128::from(cluster.timecode_ms) * 1_000_000
            + u128::from(timecode_scale_ns) / 2)
            / u128::from(timecode_scale_ns.max(1));
        let timecode_ticks = u64::try_from(timecode_ticks)
            .map_err(|_| media_error("WebM Cue timecode exceeds u64"))?;
        let track = encode_uint_element(0xf7, track_number.max(1))?;
        let position = encode_uint_element(0xf1, cluster_offset)?;
        let mut track_positions = BytesMut::new();
        track_positions.extend_from_slice(&track);
        track_positions.extend_from_slice(&position);
        let mut cue_point_payload = BytesMut::new();
        cue_point_payload.extend_from_slice(&encode_uint_element(0xb3, timecode_ticks)?);
        append_element_header(&mut cue_point_payload, 0xb7, track_positions.len() as u64)?;
        cue_point_payload.extend_from_slice(&track_positions);
        append_element_header(&mut points, 0xbb, cue_point_payload.len() as u64)?;
        points.extend_from_slice(&cue_point_payload);
        cluster_offset = cluster_offset
            .checked_add(cluster.length)
            .ok_or_else(|| media_error("WebM Cluster cue offset overflow"))?;
    }

    let mut cues = BytesMut::new();
    append_element_header(&mut cues, 0x1c53_bb6b, points.len() as u64)?;
    cues.extend_from_slice(&points);
    Ok(cues.freeze())
}

fn segment_header(segment_size: u64) -> Result<[u8; 12]> {
    let size = encode_vint(segment_size, Some(8))?;
    let mut header = [0_u8; 12];
    header[..4].copy_from_slice(&[0x18, 0x53, 0x80, 0x67]);
    header[4..].copy_from_slice(&size);
    Ok(header)
}

fn media_error(message: impl Into<String>) -> YtdlmError {
    YtdlmError::Media(message.into())
}
