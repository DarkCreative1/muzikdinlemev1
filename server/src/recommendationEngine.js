const DAY_MS = 86_400_000
const ALBUM_PLACEHOLDERS = new Set(['youtube', 'soundcloud', 'spotify', 'spotify track', 'single'])

export const normalizeText = (value) => String(value ?? '').normalize('NFKD').toLowerCase()
  .replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export const artistTokens = (artist) => new Set(normalizeText(artist).split(' ')
  .filter((word) => word.length > 1 && !['the', 'and', 'feat', 'artist'].includes(word)))

const artistNames = (artist) => String(artist ?? '').split(/[,;&]|\s+(?:feat\.?|ft\.?)\s+/iu).map(normalizeText).filter(Boolean)
export function sameArtistName(first, second) {
  const name = normalizeText(first)
  if (name && name === normalizeText(second)) return true
  const names = artistNames(first)
  return artistNames(second).some((candidate) => names.includes(candidate))
}

export function titleFamily(title) {
  return normalizeText(title).replace(/\s+(?:official\s+)?(?:live|canli|remix|acoustic|akustik|cover|karaoke|remaster(?:ed)?|lyrics?|audio|video|sped up|slowed)(?:\s.*|$)/u, '')
}

const timestamp = (time) => {
  if (typeof time !== 'string') return NaN
  return Date.parse(time.includes('T') ? time : `${time.replace(' ', 'T')}Z`)
}

export function buildTasteProfile({ history = [], favorites = [], playlistTracks = [], events = [], now = Date.now() } = {}) {
  const artists = new Map()
  const tracks = new Map()
  const blockedArtists = new Map()
  const favoriteArtists = new Set()
  const favoriteTrackIds = new Set()
  const recentTrackIds = [...new Set(history.map((item) => item.id || item.track_id).filter(Boolean))]
  const recentSearches = []
  const signals = { plays: history.length, favorites: favorites.length, completes: 0, skips: 0, searches: 0, playlistAdds: 0 }

  const learn = (track, weight, date) => {
    const artist = normalizeText(track.artist)
    if (!artist) return
    const age = Math.max(0, (now - timestamp(date)) / DAY_MS) || 0
    const score = weight / (1 + age / 30)
    const previous = artists.get(artist)
    artists.set(artist, { name: track.artist, score: (previous?.score || 0) + score })
    const id = track.track_id || track.id
    if (id) tracks.set(id, { ...track, id, score: (tracks.get(id)?.score || 0) + score })
  }
  for (const track of history) learn(track, 2, track.played_at)
  for (const track of favorites) {
    favoriteArtists.add(normalizeText(track.artist))
    if (track.id) favoriteTrackIds.add(track.id)
    learn(track, 4, track.favorited_at)
  }
  for (const track of playlistTracks) learn(track, 3)
  for (const event of events) {
    if (event.kind === 'complete') {
      signals.completes += 1
      learn(event, 3, event.created_at)
    } else if (event.kind === 'skip') {
      signals.skips += 1
      const progress = Number(event.progress) || 0
      const duration = Number(event.duration) || 0
      const artist = normalizeText(event.artist)
      if (artist && (progress <= 20 || (duration > 0 && progress / duration <= 0.2))) {
        blockedArtists.set(artist, { name: event.artist })
      }
    } else if (event.kind === 'search') {
      signals.searches += 1
      if (event.query && !recentSearches.includes(event.query)) recentSearches.push(event.query)
    } else if (event.kind === 'playlist_add') {
      signals.playlistAdds += 1
    }
  }
  const byScore = (a, b) => b.score - a.score
  return {
    hasSignal: artists.size > 0,
    topArtists: [...artists.values()].sort(byScore), topTracks: [...tracks.values()].sort(byScore),
    blockedArtists: [...blockedArtists.values()], favoriteArtists, favoriteTrackIds, recentTrackIds, recentSearches, signals,
  }
}

export function summarizeTasteProfile(profile) {
  return { has_signal: profile.hasSignal, top_artists: profile.topArtists.slice(0, 8), signals: profile.signals }
}

const SOURCE_REASON = [
  ['session', 32, 'Sıradaki'],
  ['kindred', 24, 'Senin gibi dinleyenler'],
  ['playlist', 20, 'Benzer çalma listelerinde'],
]

export function rankTasteCandidates(candidates, profile, {
  limit = 12, seed, exclude = new Set(), maxPerArtist = 2, maxPerAlbum = 2,
  explorationSlots = 0, sourceByTrackId = new Map(),
} = {}) {
  const ranked = []
  const seenIds = new Set()
  const scores = new Map(profile.topArtists.map(({ name, score }) => [normalizeText(name), score]))
  for (const track of candidates) {
    if (!track?.id || !track.title || !track.artist || track.id === seed?.id || exclude.has(track.id) || seenIds.has(track.id)) continue
    const sameSeedArtist = sameArtistName(track.artist, seed?.artist)
    const family = titleFamily(track.title)
    if (sameSeedArtist && family === titleFamily(seed.title)) continue
    if (profile.blockedArtists.some(({ name }) => sameArtistName(name, track.artist))) continue
    seenIds.add(track.id)

    const artist = normalizeText(track.artist)
    const affinity = scores.get(artist) || 0
    const sources = sourceByTrackId.get(track.id)
    const collaborative = SOURCE_REASON.find(([source]) => sources?.has(source))
    const favorite = profile.favoriteArtists.has(artist)
    const reason = sameSeedArtist ? `${seed.artist} radyosu` : collaborative?.[2]
      || (favorite ? 'Favori sanatçın' : affinity ? 'Dinlediklerine göre' : 'Yeni keşif')
    ranked.push({ track, artist, family, reason, unknown: !sameSeedArtist && !collaborative && !affinity,
      score: affinity + (favorite ? 8 : 0) + (sameSeedArtist ? 16 : 0) + (collaborative?.[1] || 0) })
  }
  ranked.sort((a, b) => b.score - a.score)
  const selected = []
  const families = new Set()
  const perArtist = new Map()
  const perAlbum = new Map()
  const add = (candidate) => {
    const { track, reason, score, artist, family } = candidate
    const albumName = normalizeText(track.album)
    const album = albumName && !ALBUM_PLACEHOLDERS.has(albumName) ? `${artist}|${albumName}` : ''
    const trackKey = `${artist}|${family}`
    const artistCount = perArtist.get(artist) || 0
    const albumCount = perAlbum.get(album) || 0
    if (families.has(trackKey) || artistCount >= maxPerArtist || (album && albumCount >= maxPerAlbum)) return
    families.add(trackKey)
    perArtist.set(artist, artistCount + 1)
    if (album) perAlbum.set(album, albumCount + 1)
    selected.push({ ...track, recommendation_reason: reason, recommendation_score: score })
  }
  const discoveries = ranked.filter(({ unknown }) => unknown).slice(0, Math.max(0, Math.min(explorationSlots, limit)))
  const shortlist = ranked.filter((candidate) => !discoveries.includes(candidate))
  for (const candidate of shortlist) {
    if (selected.length >= limit - discoveries.length) break
    add(candidate)
  }
  for (const candidate of discoveries) add(candidate)
  for (const candidate of ranked) {
    if (selected.length >= limit) break
    add(candidate)
  }
  return selected
}
