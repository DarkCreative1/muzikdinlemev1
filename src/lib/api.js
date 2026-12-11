// Wavebox API client — token bazlı, 20s timeout, ApiError sözleşmesi
export class ApiError extends Error {
  constructor(message, status = 0, code = 'REQUEST_ERROR') {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfterMs = 0
  }
}

export const AUTH_TOKEN_KEY = 'wavebox-auth-token'
let activeAuthToken = ''
let authSessionController = new AbortController()

export const getStoredAuthToken = () => {
  try { return localStorage.getItem(AUTH_TOKEN_KEY) || '' } catch { return '' }
}

export function activateAuthToken(token) {
  if (activeAuthToken === token) return
  authSessionController.abort()
  authSessionController = new AbortController()
  activeAuthToken = token
}

export function setAuthToken(token) {
  try {
    localStorage.setItem(AUTH_TOKEN_KEY, token)
  } catch { /* Oturum bellekten kullanılmaya devam eder. */ }
}

export function clearAuthToken(expectedToken) {
  try {
    if (localStorage.getItem(AUTH_TOKEN_KEY) === expectedToken) localStorage.removeItem(AUTH_TOKEN_KEY)
  } catch { /* Depolama kullanılamıyorsa bellekteki oturum yine kapanır. */ }
}

// Kimlik istekleri uygulamanın kendi alanına gider; backend, D1 Worker'a server-side proxy yapar.
const authRequest = (url, opts) => request(url, opts)

async function request(url, opts = {}) {
  const { signal: external, timeout: timeoutMs, authToken, ...fetchOptions } = opts
  const token = authToken ?? activeAuthToken
  const session = authToken === undefined && token ? authSessionController.signal : null
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs ?? 20_000)
  const onAbort = () => controller.abort()
  external?.addEventListener('abort', onAbort, { once: true })
  session?.addEventListener('abort', onAbort, { once: true })
  try {
    if (external?.aborted || session?.aborted) onAbort()
    controller.signal.throwIfAborted()
    const headers = {
      ...(fetchOptions.body && typeof fetchOptions.body === 'object' && !(fetchOptions.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...fetchOptions.headers,
    }
    const body = headers['Content-Type'] === 'application/json' ? JSON.stringify(fetchOptions.body) : fetchOptions.body
    const response = await fetch(url, { ...fetchOptions, body, headers, signal: controller.signal })
    controller.signal.throwIfAborted()
    const type = response.headers.get('content-type') || ''
    let payload
    try {
      payload = type.includes('application/json') ? await response.json() : await response.text()
    } catch (error) {
      controller.signal.throwIfAborted()
      if (response.ok || error?.name === 'AbortError') throw error
    }
    controller.signal.throwIfAborted()
    if (!response.ok) {
      const edgeChallenge = response.headers.get('cf-mitigated')?.trim().toLowerCase() === 'challenge'
      const error = new ApiError(
        edgeChallenge ? 'İstek Cloudflare güvenlik doğrulamasına takıldı.' : payload?.detail || response.statusText || 'İstek başarısız.',
        response.status,
        edgeChallenge ? 'EDGE_CHALLENGE' : payload?.code,
      )
      error.edgeChallenge = edgeChallenge
      const retryAfter = response.headers.get('retry-after')
      if (retryAfter) {
        const seconds = Number(retryAfter)
        const retryAt = Number.isFinite(seconds)
          ? Date.now() + Math.max(0, seconds) * 1_000
          : Date.parse(retryAfter)
        if (Number.isFinite(retryAt)) error.retryAfterMs = Math.max(0, retryAt - Date.now())
      }
      throw error
    }
    return payload
  } catch (error) {
    // Kullanıcı/yaşam döngüsü iptali ile gerçek zaman aşımı ayrılır:
    // dış sinyal abort edildiyse orijinal AbortError aynen taşınır.
    if (error?.name === 'AbortError') {
      if (external?.aborted || session?.aborted) throw error
      throw new ApiError('İstek zaman aşımına uğradı.', 408, 'TIMEOUT')
    }
    throw error
  } finally {
    clearTimeout(timeout)
    external?.removeEventListener('abort', onAbort)
    session?.removeEventListener('abort', onAbort)
  }
}

const withQuery = (base, params) => {
  const entries = Object.entries(params).filter(([, value]) => value !== undefined && value !== null && value !== '')
  if (!entries.length) return base
  return `${base}?${entries.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join('&')}`
}

// ---- Keşif ----
export const search = (query, limit = 30, { quick, ...opts } = {}) =>
  request(withQuery('/api/search', { q: query, limit, quick: quick === true ? 1 : undefined }), opts)
export const getTrending = (limit = 24, opts) => request(withQuery('/api/trending', { limit }), opts)
export const getSpotifyLink = (url, opts) => request(withQuery('/api/spotify-link', { url }), opts)

// ---- Hesap ----
export const register = (email, password, displayName = '') =>
  authRequest('/api/auth/register', { method: 'POST', authToken: '', body: { email, password, display_name: displayName } })
export const login = (email, password) => authRequest('/api/auth/login', { method: 'POST', authToken: '', body: { email, password } })
export const getMe = (opts) => authRequest('/api/auth/me', opts)
export const logout = (opts) => authRequest('/api/auth/logout', { ...opts, method: 'POST' })
export const getDevices = (opts) => request('/api/devices', opts)
export const refreshDevicePresence = (device, opts) => request('/api/devices/presence', { ...opts, method: 'POST', body: device })

// ---- Parça & oynatma ----
export const getTrack = (id, opts) => request(`/api/track/${encodeURIComponent(id)}`, opts)
export const recordPlay = (id, opts) => request(`/api/play/${encodeURIComponent(id)}`, { ...opts, method: 'POST' })
export const recordActivity = (activity, opts) => request('/api/activity', { ...opts, method: 'POST', body: activity })
export const reportPlaybackError = (failure, opts) => request('/api/playback-error', { ...opts, method: 'POST', body: failure })
export const resolveStream = (track, opts) => request(`/api/resolve/${encodeURIComponent(track.id)}`, opts)
export const streamUrl = (id, quality) => withQuery(`/api/stream/${encodeURIComponent(id)}`, { quality })
export const downloadTrack = (track, opts) => request('/api/download', { ...opts, method: 'POST', body: { id: track.id } })
export const getDownloadStatus = (id, opts) => request(`/api/status/${encodeURIComponent(id)}`, opts)
export const getDownloadFileUrl = (id) => `/api/download-file/${encodeURIComponent(id)}`

// ---- Kitaplık ----
export const getLibrary = (limit = 50, offset = 0, opts) => request(withQuery('/api/library', { limit, offset }), opts)
export const getFavorites = (limit = 50, offset = 0, opts) => request(withQuery('/api/favorites', { limit, offset }), opts)
export const toggleFavorite = (track, opts = {}) => {
  const id = typeof track === 'string' ? track : track.id
  return request(`/api/favorites/${encodeURIComponent(id)}`, { ...opts, method: 'POST' })
}
export const getHistory = (limit = 50, offset = 0, opts) => request(withQuery('/api/history', { limit, offset }), opts)
export const clearHistory = (opts) => request('/api/history', { ...opts, method: 'DELETE' })

// ---- Yardımcılar ----
export const getLyrics = (title, artist, duration = 0, { album, source, sourceId, catalogDuration, ...opts } = {}) =>
  request(withQuery('/api/lyrics', { title, artist, duration, album, source, source_id: sourceId, catalog_duration: catalogDuration }), opts)
export const getRecommendations = (limit = 12, opts) => request(withQuery('/api/recommendations', { limit }), opts)

function formatRadioExclude(ids) {
  const selected = []
  let length = 0
  for (const id of new Set(ids)) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/u.test(id)) continue
    const nextLength = length + id.length + Number(selected.length > 0)
    if (nextLength > 1600) break
    selected.push(id)
    length = nextLength
  }
  return selected.join(',')
}

export const getRadio = (id, exclude = [], count = 12, opts) =>
  request(withQuery(`/api/radio/${encodeURIComponent(id)}`, { count, exclude: formatRadioExclude(exclude) }), opts)

// ---- Playlistler ----
export const getPlaylists = (opts) => request('/api/playlists', opts)
export const getPlaylist = (id, opts) => request(`/api/playlists/${encodeURIComponent(id)}`, opts)
export const createPlaylist = (data, opts) => request('/api/playlists', { ...opts, method: 'POST', body: data })
export const deletePlaylist = (id, opts) => request(`/api/playlists/${encodeURIComponent(id)}`, { ...opts, method: 'DELETE' })
export const addTrackToPlaylist = (playlistId, trackId, opts) =>
  request(`/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`, { ...opts, method: 'POST' })
export const removeTrackFromPlaylist = (playlistId, trackId, opts) =>
  request(`/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`, { ...opts, method: 'DELETE' })
