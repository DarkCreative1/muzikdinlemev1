mod assembler;
mod ebml;
mod seek;

use bytes::{Bytes, BytesMut};

use crate::{Result, normalize_speed};

pub use assembler::{WebmClusterAssembler, WebmEvent};
pub use ebml::{read_ebml_id, read_ebml_vint};
pub use seek::{ClusterFileRange, SeekableWebmInfo, copy_and_patch_seekable_webm};

/// Rewrites a WebM init segment for streaming, with an unknown-size Segment header.
pub fn build_streaming_init(init: &[u8], duration_ms: u64, speed: f64) -> Result<Bytes> {
    let speed = normalize_speed(speed);
    let parts = ebml::parse_init_parts(init, duration_ms, speed)?;
    let mut output = BytesMut::with_capacity(
        parts.ebml_header.len()
            + 12
            + parts.info.len()
            + parts.tracks.len()
            + parts.other.iter().map(Bytes::len).sum::<usize>(),
    );
    output.extend_from_slice(&parts.ebml_header);
    output.extend_from_slice(&[
        0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    ]);
    output.extend_from_slice(&parts.info);
    output.extend_from_slice(&parts.tracks);
    for element in parts.other {
        output.extend_from_slice(&element);
    }
    Ok(output.freeze())
}
