import { groupSearchResults } from './catalogSelectors.js'

const VERSION_LABELS = [
  [/\b(?:cover|kapak)\b/u, 'Cover'],
  [/\bremix\b/u, 'Remix'],
  [/\b(?:live|canli)\b/u, 'Canlı'],
  [/\b(?:acoustic|akustik)\b/u, 'Akustik'],
  [/\bkaraoke\b/u, 'Karaoke'],
  [/\b(?:sped up|slowed|reverb|nightcore)\b/u, 'Hızlandırılmış'],
]
const VARIANT = /\b(?:live|canli|cover|kapak|remix|karaoke|instrumental|enstrumantal|acoustic|akustik|sped up|slowed|reverb|nightcore|8d)\b/u
const DECORATION = /\b(?:official|video|audio|lyrics?|version)\b/u

const normalize = (value) => String(value ?? '').normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/ı/g, 'i')
const words = (value) => normalize(value).match(/[\p{L}\p{N}]+/gu) || []
export const compact = (value) => words(value).join('')

export function variantLabel(title) {
  const name = words(title).join(' ')
  return VERSION_LABELS.find(([pattern]) => pattern.test(name))?.[1] || ''
}

export function suggestionKey(track, keepVersion = false) {
  const title = normalize(track?.title)
  const base = keepVersion ? title : title
    .replace(/\(([^)]*)\)|\[([^\]]*)\]/gu, (group, parens, brackets) => {
      const contents = parens ?? brackets
      return VARIANT.test(contents) || DECORATION.test(contents) ? '' : group
    })
    .replace(/\s+[-–—|]\s+(.+)$/u, (suffix, contents) => VARIANT.test(contents) || DECORATION.test(contents) ? '' : suffix)
  return `${compact(track?.artist)}|${compact(base)}`
}

export function uniqueSuggestions(rows, query = '') {
  const seen = new Set()
  const keepVersion = VARIANT.test(words(query).join(' '))
  return rows.filter((track) => {
    if (!track?.id || !track.title) return false
    const key = suggestionKey(track, keepVersion)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function matchesSuggestionQuery(candidate, query) {
  const available = words(candidate)
  return words(query).every((term) => available.some((word) => word.startsWith(term)))
}

export function buildSuggestionGroups(rows, query) {
  const { tracks, artists, albums } = groupSearchResults(uniqueSuggestions(rows, query))
  const terms = words(query)
  if (!terms.length) return { tracks: tracks.slice(0, 6), artists: [], albums: [] }

  const matchesTrack = (track) => matchesSuggestionQuery(`${track.title} ${track.artist} ${track.album || ''}`, query)
  const matchingTracks = tracks.filter(matchesTrack)
  const matchesEntity = (label, related) => matchesSuggestionQuery(label, query) || (
    terms.some((term) => matchesSuggestionQuery(label, term)) && related.some(matchesTrack)
  )
  const matchingArtists = artists.filter((artist) => matchesEntity(artist.name, artist.tracks)).slice(0, 2)
  const matchingAlbums = albums.filter((album) => album.tracks.length > 1 && matchesEntity(album.title, album.tracks)).slice(0, 2)
  return {
    artists: matchingArtists,
    albums: matchingAlbums,
    tracks: (matchingTracks.length ? matchingTracks : tracks).slice(0, 6 - matchingArtists.length - matchingAlbums.length),
  }
}
