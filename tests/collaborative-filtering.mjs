import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCollaborativeModel,
  collaborativeModelSize,
  suggestArtistsFromModel,
  suggestNextTracksFromModel,
  suggestTracksFromModel,
} from '../server/src/collaborativeFiltering.js'

const track = (id, artist, title, album = '') => ({ id, artist, title, album, source: 'spotify', duration: 200 })
const historyRow = (userId, id, artist, title, playedAt) => ({
  ...track(id, artist, title),
  user_id: userId,
  track_id: id,
  played_at: playedAt,
})
const playlistRow = (userId, playlistId, id, artist, title, position) => ({
  ...track(id, artist, title),
  user_id: userId,
  playlist_id: playlistId,
  position,
})

test('collaborative model finds co-listened tracks and artists across listeners', () => {
  const history = [
    historyRow('u2', 'a1', 'Artist A', 'Anchor', '2026-01-01T10:00:00Z'),
    historyRow('u2', 'next1', 'Artist N', 'Next Song', '2026-01-01T10:03:00Z'),
    historyRow('u2', 'a2', 'Artist A', 'Second A', '2026-01-01T10:06:00Z'),
    historyRow('u3', 'a1', 'Artist A', 'Anchor', '2026-01-01T11:00:00Z'),
    historyRow('u3', 'next1', 'Artist N', 'Next Song', '2026-01-01T11:04:00Z'),
  ]
  const playlists = [
    playlistRow('u2', 'p2', 'a1', 'Artist A', 'Anchor', 0),
    playlistRow('u2', 'p2', 'x1', 'Artist X', 'Shared X', 1),
    playlistRow('u2', 'p2', 'y1', 'Artist Y', 'Only U2', 2),
    playlistRow('u3', 'p3', 'a1', 'Artist A', 'Anchor', 0),
    playlistRow('u3', 'p3', 'x1', 'Artist X', 'Shared X', 1),
  ]
  const model = buildCollaborativeModel({ history, playlistTracks: playlists, excludeUserId: 'target', minUsers: 2 })
  const size = collaborativeModelSize(model)
  assert.ok(size.tracks > 0)
  assert.ok(size.artists > 0)
  assert.ok(size.transitions > 0)

  const next = suggestNextTracksFromModel(model, 'a1', { minUsers: 2 })
  assert.deepEqual(next.map((item) => item.id), ['next1'], 'only transitions shared by two listeners survive')

  const neighbors = suggestTracksFromModel(model, ['a1'], { minUsers: 2 })
  const neighborIds = neighbors.map((item) => item.id)
  assert.ok(neighborIds.includes('x1'), 'shared playlist neighbor should be recommended')
  assert.ok(!neighborIds.includes('y1'), 'a single listener must not reveal a private neighbor')

  const artists = suggestArtistsFromModel(model, ['Artist A'], { limit: 10, minUsers: 2 })
  const names = artists.map((item) => item.name)
  assert.ok(names.includes('Artist N'))
  assert.ok(names.includes('Artist X'))
  assert.ok(!names.includes('Artist Y'))
})

test('collaborative model excludes the target listener and respects the privacy threshold', () => {
  const history = [
    historyRow('target', 'a1', 'Artist A', 'Anchor', '2026-01-01T09:00:00Z'),
    historyRow('u2', 'a1', 'Artist A', 'Anchor', '2026-01-01T10:00:00Z'),
    historyRow('u2', 'next1', 'Artist N', 'Next Song', '2026-01-01T10:04:00Z'),
  ]
  const playlists = [
    playlistRow('target', 'pt', 'a1', 'Artist A', 'Anchor', 0),
    playlistRow('target', 'pt', 'z1', 'Artist Z', 'Target Only', 1),
  ]
  const model = buildCollaborativeModel({ history, playlistTracks: playlists, excludeUserId: 'target', minUsers: 1 })
  const neighbors = suggestTracksFromModel(model, ['a1'], { minUsers: 1 }).map((item) => item.id)
  assert.ok(!neighbors.includes('z1'), 'target-owned playlist tracks must not become collaborative evidence')
  assert.ok(neighbors.includes('next1'), 'other listeners remain usable with a lower threshold')
})

test('collaborative suggestions stay empty when listeners have no overlap', () => {
  const model = buildCollaborativeModel({
    history: [historyRow('u2', 'only1', 'Solo Artist', 'Solo', '2026-01-01T10:00:00Z')],
    playlistTracks: [],
    excludeUserId: 'target',
    minUsers: 2,
  })
  assert.deepEqual(suggestTracksFromModel(model, ['only1'], { minUsers: 2 }), [])
  assert.deepEqual(suggestArtistsFromModel(model, ['Solo Artist'], { minUsers: 2 }), [])
})