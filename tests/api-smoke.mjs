import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { getJson, openIsolatedDatabase, postJson, startIsolatedServer } from './helpers/isolated-server.mjs'

const server = await startIsolatedServer()
try {
  const health = await getJson(server.baseUrl, '/api/health')
  assert.equal(health.response.status, 200)
  assert.equal(health.payload.status, 'ok')

  const registration = await postJson(server.baseUrl, '/api/auth/register', {
    email: 'smoke@example.test', password: 'smoke-test-password', display_name: 'Smoke Test',
  })
  assert.equal(registration.response.status, 201)
  assert.ok(registration.payload.token)
  const token = registration.payload.token

  const me = await getJson(server.baseUrl, '/api/auth/me', token)
  assert.equal(me.response.status, 200)
  assert.equal(me.payload.user.id, registration.payload.user.id)

  const missing = await postJson(server.baseUrl, '/api/favorites/smoke-track', {}, token)
  assert.equal(missing.response.status, 404)
  assert.equal((await postJson(server.baseUrl, '/api/download', { id: 'smoke-track' })).response.status, 404)
  assert.equal((await getJson(server.baseUrl, '/api/resolve/smoke-track')).response.status, 404)
  const catalog = openIsolatedDatabase(server.dbPath)
  catalog.prepare('INSERT INTO tracks(id, title, artist) VALUES (?, ?, ?)').run('smoke-track', 'Smoke Track', 'Local Test')
  catalog.close()
  const emptyRecommendations = await getJson(server.baseUrl, '/api/recommendations', token)
  assert.equal(emptyRecommendations.response.status, 200)
  assert.deepEqual(emptyRecommendations.payload.tracks, [])
  assert.equal(emptyRecommendations.payload.fallback, true)
  const favorite = await postJson(server.baseUrl, '/api/favorites/smoke-track', {}, token)
  assert.equal(favorite.response.status, 200)
  assert.equal(favorite.payload.is_favorite, true)

  const favoriteTrack = await getJson(server.baseUrl, '/api/track/smoke-track', token)
  assert.equal(favoriteTrack.payload.is_favorite, true)
  assert.equal(favoriteTrack.response.headers.get('cache-control'), 'no-store', 'personalized track metadata must not be cached across sessions')
  const guestRadio = await getJson(server.baseUrl, '/api/radio/smoke-track')
  assert.equal(guestRadio.response.status, 401)
  assert.equal(guestRadio.payload.code, 'AUTH_REQUIRED')
  const unknownRadio = await getJson(server.baseUrl, '/api/radio/unknown-track', token)
  assert.equal(unknownRadio.response.status, 404)
  assert.equal(unknownRadio.payload.code, 'TRACK_NOT_FOUND')

  const db = openIsolatedDatabase(server.dbPath)
  db.prepare('UPDATE tracks SET is_downloaded=1, file_size=? WHERE id=?').run(16_384, 'smoke-track')
  db.close()
  fs.writeFileSync(path.join(server.downloadsDir, 'smoke-track.m4a'), Buffer.alloc(16_384))
  for (const [range, expected] of [['bytes=0-3', 'bytes 0-3/16384'], ['bytes=-4', 'bytes 16380-16383/16384']]) {
    const response = await fetch(`${server.baseUrl}/api/stream/smoke-track`, { headers: { Range: range } })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('content-range'), expected)
    assert.equal((await response.arrayBuffer()).byteLength, 4)
  }
  const emptyRange = await fetch(`${server.baseUrl}/api/stream/smoke-track`, { headers: { Range: 'bytes=-' } })
  assert.equal(emptyRange.status, 416)
  assert.equal(emptyRange.headers.get('content-range'), 'bytes */16384')
  await emptyRange.json()
  const library = await getJson(server.baseUrl, '/api/library', token)
  assert.equal(library.response.status, 200)
  assert.equal(library.payload.tracks.length, 1)
  assert.equal(library.payload.tracks[0].is_favorite, true, 'Library must include the current user favorite flag')

  const playlist = await postJson(server.baseUrl, '/api/playlists', { name: 'Smoke Playlist' }, token)
  assert.equal(playlist.response.status, 201)
  const added = await postJson(server.baseUrl, `/api/playlists/${playlist.payload.id}/tracks/smoke-track`, {}, token)
  assert.equal(added.response.status, 200)
  const detail = await getJson(server.baseUrl, `/api/playlists/${playlist.payload.id}`, token)
  assert.equal(detail.response.status, 200)
  assert.equal(detail.payload.tracks[0].id, 'smoke-track')

  const play = await postJson(server.baseUrl, '/api/play/smoke-track', {}, token)
  assert.equal(play.response.status, 200)
  assert.equal(play.payload.recorded, true)
  const history = await getJson(server.baseUrl, '/api/history', token)
  assert.equal(history.response.status, 200)
  assert.equal(history.payload.history[0].id, 'smoke-track')

  const complete = await postJson(server.baseUrl, '/api/activity', {
    kind: 'complete', trackId: 'smoke-track', progress: 200, duration: 200,
  }, token)
  assert.equal(complete.response.status, 200)
  assert.equal(complete.payload.recorded, true)
  const skip = await postJson(server.baseUrl, '/api/activity', {
    kind: 'skip', trackId: 'smoke-track', progress: 5, duration: 200,
  }, token)
  assert.equal(skip.response.status, 200)
  assert.equal((await postJson(server.baseUrl, '/api/activity', { kind: 'search', trackId: 'smoke-track' }, token)).response.status, 400)
  assert.equal((await postJson(server.baseUrl, '/api/activity', { kind: 'skip', trackId: 'missing-track' }, token)).response.status, 404)
  assert.equal((await postJson(server.baseUrl, '/api/activity', { kind: 'complete', trackId: 'smoke-track' })).response.status, 401)

  const eventDb = openIsolatedDatabase(server.dbPath)
  const eventKinds = eventDb.prepare('SELECT DISTINCT kind FROM user_events ORDER BY kind').all().map((row) => row.kind)
  eventDb.close()
  assert.deepEqual(eventKinds, ['complete', 'like', 'play', 'playlist_add', 'skip'])

  const loggedOut = await postJson(server.baseUrl, '/api/auth/logout', {}, token)
  assert.equal(loggedOut.response.status, 200)
  assert.equal((await getJson(server.baseUrl, '/api/auth/me', token)).response.status, 401)
  console.log('api-smoke: health, registration, session, favorites/library, playlist, history, and logout passed')
} finally {
  await server.close()
}
