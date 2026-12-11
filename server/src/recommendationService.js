import { getCollaborativeEvidence, getRecommendationEvidence } from './db.js'
import { spotifyService } from './spotifyService.js'
import { buildTasteProfile, normalizeText, rankTasteCandidates, sameArtistName, summarizeTasteProfile } from './recommendationEngine.js'
import { buildCollaborativeModel, suggestArtistsFromModel, suggestNextTracksFromModel, suggestTracksFromModel } from './collaborativeFiltering.js'

const CACHE_TTL_MS = 2 * 60_000
const cache = new Map()

// Recommendations must resolve to an audio recording. Generic YouTube video
// search results can look like tracks after title parsing, so only keep catalog
// tracks, SoundCloud audio, and results explicitly identified as YouTube Music.
function isMusicRecommendation(track) {
  if (!track || track.is_playable === false) return false
  return track.source === 'spotify'
    || track.source === 'soundcloud'
    || (track.source === 'youtube' && track.is_music_track === true)
}

export function invalidatePersonalRecommendations(userId) {
  cache.delete(userId)
}

async function recommend(userId, profile, { seed, limit, exclude }) {
  const model = buildCollaborativeModel({ ...getCollaborativeEvidence(userId), excludeUserId: userId })
  const seedIds = [...new Set([seed?.id, ...profile.topTracks.slice(0, 5).map((track) => track.id)].filter(Boolean))]
  const preferredArtists = [...new Set([seed?.artist, ...profile.topArtists.map(({ name }) => name)].filter(Boolean))]
    .filter((name) => !profile.blockedArtists.some((blocked) => sameArtistName(blocked.name, name)))
    .slice(0, 4)
  const relatedArtists = suggestArtistsFromModel(model, preferredArtists, { limit: 4 }).map(({ name }) => name)
  const sourceByTrackId = new Map()
  const candidates = []
  const addCollaborative = ({ recommendation_source: source, ...track }) => {
    if (!isMusicRecommendation(track)) return
    if (!sourceByTrackId.has(track.id)) sourceByTrackId.set(track.id, new Set())
    sourceByTrackId.get(track.id).add(source)
    candidates.push(track)
  }
  if (seed?.id) suggestNextTracksFromModel(model, seed.id).forEach(addCollaborative)
  suggestTracksFromModel(model, seedIds).forEach(addCollaborative)

  const artistsToSearch = [...new Map([...preferredArtists, ...relatedArtists].map((name) => [normalizeText(name), name])).values()].slice(0, 4)
  let capacityError
  const noteFailure = (error) => { if (error?.code === 'PROVIDER_BUSY') capacityError = error }
  const search = (query, size) => spotifyService.search(query, size).catch((error) => { noteFailure(error); return [] })
  const trending = spotifyService.getTrending(12).catch((error) => { noteFailure(error); return null })
  const searched = await Promise.all(artistsToSearch.map(async (artist) => {
    const tracks = await search(artist, 8)
    return tracks.filter((track) => isMusicRecommendation(track) && sameArtistName(track.artist, artist))
  }))
  candidates.push(...searched.flat())
  if (seed && candidates.length < limit && seed.title) {
    candidates.push(...(await search(`${seed.artist} ${seed.title}`, 8)).filter(isMusicRecommendation))
  }
  candidates.push(...((await trending)?.trending_tracks || []).filter(isMusicRecommendation))
  const tracks = rankTasteCandidates(candidates, profile, {
    seed, limit, exclude, sourceByTrackId, explorationSlots: limit > 1 ? 1 : 0,
  })
  if (!tracks.length && capacityError) throw capacityError
  return {
    tracks,
    related_artists: [...new Set([...relatedArtists, ...preferredArtists])].filter((artist) => !sameArtistName(artist, seed?.artist)).slice(0, 6),
  }
}

async function personalRecommendations(userId, limit) {
  const evidence = getRecommendationEvidence(userId)
  const profile = buildTasteProfile(evidence)
  const summary = summarizeTasteProfile(profile)
  if (!profile.hasSignal) return { tracks: [], profile: summary, seed: null, fallback: true }

  const anchor = evidence.history[0] || evidence.favorites[0] || evidence.playlistTracks[0]
  const seed = anchor ? { id: anchor.id, title: anchor.title, artist: anchor.artist, cover_url: anchor.cover_url } : null
  const exclude = new Set([...profile.recentTrackIds.slice(0, 20), ...profile.favoriteTrackIds])
  const { tracks } = await recommend(userId, profile, { seed, limit, exclude })
  return { tracks, profile: summary, seed, fallback: !tracks.length }
}

export function getPersonalRecommendations(userId, { limit = 12 } = {}) {
  let limits = cache.get(userId)
  const existing = limits?.get(limit)
  if (existing && Date.now() < existing.expiresAt) return existing.result
  if (!limits) {
    limits = new Map()
    cache.set(userId, limits)
    if (cache.size > 250) cache.delete(cache.keys().next().value)
  }
  const result = personalRecommendations(userId, limit).catch((error) => {
    if (limits.get(limit)?.result === result) limits.delete(limit)
    throw error
  })
  limits.set(limit, { expiresAt: Date.now() + CACHE_TTL_MS, result })
  return result
}

export function getRadioRecommendations(userId, seed, { count = 12, exclude = new Set() } = {}) {
  const profile = buildTasteProfile(getRecommendationEvidence(userId))
  return recommend(userId, profile, { seed, limit: count, exclude })
}
