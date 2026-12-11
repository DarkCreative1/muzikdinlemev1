// Katalog seçicileri — gerçek varlık projeksiyonları, sahte veri yok
const PLACEHOLDER_LABELS = new Set(['', 'undefined', 'null', 'unknown', 'unknown artist'])

const meaningfulLabel = (value) => {
  const label = String(value ?? '').trim()
  return PLACEHOLDER_LABELS.has(label.toLowerCase()) ? '' : label
}

export function catalogAlbumName(track) {
  const name = meaningfulLabel(track?.album)
  const source = String(track?.source ?? '').toLowerCase()
  return (source === 'youtube' || source === 'soundcloud') && name.toLowerCase() === source ? '' : name
}

export function dedupeTracks(rows = []) {
  const seen = new Set()
  const out = []
  for (const row of rows) {
    if (!row?.id || seen.has(row.id)) continue
    seen.add(row.id)
    out.push(row)
  }
  return out
}

export function groupSearchResults(rows = []) {
  const tracks = []
  const artistMap = new Map()
  const albumMap = new Map()
  const seen = new Set()

  for (const row of rows) {
    if (!row?.id) continue
    if (seen.has(row.id)) continue
    seen.add(row.id)
    tracks.push(row)

    const artistName = meaningfulLabel(row.artist)
    const credits = Array.isArray(row.artist_names) ? row.artist_names.map(meaningfulLabel).filter(Boolean) : []
    for (const name of new Set(credits.length ? credits : [artistName])) {
      if (!name) continue
      if (!artistMap.has(name)) artistMap.set(name, { name, tracks: [] })
      artistMap.get(name).tracks.push(row)
    }

    const albumName = catalogAlbumName(row)
    const albumKey = `${albumName}|${artistName}`
    if (albumName && !albumMap.has(albumKey)) {
      albumMap.set(albumKey, {
        title: albumName,
        artist: artistName,
        cover_url: row.cover_url,
        id: row.album_id || albumKey,
        tracks: [],
      })
    }
    if (albumName) albumMap.get(albumKey)?.tracks.push(row)
  }

  return {
    tracks,
    artists: [...artistMap.values()],
    albums: [...albumMap.values()],
  }
}
