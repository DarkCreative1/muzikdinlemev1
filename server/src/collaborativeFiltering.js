import { normalizeText } from './recommendationEngine.js'

const SESSION_GAP_MS = 30 * 60_000
const NEIGHBOR_LIMIT = 24

function groupRows(rows, keyFor) {
  const groups = new Map()
  for (const row of rows) {
    const key = keyFor(row)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(row)
  }
  return groups.values()
}

function addEdge(index, from, to, user, playlist = false) {
  if (!from || !to || from === to) return
  if (!index.has(from)) index.set(from, new Map())
  const targets = index.get(from)
  if (!targets.has(to)) targets.set(to, { listeners: new Set(), playlistListeners: new Set() })
  const evidence = targets.get(to)
  evidence.listeners.add(user)
  if (playlist) evidence.playlistListeners.add(user)
}

const trackId = (row) => row.track_id || row.id
const playTime = (row) => Date.parse(String(row.played_at ?? '').replace(' ', 'T') + (String(row.played_at ?? '').includes('T') ? '' : 'Z'))

export function buildCollaborativeModel({ history = [], playlistTracks = [], excludeUserId, minUsers = 2 } = {}) {
  const model = { tracks: new Map(), artists: new Map(), transitions: new Map(), trackDetails: new Map(), artistNames: new Map(), minUsers }
  const eligible = (row) => row.user_id && row.user_id !== excludeUserId && trackId(row)
  const plays = history.filter(eligible)
  const playlistRows = playlistTracks.filter((row) => eligible(row) && row.playlist_id)
  for (const row of [...plays, ...playlistRows]) {
    const { title, artist, album, duration, cover_url, source, source_id, spotify_id } = row
    model.trackDetails.set(trackId(row), { id: trackId(row), title, artist, album, duration, cover_url, source, source_id, spotify_id })
    if (artist) model.artistNames.set(normalizeText(artist), artist)
  }

  const relate = (first, second, playlist = false) => {
    addEdge(model.tracks, trackId(first), trackId(second), first.user_id, playlist)
    addEdge(model.tracks, trackId(second), trackId(first), first.user_id, playlist)
    const a = normalizeText(first.artist)
    const b = normalizeText(second.artist)
    addEdge(model.artists, a, b, first.user_id, playlist)
    addEdge(model.artists, b, a, first.user_id, playlist)
  }

  for (const rows of groupRows(plays, ({ user_id }) => user_id)) {
    const ordered = rows.filter((row) => Number.isFinite(playTime(row))).sort((a, b) => playTime(a) - playTime(b))
    ordered.forEach((row, index) => {
      const at = playTime(row)
      const previous = ordered[index - 1]
      if (previous && at - playTime(previous) <= SESSION_GAP_MS) {
        addEdge(model.transitions, trackId(previous), trackId(row), row.user_id)
      }
      for (const neighbor of ordered.slice(Math.max(0, index - NEIGHBOR_LIMIT), index)) {
        if (at - playTime(neighbor) <= SESSION_GAP_MS) relate(neighbor, row)
      }
    })
  }
  for (const rows of groupRows(playlistRows, ({ user_id, playlist_id }) => JSON.stringify([user_id, playlist_id]))) {
    rows.sort((a, b) => a.position - b.position).forEach((row, index) => {
      for (const neighbor of rows.slice(Math.max(0, index - NEIGHBOR_LIMIT), index)) relate(neighbor, row, true)
    })
  }
  return model
}

export function collaborativeModelSize(model) {
  return { tracks: model.tracks.size, artists: model.artists.size, transitions: model.transitions.size }
}

function matches(index, seeds, minUsers, limit) {
  const result = new Map()
  const excluded = new Set(seeds)
  for (const seed of excluded) {
    for (const [id, evidence] of index.get(seed) || []) {
      if (excluded.has(id) || evidence.listeners.size < minUsers) continue
      const previous = result.get(id)
      result.set(id, {
        id, score: (previous?.score || 0) + evidence.listeners.size,
        playlist: previous?.playlist || evidence.playlistListeners.size >= minUsers,
      })
    }
  }
  return [...result.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit)
}

export function suggestTracksFromModel(model, seedIds, { minUsers = model.minUsers, limit = 12 } = {}) {
  return matches(model.tracks, seedIds, minUsers, limit).map(({ id, playlist }) => ({
    ...model.trackDetails.get(id), recommendation_source: playlist ? 'playlist' : 'kindred',
  }))
}

export function suggestNextTracksFromModel(model, seedId, { minUsers = model.minUsers, limit = 12 } = {}) {
  return matches(model.transitions, [seedId], minUsers, limit).map(({ id }) => ({ ...model.trackDetails.get(id), recommendation_source: 'session' }))
}

export function suggestArtistsFromModel(model, seedArtists, { minUsers = model.minUsers, limit = 8 } = {}) {
  return matches(model.artists, seedArtists.map(normalizeText), minUsers, limit)
    .map(({ id, score }) => ({ name: model.artistNames.get(id), score }))
}
