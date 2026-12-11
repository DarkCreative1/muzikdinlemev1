import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as playbackRouting from '../src/playbackRouting.js'

test('a pending YouTube playback stream advertises WebM before its partial file exists', () => {
  assert.equal(playbackRouting.pendingAudioExtension({ source: 'youtube' }), '.webm')
})

test('a pending non-YouTube playback keeps the MPEG-4 fallback extension', () => {
  assert.equal(playbackRouting.pendingAudioExtension({ source: 'spotify' }), '.m4a')
})

test('only local YouTube tracks get a URL that can start an uncached stream', () => {
  const track = { id: 'track-1', source: 'youtube', source_id: 'abcdefghijk' }
  assert.equal(playbackRouting.localPlaybackStartUrl(track, {}), '/api/stream/track-1?start=1')
  assert.equal(playbackRouting.localPlaybackStartUrl(track, { YT_DISABLE: '1' }), null)
  assert.equal(playbackRouting.localPlaybackStartUrl({ ...track, source: 'spotify' }, {}), null)
  assert.equal(playbackRouting.localPlaybackStartUrl(track, {
    YTDLM_RUST_GATEWAY_URL: 'http://127.0.0.1:8787',
    YTDLM_RUST_PUBLIC_GATEWAY_URL: 'https://audio.example.test',
  }), null)
})
