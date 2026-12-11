import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'

const root = fs.mkdtempSync(path.join(process.cwd(), '.tmp-rec-service-'))
process.env.DB_PATH = path.join(root, 'db.sqlite')
process.env.DOWNLOADS_DIR = path.join(root, 'downloads')
fs.mkdirSync(process.env.DOWNLOADS_DIR, { recursive: true })

const db = await import('../server/src/db.js')
const { spotifyService } = await import('../server/src/spotifyService.js')
const { getPersonalRecommendations, getRadioRecommendations, invalidatePersonalRecommendations } = await import('../server/src/recommendationService.js')

const tracks = {
  seed: { id: 'seed-track', title: 'Seed Song', artist: 'Seed Artist', album: 'Seed Album', source: 'spotify', duration: 200, cover_url: 'https://img.test/seed.jpg' },
  same1: { id: 'seed-same-1', title: 'Same One', artist: 'Seed Artist', album: 'Same Album', source: 'spotify', duration: 190 },
  same2: { id: 'seed-same-2', title: 'Same Two', artist: 'Seed Artist', album: 'Other Album', source: 'spotify', duration: 185 },
  friend: { id: 'friend-track', title: 'Friend Song', artist: 'Friend Artist', album: 'Friend Album', source: 'spotify', duration: 180 },
  kindred: { id: 'kindred-track', title: 'Kindred Song', artist: 'Kindred Artist', album: 'Kindred Album', source: 'spotify', duration: 180 },
  blocked: { id: 'blocked-track', title: 'Blocked Song', artist: 'Blocked Artist', album: 'Blocked Album', source: 'spotify', duration: 175 },
  trending: { id: 'trend-track', title: 'Trend Song', artist: 'Fresh Artist', album: 'Fresh Album', source: 'spotify', duration: 210 },
}

let searchCalls = 0
spotifyService.search = async (query) => {
  searchCalls += 1
  if (query === 'Seed Artist') return [tracks.same1, tracks.same2]
  if (query === 'Friend Artist') return [tracks.friend]
  if (query === 'Blocked Artist') return [tracks.blocked]
  return []
}
spotifyService.getTrending = async () => ({ trending_tracks: [tracks.trending] })

test('personal recommendations turn listening signals into explained tracks', async () => {
  for (const track of Object.values(tracks)) db.saveOrUpdateTrack(track)
  const user = await db.createUser({ email: 'recommendations@example.test', password: 'recommendation-password', displayName: 'Recommendation Test' })

  db.recordPlay(tracks.seed.id, user.id)
  db.recordUserEvent({ userId: user.id, trackId: tracks.seed.id, kind: 'complete', progress: 200, duration: 200 })
  db.recordUserEvent({ userId: user.id, trackId: tracks.blocked.id, kind: 'skip', progress: 3, duration: 175 })
  db.toggleFavorite(tracks.friend.id, user.id)

  // Başka iki dinleyicinin ortak listesindeki parça yalnızca birlikte
  // dinleme sinyaliyle görünür; hedef kullanıcının kendi listesi modeli
  // kirletmemeli.
  const kindredUserA = await db.createUser({ email: 'kindred-a@example.test', password: 'kindred-password', displayName: 'Kindred A' })
  const kindredUserB = await db.createUser({ email: 'kindred-b@example.test', password: 'kindred-password', displayName: 'Kindred B' })
  for (const listener of [kindredUserA, kindredUserB]) {
    const playlist = db.createPlaylist({ userId: listener.id, name: 'Ortak liste' })
    db.addPlaylistTrack(playlist.id, tracks.seed.id, listener.id)
    db.addPlaylistTrack(playlist.id, tracks.kindred.id, listener.id)
  }

  const first = await getPersonalRecommendations(user.id, { limit: 8 })
  assert.equal(first.fallback, false)
  assert.equal(first.seed.id, tracks.seed.id)
  assert.ok(first.tracks.length > 0)
  assert.ok(first.tracks.every((track) => track.id !== tracks.seed.id), 'seed track must not recommend itself')
  assert.ok(first.tracks.every((track) => track.id !== tracks.blocked.id), 'early-skipped artist must be filtered')
  assert.ok(first.tracks.some((track) => track.artist === 'Seed Artist'), 'seed artist tracks should be present')
  assert.ok(first.tracks.some((track) => track.recommendation_reason === 'Yeni keşif'), 'trending discovery slot should be visible')
  assert.ok(first.tracks.some((track) => track.id === tracks.kindred.id && track.recommendation_reason === 'Benzer çalma listelerinde'), 'shared playlist signal should be explained')
  assert.ok(first.tracks.every((track) => typeof track.recommendation_reason === 'string' && track.recommendation_reason.length > 0))
  assert.ok(first.profile.top_artists.length > 0)
  assert.ok(first.profile.signals.completes >= 1)

  const callsAfterFirst = searchCalls
  const cached = await getPersonalRecommendations(user.id, { limit: 8 })
  assert.deepEqual(cached.tracks.map((track) => track.id), first.tracks.map((track) => track.id))
  assert.equal(searchCalls, callsAfterFirst, 'personal recommendations should be cached between requests')

  invalidatePersonalRecommendations(user.id)
  const refreshed = await getPersonalRecommendations(user.id, { limit: 8 })
  assert.ok(refreshed.tracks.length > 0)
  assert.ok(searchCalls > callsAfterFirst, 'invalidating the cache should rebuild recommendations')
})

test('radio recommendations keep the selected seed artist and respect exclusions', async () => {
  const user = db.getUserByEmail('recommendations@example.test')
  const radio = await getRadioRecommendations(user.id, tracks.seed, { count: 6, exclude: new Set([tracks.same1.id]) })
  assert.ok(radio.tracks.length > 0)
  assert.ok(radio.tracks.every((track) => track.id !== tracks.seed.id))
  assert.ok(radio.tracks.every((track) => track.id !== tracks.same1.id))
  assert.ok(radio.tracks.every((track) => track.id !== tracks.blocked.id))
  assert.ok(radio.tracks.some((track) => track.artist === 'Seed Artist'))
  assert.ok(radio.related_artists.every((name) => name !== 'Seed Artist'))
})

test('a listener with no signals gets an empty personalized shelf without provider calls', async () => {
  const user = await db.createUser({ email: 'empty-recommendations@example.test', password: 'empty-password', displayName: 'Empty' })
  const callsBefore = searchCalls
  const result = await getPersonalRecommendations(user.id, { limit: 6 })
  assert.deepEqual(result.tracks, [])
  assert.equal(result.fallback, true)
  assert.equal(searchCalls, callsBefore)
  assert.equal(result.profile.has_signal, false)
})

after(() => {
  db.default.close()
  fs.rmSync(root, { recursive: true, force: true })
})
