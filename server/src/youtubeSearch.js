// YouTube arama/aday seçimi InnerTube üzerinden yapılır; ses akışını Rust serve sağlar.

const INNERTUBE_BASE = 'https://www.youtube.com/youtubei/v1'
const INNERTUBE_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8'
const CLIENT = { clientName: 'WEB', clientVersion: '2.20240726.00.00', hl: 'tr', gl: 'TR' }
// hl=tr: YouTube, yükleyici çok dilli başlık girdiyse görüntüleme diline göre ÇEVİRİ
// döndürür (hl=en iken Türkçe videoların adı İngilizce görünüyordu: "Yanlış"→"Wrong").
// hl=tr ile Türkçe içerik orijinal adıyla, İngilizce içerik ise yükleyici çeviri
// eklemediği sürece orijinal İngilizce adıyla döner — hiçbir şey bizim tarafımızdan
// çevrilmez.
const VIDEO_ONLY_PARAMS = 'EgIQAQ%3D%3D'
const SONGS_ONLY_PARAMS = 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D'
const MUSIC_ORIGIN = 'https://music.youtube.com'
const CHANNEL_ONLY_PARAMS = 'EgIQAg%3D%3D'
const CHANNEL_VIDEOS_PARAMS = 'EgZ2aWRlb3PyBgQKAjoA'
const CACHE_TTL_MS = 10 * 60_000
const CACHE_MAX = 300

const cache = new Map()
const PIPED_ENDPOINT_FAILURE_LIMIT = 2
const PIPED_ENDPOINT_COOLDOWN_MS = 30_000
const pipedEndpointHealth = new Map()

function cacheGet(key) {
  const hit = cache.get(key)
  if (!hit) return null
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(key); return null }
  return hit.items
}

function cacheSet(key, items) {
  cache.set(key, { items, at: Date.now() })
  if (cache.size > CACHE_MAX) {
    for (const staleKey of [...cache.keys()].slice(0, Math.ceil(cache.size * 0.2))) cache.delete(staleKey)
  }
}

function runsToText(node) {
  if (!node) return ''
  if (typeof node.simpleText === 'string') return node.simpleText
  return (node.runs || []).map((run) => run?.text || '').join('')
}

function parseDurationText(text) {
  const parts = String(text || '').trim().split(':').map((part) => Number.parseInt(part, 10))
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return 0
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  if (parts.length === 2) return parts[0] * 60 + parts[1]
  return parts[0]
}

// InnerTube yanıtları render ağaçlarında derine gömülü döner (richItem/grid/section
// farkları); videoRenderer'ları bulmak için ağacı bütünüyle gez.
function collectRenderers(node, kind, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const item of node) collectRenderers(item, kind, out); return out }
  const renderer = node[kind]
  if (renderer && (kind !== 'videoRenderer' || renderer.videoId)) { out.push(renderer); return out }
  for (const value of Object.values(node)) collectRenderers(value, kind, out)
  return out
}

function collectVideoRenderers(payload) {
  return collectRenderers(payload, 'videoRenderer')
}

async function innertube(endpoint, body, timeoutMs) {
  const res = await fetch(`${INNERTUBE_BASE}/${endpoint}?prettyPrint=false&key=${INNERTUBE_KEY}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      'X-YouTube-Client-Name': '1',
      'X-YouTube-Client-Version': CLIENT.clientVersion,
      Origin: 'https://www.youtube.com',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) {
    res.body?.cancel().catch(() => {})
    throw new Error(`YouTube ${endpoint} ${res.status}`)
  }
  return res.json()
}

// Görüntülenme sayısı arama sıralamasında popüler kaynağı öne çıkarır.
// Türkçe biçim "85.701.887 görüntüleme", İngilizce biçim "1.2M views" desteklenir.
function parseViewCountText(value) {
  const text = String(value || '').toLocaleLowerCase('tr-TR').replace(/\u00a0/gu, ' ')
  const match = text.match(/([\d.,]+)\s*(milyar|milyon|billion|million|thousand|bin|mn|b|m|k)?/u)
  if (!match) return 0
  const raw = match[1]
  const suffix = match[2] || ''
  let number
  if (suffix) {
    number = Number(raw.replace(',', '.'))
  } else {
    const groups = raw.split(/[.,]/u)
    const last = groups[groups.length - 1] || ''
    number = Number(groups.length > 1 && last.length > 0 && last.length < 3 ? raw.replace(',', '.') : raw.replace(/[.,]/gu, ''))
  }
  if (!Number.isFinite(number)) return 0
  const turkishThousands = suffix === 'b' && /görüntüleme|dinlenme/u.test(text)
  const multiplier = turkishThousands ? 1_000
    : /^(?:b|milyar|billion)$/u.test(suffix) ? 1_000_000_000
    : /^(?:m|mn|milyon|million)$/u.test(suffix) ? 1_000_000
      : /^(?:k|bin|thousand)$/u.test(suffix) ? 1_000
        : 1
  return Math.round(number * multiplier)
}

function isVerifiedArtist(video) {
  const badges = [...(video?.badges || []), ...(video?.ownerBadges || [])]
    .map((badge) => badge?.metadataBadgeRenderer)
    .filter(Boolean)
  return badges.some((badge) => badge.style === 'BADGE_STYLE_TYPE_VERIFIED_ARTIST'
    || /(?:verified|resmi)\s+(?:artist|sanatçı)|official artist/iu.test(`${badge.accessibilityData?.label || ''} ${badge.tooltip || ''}`))
}

function videoItem(video) {
  const duration = parseDurationText(video.lengthText?.simpleText)
  const channelRun = video.ownerText?.runs?.[0] || video.longBylineText?.runs?.[0]
  return {
    id: video.videoId,
    title: runsToText(video.title),
    channel: runsToText(video.ownerText) || runsToText(video.longBylineText),
    channel_id: channelRun?.navigationEndpoint?.browseEndpoint?.browseId || '',
    views: parseViewCountText(video.viewCountText?.simpleText),
    verified: isVerifiedArtist(video),
    duration,
    is_short: duration > 0 && duration < 30,
    url: `https://www.youtube.com/watch?v=${video.videoId}`,
  }
}

export async function searchYouTubeTracks(query, { limit = 12, timeoutMs = 6_000 } = {}) {
  const key = `v:${String(query || '').trim().toLowerCase()}`
  if (!key.slice(2)) return []
  const cached = cacheGet(key)
  if (cached) return cached.slice(0, limit)

  const data = await innertube('search', { context: { client: CLIENT }, query, params: VIDEO_ONLY_PARAMS }, timeoutMs)
  const items = collectVideoRenderers(data)
    // Canlı yayınların lengthText'i yok; indirilebilir olmadıkları için atlanır.
    .filter((video) => video.lengthText?.simpleText)
    .map(videoItem)
  if (items.length) cacheSet(key, items)
  return items.slice(0, limit)
}

function musicTrack(item) {
  const columns = item.flexColumns?.map((column) => column.musicResponsiveListItemFlexColumnRenderer?.text?.runs)
  const titleRun = columns?.[0]?.[0]
  const watch = titleRun?.navigationEndpoint?.watchEndpoint
  if (watch?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType !== 'MUSIC_VIDEO_TYPE_ATV') return null
  const id = item.playlistItemData?.videoId || watch.videoId
  const details = columns?.[1] || []
  const pageType = (run) => run.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType
  const album = details.find((run) => pageType(run) === 'MUSIC_PAGE_TYPE_ALBUM')?.text || ''
  const artists = details.filter((run) => pageType(run) === 'MUSIC_PAGE_TYPE_ARTIST').map((run) => run.text)
  const firstArtist = details[0]?.text
  if (firstArtist && pageType(details[0]) !== 'MUSIC_PAGE_TYPE_ARTIST' && firstArtist !== album) artists.unshift(firstArtist)
  const clock = details.map((run) => run.text).find((value) => parseDurationString(value) > 0)
    || runsToText(item.fixedColumns?.[0]?.musicResponsiveListItemFixedColumnRenderer?.text)
  const duration = parseDurationString(clock)
  const title = titleRun.text
  if (!/^[\w-]{11}$/u.test(id || '') || !title || !artists.length || duration < 30) return null
  return {
    id, title, artists, album, duration, channel: artists.join(', '), isMusicTrack: true,
    views: parseViewCountText(columns?.[2]?.[0]?.text),
    url: `https://www.youtube.com/watch?v=${id}`,
  }
}

export async function searchYouTubeMusicTracks(query, { limit = 20, timeoutMs = 3_000 } = {}) {
  const normalized = String(query || '').trim()
  if (!normalized) return []
  const key = `music:${normalized.toLowerCase()}`
  const cached = cacheGet(key)
  if (cached) return cached.slice(0, limit)

  const response = await fetch(`${MUSIC_ORIGIN}/youtubei/v1/search?prettyPrint=false`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: MUSIC_ORIGIN },
    body: JSON.stringify({
      context: { client: { ...CLIENT, clientName: 'WEB_REMIX', clientVersion: '1.20240724.00.00' } },
      query: normalized, params: SONGS_ONLY_PARAMS,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!response.ok) {
    response.body?.cancel().catch(() => {})
    throw new Error(`YouTube Music search ${response.status}`)
  }
  const items = collectRenderers(await response.json(), 'musicResponsiveListItemRenderer').map(musicTrack).filter(Boolean)
  if (items.length) cacheSet(key, items)
  return items.slice(0, limit)
}

// Kanal araması: "kabileshef" gibi üretici adları video başlıklarında geçmeyebilir;
// kanal bulunup videoları listelenebilir.
export async function searchYouTubeChannels(query, { limit = 3, timeoutMs = 6_000 } = {}) {
  const key = `c:${String(query || '').trim().toLowerCase()}`
  if (!key.slice(2)) return []
  const cached = cacheGet(key)
  if (cached) return cached.slice(0, limit)

  const data = await innertube('search', { context: { client: CLIENT }, query, params: CHANNEL_ONLY_PARAMS }, timeoutMs)
  const items = collectRenderers(data, 'channelRenderer')
    .filter((channel) => channel.channelId && runsToText(channel.title))
    .map((channel) => ({
      channelId: channel.channelId,
      title: runsToText(channel.title),
      handle: channel.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || '',
      subscribers: runsToText(channel.subscriberCountText) || '',
      thumbnail: channel.thumbnail?.thumbnails?.at(-1)?.url || '',
    }))
  if (items.length) cacheSet(key, items)
  return items.slice(0, limit)
}

// Kanalın videolar sekmesi: en yeni yüklemeler. Kanal sayfaları videoları
// lockupViewModel olarak döner (videoRenderer yerine): contentId = video ID'si,
// başlık metadata altında, süre thumbnail rozetlerinde/metadata satırlarında.
function collectStrings(node, out = [], skipTitle = false) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const item of node) collectStrings(item, out, skipTitle); return out }
  for (const [key, value] of Object.entries(node)) {
    // Başlıklar 'content', rozet/süre metinleri 'text' anahtarındadır.
    if (skipTitle && key === 'title') continue
    if ((key === 'content' || key === 'text') && typeof value === 'string') out.push(value)
    else collectStrings(value, out, skipTitle)
  }
  return out
}
function parseDurationString(text) {
  const match = /^(\d{1,3}):([0-5]\d)(?::([0-5]\d))?$/.exec(String(text || '').trim())
  if (!match) return 0
  if (match[3]) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
  return Number(match[1]) * 60 + Number(match[2])
}
function findFirstKey(node, key) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) { for (const item of node) { const found = findFirstKey(item, key); if (found) return found } return null }
  for (const [k, value] of Object.entries(node)) {
    if (k === key) return value
    const found = findFirstKey(value, key)
    if (found) return found
  }
  return null
}
function lockupToVideo(lockup) {
  const id = String(lockup.contentId || '')
  if (!id) return null
  const title = lockup.metadata?.lockupMetadataViewModel?.title?.content
    || findFirstKey(lockup.metadata, 'lockupMetadataViewModel')?.title?.content || ''
  // Süre rozetleri contentImage içinde, metadata satırlarında da olabilir.
  const strings = [...collectStrings(lockup.contentImage), ...collectStrings(lockup.metadata, [], true)]
  let duration = 0
  for (const text of strings) { duration = parseDurationString(text); if (duration > 0) break }
  return { id, title: String(title || ''), channel: '', duration, is_short: duration > 0 && duration < 30, url: `https://www.youtube.com/watch?v=${id}` }
}

export async function getChannelVideos(channelId, { limit = 10, timeoutMs = 8_000 } = {}) {
  const key = `cv:${channelId}`
  const cached = cacheGet(key)
  if (cached) return cached.slice(0, limit)

  let items = []
  let channelName = ''
  try {
    const data = await innertube('browse', { context: { client: CLIENT }, browseId: channelId, params: CHANNEL_VIDEOS_PARAMS }, timeoutMs)
    channelName = findFirstKey(data, 'channelMetadataRenderer')?.title || ''
    items = collectVideoRenderers(data).filter((video) => video.lengthText?.simpleText).map(videoItem)
    if (!items.length) {
      // Yeni YouTube arayüzü kanal videolarını lockupViewModel olarak döner.
      items = collectRenderers(data, 'lockupViewModel')
        .filter((lockup) => lockup.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO')
        .map(lockupToVideo)
        .filter((item) => item?.id && item.title && item.duration > 0)
    }
  } catch {}
  if (!items.length) {
    // Videos sekmesi parametresi değişmiş olabilir: sekmesiz (ana sayfa) dene.
    try {
      const home = await innertube('browse', { context: { client: CLIENT }, browseId: channelId }, timeoutMs)
      channelName = channelName || findFirstKey(home, 'channelMetadataRenderer')?.title || ''
      items = collectVideoRenderers(home).filter((video) => video.lengthText?.simpleText).map(videoItem)
      if (!items.length) {
        items = collectRenderers(home, 'lockupViewModel')
          .filter((lockup) => lockup.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO')
          .map(lockupToVideo)
          .filter((item) => item?.id && item.title && item.duration > 0)
      }
    } catch {}
  }
  for (const item of items) if (!item.channel) item.channel = channelName
  const seen = new Set()
  const unique = items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)))
  if (unique.length) cacheSet(key, unique)
  return unique.slice(0, limit)
}

// oEmbed: video başlığı ve kanal adı için anahtar/token gerektirmeyen hafif uç.
// Süre dönmüyor (0 kalır) — doğrudan ID ile çalınan parçalar için sorun değil.
export async function getYouTubeVideoMeta(videoId, { timeoutMs = 6_000 } = {}) {
  try {
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) {
      res.body?.cancel().catch(() => {})
      return null
    }
    const data = await res.json()
    if (!data?.title) return null
    return { title: String(data.title), channel: String(data.author_name || '') }
  } catch { return null }
}

export function clearYouTubeSearchCache() {
  cache.clear()
}

// Piped yedeği: videoId → doğrudan ses URL'si. Rust serve geçici olarak kullanılamazsa son yedektir.
// En yüksek bitrateli progressive ses akışı seçilir (HLS değil).
export async function fetchPipedStream(videoId, { apiBase = '', apiBases = [], timeoutMs = 10_000, signal } = {}) {
  const id = String(videoId || '').trim()
  const bases = [...new Set([...apiBases, apiBase].map((value) => String(value || '').trim().replace(/\/+$/u, '')).filter(Boolean))]
  if (!/^[\w-]{11}$/u.test(id) || !bases.length) return null
  if (signal?.aborted) return null
  const now = Date.now()
  const available = bases.filter((base) => (pipedEndpointHealth.get(base)?.cooldownUntil || 0) <= now)
  if (!available.length) return null
  const controllers = new Map(available.map((base) => [base, new AbortController()]))
  const settled = new Set()
  let winnerBase = ''
  const abortAll = () => { for (const controller of controllers.values()) controller.abort(signal?.reason) }
  signal?.addEventListener('abort', abortAll, { once: true })
  try {
    const winner = await Promise.any(available.map(async (base) => {
      const controller = controllers.get(base)
      const started = performance.now()
      let endpointTimedOut = false
      const timeout = setTimeout(() => { endpointTimedOut = true; controller.abort(new Error('Piped endpoint timeout')) }, timeoutMs)
      try {
        const res = await fetch(`${base}/streams/${id}`, {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36', Accept: 'application/json' },
          signal: controller.signal,
        })
        if (!res.ok) {
          res.body?.cancel().catch(() => {})
          throw new Error(`Piped ${res.status}`)
        }
        const data = await res.json()
        const streams = Array.isArray(data?.audioStreams) ? data.audioStreams : []
        const ranked = streams
          .filter((s) => s?.url && /^https?:\/\//u.test(s.url))
          .map((s) => ({
            url: s.url,
            bitrate: Number(s.bitrate) || 0,
            mime: String(s.mimeType || ''),
            title: String(data?.title || ''),
          }))
          .sort((a, b) => b.bitrate - a.bitrate)
        const candidate = ranked.find((s) => /mp4|m4a/u.test(s.mime))
          || ranked.find((s) => /webm|opus/u.test(s.mime))
          || ranked[0]
        if (!candidate) throw new Error('Piped returned no audio URL')
        const previous = pipedEndpointHealth.get(base)
        pipedEndpointHealth.set(base, { failures: 0, slowLosses: 0, cooldownUntil: 0, latencyMs: performance.now() - started, successes: (previous?.successes || 0) + 1 })
        winnerBase = base
        settled.add(base)
        return candidate
      } catch (error) {
        settled.add(base)
        if (!controller.signal.aborted || endpointTimedOut) {
          const previous = pipedEndpointHealth.get(base) || { failures: 0, successes: 0 }
          const failures = previous.failures + 1
          pipedEndpointHealth.set(base, {
            ...previous,
            failures,
            cooldownUntil: failures >= PIPED_ENDPOINT_FAILURE_LIMIT ? Date.now() + PIPED_ENDPOINT_COOLDOWN_MS : 0,
          })
        }
        throw error
      } finally {
        clearTimeout(timeout)
      }
    }))
    return { ...winner, endpoint: winnerBase }
  } catch {
    return null
  } finally {
    signal?.removeEventListener('abort', abortAll)
    for (const [base, controller] of controllers) {
      if (base === winnerBase) continue
      if (!settled.has(base) && !signal?.aborted) {
        const previous = pipedEndpointHealth.get(base) || { failures: 0, successes: 0 }
        const slowLosses = (previous.slowLosses || 0) + 1
        pipedEndpointHealth.set(base, {
          ...previous,
          slowLosses,
          cooldownUntil: slowLosses >= PIPED_ENDPOINT_FAILURE_LIMIT ? Date.now() + PIPED_ENDPOINT_COOLDOWN_MS : (previous.cooldownUntil || 0),
        })
      }
      controller.abort()
    }
  }
}
