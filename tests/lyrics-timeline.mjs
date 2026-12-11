import assert from 'node:assert/strict'
import test from 'node:test'
import { activeLyricIndex, readLyrics } from '../src/lib/lyricsTimeline.js'

test('positive LRC offsets advance lyrics and negative offsets delay them', () => {
  for (const [offset, startsAt] of [['+1250', 3.75], ['-1250', 6.25]]) {
    const { lines } = readLyrics({ synced: true, lyrics: `[offset:${offset}]\n[00:05.00]First line` })
    assert.equal(lines[0].at, startsAt)
    assert.equal(activeLyricIndex(lines, startsAt - 0.001), -1)
    assert.equal(activeLyricIndex(lines, startsAt), 0)
  }
})

test('a detected YouTube video lead-in shifts synced lyrics automatically', () => {
  const { lines } = readLyrics({
    synced: true,
    lyrics: '[00:17.37]Opening line',
    syncOffsetSeconds: 3,
  })
  assert.equal(lines[0].at, 20.37)
})

test('multiple timestamps with precise fractions follow seeks in both directions', () => {
  const { synced, lines } = readLyrics({ synced: true, lyrics: '[00:8.090][00:12.2]Repeated line\n[00:10.00]Middle line' })
  assert.equal(synced, true)
  assert.deepEqual(lines.map(({ at }) => at), [8.09, 10, 12.2])
  assert.equal(activeLyricIndex(lines, 12.2), 2)
  assert.equal(activeLyricIndex(lines, 8.09), 0)
})
