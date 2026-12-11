use std::ops::Range;

use bytes::Bytes;
use tokio::io::AsyncSeekExt;
use ytdlm_rs::protocol::UmpSegment;
use ytdlm_rs::webm::{
    ClusterFileRange, WebmClusterAssembler, WebmEvent, build_streaming_init,
    copy_and_patch_seekable_webm, read_ebml_vint,
};

fn vint(value: usize) -> Vec<u8> {
    assert!(value < 127);
    vec![0x80 | value as u8]
}

fn element(id: &[u8], payload: &[u8]) -> Vec<u8> {
    let mut bytes = id.to_vec();
    bytes.extend(vint(payload.len()));
    bytes.extend(payload);
    bytes
}

fn minimal_opus_init() -> Bytes {
    let ebml = vec![0x1a, 0x45, 0xdf, 0xa3, 0x80];
    let info = element(
        &[0x15, 0x49, 0xa9, 0x66],
        &element(&[0x2a, 0xd7, 0xb1], &[0x0f, 0x42, 0x40]),
    );
    let mut track = Vec::new();
    track.extend(element(&[0xd7], &[1]));
    track.extend(element(&[0x83], &[2]));
    track.extend(element(&[0x86], b"A_OPUS"));
    let tracks = element(&[0x16, 0x54, 0xae, 0x6b], &element(&[0xae], &track));
    let mut init = ebml;
    init.extend([
        0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    ]);
    init.extend(info);
    init.extend(tracks);
    Bytes::from(init)
}

fn init_prefix_with_known_segment_size(segment_size: u64) -> Bytes {
    let mut init = minimal_opus_init().to_vec();
    let encoded_size = segment_size.to_be_bytes();
    init[9] = 0x01;
    init[10..17].copy_from_slice(&encoded_size[1..]);
    Bytes::from(init)
}

fn cluster(timecode: u16) -> Bytes {
    let mut payload = vec![0xe7, 0x82];
    payload.extend(timecode.to_be_bytes());
    payload.extend([0xa3, 0x85, 0x81, 0x00, 0x00, 0x80, 0x11]);
    let mut bytes = vec![0x1f, 0x43, 0xb6, 0x75, 0x8b];
    bytes.extend(payload);
    Bytes::from(bytes)
}

fn segment(payload: Bytes, is_init: bool, start_ms: u64) -> UmpSegment {
    UmpSegment {
        itag: 251,
        is_init,
        sequence: 0,
        start_ms,
        duration_ms: 1_000,
        payload,
    }
}

#[test]
fn reads_ebml_vint_widths() {
    assert_eq!(read_ebml_vint(&[0x85], 0).unwrap(), (5, 1));
    assert_eq!(read_ebml_vint(&[0x40, 0x01], 0).unwrap(), (1, 2));
    assert_eq!(read_ebml_vint(&[0x20, 0x00, 0x02], 0).unwrap(), (2, 3));
}

#[test]
fn rejects_truncated_vints_and_clusters() {
    assert!(read_ebml_vint(&[0x40], 0).is_err());
    let mut assembler = WebmClusterAssembler::default();
    assembler
        .feed(&segment(minimal_opus_init(), true, 0))
        .unwrap();
    let truncated = Bytes::from_static(&[0x1f, 0x43, 0xb6, 0x75, 0x85, 0xe7, 0x81, 0x00]);
    assembler.feed(&segment(truncated, false, 0)).unwrap();
    assert!(assembler.finish().is_err());
}

#[test]
fn patches_streaming_segment_to_unknown_size() {
    let init = minimal_opus_init();
    let patched = build_streaming_init(&init, 12_000, 1.0).unwrap();
    assert!(patched.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]));
    assert_eq!(
        &patched[5..17],
        &[
            0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff
        ]
    );
}

#[test]
fn accepts_init_prefix_with_full_stream_segment_size() {
    let init = init_prefix_with_known_segment_size(10_202_162);

    let patched = build_streaming_init(&init, 0, 1.0).unwrap();

    assert_eq!(
        &patched[5..17],
        &[
            0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff
        ]
    );
}

#[test]
fn rejects_encrypted_audio_initialization() {
    let mut init = minimal_opus_init().to_vec();
    init.extend([0x6d, 0x80, 0x81, 0x00]);
    assert!(build_streaming_init(&init, 0, 1.0).is_err());
}

#[test]
fn assembles_init_and_fragmented_clusters_in_order() {
    let mut assembler = WebmClusterAssembler::default();
    let init_events = assembler
        .feed(&segment(minimal_opus_init(), true, 0))
        .unwrap();
    assert!(matches!(init_events.as_slice(), [WebmEvent::Init(_)]));

    let cluster_bytes = cluster(1000);
    let first = assembler
        .feed(&segment(cluster_bytes.slice(..3), false, 1_000))
        .unwrap();
    assert!(first.is_empty());
    let second = assembler
        .feed(&segment(cluster_bytes.slice(3..), false, 1_000))
        .unwrap();
    let [
        WebmEvent::Cluster {
            timecode_ms, bytes, ..
        },
    ] = second.as_slice()
    else {
        panic!("expected one completed cluster")
    };
    assert_eq!(*timecode_ms, 1_000);
    assert_eq!(bytes.as_ref(), cluster_bytes.as_ref());
}

#[test]
fn finishes_an_unknown_size_cluster_at_end_of_stream() {
    let mut assembler = WebmClusterAssembler::default();
    assembler
        .feed(&segment(minimal_opus_init(), true, 0))
        .unwrap();
    let mut bytes = cluster(500).to_vec();
    bytes[4] = 0xff;
    let events = assembler
        .feed(&segment(Bytes::from(bytes.clone()), false, 500))
        .unwrap();
    assert!(events.is_empty());
    let final_events = assembler.finish().unwrap();
    let [
        WebmEvent::Cluster {
            timecode_ms,
            bytes: final_bytes,
            ..
        },
    ] = final_events.as_slice()
    else {
        panic!("expected final unknown-size Cluster")
    };
    assert_eq!(*timecode_ms, 500);
    assert_eq!(final_bytes.as_ref(), bytes.as_slice());
}

#[tokio::test]
async fn writes_seek_head_and_sorted_cues_for_synthetic_clusters() {
    let init = minimal_opus_init();
    let later = cluster(1_000);
    let earlier = cluster(0);
    let mut spool_bytes = init.to_vec();
    let later_offset = spool_bytes.len() as u64;
    spool_bytes.extend_from_slice(&later);
    let earlier_offset = spool_bytes.len() as u64;
    spool_bytes.extend_from_slice(&earlier);

    let init_range: Range<u64> = 0..init.len() as u64;
    let ranges = [
        ClusterFileRange {
            timecode_ms: 1_000,
            duration_ms: 1_000,
            offset: later_offset,
            length: later.len() as u64,
        },
        ClusterFileRange {
            timecode_ms: 0,
            duration_ms: 1_000,
            offset: earlier_offset,
            length: earlier.len() as u64,
        },
    ];
    let mut spool = std::io::Cursor::new(spool_bytes);
    let mut output = std::io::Cursor::new(Vec::new());
    let info =
        copy_and_patch_seekable_webm(&mut spool, init_range, &ranges, &mut output, 2_000, 1.0)
            .await
            .unwrap();
    output.rewind().await.unwrap();
    let output_bytes = output.into_inner();
    assert_eq!(info.cluster_count, 2);
    assert_eq!(info.bytes_written, output_bytes.len() as u64);
    assert!(
        output_bytes
            .windows(4)
            .any(|window| window == [0x11, 0x4d, 0x9b, 0x74])
    );
    assert!(
        output_bytes
            .windows(4)
            .any(|window| window == [0x1c, 0x53, 0xbb, 0x6b])
    );
    let early = output_bytes
        .windows(earlier.len())
        .position(|window| window == earlier);
    let late = output_bytes
        .windows(later.len())
        .position(|window| window == later);
    assert!(
        early < late,
        "clusters and cue positions should be time ordered"
    );
}
