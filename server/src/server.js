import crypto from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import fastifyStatic from '@fastify/static'
import {
  PORT, HOST, DOWNLOADS_DIR, FRONTEND_DIST, MAX_SEARCH_LIMIT, MAX_HISTORY_LIMIT, MAX_LIBRARY_LIMIT, MAX_CONCURRENT_DOWNLOADS, MAX_DOWNLOAD_BYTES,
} from './config.js'
import {
  saveOrUpdateTrack, getTrack, getAllDownloadedTracks, getDownloadedTrackCount,
  recordPlay, recordUserEvent, getHistory, clearHistory, toggleFavorite, getFavorites, getFavoriteCount, isFavorite,
  listPlaylists, getPlaylist, playlistExists, createPlaylist, deletePlaylist, addPlaylistTrack, removePlaylistTrack,
  createUser, ensureUserRecord, getUserByEmail, getUserBySession, verifyUser, createSession, deleteSession,
} from './db.js'
import { spotifyService } from './spotifyService.js'
import { audioDownloader, activeDownloads, sanitizeFilename } from './audioDownloader.js'
import { createDevicePresence, DEVICE_TTL_MS } from './devicePresence.js'
import { AUDIO_QUALITY_BITRATES, createAudioQualityCache } from './audioQuality.js'
import { lyricsService } from './lyricsService.js'
import { getPersonalRecommendations, getRadioRecommendations, invalidatePersonalRecommendations } from './recommendationService.js'
import { localPlaybackStartUrl, selectPlaybackUrl } from './playbackRouting.js'
import { isR2Enabled } from './r2Storage.js'
import { createShutdownOnce, registerShutdownHandlers } from './shutdownOnce.js'
import { createWorkBudget, runProviderWork } from './workBudget.js'

const trustedProxies = String(process.env.TRUSTED_PROXY_ADDRESSES || '').split(',').map((address) => address.trim()).filter(Boolean)
const app = Fastify({
  logger: true,
  bodyLimit: 1_000_000,
  connectionTimeout: 120_000,
  requestTimeout: 30_000,
  routerOptions: { maxParamLength: 256 },
  trustProxy: trustedProxies.length ? trustedProxies : false,
})
const playbackRoutingEnvironment = { ...process.env }
const allowedOrigins = new Set((process.env.CORS_ORIGINS || 'http://localhost:5173,http://127.0.0.1:5173,http://[::1]:5173').split(',').map((x) => x.trim()).filter(Boolean))
await app.register(cors, {
  origin(origin, cb) { cb(null, !origin || allowedOrigins.has(origin)) },
  methods: ['GET', 'HEAD', 'POST', 'DELETE'],
})
app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, body ? Object.fromEntries(new URLSearchParams(body)) : {}))
app.addContentTypeParser('text/plain', { parseAs: 'string' }, (_req, body, done) => done(null, body || ''))

if (fs.existsSync(path.join(FRONTEND_DIST, 'assets'))) {
  await app.register(fastifyStatic, { root: path.join(FRONTEND_DIST, 'assets'), prefix: '/assets/', decorateReply: false, index: false, list: false })
}
app.addHook('onSend', async (req, reply) => {
  if (req.routeOptions.url === '/assets/*' && reply.statusCode < 400) reply.header('Cache-Control', 'public, max-age=31536000, immutable')
  else if (apiRoute(req) && !reply.hasHeader('Cache-Control')) reply.header('Cache-Control', 'no-store')
})

const MIME_BY_EXT = { '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.aac': 'audio/aac', '.webm': 'audio/webm', '.opus': 'audio/opus', '.wav': 'audio/wav' }
const AUDIO_MIME_TYPES = new Set(Object.values(MIME_BY_EXT))
const ID_RE = /^[A-Za-z0-9_-]{1,128}$/u
const DOWNLOAD_RESPONSE_TIMEOUT_MS = 120_000
const PLAYBACK_ERROR_PHASES = new Set(['resolve', 'play', 'media', 'recovery'])
const PLAYBACK_ERROR_NAMES = new Set(['AbortError', 'MediaError', 'NetworkError', 'NotAllowedError', 'NotSupportedError', 'SecurityError', 'TypeError', 'UnknownError'])
const audioQualityCache = createAudioQualityCache({ maxSourceBytes: MAX_DOWNLOAD_BYTES })
const devicePresence = createDevicePresence()
const DEVICE_PLATFORMS = new Set(['web', 'desktop', 'android', 'ios', 'tv'])

function parseByteRange(header) {
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(header)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : null
  const end = match[2] ? Number(match[2]) : null
  if ((start !== null && !Number.isSafeInteger(start)) || (end !== null && !Number.isSafeInteger(end))) return null
  return { start, end, header: 'bytes=' + match[1] + '-' + match[2] }
}

function sendCachedAudio(reply, range, size, mime, read) {
  if (!range) {
    reply.header('Accept-Ranges', 'bytes').header('Content-Type', mime).header('Cache-Control', 'private, max-age=3600').header('Content-Length', String(size))
    return reply.send(read())
  }
  const start = range.start ?? Math.max(0, size - range.end)
  const end = range.start === null ? size - 1 : Math.min(range.end ?? size - 1, size - 1)
  if (end < start || start >= size || (range.start === null && range.end === 0)) {
    return reply.code(416).header('Content-Range', `bytes */${size}`).send({ detail: 'İstenen byte aralığı dosyanın dışında.', code: 'RANGE_NOT_SATISFIABLE' })
  }
  reply.code(206).header('Accept-Ranges', 'bytes').header('Content-Type', mime).header('Cache-Control', 'private, max-age=3600')
    .header('Content-Range', `bytes ${start}-${end}/${size}`).header('Content-Length', String(end - start + 1))
  return reply.send(read({ start, end }))
}

function sendAudioAttachment(reply, track, id, ext) {
  const name = ((sanitizeFilename(track?.artist) || 'Artist') + ' - ' + (sanitizeFilename(track?.title) || id) + ext).toWellFormed()
  const ascii = name.replace(/[^\x20-\x7E]|["\\]/gu, '_')
  const utf8 = encodeURIComponent(name).replace(/['()*]/gu, (char) => '%' + char.charCodeAt(0).toString(16).toUpperCase())
  return reply.header('Content-Disposition', "attachment; filename=\"" + ascii + "\"; filename*=UTF-8''" + utf8)
}

function waitForCompletedDownload(trackId, reply) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + DOWNLOAD_RESPONSE_TIMEOUT_MS
    let timer = null
    let settled = false
    const cleanup = () => {
      clearTimeout(timer)
      reply.raw.off('close', onClose)
    }
    const finish = (file, error) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve(file)
    }
    const onClose = () => finish(null)
    const poll = () => {
      if (reply.raw.destroyed) return finish(null)
      const file = audioDownloader.getCachedFile(trackId)
      if (file) return finish(file)
      if (audioDownloader.isR2Cached(trackId)) return finish(null)

      const state = activeDownloads.get(trackId)
      if (state?.status === 'error' || state?.status === 'failed') {
        const error = new Error(state.error || state.message || 'Ses dosyası indirilemedi.')
        error.statusCode = 503
        error.code = state.code || 'DOWNLOAD_UNAVAILABLE'
        return finish(null, error)
      }
      if (state?.status === 'completed') {
        const error = new Error('İndirme tamamlandı ancak dosya önbellekte bulunamadı.')
        error.statusCode = 503
        error.code = 'DOWNLOAD_FILE_MISSING'
        return finish(null, error)
      }

      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        const error = new Error('Ses dosyası zamanında hazırlanamadı.')
        error.statusCode = 504
        error.code = 'DOWNLOAD_NOT_READY'
        return finish(null, error)
      }
      timer = setTimeout(poll, Math.min(400, remaining))
    }

    reply.raw.once('close', onClose)
    poll()
  })
}

async function getR2ForReply(reply, trackId, range) {
  if (reply.raw.destroyed) return null
  const controller = new AbortController()
  const onClose = () => controller.abort()
  reply.raw.once('close', onClose)
  try {
    return await audioDownloader.getR2Response(trackId, range, controller.signal)
  } finally {
    reply.raw.off('close', onClose)
  }
}

function sendR2Response(reply, response, mime = 'application/octet-stream') {
  if (reply.raw.destroyed) {
    response?.body?.cancel().catch(() => {})
    return reply.hijack()
  }
  if (response?.status === 416) {
    response.body?.cancel().catch(() => {})
    const range = response.headers.get('content-range')
    if (range) reply.header('Content-Range', range)
    return reply.code(416).send({ detail: 'İstenen byte aralığı dosyanın dışında.', code: 'RANGE_NOT_SATISFIABLE' })
  }
  if (!response?.body) return reply.code(502).send({ detail: 'Ses önbelleği geçersiz yanıt döndürdü.', code: 'AUDIO_CACHE_UNAVAILABLE' })
  const body = Readable.fromWeb(response.body)
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  reply.code(response.status)
    .header('Accept-Ranges', response.headers.get('accept-ranges') || 'bytes')
    .header('Content-Type', AUDIO_MIME_TYPES.has(contentType) ? contentType : mime)
    .header('Cache-Control', 'private, no-store')
  for (const header of ['content-length', 'content-range', 'etag']) {
    const value = response.headers.get(header)
    if (value) reply.header(header, value)
  }
  reply.raw.once('close', () => {
    if (!reply.raw.writableFinished) body.destroy()
  })
  return reply.send(body)
}

const rateBuckets = new Map()
const requestMetrics = new Map()
const MAX_RATE_BUCKETS = 10_000
const API_RATE_WINDOW_MS = 60_000
const MAX_API_REQUESTS_PER_CLIENT = 240
const MAX_METRIC_ROUTES = 1_000
const runPasswordWork = createWorkBudget(4, 'AUTH_BUSY')
const AUTH_ROUTES = new Set(['/api/auth/login', '/api/auth/register'])
const EXPENSIVE_ROUTES = new Set([
  '/api/download', '/api/resolve/:trackId', '/api/stream/:trackId',
  '/api/download-file/:trackId', '/api/radio/:trackId', '/api/lyrics', '/api/spotify-link', '/api/recommendations',
  '/api/playback-error',
])
const UPSTREAM_ROUTES = new Set(['/api/search', '/api/trending'])

function apiRoute(req) {
  const route = req.routeOptions?.url
  if (route?.startsWith('/api/')) return route
  return req.url.startsWith('/api/') ? '/api/*' : ''
}

function countApiRequest(key, now) {
  const bucket = rateBuckets.get(key) || { start: now, count: 0 }
  if (now - bucket.start >= API_RATE_WINDOW_MS) {
    bucket.start = now
    bucket.count = 0
  }
  bucket.count += 1
  rateBuckets.set(key, bucket)
  return bucket
}

app.addHook('onRequest', async (req, reply) => {
  req.requestStartedAt = process.hrtime.bigint()
  reply.header('X-Content-Type-Options', 'nosniff')
    .header('Referrer-Policy', 'same-origin')
    .header('X-Frame-Options', 'DENY')
    .header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')
    .header('Content-Security-Policy', "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: https:; media-src 'self' blob: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self' https:")
  if (process.env.NODE_ENV === 'production' && req.protocol === 'https') reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  const route = apiRoute(req)
  if (!route) return
  if (req.headers['sec-fetch-site'] === 'cross-site' && !allowedOrigins.has(req.headers.origin)) {
    return reply.code(403).send({ detail: 'Bu istek kaynağına izin verilmiyor.', code: 'CROSS_SITE_REQUEST_BLOCKED' })
  }
  const now = Date.now()
  const key = `${req.ip}:${route}`
  const clientKey = `${req.ip}:*`
  const client = countApiRequest(clientKey, now)
  const bucket = client.count <= MAX_API_REQUESTS_PER_CLIENT ? countApiRequest(key, now) : null
  // Tahliye: Map ekleme sırasını korur — en eski %10'u sıralamasız sil.
  // (Önceki sort() her istekte O(n log n) idi ve CPU-DoS'a açıktı.)
  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    const drop = Math.ceil(rateBuckets.size * 0.1)
    let removed = 0
    for (const staleKey of rateBuckets.keys()) {
      if (removed >= drop) break
      if (staleKey === key || staleKey === clientKey) continue
      rateBuckets.delete(staleKey)
      removed += 1
    }
  }
  const limit = AUTH_ROUTES.has(route) ? 12 : EXPENSIVE_ROUTES.has(route) ? 30 : UPSTREAM_ROUTES.has(route) ? 60 : 180
  if (!bucket || bucket.count > limit) {
    const retryAfter = Math.max(1, Math.ceil(((bucket || client).start + API_RATE_WINDOW_MS - now) / 1_000))
    return reply.code(429).header('Retry-After', String(retryAfter))
      .send({ detail: 'Çok fazla istek. Lütfen biraz sonra tekrar deneyin.', code: 'RATE_LIMITED' })
  }
})
app.addHook('onResponse', async (req, reply) => {
  const route = apiRoute(req)
  if (!route) return
  if (!requestMetrics.has(route) && requestMetrics.size >= MAX_METRIC_ROUTES) return
  const item = requestMetrics.get(route) || { count: 0, errors: 0, totalMs: 0, maxMs: 0 }
  const elapsed = Number(process.hrtime.bigint() - (req.requestStartedAt || process.hrtime.bigint())) / 1e6
  item.count += 1; item.totalMs += elapsed; item.maxMs = Math.max(item.maxMs, elapsed)
  if (reply.statusCode >= 400) item.errors += 1
  requestMetrics.set(route, item)
})
const cleanupRateTimer = setInterval(() => {
  const cutoff = Date.now() - 120_000
  for (const [key, value] of rateBuckets) if (value.start < cutoff) rateBuckets.delete(key)
  devicePresence.prune()
}, 60_000)
cleanupRateTimer.unref?.()

app.setErrorHandler((error, req, reply) => {
  if (error.code === 'PROVIDER_BUSY' || error.code === 'AUTH_BUSY') {
    return reply.code(503).header('Retry-After', '2').send({ detail: error.message, code: error.code })
  }
  req.log.error({ err: error }, 'request failed')
  const status = Number(error.statusCode) >= 400 ? Number(error.statusCode) : 500
  // Yukarı akış (Spotify/Deezer) erişilemez hataları dışında 5xx detayı gizlenir.
  const upstream = typeof error.code === 'string' && error.code.endsWith('_UNAVAILABLE')
  const detail = status >= 500 && !upstream ? 'Sunucu isteği tamamlayamadı.' : error.message
  reply.code(status).send({ detail, code: error.code || 'REQUEST_ERROR' })
})
app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith('/api/') || req.url.startsWith('/downloads/')) return reply.code(404).send({ detail: 'Kaynak bulunamadı.', code: 'NOT_FOUND' })
  return sendIndex(req, reply)
})

function sendIndex(_req, reply) {
  const indexFile = path.join(FRONTEND_DIST, 'index.html')
  if (!fs.existsSync(indexFile)) return reply.code(503).send({ detail: 'Frontend build bulunamadı.', code: 'FRONTEND_NOT_BUILT' })
  return reply.type('text/html; charset=utf-8').send(fs.createReadStream(indexFile))
}
function requireText(value, name, max = 200) {
  const result = String(value ?? '').normalize('NFKC').trim()
  if (!result) { const e = new Error(`${name} gerekli`); e.statusCode = 422; throw e }
  if (result.length > max) { const e = new Error(`${name} en fazla ${max} karakter olabilir`); e.statusCode = 422; throw e }
  if (/[\u0000-\u001f\u007f]/u.test(result)) { const e = new Error(`${name} kontrol karakterleri içeremez`); e.statusCode = 422; throw e }
  return result
}
function requestToken(req) {
  const header = String(req.headers?.authorization || '')
  return /^Bearer\s+([^\s]+)$/i.exec(header)?.[1] || ''
}

function presenceSession(req) {
  return crypto.createHash('sha256').update(requestToken(req)).digest('hex')
}
async function guardCrossSiteSideEffects(req, reply) {
  const origin = req.headers.origin
  const fetchSite = req.headers['sec-fetch-site']
  const originPresent = origin !== undefined
  const configuredOrigin = originPresent && allowedOrigins.has(origin)
  if (configuredOrigin) return
  if (originPresent && origin === '') {
    return reply.code(403).send({ detail: 'Bu istek kaynağına izin verilmiyor.', code: 'CROSS_SITE_REQUEST_BLOCKED' })
  }
  if (fetchSite === 'same-origin') return
  if (fetchSite === 'none' && !originPresent) return
  if (fetchSite !== undefined) {
    return reply.code(403).send({ detail: 'Bu istek kaynağına izin verilmiyor.', code: 'CROSS_SITE_REQUEST_BLOCKED' })
  }
  if (originPresent) {
    try {
      const parsedOrigin = new URL(origin)
      const requestOrigin = new URL(`${req.protocol}://${req.host}`).origin
      if (['http:', 'https:'].includes(parsedOrigin.protocol) && !parsedOrigin.username && !parsedOrigin.password && parsedOrigin.origin === requestOrigin) return
    } catch {}
    return reply.code(403).send({ detail: 'Bu istek kaynağına izin verilmiyor.', code: 'CROSS_SITE_REQUEST_BLOCKED' })
  }
}
const D1_AUTH_PROXY_KEY = String(process.env.D1_AUTH_PROXY_KEY || '').trim()
const D1_AUTH_API_URL = (() => {
  const configured = String(process.env.D1_AUTH_API_URL || '').trim()
  if (Boolean(configured) !== Boolean(D1_AUTH_PROXY_KEY)) {
    throw new Error('D1_AUTH_API_URL and D1_AUTH_PROXY_KEY must be configured together.')
  }
  if (!configured) return ''

  let url
  try { url = new URL(configured) } catch { throw new Error('D1_AUTH_API_URL must be a valid URL.') }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('D1_AUTH_API_URL must use HTTPS outside literal loopback addresses.')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('D1_AUTH_API_URL must not include credentials, a query, or a fragment.')
  }
  return `${url.origin}${url.pathname.replace(/\/+$/u, '')}`
})()
const D1_AUTH_PROXY_ENABLED = Boolean(D1_AUTH_API_URL)

function d1AuthUnavailable(cause) {
  if (cause?.code === 'AUTH_BACKEND_UNAVAILABLE') return cause
  const timeout = cause?.name === 'AbortError' || cause?.name === 'TimeoutError'
  const error = new Error(timeout ? 'Kimlik servisi zaman aşımına uğradı.' : 'Kimlik servisine ulaşılamadı.')
  error.statusCode = 502
  error.code = 'AUTH_BACKEND_UNAVAILABLE'
  return error
}

async function proxyD1Auth(req, reply, pathname, body = {}) {
  const headers = { Accept: 'application/json', 'X-Wavebox-Proxy-Key': D1_AUTH_PROXY_KEY }
  const token = requestToken(req)
  if (token) headers.Authorization = `Bearer ${token}`
  try {
    const response = await fetch(`${D1_AUTH_API_URL}${pathname}`, {
      method: req.method,
      redirect: 'error',
      headers: { ...headers, ...(req.method === 'POST' ? { 'Content-Type': 'application/json' } : {}) },
      body: req.method === 'POST' ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    })
    if (response.status >= 500) {
      response.body?.cancel().catch(() => {})
      throw d1AuthUnavailable()
    }
    const payload = req.method === 'HEAD' || response.status === 204 ? undefined : await response.json()
    return reply.code(response.status).send(payload)
  } catch (error) {
    throw d1AuthUnavailable(error)
  }
}
async function currentUser(req, { allowGuestOnFailure = true } = {}) {
  if (Object.hasOwn(req, 'user')) return req.user
  const token = requestToken(req)
  const localUser = getUserBySession(token)
  if (localUser || !D1_AUTH_PROXY_ENABLED || !token) {
    req.user = localUser
    return req.user
  }
  try {
    const response = await fetch(`${D1_AUTH_API_URL}/api/auth/me`, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, 'X-Wavebox-Proxy-Key': D1_AUTH_PROXY_KEY },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      response.body?.cancel().catch(() => {})
      if (response.status === 401) {
        req.user = null
        return null
      }
      if (response.status === 403) {
        const error = new Error(response.headers.get('cf-mitigated')?.toLowerCase() === 'challenge'
          ? 'Kimlik servisi Cloudflare güvenlik doğrulamasına takıldı.'
          : 'Kimlik servisi erişim isteğini reddetti.')
        error.statusCode = 502
        error.code = 'AUTH_BACKEND_UNAVAILABLE'
        throw error
      }
      throw d1AuthUnavailable()
    }
    const { user } = await response.json()
    if (typeof user?.id !== 'string' || !user.id.trim()) throw d1AuthUnavailable()
    req.user = ensureUserRecord(user) ? user : null
    return req.user
  } catch (error) {
    if (!allowGuestOnFailure) throw d1AuthUnavailable(error)
    return null
  }
}
async function requireUser(req) {
  const user = await currentUser(req, { allowGuestOnFailure: false })
  if (!user) throw authError()
  return user
}
function requireEmail(value) {
  const email = requireText(value, 'email', 254).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u.test(email)) { const e = new Error('Geçerli bir e-posta adresi girin'); e.statusCode = 422; e.code = 'INVALID_EMAIL'; throw e }
  return email
}
function requirePassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
    const error = new Error('Şifre 8-128 karakter arasında olmalı')
    error.statusCode = 422
    error.code = 'INVALID_PASSWORD'
    throw error
  }
  return value
}
function optionalDisplayName(value, email) {
  const name = optionalText(value, 60)
  if (name.length >= 2) return name
  return email.split('@')[0].slice(0, 40)
}
function authError(detail = 'Oturum açmanız gerekiyor.') {
  const error = new Error(detail); error.statusCode = 401; error.code = 'AUTH_REQUIRED'; return error
}
function optionalText(value, max = 1000) {
  const result = String(value ?? '').normalize('NFKC').trim()
  if (result.length > max) { const e = new Error(`Alan en fazla ${max} karakter olabilir`); e.statusCode = 422; throw e }
  if (/[\u0000-\u001f\u007f]/u.test(result)) { const e = new Error('Alan kontrol karakterleri içeremez'); e.statusCode = 422; throw e }
  return result
}
function optionalHttpsUrl(value, name, max = 2000) {
  const result = optionalText(value, max)
  if (!result) return ''
  let parsed
  try { parsed = new URL(result) } catch { const e = new Error(`${name} geçerli bir HTTPS bağlantısı olmalı`); e.statusCode = 422; throw e }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) { const e = new Error(`${name} geçerli bir HTTPS bağlantısı olmalı`); e.statusCode = 422; throw e }
  return parsed.toString()
}
function parseLimit(value, fallback, max) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  if (!Number.isInteger(n) || n < 1 || n > max) { const e = new Error(`limit 1-${max} arasında tam sayı olmalı`); e.statusCode = 422; throw e }
  return n
}
function parseDuration(value) {
  if (value === undefined || value === null || value === '') return 0
  const n = Number(value)
  if (!Number.isFinite(n) || n < 0 || n > 86_400) { const e = new Error('duration geçerli bir saniye değeri olmalı'); e.statusCode = 422; throw e }
  return Math.round(n)
}
function requireId(value, name = 'trackId') {
  const id = String(value || '')
  if (!ID_RE.test(id)) { const e = new Error(`${name} biçimi geçersiz`); e.statusCode = 400; throw e }
  return id
}
function publicTrack(track) {
  if (!track) return track
  const { file_path: _filePath, r2_key: _r2Key, ...safe } = track
  safe.is_downloaded = Boolean(safe.is_downloaded)
  safe.is_favorite = Boolean(safe.is_favorite)
  return safe
}
function publicDownloadState(state) {
  if (!state || typeof state !== 'object') return { status: 'idle', progress: 0, is_downloaded: false }
  const { file_path: _filePath, ...safe } = state
  if (safe.error) safe.error = String(safe.error).replace(/https?:\/\/\S+/giu, '[upstream]').replace(/[A-Za-z]:\\[^\s]+/gu, '[path]').slice(0, 240)
  return safe
}
function enrich(track, userId = '') {
  const cached = audioDownloader.getCachedFile(track.id)
  const remoteCached = Boolean(isR2Enabled() && track.r2_key)
  const playbackStartUrl = localPlaybackStartUrl(track, playbackRoutingEnvironment)
  const favorite = Object.hasOwn(track, 'is_favorite') ? track.is_favorite : (userId ? isFavorite(track.id, userId) : false)
  return publicTrack({
    ...track,
    is_downloaded: Boolean(cached || remoteCached),
    is_favorite: Boolean(favorite),
    ...(cached || remoteCached ? { file_url: `/api/stream/${encodeURIComponent(track.id)}` } : {}),
    ...(playbackStartUrl ? { playback_start_url: playbackStartUrl } : {}),
  })
}
function parseOffset(value) {
  if (value === undefined || value === null || value === '') return 0
  const n = Number(value)
  if (!Number.isInteger(n) || n < 0 || n > 1_000_000) { const e = new Error('offset 0-1000000 arasında tam sayı olmalı'); e.statusCode = 422; throw e }
  return n
}
function requireCatalogTrack(id) {
  const track = getTrack(id)
  if (track) return track
  const error = new Error('Parça bulunamadı.')
  error.statusCode = 404
  error.code = 'TRACK_NOT_FOUND'
  throw error
}

function maybePrewarm(track) {
  try {
    if (!track?.id || !track?.title || !track?.artist) return
    if (audioDownloader.getCachedFile(track.id) || audioDownloader.isR2Cached(track.id) || audioDownloader.isDownloadActive(track.id)) return
    if (audioDownloader.activeDownloadCount >= MAX_CONCURRENT_DOWNLOADS || audioDownloader.queuedDownloadCount >= MAX_CONCURRENT_DOWNLOADS * 2) return
    audioDownloader.startBackgroundDownload(track)
  } catch {}
}
function prewarmAfterResponse(reply, tracks) {
  reply.raw.once('finish', () => setImmediate(() => tracks.slice(0, 2).forEach(maybePrewarm)))
}
function rememberCatalogTracks(tracks = []) {
  for (const track of tracks) {
    try {
      if (track?.id && track?.title && track?.artist) saveOrUpdateTrack(track)
    } catch {
      // Bir arama sonucu veritabanına yazılamasa bile diğer sonuçlar kullanılabilir.
    }
  }
}

app.get('/api/health', { schema: { response: { 200: { type: 'object', additionalProperties: false, properties: { status: { type: 'string' }, timestamp: { type: 'string' } } } } } }, async () => ({ status: 'ok', timestamp: new Date().toISOString() }))
app.post('/api/auth/register', async (req, reply) => {
  const email = requireEmail(req.body?.email)
  const password = requirePassword(req.body?.password)
  const displayName = optionalDisplayName(req.body?.display_name || req.body?.displayName, email)
  if (D1_AUTH_PROXY_ENABLED) return proxyD1Auth(req, reply, '/api/auth/register', { email, password, display_name: displayName })
  if (getUserByEmail(email)) return reply.code(409).send({ detail: 'Bu e-posta zaten kayıtlı.', code: 'EMAIL_IN_USE' })
  try {
    const user = await runPasswordWork(() => createUser({ email, password, displayName }))
    const session = createSession(user.id)
    return reply.code(201).send({ user, token: session.token, expires_at: session.expires_at })
  } catch (error) {
    if (String(error?.code || '').includes('SQLITE_CONSTRAINT')) return reply.code(409).send({ detail: 'Bu e-posta zaten kayıtlı.', code: 'EMAIL_IN_USE' })
    throw error
  }
})
app.post('/api/auth/login', async (req, reply) => {
  const email = requireEmail(req.body?.email)
  const password = requirePassword(req.body?.password)
  if (D1_AUTH_PROXY_ENABLED) return proxyD1Auth(req, reply, '/api/auth/login', { email, password })
  const user = await runPasswordWork(() => verifyUser(email, password))
  if (!user) return reply.code(401).send({ detail: 'E-posta veya şifre hatalı.', code: 'INVALID_CREDENTIALS' })
  const session = createSession(user.id)
  return { user, token: session.token, expires_at: session.expires_at }
})
app.get('/api/auth/me', async (req, reply) => {
  const localUser = getUserBySession(requestToken(req))
  if (localUser) return { user: localUser }
  if (D1_AUTH_PROXY_ENABLED) return proxyD1Auth(req, reply, '/api/auth/me')
  return reply.code(401).send({ detail: 'Oturum açmanız gerekiyor.', code: 'AUTH_REQUIRED' })
})
app.post('/api/auth/logout', async (req, reply) => {
  if (!deleteSession(requestToken(req)) && D1_AUTH_PROXY_ENABLED) {
    await proxyD1Auth(req, reply, '/api/auth/logout')
    if (reply.statusCode < 300) devicePresence.removeSession(presenceSession(req))
    return reply
  }
  devicePresence.removeSession(presenceSession(req))
  return { logged_out: true }
})

app.get('/api/devices', async (req) => {
  const user = await requireUser(req)
  return { devices: devicePresence.list(user.id) }
})

app.post('/api/devices/presence', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const user = await requireUser(req)
  const { id, name, platform } = req.body ?? {}
  const label = typeof name === 'string' && name.length <= 80
    ? name.normalize('NFKC').replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu, '').trim() : ''
  if (typeof id !== 'string' || !ID_RE.test(id) || !DEVICE_PLATFORMS.has(platform) || !label || label.length > 80) {
    return reply.code(422).send({ detail: 'Cihaz bilgileri geçersiz.', code: 'INVALID_DEVICE' })
  }
  if (!devicePresence.refresh(user.id, presenceSession(req), { id, name: label, platform })) {
    return reply.code(429).header('Retry-After', String(DEVICE_TTL_MS / 1000))
      .send({ detail: 'Çevrimiçi cihaz sınırına ulaşıldı.', code: 'DEVICE_LIMIT_REACHED' })
  }
  return { ttl_seconds: DEVICE_TTL_MS / 1000, heartbeat_seconds: 20 }
})

app.delete('/api/devices/presence/:deviceId', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const user = await requireUser(req)
  devicePresence.remove(user.id, presenceSession(req), requireId(req.params.deviceId, 'deviceId'))
  return reply.code(204).send()
})
app.get('/api/metrics', async (req) => {
  await requireUser(req)
  const routes = Object.fromEntries([...requestMetrics.entries()].map(([route, item]) => [route, {
    ...item, avgMs: item.count ? Number((item.totalMs / item.count).toFixed(2)) : 0,
  }]))
  return { routes, search: spotifyService.getStats(), downloads: { active: audioDownloader.activeDownloadCount, queued: audioDownloader.queuedDownloadCount, activeStates: activeDownloads.size } }
})
app.get('/api/search', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const q = requireText(req.query?.q, 'q', 300)
  const limit = parseLimit(req.query?.limit, 20, MAX_SEARCH_LIMIT)
  const { tracks: rawTracks, partial } = req.query?.quick === '1'
    ? await spotifyService.searchPreview(q, limit)
    : { tracks: await spotifyService.search(q, limit) }
  rememberCatalogTracks(rawTracks)
  const user = await currentUser(req)
  const tracks = rawTracks.map((track) => enrich(track, user?.id))
  if (!partial) prewarmAfterResponse(reply, tracks)
  return { query: q, count: tracks.length, results: tracks, ...(partial ? { partial } : {}) }
})
app.get('/api/trending', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const limit = parseLimit(req.query?.limit, 20, MAX_SEARCH_LIMIT)
  const data = await spotifyService.getTrending()
  const trending = (data.trending_tracks || []).slice(0, limit)
  rememberCatalogTracks(trending)
  prewarmAfterResponse(reply, trending)
  const user = await currentUser(req)
  return { ...data, trending_tracks: trending.map((track) => enrich(track, user?.id)) }
})
app.get('/api/spotify-link', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const url = requireText(req.query?.url, 'url', 2000)
  let parsed
  try { parsed = new URL(url) } catch { return reply.code(400).send({ detail: 'Geçersiz Spotify bağlantısı.', code: 'INVALID_SPOTIFY_URL' }) }
  if (parsed.protocol !== 'https:' || parsed.port || !['open.spotify.com', 'www.open.spotify.com'].includes(parsed.hostname)) return reply.code(400).send({ detail: 'Geçersiz Spotify bağlantısı.', code: 'INVALID_SPOTIFY_URL' })
  const result = await runProviderWork(() => spotifyService.parseSpotifyUrl(parsed.toString()))
  if (!result || result.type === 'unknown' || result.error) return reply.code(400).send({ detail: result?.error || 'Bağlantı çözülemedi.', code: 'INVALID_SPOTIFY_URL' })
  rememberCatalogTracks(result.track ? [result.track] : result.tracks)
  return result
})
app.get('/api/track/:trackId', async (req, reply) => {
  const id = requireId(req.params.trackId)
  const track = getTrack(id)
  if (!track) return reply.code(404).send({ detail: 'Parça bulunamadı.', code: 'TRACK_NOT_FOUND' })
  return enrich(track, (await currentUser(req))?.id)
})
app.post('/api/download', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const track = requireCatalogTrack(requireId(req.body?.id))
  const cached = audioDownloader.getCachedFile(track.id)
  if (cached) return { status: 'ready', message: 'Parça zaten indirilmiş ve hazır.', track_id: track.id, file_url: `/api/stream/${encodeURIComponent(track.id)}` }
  if (audioDownloader.isR2Cached(track.id) || await audioDownloader.findR2Key(track.id)) return { status: 'ready', message: 'Parça R2 önbelleğinde hazır.', track_id: track.id, file_url: `/api/stream/${encodeURIComponent(track.id)}` }
  const { started, state } = audioDownloader.startBackgroundDownload(track)
  if (!started && state?.status === 'error') return reply.code(state.code === 'DOWNLOAD_QUEUE_FULL' ? 429 : 503).send({ status: state.status, message: state.error, track_id: track.id, code: state.code || 'DOWNLOAD_UNAVAILABLE' })
  return reply.code(started ? 202 : 200).send({ status: state.status, message: started ? 'İndirme arka planda başlatıldı.' : 'İndirme zaten sürüyor.', track_id: track.id })
})
app.get('/api/status/:trackId', { onRequest: guardCrossSiteSideEffects }, async (req) => {
  const id = requireId(req.params.trackId)
  requireCatalogTrack(id)
  const cached = audioDownloader.getCachedFile(id)
  if (cached) return { status: 'completed', progress: 100, is_downloaded: true, file_url: `/api/stream/${encodeURIComponent(id)}` }
  if (audioDownloader.isR2Cached(id) || await audioDownloader.findR2Key(id)) return { status: 'completed', progress: 100, is_downloaded: true, file_url: `/api/stream/${encodeURIComponent(id)}` }
  return publicDownloadState(activeDownloads.get(id) || { status: 'idle', progress: 0, is_downloaded: false })
})
app.post('/api/play/:trackId', async (req, reply) => {
  const id = requireId(req.params.trackId)
  if (!getTrack(id)) return reply.code(404).send({ detail: 'Parça bulunamadı.', code: 'TRACK_NOT_FOUND' })
  const user = await currentUser(req)
  if (!user) return { track_id: id, recorded: false }
  recordPlay(id, user.id)
  invalidatePersonalRecommendations(user.id)
  return { track_id: id, recorded: true }
})
app.post('/api/activity', async (req, reply) => {
  const user = await requireUser(req)
  const { kind, trackId, progress, duration } = req.body || {}
  if (!['complete', 'skip'].includes(kind)) {
    return reply.code(400).send({ detail: 'Geçersiz oynatma etkinliği.', code: 'INVALID_ACTIVITY' })
  }
  const id = requireId(trackId)
  requireCatalogTrack(id)
  const length = parseDuration(duration)
  const position = parseDuration(progress)
  recordUserEvent({ userId: user.id, trackId: id, kind, progress: length ? Math.min(position, length) : position, duration: length })
  invalidatePersonalRecommendations(user.id)
  return { recorded: true }
})
app.post('/api/playback-error', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  await requireUser(req)
  const id = requireId(req.body?.trackId)
  const track = requireCatalogTrack(id)
  const phase = String(req.body?.phase || '')
  if (!PLAYBACK_ERROR_PHASES.has(phase)) {
    return reply.code(400).send({ detail: 'Geçersiz oynatma hata aşaması.', code: 'INVALID_PLAYBACK_ERROR' })
  }
  const requestedName = String(req.body?.errorName || '')
  const errorName = PLAYBACK_ERROR_NAMES.has(requestedName) ? requestedName : 'UnknownError'
  const requestedMediaCode = Number(req.body?.mediaCode)
  const mediaCode = Number.isInteger(requestedMediaCode) && requestedMediaCode >= 1 && requestedMediaCode <= 4
    ? requestedMediaCode
    : null
  const requestedCode = String(req.body?.errorCode || '')
  const errorCode = /^[A-Z][A-Z0-9_]{0,39}$/u.test(requestedCode) ? requestedCode : ''
  req.log.warn({ trackId: id, source: track.source, phase, errorName, mediaCode, errorCode }, 'client playback failed')
  return { logged: true }
})
app.get('/api/recommendations', { onRequest: guardCrossSiteSideEffects }, async (req) => {
  const user = await requireUser(req)
  const limit = parseLimit(req.query?.limit, 12, 24)
  const result = await getPersonalRecommendations(user.id, { limit })
  rememberCatalogTracks(result.tracks)
  return { ...result, tracks: result.tracks.map((track) => enrich(track, user.id)) }
})
app.get('/api/resolve/:trackId', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const id = requireId(req.params.trackId)
  const track = requireCatalogTrack(id)
  const cached = audioDownloader.getCachedFile(id)
  if (cached) return { mode: 'file', url: `/api/stream/${id}`, is_downloaded: true }
  if (audioDownloader.isR2Cached(id) || await audioDownloader.findR2Key(id)) return { mode: 'file', url: `/api/stream/${id}`, is_downloaded: true }
  const playbackUrl = selectPlaybackUrl(track, id, playbackRoutingEnvironment)
  const directRustPlayback = /^https?:\/\//iu.test(playbackUrl)
  const downloadOptions = { priority: true }
  if (directRustPlayback) downloadOptions.deferUntilResponse = reply.raw
  const { state } = audioDownloader.startBackgroundDownload(track, downloadOptions)
  if (state?.status === 'error') return reply.code(state.code === 'DOWNLOAD_QUEUE_FULL' ? 429 : 503).send({ detail: state.error, code: state.code || 'DOWNLOAD_UNAVAILABLE' })
  return { mode: 'file', url: playbackUrl, is_downloaded: false, partial: true }
})

async function sendQualityStream(req, reply, track, quality, file, range) {
  const id = track.id
  try {
    let variant = audioQualityCache.find(id, quality)
    if (!variant) {
      if (!file && !audioDownloader.isR2Cached(id) && !await audioDownloader.findR2Key(id)) {
        if (reply.raw.destroyed) return reply.hijack()
        const { state } = audioDownloader.startBackgroundDownload(track, { priority: true })
        if (state?.status === 'error') {
          return reply.code(state.code === 'DOWNLOAD_QUEUE_FULL' ? 429 : 503)
            .send({ detail: state.error, code: state.code || 'DOWNLOAD_UNAVAILABLE' })
        }
        await waitForCompletedDownload(id, reply)
      }
      if (reply.raw.destroyed) return reply.hijack()
      variant = await audioQualityCache.get(id, quality, async (signal) => {
        const source = audioDownloader.getCachedFile(id)
        if (source) {
          const reader = audioDownloader.createCachedReadStream(id, source)
          await new Promise((resolve, reject) => {
            reader.once('open', resolve)
            reader.once('error', reject)
          })
          return { path: source, release: () => reader.destroy() }
        }
        const remote = await audioDownloader.getR2Response(id, '', signal)
        if (remote?.ok && remote.body) return { body: remote.body }
        await remote?.body?.cancel().catch(() => {})
        throw new Error('Original audio unavailable for conversion')
      })
    }
    if (reply.raw.destroyed) return reply.hijack()
    return sendCachedAudio(reply, range, variant.length, 'audio/mpeg', (bounds) => (
      bounds ? variant.subarray(bounds.start, bounds.end + 1) : variant
    ))
  } catch (error) {
    if (reply.raw.destroyed) return reply.hijack()
    req.log.warn({ trackId: id, quality, reason: error.code || error.message }, 'audio quality variant unavailable')
    return reply.code(error.statusCode || 503).send({ detail: 'Seçilen ses kalitesi hazırlanamadı.', code: 'QUALITY_UNAVAILABLE' })
  }
}

app.get('/api/stream/:trackId', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const id = requireId(req.params.trackId)
  const track = requireCatalogTrack(id)
  let file = audioDownloader.getCachedFile(id)
  const quality = req.query?.quality
  if (quality !== undefined && !AUDIO_QUALITY_BITRATES.has(quality)) {
    return reply.code(400).send({ detail: 'Geçersiz ses kalitesi.', code: 'INVALID_QUALITY' })
  }
  const rangeHeader = req.headers.range
  const range = parseByteRange(rangeHeader)
  if (rangeHeader !== undefined && !range) {
    const size = quality ? audioQualityCache.find(id, quality)?.length : file && fs.statSync(file).size
    if (size) reply.header('Content-Range', `bytes */${size}`)
    return reply.code(416).send({ detail: 'Geçersiz byte aralığı.', code: 'INVALID_RANGE' })
  }
  if (quality) return sendQualityStream(req, reply, track, quality, file, range)
  if (isR2Enabled() && (track.r2_key || (!file && track.is_downloaded))) {
    const remote = await getR2ForReply(reply, id, range?.header)
    if (remote) {
      const key = getTrack(id)?.r2_key || track.r2_key || ''
      return sendR2Response(reply, remote, MIME_BY_EXT[path.extname(key).toLowerCase()] || 'audio/mpeg')
    }
    if (reply.raw.destroyed) return reply.hijack()
    file = audioDownloader.getCachedFile(id)
  }
  if (file) {
    const stat = fs.statSync(file); const size = stat.size; const mime = MIME_BY_EXT[path.extname(file).toLowerCase()]
    if (!mime) return reply.code(415).send({ detail: 'Ses biçimi desteklenmiyor.', code: 'UNSUPPORTED_AUDIO' })
    return sendCachedAudio(reply, range, size, mime, (bounds) => audioDownloader.createCachedReadStream(id, file, bounds))
  }
  if (req.method === 'GET' && req.query?.start === '1' && localPlaybackStartUrl(track, playbackRoutingEnvironment)) {
    const { state } = audioDownloader.startBackgroundDownload(track, { priority: true })
    if (state?.status === 'error') {
      return reply.code(state.code === 'DOWNLOAD_QUEUE_FULL' ? 429 : 503)
        .send({ detail: state.error, code: state.code || 'DOWNLOAD_UNAVAILABLE' })
    }
  }
  if (audioDownloader.isDownloadActive(id)) {
    const ext = await audioDownloader.waitForPlayableExtension(id, reply.raw)
    if (reply.raw.destroyed) return reply.hijack()
    if (!ext || !MIME_BY_EXT[ext]) {
      const state = activeDownloads.get(id)
      const failed = ['error', 'failed'].includes(state?.status)
      const code = state?.code || (failed ? 'DOWNLOAD_UNAVAILABLE' : 'STREAM_FORMAT_UNAVAILABLE')
      req.log.warn({ trackId: id, source: track.source, status: state?.status, code }, 'audio stream format was not ready')
      return reply.code(failed || state?.status === 'completed' ? 503 : 504).send({
        detail: state?.error || 'Ses akışı biçimi zamanında belirlenemedi. Tekrar deneyin.',
        code,
      })
    }
    file = audioDownloader.getCachedFile(id)
    if (file) {
      const stat = fs.statSync(file)
      const mime = MIME_BY_EXT[path.extname(file).toLowerCase()]
      if (!mime) return reply.code(415).send({ detail: 'Ses biçimi desteklenmiyor.', code: 'UNSUPPORTED_AUDIO' })
      return sendCachedAudio(reply, range, stat.size, mime, (bounds) => audioDownloader.createCachedReadStream(id, file, bounds))
    }
    const latestR2Key = isR2Enabled() ? getTrack(id)?.r2_key : ''
    if (latestR2Key) {
      const remote = await getR2ForReply(reply, id, range?.header)
      if (remote) return sendR2Response(reply, remote, MIME_BY_EXT[path.extname(latestR2Key).toLowerCase()] || 'application/octet-stream')
      if (reply.raw.destroyed) return reply.hijack()
    }
    const partial = audioDownloader.getPartialFile(id)
    const state = activeDownloads.get(id)
    if (!partial || state?.status !== 'downloading') {
      const failed = ['error', 'failed'].includes(state?.status)
      const code = state?.code || (failed ? 'DOWNLOAD_UNAVAILABLE' : 'STREAM_NOT_READY')
      req.log.warn({ trackId: id, source: track.source, status: state?.status, code }, 'audio stream ended before a playable file was available')
      return reply.code(failed || state?.status === 'completed' ? 503 : 504).send({
        detail: state?.error || 'Ses akışı hazır olmadan indirme sona erdi. Tekrar deneyin.',
        code,
      })
    }
    const mime = MIME_BY_EXT[ext] || 'audio/mpeg'
    // Growing files have no stable length yet; ignore Range until a cached file is complete.
    reply.header('Content-Type', mime).header('Cache-Control', 'private, no-store')
    const follow = audioDownloader.createFollowStream(id)
    // İstemci koparsa yoklama zamanlayıcısını hemen durdur (fd/IOPS sızıntısı önlenir).
    // closeFollow temiz FIN yapar; destroy() 500'e yol açtığı için kullanılmaz.
    reply.raw.once('close', () => { try { follow.closeFollow?.() } catch {} })
    return reply.send(follow)
  }
  return reply.code(404).send({ detail: 'Önbellekte ses dosyası bulunamadı.', code: 'AUDIO_NOT_CACHED' })
})
app.get('/api/download-file/:trackId', { onRequest: guardCrossSiteSideEffects }, async (req, reply) => {
  const id = requireId(req.params.trackId)
  const track = requireCatalogTrack(id)
  let file = audioDownloader.getCachedFile(id)
  if (audioDownloader.isR2Cached(id) || !file) {
    const remote = await getR2ForReply(reply, id)
    if (remote) {
      const ext = path.extname(track?.r2_key || track?.file_name || '').toLowerCase()
      sendAudioAttachment(reply, track, id, ext)
      return sendR2Response(reply, remote, MIME_BY_EXT[ext] || 'application/octet-stream')
    }
    if (reply.raw.destroyed) return reply.hijack()
    file = audioDownloader.getCachedFile(id)
  }
  if (!file) {
    const { state } = audioDownloader.startBackgroundDownload(track, { priority: true })
    if (state?.status === 'error') {
      const status = state.code === 'DOWNLOAD_QUEUE_FULL' ? 429 : 503
      return reply.code(status).send({ detail: state.error || 'İndirme başlatılamadı.', code: state.code || 'DOWNLOAD_UNAVAILABLE' })
    }
    try {
      file = await waitForCompletedDownload(id, reply)
    } catch (error) {
      return reply.code(error.statusCode || 503).send({ detail: error.message, code: error.code || 'DOWNLOAD_UNAVAILABLE' })
    }
    if (reply.raw.destroyed) return reply.hijack()
    if (!file && audioDownloader.isR2Cached(id)) {
      const remote = await getR2ForReply(reply, id)
      if (remote) {
        const currentTrack = getTrack(id) || track
        const remoteExt = path.extname(currentTrack.r2_key || currentTrack.file_name || '').toLowerCase()
        sendAudioAttachment(reply, currentTrack, id, remoteExt)
        return sendR2Response(reply, remote, MIME_BY_EXT[remoteExt] || 'application/octet-stream')
      }
      if (reply.raw.destroyed) return reply.hijack()
    }
    file = file || audioDownloader.getCachedFile(id)
  }
  if (!file) return reply.code(503).send({ detail: 'İndirme tamamlandı ancak ses dosyası alınamadı.', code: 'DOWNLOAD_FILE_MISSING' })
  const completedTrack = getTrack(id) || track; const ext = path.extname(file)
  sendAudioAttachment(reply, completedTrack, id, ext)
  reply.header('Cache-Control', 'private, no-store').header('Content-Type', MIME_BY_EXT[ext.toLowerCase()] || 'application/octet-stream')
    .header('Content-Length', String(fs.statSync(file).size))
  return reply.send(audioDownloader.createCachedReadStream(id, file))
})
app.get('/api/library', async (req) => {
  const user = await requireUser(req)
  const limit = parseLimit(req.query?.limit, MAX_LIBRARY_LIMIT, MAX_LIBRARY_LIMIT)
  const offset = parseOffset(req.query?.offset)
  const tracks = getAllDownloadedTracks({ limit, offset, userId: user.id }).map((track) => enrich(track, user.id)).filter((t) => t.is_downloaded)
  return { count: tracks.length, total: getDownloadedTrackCount(), limit, offset, tracks }
})
app.get('/api/favorites', async (req) => {
  const user = await requireUser(req)
  const limit = parseLimit(req.query?.limit, MAX_LIBRARY_LIMIT, MAX_LIBRARY_LIMIT)
  const offset = parseOffset(req.query?.offset)
  const favorites = getFavorites({ userId: user.id, limit, offset }).map((track) => enrich(track, user.id))
  return { count: favorites.length, total: getFavoriteCount(user.id), limit, offset, favorites }
})
app.post('/api/favorites/:trackId', async (req) => {
  const user = await requireUser(req)
  const id = requireId(req.params.trackId)
  requireCatalogTrack(id)
  const favorite = toggleFavorite(id, user.id)
  invalidatePersonalRecommendations(user.id)
  return { track_id: id, is_favorite: favorite }
})
app.get('/api/history', async (req) => {
  const user = await requireUser(req)
  const limit = parseLimit(req.query?.limit, 30, MAX_HISTORY_LIMIT)
  const offset = parseOffset(req.query?.offset)
  const history = getHistory(user.id, limit, offset).map((track) => enrich(track, user.id))
  return { count: history.length, limit, offset, history }
})
app.delete('/api/history', async (req) => {
  const user = await requireUser(req)
  clearHistory(user.id)
  invalidatePersonalRecommendations(user.id)
  return { cleared: true }
})
app.get('/api/lyrics', { onRequest: guardCrossSiteSideEffects }, async (req) => {
  const title = requireText(req.query?.title, 'title'); const artist = requireText(req.query?.artist, 'artist'); const duration = parseDuration(req.query?.duration)
  return lyricsService.getLyrics(
    title,
    artist,
    duration,
    optionalText(req.query?.album, 200),
    optionalText(req.query?.source, 30),
    optionalText(req.query?.source_id, 64),
    parseDuration(req.query?.catalog_duration),
  )
})

// Radio and the personal recommendation shelf share the taste model and the
// same music-only candidate gate.
app.get('/api/radio/:trackId', { onRequest: guardCrossSiteSideEffects }, async (req) => {
  const user = await requireUser(req)
  const id = requireId(req.params.trackId)
  const count = parseLimit(req.query?.count, 12, 24)
  const excludeText = optionalText(req.query?.exclude, 1600)
  const exclude = new Set(excludeText.split(',').map((x) => x.trim()).filter(Boolean).map((x) => requireId(x, 'exclude')))
  const seed = requireCatalogTrack(id)
  exclude.add(id)
  const { tracks: recommended, related_artists: relatedArtists } = await getRadioRecommendations(user.id, seed, { count, exclude })
  // Keep this endpoint as a second boundary in case a new candidate source is
  // added to the recommender without the corresponding audio classification.
  const selected = recommended.filter((track) => track.source === 'spotify'
    || track.source === 'soundcloud'
    || (track.source === 'youtube' && track.is_music_track === true)).slice(0, count)
  rememberCatalogTracks(selected)
  const tracks = selected.map((track) => enrich(track, user.id))
  return { seed_id: id, seed_artist: seed.artist, count: tracks.length, related_artists: relatedArtists, tracks }
})
app.get('/api/playlists', async (req) => ({ playlists: listPlaylists((await requireUser(req)).id) }))
app.post('/api/playlists', async (req, reply) => {
  const user = await requireUser(req)
  const name = requireText(req.body?.name, 'name', 120)
  return reply.code(201).send(createPlaylist({ userId: user.id, name, description: optionalText(req.body?.description, 1000), cover_url: optionalHttpsUrl(req.body?.cover_url, 'cover_url') }))
})
app.get('/api/playlists/:playlistId', async (req, reply) => { const user = await requireUser(req); const item = getPlaylist(requireId(req.params.playlistId, 'playlistId'), user.id); return item ? { ...item, tracks: item.tracks.map((track) => enrich(track, user.id)) } : reply.code(404).send({ detail: 'Çalma listesi bulunamadı.', code: 'PLAYLIST_NOT_FOUND' }) })
app.delete('/api/playlists/:playlistId', async (req, reply) => {
  const user = await requireUser(req)
  if (!deletePlaylist(requireId(req.params.playlistId, 'playlistId'), user.id)) {
    return reply.code(404).send({ detail: 'Çalma listesi bulunamadı.', code: 'PLAYLIST_NOT_FOUND' })
  }
  invalidatePersonalRecommendations(user.id)
  return { deleted: true }
})
app.post('/api/playlists/:playlistId/tracks/:trackId', async (req, reply) => {
  const user = await requireUser(req)
  const playlistId = requireId(req.params.playlistId, 'playlistId'); const trackId = requireId(req.params.trackId)
  if (!playlistExists(playlistId, user.id)) return reply.code(404).send({ detail: 'Çalma listesi bulunamadı.', code: 'PLAYLIST_NOT_FOUND' })
  if (!getTrack(trackId)) return reply.code(404).send({ detail: 'Parça bulunamadı.', code: 'TRACK_NOT_FOUND' })
  const playlist = addPlaylistTrack(playlistId, trackId, user.id)
  invalidatePersonalRecommendations(user.id)
  return { ...playlist, tracks: playlist.tracks.map((track) => enrich(track, user.id)) }
})
app.delete('/api/playlists/:playlistId/tracks/:trackId', async (req, reply) => {
  const user = await requireUser(req)
  const playlistId = requireId(req.params.playlistId, 'playlistId'); const trackId = requireId(req.params.trackId)
  if (!playlistExists(playlistId, user.id)) return reply.code(404).send({ detail: 'Çalma listesi bulunamadı.', code: 'PLAYLIST_NOT_FOUND' })
  const playlist = removePlaylistTrack(playlistId, trackId, user.id)
  invalidatePersonalRecommendations(user.id)
  return { ...playlist, tracks: playlist.tracks.map((track) => enrich(track, user.id)) }
})
app.get('/api/dokuman', sendIndex)
app.get('/', sendIndex)
// Tarayıcılar otomatik ister; dist'te varsa servis edilir (logda 404 kirliliği önlenir).
app.get('/favicon.svg', async (req, reply) => {
  const file = path.join(FRONTEND_DIST, 'favicon.svg')
  if (!fs.existsSync(file)) return reply.code(404).send({ detail: 'Kaynak bulunamadı.', code: 'NOT_FOUND' })
  return reply.type('image/svg+xml').header('Cache-Control', 'public, max-age=86400').send(fs.createReadStream(file))
})
app.get('/favicon.ico', async (req, reply) => reply.redirect('/favicon.svg'))
app.get('/*', (req, reply) => {
  // Bilinmeyen API/downloads yolları SPA HTML'i değil tutarlı JSON 404 dönmeli.
  if (req.url.startsWith('/api/') || req.url.startsWith('/downloads/')) return reply.code(404).send({ detail: 'Kaynak bulunamadı.', code: 'NOT_FOUND' })
  return path.extname(req.url.split('?')[0]) ? reply.code(404).send({ detail: 'Kaynak bulunamadı.', code: 'NOT_FOUND' }) : sendIndex(req, reply)
})

let stopSearchWarmup
const shutdown = createShutdownOnce(async (signal) => {
  app.log.info({ signal }, 'shutting down')
  clearInterval(cleanupRateTimer)
  stopSearchWarmup?.()
  await Promise.all([audioQualityCache.stop(), audioDownloader.shutdown()])
  await app.close()
})
registerShutdownHandlers({
  shutdown,
  onFailure: (error) => app.log.error({ err: error }, 'shutdown failed'),
})

try {
  await audioDownloader.prepareYouTubeDownloader()
  await app.listen({ port: PORT, host: HOST })
  stopSearchWarmup = spotifyService.startSearchWarmup()
  const address = app.server.address()
  const actualPort = address && typeof address !== 'string' ? address.port : PORT
  const displayHost = HOST.includes(':') && !HOST.startsWith('[') ? `[${HOST}]` : HOST
  app.log.info(`Sunucu çalışıyor: http://${displayHost}:${actualPort} (IPv6 aktif)`)
  if (typeof process.send === 'function') process.send({ type: 'ready', host: HOST, port: actualPort })
}
catch (error) { await audioDownloader.shutdown(); app.log.error(error); process.exit(1) }

if (typeof process.send === 'function') {
  process.on('message', (message) => {
    if (message?.type !== 'shutdown') return
    void shutdown('electron').then(
      () => process.exit(0),
      (error) => {
        try { app.log.error({ err: error }, 'desktop shutdown failed') } finally { process.exit(1) }
      },
    )
  })
}

