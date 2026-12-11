function validGatewayBase(value) {
  try {
    const url = new URL(String(value || '').trim())
    if (!['http:', 'https:'].includes(url.protocol)
      || url.username
      || url.password
      || url.search
      || url.hash) return null
    return url
  } catch {
    return null
  }
}

export function rustPlaybackUrl(track, environment = process.env) {
  const internal = validGatewayBase(environment.YTDLM_RUST_GATEWAY_URL)
  const publicGateway = validGatewayBase(environment.YTDLM_RUST_PUBLIC_GATEWAY_URL)
  if (!internal || !publicGateway
    || String(environment.YTDLM_API_KEY ?? '').length > 0
    || environment.YT_DISABLE === '1') return null

  const source = String(track?.source || '').toLowerCase()
  const videoId = String(track?.source_id || '').trim()
  if (source !== 'youtube' || !/^[A-Za-z0-9_-]{11}$/u.test(videoId)) return null

  publicGateway.pathname = `${publicGateway.pathname.replace(/\/+$/u, '')}/stream`
  publicGateway.searchParams.set('v', videoId)
  const authenticatedPlayback = environment.YTDLM_RUST_AUTH === '1'
  publicGateway.searchParams.set('itag', authenticatedPlayback ? '774' : '251')
  publicGateway.searchParams.set('guest', authenticatedPlayback ? '0' : '1')
  return publicGateway.toString()
}

export function selectPlaybackUrl(track, trackId, environment = process.env) {
  return rustPlaybackUrl(track, environment)
    || `/api/stream/${encodeURIComponent(trackId)}`
}

export function localPlaybackStartUrl(track, environment = process.env) {
  if (environment.YT_DISABLE === '1'
    || track?.source !== 'youtube'
    || !/^[A-Za-z0-9_-]{11}$/.test(String(track.source_id || ''))
    || rustPlaybackUrl(track, environment)) return null
  return `/api/stream/${encodeURIComponent(track.id)}?start=1`
}

export function pendingAudioExtension(track) {
  const source = String(track?.source || '').toLowerCase()
  if (source === 'soundcloud') return '.mp3'
  return source === 'youtube' ? '.webm' : '.m4a'
}

