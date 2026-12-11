import assert from 'node:assert/strict'
import test from 'node:test'
import {
  artistTokens,
  buildTasteProfile,
  normalizeText,
  rankTasteCandidates,
  sameArtistName,
  summarizeTasteProfile,
  titleFamily,
} from '../server/src/recommendationEngine.js'

const now = Date.parse('2026-07-01T12:00:00.000Z')
const at = (daysAgo) => new Date(now - daysAgo * 86_400_000).toISOString()

function track(id, title, artist, album = '') {
  return { id, title, artist, album, source: 'spotify', duration: 200 }
}

test('artist matching ignores generic words and does not merge different artists', () => {
  assert.equal(sameArtistName('The Weeknd', 'The Weeknd'), true)
  assert.equal(sameArtistName('The Weeknd', 'The Kid LAROI'), false)
  assert.equal(sameArtistName('Daft Punk', 'Daft Punk, Pharrell Williams'), true)
  assert.equal(sameArtistName('Taylor Swift', 'Taylor Dayne'), false)
  assert.equal(sameArtistName('Artist A', 'Artist B'), false)
  assert.equal(sameArtistName('Duman', 'Duman'), true)
  assert.equal(normalizeText("İstanbul'da ışık"), 'istanbul da isik')
  assert.ok(artistTokens('The Weeknd').has('weeknd'))
  assert.equal(titleFamily('Song (Live)'), 'song')
})

test('taste profile learns favorites, completions and early skips', () => {
  const profile = buildTasteProfile({
    history: [
      { ...track('a1', 'A One', 'Artist A', 'Album A'), played_at: at(1) },
      { ...track('a2', 'A Two', 'Artist A', 'Album A'), played_at: at(2) },
      { ...track('b1', 'B One', 'Artist B', 'Album B'), played_at: at(3) },
    ],
    favorites: [{ ...track('c1', 'C One', 'Artist C', 'Album C'), favorited_at: at(5) }],
    playlistTracks: [track('d1', 'D One', 'Artist D', 'Album D')],
    events: [
      { kind: 'complete', track_id: 'a1', progress: 200, duration: 200, created_at: at(1), title: 'A One', artist: 'Artist A', album: 'Album A' },
      { kind: 'skip', track_id: 'b1', progress: 4, duration: 200, created_at: at(3), title: 'B One', artist: 'Artist B', album: 'Album B' },
      { kind: 'skip', track_id: 'e1', progress: 10, duration: 200, created_at: at(4), title: 'E One', artist: 'Artist E', album: 'Album E' },
      { kind: 'skip', track_id: 'f1', progress: 190, duration: 200, created_at: at(4), title: 'F One', artist: 'Artist F', album: 'Album F' },
      { kind: 'search', query: 'yeni müzik', created_at: at(0) },
    ],
    now,
  })

  assert.equal(profile.hasSignal, true)
  assert.equal(profile.topArtists[0].name, 'Artist A')
  assert.ok(profile.topArtists.some((artist) => artist.name === 'Artist C'))
  assert.ok(profile.favoriteTrackIds.has('c1'))
  assert.ok(profile.blockedArtists.some((artist) => artist.name === 'Artist B'))
  assert.ok(profile.blockedArtists.some((artist) => artist.name === 'Artist E'))
  assert.ok(!profile.blockedArtists.some((artist) => artist.name === 'Artist F'), 'late skips should not count as dislike')
  assert.equal(profile.signals.completes, 1)
  assert.equal(profile.signals.skips, 3)
  assert.equal(profile.signals.searches, 1)
  assert.deepEqual(profile.recentSearches, ['yeni müzik'])
  assert.equal(profile.signals.playlistAdds, 0)
  assert.deepEqual(profile.recentTrackIds.slice(0, 3), ['a1', 'a2', 'b1'])

  const summary = summarizeTasteProfile(profile)
  assert.equal(summary.has_signal, true)
  assert.ok(summary.top_artists.length > 0)
  assert.equal(summary.signals.plays, 3)
})

test('a new user has an empty but valid taste profile', () => {
  const profile = buildTasteProfile({ now })
  assert.equal(profile.hasSignal, false)
  assert.deepEqual(profile.topArtists, [])
  assert.deepEqual(profile.topTracks, [])
  assert.equal(profile.signals.plays, 0)
})

test('ranking excludes blocked artists, caps repetition and explains choices', () => {
  const profile = buildTasteProfile({
    history: [
      { ...track('a1', 'Known A', 'Artist A', 'Album A'), played_at: at(1) },
      { ...track('b1', 'Known B', 'Artist B', 'Album B'), played_at: at(1) },
    ],
    favorites: [{ ...track('c1', 'Favorite C', 'Artist C', 'Album C'), favorited_at: at(1) }],
    events: [
      { kind: 'skip', track_id: 'b2', progress: 5, duration: 200, created_at: at(1), title: 'Skip B', artist: 'Artist B', album: 'Album B' },
    ],
    now,
  })
  const candidates = [
    track('a2', 'A Two', 'Artist A', 'Album A2'),
    track('a3', 'A Three', 'Artist A', 'Album A3'),
    track('a4', 'A Four', 'Artist A', 'Album A4'),
    track('b3', 'B Three', 'Artist B', 'Album B3'),
    track('c2', 'C Two', 'Artist C', 'Album C2'),
    track('c3', 'C Three', 'Artist C', 'Album C3'),
    track('z1', 'Z One', 'Artist Z', 'Album Z'),
    track('z2', 'Z One (Remix)', 'Artist Z', 'Album Z'),
  ]
  const ranked = rankTasteCandidates(candidates, profile, { limit: 5, seed: { id: 'seed', artist: 'Artist A' } })
  assert.equal(ranked.length, 5, 'blocked artist and duplicate version must be removed')
  assert.ok(ranked.every((item) => item.id !== 'b3'))
  assert.ok(ranked.every((item) => item.id !== 'z2'))
  assert.equal(ranked.filter((item) => item.artist === 'Artist A').length, 2)
  const favorite = ranked.find((item) => item.id === 'c2')
  assert.match(favorite.recommendation_reason, /favori sanatçın/i)
  const seedArtist = ranked.find((item) => item.artist === 'Artist A')
  assert.match(seedArtist.recommendation_reason, /radyosu/i)
})

test('ranking adds a discovery track when requested', () => {
  const profile = buildTasteProfile({
    history: [{ ...track('a1', 'Known', 'Artist A', 'Album A'), played_at: at(1) }],
    now,
  })
  const ranked = rankTasteCandidates([
    track('a2', 'A Two', 'Artist A', 'Album A2'),
    track('x1', 'X One', 'Artist X', 'Album X'),
    track('y1', 'Y One', 'Artist Y', 'Album Y'),
  ], profile, { limit: 2, explorationSlots: 1 })
  assert.equal(ranked.length, 2)
  assert.ok(ranked.some((item) => ['Artist X', 'Artist Y'].includes(item.artist)), 'one unfamiliar artist should be included')
  assert.ok(ranked.some((item) => item.recommendation_reason === 'Yeni keşif'))
})

test('source labels such as YouTube do not count as a real album cap', () => {
  const profile = buildTasteProfile({
    history: [{ ...track('a1', 'Known', 'Artist A', 'Album A'), played_at: at(1) }],
    now,
  })
  const ranked = rankTasteCandidates([
    { ...track('a2', 'A Two', 'Artist A', 'YouTube') },
    { ...track('a3', 'A Three', 'Artist A', 'YouTube') },
    { ...track('a4', 'A Four', 'Artist A', 'YouTube') },
  ], profile, { limit: 2, maxPerArtist: 2, maxPerAlbum: 1 })
  assert.equal(ranked.length, 2, 'the same artist should not be limited to one track just because the source is YouTube')
})

test('collaborative sources boost candidates and explain where they came from', () => {
  const profile = buildTasteProfile({
    history: [{ ...track('a1', 'Known', 'Artist A', 'Album A'), played_at: at(1) }],
    now,
  })
  const candidates = [
    track('session1', 'Next Song', 'Artist N', 'Album N'),
    track('kindred1', 'Kindred Song', 'Artist K', 'Album K'),
    track('playlist1', 'Shared Song', 'Artist P', 'Album P'),
    track('seed1', 'Seed Artist Song', 'Artist A', 'Album A2'),
  ]
  const sources = new Map([
    ['session1', new Set(['session'])],
    ['kindred1', new Set(['kindred'])],
    ['playlist1', new Set(['playlist'])],
  ])
  const ranked = rankTasteCandidates(candidates, profile, {
    limit: 4,
    seed: { id: 'seed', artist: 'Artist A', title: 'Seed' },
    sourceByTrackId: sources,
  })
  const byId = new Map(ranked.map((item) => [item.id, item]))
  assert.equal(byId.get('session1').recommendation_reason, 'Sıradaki')
  assert.equal(byId.get('kindred1').recommendation_reason, 'Senin gibi dinleyenler')
  assert.equal(byId.get('playlist1').recommendation_reason, 'Benzer çalma listelerinde')
  assert.match(byId.get('seed1').recommendation_reason, /radyosu/i)
  assert.ok(byId.get('session1').recommendation_score > byId.get('kindred1').recommendation_score)
})

test('ranking deduplicates ids and never returns the seed itself', () => {
  const profile = buildTasteProfile({ now })
  const ranked = rankTasteCandidates([
    track('same', 'One', 'Artist A'),
    track('same', 'One duplicate', 'Artist A'),
    track('seed', 'Seed Song', 'Artist A'),
    track('seed-version', 'Seed Song (Live)', 'Artist A'),
  ], profile, { limit: 5, seed: { id: 'seed', artist: 'Artist A', title: 'Seed Song' } })
  assert.deepEqual(ranked.map((item) => item.id), ['same'])
})
