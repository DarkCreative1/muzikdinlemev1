use bytes::{Bytes, BytesMut};

use crate::protocol::UmpSegment;
use crate::{Result, YtdlmError};

use super::build_streaming_init;
use super::ebml::{
    EBML_ID_CLUSTER, MAX_CLUSTER_BYTES, WebmInitParts, parse_element, parse_init_parts,
    read_ebml_id, read_ebml_vint,
};

const CLUSTER_ID_BYTES: [u8; 4] = [0x1f, 0x43, 0xb6, 0x75];
const MAX_FEED_CHUNK: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebmEvent {
    Init(Bytes),
    Cluster {
        timecode_ms: u64,
        duration_ms: u64,
        bytes: Bytes,
    },
}

#[derive(Debug)]
pub struct WebmClusterAssembler {
    init_segment: Option<Bytes>,
    init_parts: Option<WebmInitParts>,
    buffer: BytesMut,
    speed: f64,
    hint_start_ms: u64,
    hint_duration_ms: u64,
}

impl Default for WebmClusterAssembler {
    fn default() -> Self {
        Self::new(1.0)
    }
}

impl WebmClusterAssembler {
    pub fn new(speed: f64) -> Self {
        Self {
            init_segment: None,
            init_parts: None,
            buffer: BytesMut::new(),
            speed: crate::normalize_speed(speed),
            hint_start_ms: 0,
            hint_duration_ms: 0,
        }
    }

    pub fn init_segment(&self) -> Option<&Bytes> {
        self.init_segment.as_ref()
    }

    pub fn feed(&mut self, segment: &UmpSegment) -> Result<Vec<WebmEvent>> {
        let mut events = Vec::new();
        let payload = segment.payload.as_ref();
        let cluster_offset = if payload.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
            let cluster_offset = find_cluster_start(payload, 4).unwrap_or(payload.len());
            let init_bytes = &payload[..cluster_offset];
            self.accept_init(init_bytes, &mut events)?;
            (cluster_offset < payload.len()).then_some(cluster_offset)
        } else if segment.is_init {
            self.accept_init(payload, &mut events)?;
            None
        } else {
            if self.init_segment.is_none() {
                return Err(media_error(
                    "received a WebM Cluster before its initialization segment",
                ));
            }
            Some(0)
        };

        let Some(cluster_offset) = cluster_offset else {
            return Ok(events);
        };
        let cluster_data = &payload[cluster_offset..];
        if self.buffer.is_empty() {
            self.hint_start_ms = segment.start_ms;
            self.hint_duration_ms = segment.duration_ms;
        }
        for chunk in cluster_data.chunks(MAX_FEED_CHUNK) {
            self.buffer.extend_from_slice(chunk);
            events.extend(self.process_buffer(false)?);
        }
        Ok(events)
    }

    /// Completes a final unknown-size Cluster and rejects an incomplete fixed-size Cluster.
    pub fn finish(&mut self) -> Result<Vec<WebmEvent>> {
        let events = self.process_buffer(true)?;
        if !self.buffer.is_empty() {
            return Err(media_error(
                "WebM Cluster ended with an incomplete EBML header",
            ));
        }
        Ok(events)
    }

    fn accept_init(&mut self, init: &[u8], events: &mut Vec<WebmEvent>) -> Result<()> {
        let parts = parse_init_parts(init, 0, self.speed)?;
        let streaming_init = build_streaming_init(init, 0, self.speed)?;
        if self.init_segment.is_none() {
            self.init_segment = Some(streaming_init.clone());
            self.init_parts = Some(parts);
            events.push(WebmEvent::Init(streaming_init));
        }
        Ok(())
    }

    fn process_buffer(&mut self, final_chunk: bool) -> Result<Vec<WebmEvent>> {
        let mut events = Vec::new();
        loop {
            if self.buffer.len() < 5 {
                break;
            }
            let Some(cluster_start) = find_cluster_start(&self.buffer, 0) else {
                if self.buffer.len() > MAX_CLUSTER_BYTES {
                    return Err(media_error("WebM cluster buffer exceeds the size limit"));
                }
                if final_chunk {
                    if !self.buffer.is_empty() {
                        return Err(media_error(
                            "WebM Cluster ended with an incomplete EBML header",
                        ));
                    }
                    break;
                }
                let keep = cluster_prefix_suffix_len(&self.buffer);
                let discard = self.buffer.len().saturating_sub(keep);
                let _discarded = self.buffer.split_to(discard);
                break;
            };
            if cluster_start > 0 {
                let _discarded = self.buffer.split_to(cluster_start);
            }

            let (_, size_width) = match read_ebml_vint(&self.buffer, 4) {
                Ok(size) => size,
                Err(_) if !final_chunk => break,
                Err(error) => return Err(error),
            };
            let data_start = 4 + size_width;
            let (declared_size, _) = read_ebml_vint(&self.buffer, 4)?;
            let unknown_size = is_unknown_size(&self.buffer, 4, size_width);
            if unknown_size {
                if let Some(next_cluster) = find_cluster_start(&self.buffer, data_start) {
                    let bytes = self.buffer.split_to(next_cluster).freeze();
                    events.push(self.cluster_event(bytes)?);
                    self.hint_start_ms = 0;
                    self.hint_duration_ms = 0;
                    continue;
                }
                if final_chunk {
                    let bytes = self.buffer.split().freeze();
                    if !bytes.is_empty() {
                        events.push(self.cluster_event(bytes)?);
                    }
                }
                break;
            }

            let payload_len = usize::try_from(declared_size)
                .map_err(|_| media_error("WebM Cluster exceeds addressable memory"))?;
            if payload_len > MAX_CLUSTER_BYTES {
                return Err(media_error("WebM Cluster exceeds the size limit"));
            }
            let total_len = data_start
                .checked_add(payload_len)
                .filter(|length| *length <= MAX_CLUSTER_BYTES)
                .ok_or_else(|| media_error("WebM Cluster length overflow"))?;
            if self.buffer.len() < total_len {
                if final_chunk {
                    return Err(media_error("WebM Cluster is truncated at end of stream"));
                }
                break;
            }
            let bytes = self.buffer.split_to(total_len).freeze();
            events.push(self.cluster_event(bytes)?);
            self.hint_start_ms = 0;
            self.hint_duration_ms = 0;
        }
        Ok(events)
    }

    fn cluster_event(&self, bytes: Bytes) -> Result<WebmEvent> {
        let scale = self
            .init_parts
            .as_ref()
            .map_or(1_000_000, |parts| parts.timecode_scale_ns);
        let (timecode, block_duration) = cluster_metrics(&bytes, scale)?;
        let timecode_ms = timecode.unwrap_or(self.hint_start_ms);
        let duration_ms = block_duration.max(self.hint_duration_ms).max(100);
        Ok(WebmEvent::Cluster {
            timecode_ms,
            duration_ms,
            bytes,
        })
    }
}

fn find_cluster_start(input: &[u8], start: usize) -> Option<usize> {
    let search_end = input.len().saturating_sub(3);
    for position in start..search_end {
        if input.get(position..position + 4)? != CLUSTER_ID_BYTES {
            continue;
        }
        let (id, id_width) = read_ebml_id(input, position).ok()?;
        if id != EBML_ID_CLUSTER {
            continue;
        }
        if position + id_width >= input.len() {
            continue;
        }
        if read_ebml_vint(input, position + id_width).is_ok() {
            return Some(position);
        }
    }
    None
}

fn cluster_prefix_suffix_len(input: &[u8]) -> usize {
    (1..=CLUSTER_ID_BYTES.len())
        .rev()
        .find(|length| {
            input.len() >= *length && input[input.len() - length..] == CLUSTER_ID_BYTES[..*length]
        })
        .unwrap_or(0)
}

fn is_unknown_size(input: &[u8], offset: usize, width: usize) -> bool {
    let Ok((value, _)) = read_ebml_vint(input, offset) else {
        return false;
    };
    value == ((1_u128 << (7 * width)) - 1) as u64
}

fn cluster_metrics(bytes: &[u8], scale_ns: u64) -> Result<(Option<u64>, u64)> {
    let (cluster_id, id_width) = read_ebml_id(bytes, 0)?;
    if cluster_id != EBML_ID_CLUSTER {
        return Err(media_error("UMP audio payload is not a WebM Cluster"));
    }
    let (declared_size, size_width) = read_ebml_vint(bytes, id_width)?;
    let size_offset = id_width + size_width;
    if is_unknown_size(bytes, id_width, size_width) {
        if size_offset > bytes.len() {
            return Err(media_error("truncated unknown-size WebM Cluster"));
        }
    } else {
        let declared_size = usize::try_from(declared_size)
            .map_err(|_| media_error("WebM Cluster exceeds addressable memory"))?;
        if size_offset.checked_add(declared_size) != Some(bytes.len()) {
            return Err(media_error(
                "WebM Cluster payload length does not match its header",
            ));
        }
    }

    let mut position = size_offset;
    let mut timecode = None;
    let mut max_relative_ticks = 0_i64;
    while position < bytes.len() {
        let child = parse_element(bytes, position, bytes.len())?;
        if child.id == 0xe7 {
            timecode = Some(read_be_uint(&bytes[child.data_start..child.end])?);
        } else if child.id == 0xa3 {
            max_relative_ticks =
                max_relative_ticks.max(block_relative_time(&bytes[child.data_start..child.end])?);
        } else if child.id == 0xa0 {
            let mut block_position = child.data_start;
            while block_position < child.end {
                let block = parse_element(bytes, block_position, child.end)?;
                if block.id == 0xa1 {
                    max_relative_ticks = max_relative_ticks
                        .max(block_relative_time(&bytes[block.data_start..block.end])?);
                }
                if block.end <= block_position {
                    return Err(media_error("WebM BlockGroup parser made no progress"));
                }
                block_position = block.end;
            }
        }
        if child.end <= position {
            return Err(media_error("WebM Cluster parser made no progress"));
        }
        position = child.end;
    }
    let timecode_ms = timecode
        .map(|value| ticks_to_ms(value, scale_ns))
        .transpose()?;
    let relative_ms = ticks_to_ms(max_relative_ticks.max(0) as u64, scale_ns)?;
    Ok((timecode_ms, relative_ms.saturating_add(20)))
}

fn block_relative_time(block: &[u8]) -> Result<i64> {
    let (_, track_width) = read_ebml_vint(block, 0)?;
    let timestamp_offset = track_width;
    let timestamp_end = timestamp_offset
        .checked_add(2)
        .filter(|end| *end <= block.len())
        .ok_or_else(|| media_error("truncated WebM Block timestamp"))?;
    let timestamp = i16::from_be_bytes([block[timestamp_offset], block[timestamp_offset + 1]]);
    if timestamp_end >= block.len() {
        return Err(media_error("WebM Block is missing flags and frame data"));
    }
    Ok(i64::from(timestamp))
}

fn read_be_uint(bytes: &[u8]) -> Result<u64> {
    if bytes.is_empty() || bytes.len() > 8 {
        return Err(media_error("invalid WebM unsigned integer width"));
    }
    Ok(bytes
        .iter()
        .fold(0_u64, |value, byte| (value << 8) | u64::from(*byte)))
}

fn ticks_to_ms(ticks: u64, scale_ns: u64) -> Result<u64> {
    let nanos = u128::from(ticks)
        .checked_mul(u128::from(scale_ns))
        .ok_or_else(|| media_error("WebM timestamp overflow"))?;
    let millis = (nanos + 500_000) / 1_000_000;
    u64::try_from(millis).map_err(|_| media_error("WebM timestamp exceeds u64 milliseconds"))
}

fn media_error(message: impl Into<String>) -> YtdlmError {
    YtdlmError::Media(message.into())
}
