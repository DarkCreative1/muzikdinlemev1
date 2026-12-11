const key = 'wavebox.resume.v1'
const limit = 51

// Akış adresleri, kimlik bilgileri ve geçici bağlantılar sekmede saklanmaz.
function trackSummary(track) {
  if (!track || typeof track.id !== 'string' || !track.id || typeof track.title !== 'string') return null
  const summary = { id: track.id, title: track.title, duration: Number(track.duration) || 0 }
  for (const field of ['artist', 'album', 'source', 'source_id']) {
    if (typeof track[field] === 'string') summary[field] = track[field]
  }
  if (typeof track.cover_url === 'string' && /^https:\/\/[\w.-]+\/[^?#]*$/.test(track.cover_url)) {
    summary.cover_url = track.cover_url
  }
  return summary
}

function validate(data, owner) {
  if (!data || data.owner !== owner || !Array.isArray(data.tracks)) return null
  const tracks = data.tracks.slice(0, limit).map(trackSummary)
  const { position } = data
  if (!tracks.length || tracks.includes(null) || !Number.isFinite(position) || position < 3) return null
  if (tracks[0].duration > 0 && position >= tracks[0].duration - 3) return null
  return { owner, tracks, position, stopAtEnd: data.stopAtEnd === true }
}

export function clearBookmark() {
  try { sessionStorage.removeItem(key) } catch { /* depolama devre dışı */ }
}

export function readBookmark(owner) {
  try {
    return validate(JSON.parse(sessionStorage.getItem(key)), owner)
  } catch { return null }
}

export function saveBookmark(owner, queue, index, position, stopAtEnd) {
  const data = validate({ owner, tracks: queue.slice(index, index + limit), position, stopAtEnd }, owner)
  if (!data) return clearBookmark()
  try { sessionStorage.setItem(key, JSON.stringify(data)) } catch { clearBookmark() }
}
