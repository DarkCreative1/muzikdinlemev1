import fs from 'node:fs'
import { SOUNDCLOUD_CLIENT_ID, SOUNDCLOUD_COOKIE, SOUNDCLOUD_COOKIES_FILE } from './config.js'

const API_BASE = 'https://api-v2.soundcloud.com'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const CLIENT_ID_CACHE_TTL_MS = 60 * 60_000

let cachedClientId = SOUNDCLOUD_CLIENT_ID || ''
let cachedClientIdAt = cachedClientId ? Date.now() : 0
let clientIdPromise = null
let cachedOauthToken = null

function cookieText() {
  if (SOUNDCLOUD_COOKIE) return SOUNDCLOUD_COOKIE
  if (!SOUNDCLOUD_COOKIES_FILE) return ''
  try { return fs.readFileSync(SOUNDCLOUD_COOKIES_FILE, 'utf8') } catch { return '' }
}

function parseNetscapeCookies(text) {
  return String(text || '').split(/\r?\n/u).flatMap((line) => {
    if (!line || (line.startsWith('#') && !line.startsWith('#HttpOnly_'))) return []
    const record = line.startsWith('#HttpOnly_') ? line.slice('#HttpOnly_'.length) : line
    const parts = record.split('\t')
    if (parts.length < 7) return []
    const domain = parts[0].replace(/^\./u, '').toLowerCase()
    if (domain !== 'soundcloud.com' && !domain.endsWith('.soundcloud.com')) return []
    return [{ name: parts[5], value: parts[6] }]
  })
}

function cookiePairs() {
  const pairs = {}
  const text = cookieText()
  if (SOUNDCLOUD_COOKIES_FILE && !SOUNDCLOUD_COOKIE && text.includes('\t')) {
    for (const cookie of parseNetscapeCookies(text)) pairs[cookie.name] = cookie.value
  } else {
    for (const chunk of text.split(';')) {
      const idx = chunk.indexOf('=')
      if (idx > 0) pairs[chunk.slice(0, idx).trim()] = chunk.slice(idx + 1).trim()
    }
  }
  return pairs
}

export function getSoundCloudCookieHeader() {
  if (SOUNDCLOUD_COOKIE) return SOUNDCLOUD_COOKIE
  if (!SOUNDCLOUD_COOKIES_FILE) return ''
  const text = cookieText()
  if (!text.includes('\t')) return text.split(';').map((cookie) => cookie.trim()).filter((cookie) => cookie.includes('=')).join('; ')
  const list = parseNetscapeCookies(text).map(({ name, value }) => `${name}=${value}`)
  return list.join('; ')
}

export function getSoundCloudOAuthToken() {
  if (cachedOauthToken !== null) return cachedOauthToken
  cachedOauthToken = cookiePairs().oauth_token || ''
  return cachedOauthToken
}

async function fetchText(url, timeoutMs = 10_000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'text/html,application/javascript,*/*' },
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    res.body?.cancel().catch(() => {})
    return null
  }
  return res.text()
}

// client_id SoundCloud'un JS bundle'larında gömülüdür ve zamanla değişir; sayfadaki
// asset script'leri taranıp en son bulunandan çıkarılır. Cookie dosyası yoksa
// veya ENV'de verilmemişse bu yol sayesinde arama/akış yine çalışır.
// Bundle'lar PARALEL taranır: ilk eşleşme kazanır, toplam üst sınır ~15sn.
// (Önceki seri sürüm 8×10sn = 80sn'ye kadar sarkıp geri dönüş bütçesini yiyordu.)
async function discoverClientId() {
  const html = await fetchText('https://soundcloud.com/', 10_000)
  if (!html) return null
  const scripts = [...html.matchAll(/<script[^>]+src="(https:\/\/a-v2\.sndcdn\.com\/assets\/[^"]+\.js)"/g)].map((m) => m[1])
  const targets = scripts.reverse().slice(0, 8)
  if (!targets.length) return null
  return new Promise((resolve) => {
    let pending = targets.length
    let settled = false
    const done = (value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => done(null), 15_000)
    timer.unref?.()
    for (const assetUrl of targets) {
      fetchText(assetUrl, 10_000).then((js) => {
        const match = js && js.match(/client_id\s*[:=]\s*"([A-Za-z0-9]{20,50})"/)
        if (match) done(match[1])
        else if (--pending === 0) done(null)
      }).catch(() => { if (--pending === 0) done(null) })
    }
  })
}

async function getClientId() {
  // Explicit deployment configuration is authoritative; discovery TTL must not
  // make a valid environment-provided ID temporarily disappear in long-lived servers.
  if (SOUNDCLOUD_CLIENT_ID) return SOUNDCLOUD_CLIENT_ID
  if (cachedClientId && Date.now() - cachedClientIdAt < CLIENT_ID_CACHE_TTL_MS) return cachedClientId
  if (!clientIdPromise) {
    clientIdPromise = discoverClientId()
      .then((id) => { clientIdPromise = null; if (id) { cachedClientId = id; cachedClientIdAt = Date.now() } return id })
      .catch(() => { clientIdPromise = null; return null })
  }
  return clientIdPromise
}

function authHeaders() {
  const headers = { 'User-Agent': UA, Accept: 'application/json' }
  const oauth = getSoundCloudOAuthToken()
  if (oauth) headers.Authorization = `OAuth ${oauth}`
  return headers
}

async function apiGet(url, timeoutMs = 10_000) {
  const endpoint = new URL(url)
  if (endpoint.origin !== API_BASE || endpoint.username || endpoint.password) throw new Error('Geçersiz SoundCloud API adresi.')
  const res = await fetch(endpoint.toString(), { headers: authHeaders(), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) {
    res.body?.cancel().catch(() => {})
    throw new Error(`SoundCloud API ${res.status}`)
  }
  return res.json()
}

export function hasSoundCloudAuth() {
  return Boolean(getSoundCloudOAuthToken())
}

export async function searchSoundCloudTracks(query, { limit = 10, timeoutMs = 8_000 } = {}) {
  const key = String(query || '').trim()
  if (!key) return []
  const clientId = await getClientId()
  if (!clientId) return []
  const url = `${API_BASE}/search/tracks?q=${encodeURIComponent(key)}&limit=${limit}&client_id=${clientId}`
  const data = await apiGet(url, timeoutMs)
  return (data.collection || []).filter((t) => t?.title && t?.id).map((t) => ({
    id: String(t.id),
    title: t.title,
    user: t.user?.username || '',
    duration: Math.round((Number(t.duration) || 0) / 1000),
    permalink: t.permalink_url || '',
    artwork_url: t.artwork_url || '',
  }))
}

export async function getSoundCloudFullStream(trackId, { timeoutMs = 10_000 } = {}) {
  if (!/^\d{1,20}$/u.test(String(trackId))) return null
  const clientId = await getClientId()
  if (!clientId) return null
  const track = await apiGet(`${API_BASE}/tracks/${trackId}?client_id=${clientId}`, timeoutMs)
  const transcodings = Array.isArray(track.media?.transcodings) ? track.media.transcodings : []
  for (const protocol of ['progressive', 'hls']) {
    const full = transcodings.find((t) => !t.snipped && t.url && t.format?.protocol === protocol)
    if (!full) continue
    const endpoint = new URL(full.url)
    endpoint.searchParams.set('client_id', clientId)
    const meta = await apiGet(endpoint, timeoutMs)
    if (meta?.url) return { url: meta.url, protocol, duration: Math.round((Number(track.duration) || 0) / 1000) }
  }
  return null
}
