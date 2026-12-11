import crypto from 'node:crypto'
import { SEARCH_CACHE_TTL_MS, TRENDING_CACHE_TTL_MS } from './config.js'
import { searchSoundCloudTracks } from './soundcloudService.js'
import { searchYouTubeMusicTracks, searchYouTubeTracks, searchYouTubeChannels, getChannelVideos, getYouTubeVideoMeta } from './youtubeSearch.js'
import { isChannelIntent, isDanceVideo, isLikelyMusicVideo, isRelevantMusicTrack, isRelevantSearchResult, rankScoredResults, scoreTrackSearch, compactName } from './searchFilters.js'
import { runProviderWork } from './workBudget.js'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36'
const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/
const TURKEY_CHART_ID = '37i9dQZEVXbIVYVBNw9D5K'
const TURKEY_CHART_SIZE = 50
const HOME_ARTIST_LIMIT = 8
const FEATURED_PLAYLISTS = [
  { id: '37i9dQZF1DX0FGW2dUyDef', description: 'Türkiye’de öne çıkan hitler' },
  { id: '37i9dQZF1DXd8Yptw1g5FC', description: 'Haftanın yeni çıkan şarkıları' },
  { id: '37i9dQZF1DX3RfxtU3KC3j', description: 'Türkçe rock ve alternatif' },
]
const MAX_COLLECTION_TRACKS = 500
const SPOTIFY_SEARCH_RETRY_DELAY_MS = 30_000
const SPOTIFY_TOKEN_WARM_CHECK_MS = 2 * 60_000
const SPOTIFY_TOKEN_WARM_LIFETIME_SEC = 5 * 60
const EMBED_TOKEN_PAGE = 'https://open.spotify.com/embed/track/0VjIjW4GlUZAMYd2vXMi3b'
const embedPageUrl = (id) => `https://open.spotify.com/embed/track/${id}`
const youtubeSearchMetadata = new WeakMap()

function normalize(value) { return String(value || '').normalize('NFKC').trim() }
function generateTrackId(source, sourceId, artist, title, album = '') {
  const identity = sourceId
    ? `${source}:${sourceId}`
    : `${source}:${normalize(artist).toLowerCase()}|${normalize(title).toLowerCase()}|${normalize(album).toLowerCase()}`
  return crypto.createHash('sha256').update(identity).digest('hex').slice(0, 24)
}
function formatDuration(value) {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const mins = Math.floor(seconds / 60); const secs = Math.floor(seconds % 60)
  return `${mins}:${String(secs).padStart(2, '0')}`
}
function spotifyEmbedDurationSeconds(value) {
  const milliseconds = Number(value)
  return Number.isFinite(milliseconds) && milliseconds > 0 ? Math.floor(milliseconds / 1000) : 0
}
function compactDisplayTitle(value) {
  const cleaned = normalize(value)
    .replace(/\s*[#＃](?:shorts?|ytshorts?|music|song|viral|fyp)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return cleaned.length > 96 ? `${cleaned.slice(0, 93).trimEnd()}…` : cleaned
}
// Arama kutusuna yapıştırılabilecek YouTube adres biçimleri:
// youtube.com/watch?v=ID, youtu.be/ID, youtube.com/@handle, /channel/UC...
function parseYouTubeUrl(raw) {
  const text = String(raw || '').trim()
  let match = /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/watch\?(?:[^#\s]*&)?v=([\w-]{11})/i.exec(text)
  if (match) return { videoId: match[1] }
  match = /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/shorts\/([\w-]{11})/i.exec(text)
  if (match) return { videoId: match[1], isShort: true }
  match = /^https?:\/\/youtu\.be\/([\w-]{11})/i.exec(text)
  if (match) return { videoId: match[1] }
  match = /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/@([\w.-]+)/i.exec(text)
  if (match) return { handle: match[1] }
  match = /^https?:\/\/(?:www\.|m\.|music\.)?youtube\.com\/channel\/(UC[\w-]+)/i.exec(text)
  if (match) return { channelId: match[1] }
  return null
}
async function fetchJson(url, opts = {}, timeoutMs = 6000, onErrorResponse) {
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const response = await fetch(url, { ...opts, signal: ctrl.signal })
    if (!response.ok) {
      response.body?.cancel().catch(() => {})
      onErrorResponse?.(response)
      return null
    }
    return await response.json()
  } catch { return null } finally { clearTimeout(timer) }
}
async function fetchText(url, opts = {}, timeoutMs = 6000) {
  const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const response = await fetch(url, { ...opts, signal: ctrl.signal })
    if (!response.ok) {
      response.body?.cancel().catch(() => {})
      return null
    }
    return await response.text()
  } catch { return null } finally { clearTimeout(timer) }
}
function spotifyTrack(item, fallbackCover = '', fallbackAlbum = '') {
  if (!item || item.type && item.type !== 'track') return null
  const title = normalize(item.name)
  const artist = (item.artists || []).map((a) => normalize(a?.name)).filter(Boolean).join(', ')
  if (!title || !artist) return null
  const album = normalize(item.album?.name || fallbackAlbum || 'Single')
  const duration = Math.max(0, Math.floor(Number(item.duration_ms || 0) / 1000))
  const sourceId = normalize(item.id)
  return {
    id: generateTrackId('spotify', sourceId, artist, title, album), source: 'spotify', source_id: sourceId,
    spotify_id: sourceId || null, title, artist, album, duration, duration_str: formatDuration(duration),
    cover_url: item.album?.images?.[0]?.url || fallbackCover || '', preview_url: item.preview_url || '',
    release_date: normalize(item.album?.release_date).slice(0, 10),
    spotify_url: sourceId ? `https://open.spotify.com/track/${sourceId}` : '',
    is_playable: item.is_playable !== false && !item.is_local,
  }
}

function spotifyPlaylistPageTracks(html, playlistId) {
  const state = html?.match(/<script\b[^>]*\bid="initialState"[^>]*>([A-Za-z0-9+/=]+)<\/script>/u)?.[1]
  if (!state) return []
  try {
    const page = JSON.parse(Buffer.from(state, 'base64').toString('utf8'))
    const items = page?.entities?.items?.[`spotify:playlist:${playlistId}`]?.content?.items
    if (!Array.isArray(items)) return []
    return items.flatMap((entry) => {
      const data = entry?.itemV3?.data
      const id = String(data?.uri || '').match(/^spotify:track:([A-Za-z0-9]{22})$/u)?.[1]
      if (!id || data.playability?.playable === false) return []
      const identity = data.identityTrait
      const artists = Array.isArray(identity?.contributors?.items) ? identity.contributors.items : []
      const album = normalize(identity?.contentHierarchyParent?.identityTrait?.name)
      const images = data.visualIdentityTrait?.squareCoverImage?.image?.data?.sources
      const track = spotifyTrack({
        id,
        name: identity?.name,
        artists,
        album: { name: album, images },
        duration_ms: (data.consumptionExperienceTrait?.duration?.seconds || 0) * 1000,
      })
      const credits = artists.map((artist) => ({
        name: normalize(artist?.name),
        id: String(artist?.uri || '').match(/^spotify:artist:([A-Za-z0-9]{22})$/u)?.[1],
      })).filter(({ name }) => name)
      return track ? [{ track: { ...track, album, artist_names: credits.map(({ name }) => name) }, credits }] : []
    })
  } catch { return [] }
}

async function spotifyArtistPortrait(id) {
  const html = await fetchText(`https://open.spotify.com/artist/${id}`, {}, 3000)
  return html?.match(/<meta\s+property="og:image"\s+content="(https:\/\/i\.scdn\.co\/image\/[\w-]+)"/u)?.[1] || ''
}

function collectSearchTracks() {
  const tracks = []
  const seen = new Set()
  // Aynı video/parça kimliği iki kez eklenmesin. Başlık bazlı tekilleştirme
  // sıralamadan sonra yapılır; böylece resmi sürüm, lyrics/audio kopyası
  // yerine en yüksek puanlı kayıt olarak kalır.
  const add = (candidates) => {
    for (const track of candidates) {
      if (!track?.title || !track?.artist) continue
      const key = track.source_id
        ? `${track.source}:${track.source_id}`
        : `${track.source}:${track.artist.toLowerCase()}|${track.title.toLowerCase()}|${track.album.toLowerCase()}`
      if (seen.has(key)) continue
      seen.add(key)
      tracks.push(track)
    }
  }
  return { tracks, add }
}

const VERSION_DECORATION_RE = /\s*[\(\[]\s*(?:official\s*(?:music\s*)?video|official\s*audio|official\s*lyric\s*video|official\s*visuali[sz]er|lyrics?|lyric\s*video|audio|visuali[sz]er|music\s*video|video\s*klip|klip|remaster(?:ed)?(?:\s*\d{4})?|explicit)\s*[\)\]]/giu
const VERSION_SUFFIX_RE = /\s*[-–—|]\s*(?:official\s*(?:music\s*)?video|official\s*audio|lyrics?|audio|visuali[sz]er|video\s*klip|klip)\s*$/iu
const VARIANT_FAMILIES = [
  ['cover', /\bcover\b|\bkapak\b/iu],
  ['remix', /\bremix\b/iu],
  ['live', /\blive\b|\bcanlı\b/iu],
  ['karaoke', /\bkaraoke\b/iu],
  ['instrumental', /\binstrumental\b|\bensrümental\b/iu],
  ['speed', /\bsped\s*up\b|\bspeed\s*up\b|\bslowed\b|\breverb\b|\bnightcore\b/iu],
  ['acoustic', /\bacoustic\b|\bakustik\b/iu],
  ['audio8d', /\b8d\b|\bbass\s*boosted\b/iu],
]
function versionFamily(title) {
  const value = normalize(title)
  const decorated = (value.match(/[\(\[]([^\)\]]*)[\)\]]/gu) || []).join(' ')
  const tail = value.split(/\s+[-–—|]\s+/u).slice(1).join(' ')
  const source = `${decorated} ${tail}`
  for (const [family, pattern] of VARIANT_FAMILIES) {
    if (pattern.test(source)) return family
  }
  return 'default'
}
function baseVersionTitle(title) {
  return normalize(title)
    .replace(VERSION_DECORATION_RE, ' ')
    .replace(VERSION_SUFFIX_RE, '')
    .replace(/\s{2,}/gu, ' ')
    .trim()
}
function versionCoreTitle(title, family) {
  if (family === 'default') return baseVersionTitle(title)
  const core = normalize(title).split(/\s*[\(\[]\s*|\s+[-–—|]\s+/u)[0].trim()
  return core || baseVersionTitle(title)
}

function rankSearchTracks(query, tracks, limit) {
  const scored = tracks
    .map((track) => ({ track, score: scoreTrackSearch(query, track, youtubeSearchMetadata.get(track)) }))
  const ranked = rankScoredResults(query, scored, (track) => youtubeSearchMetadata.get(track))
  const seenVersions = new Set()
  const results = []
  const pushTrack = (track) => {
    if (!track || results.length >= limit) return
    const family = versionFamily(track.title)
    const versionKey = JSON.stringify([normalize(track.artist).toLowerCase(), family, versionCoreTitle(track.title, family).toLowerCase()])
    if (seenVersions.has(versionKey)) return
    seenVersions.add(versionKey)
    results.push(track)
  }
  // Katalog kaydı varsa ilk sırada o kalsın; YouTube'un resmi kaydı hemen
  // arkasından gelir. Böylece aynı şarkının rastgele bir yüklemesi katalog
  // kaydının önüne geçmez.
  const spotifyLead = ranked.find((entry) => !entry.suppressed && entry.track.source === 'spotify')
  if (spotifyLead) pushTrack(spotifyLead.track)
  for (const { track, suppressed } of ranked) {
    if (suppressed) continue
    if (spotifyLead && track === spotifyLead.track) continue
    pushTrack(track)
    if (results.length >= limit) break
  }
  return results
}

function isExactChannelMatch(query, channel) {
  const key = (value) => normalize(value).replace(/^\/?@/u, '').toLocaleLowerCase('tr-TR')
  const queryKey = key(query)
  return queryKey === key(channel.title) || queryKey === key(channel.handle)
}

class SpotifyService {
  constructor() {
    this._token = null; this._tokenExpiresAt = 0; this._tokenPromise = null
    this._searchRetryAt = 0
    this._trendingCache = null; this._trendingCacheTime = 0; this._trendingPromise = null
    this._searchCache = new Map(); this._searchInflight = new Map(); this._searchStats = { hits: 0, stale: 0, misses: 0 }
  }
  async _scrapeEmbedToken() {
    const html = await fetchText(EMBED_TOKEN_PAGE, { headers: { 'User-Agent': UA } }, 8000)
    const match = html?.match(/"accessToken":"([^"]+)"/)
    return match ? match[1].replace(/\\u0026/g, '&').replace(/\\\//g, '/') : null
  }
  async _getSpotifyToken(minimumLifetimeSeconds = 60) {
    const now = Date.now() / 1000
    if (this._token && now < this._tokenExpiresAt - minimumLifetimeSeconds) return this._token
    if (this._tokenPromise) return this._tokenPromise
    this._tokenPromise = (async () => {
      const clientId = process.env.SPOTIFY_CLIENT_ID; const secret = process.env.SPOTIFY_CLIENT_SECRET
      // En güvenilir yol: client credentials (geliştirici kimliği). Web player/embed
      // token'ları api.spotify.com için geçersiz (403/429) – kimlik varken önce bu denenir.
      if (clientId && secret) {
        const auth = await fetchJson('https://accounts.spotify.com/api/token', {
          redirect: 'error',
          method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'grant_type=client_credentials',
        })
        if (auth?.access_token) {
          this._token = auth.access_token; this._tokenExpiresAt = now + (Number(auth.expires_in) || 3600)
          return this._token
        }
      }
      const headers = { 'User-Agent': UA, Accept: 'application/json', Referer: 'https://open.spotify.com/', Origin: 'https://open.spotify.com', 'app-platform': 'WebPlayer' }
      const publicData = await fetchJson('https://open.spotify.com/get_access_token?reason=transport&productType=web_player', { headers })
      if (publicData?.accessToken) {
        this._token = publicData.accessToken
        this._tokenExpiresAt = (publicData.accessTokenExpirationTimestampMs || Date.now() + 3600_000) / 1000
        return this._token
      }
      const scrapedToken = await this._scrapeEmbedToken()
      if (scrapedToken) {
        this._token = scrapedToken
        this._tokenExpiresAt = now + 3300
        return this._token
      }
      return null
    })().finally(() => { this._tokenPromise = null })
    return this._tokenPromise
  }
  startSearchWarmup() {
    if (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) return () => {}
    const refresh = () => { void this._getSpotifyToken(SPOTIFY_TOKEN_WARM_LIFETIME_SEC).catch(() => {}) }
    refresh()
    const timer = setInterval(refresh, SPOTIFY_TOKEN_WARM_CHECK_MS)
    timer.unref?.()
    return () => clearInterval(timer)
  }
  _normalizeSearchQuery(query) {
    return normalize(query).replace(/\bhardystyle\b/gi, 'hardstyle').replace(/\bspeed up\b/gi, 'sped up').replace(/[()[\]{}]/g, ' ').replace(/\s+/g, ' ').trim()
  }
  search(rawQuery, limit = 25) {
    return this._search(rawQuery, limit, false)
  }

  searchPreview(rawQuery, limit = 25) {
    return this._search(rawQuery, limit, true)
  }

  async _search(rawQuery, limit, wantsPreview) {
    const completeResult = (tracks) => ({ tracks, partial: false })
    const formatComplete = (tracks) => wantsPreview ? completeResult(tracks) : tracks
    const read = (operation) => wantsPreview
      ? Promise.race([operation.complete.then(completeResult), operation.preview])
      : operation.complete
    const query = normalize(rawQuery)
    if (!query) return formatComplete([])
    const cacheKey = `${query}|${Math.min(50, Math.max(1, limit))}`
    const cached = this._searchCache.get(cacheKey)
    if (cached) {
      this._searchCache.delete(cacheKey)
      this._searchCache.set(cacheKey, cached)
      if (cached.expiresAt > Date.now()) { this._searchStats.hits += 1; return formatComplete(cached.value) }
    }
    const inflight = this._searchInflight.get(cacheKey)
    if (inflight) return cached && wantsPreview ? completeResult(cached.value) : read(inflight)
    const ready = Promise.withResolvers()
    const preview = Promise.withResolvers()
    // Keep the provider slot occupied until all sources have settled.
    runProviderWork(() => this._searchUncached(query, limit, ready.resolve, (tracks) => {
      preview.resolve({ tracks, partial: true })
    })).then(ready.resolve, ready.reject)
    const complete = ready.promise
      .then((value) => {
        this._searchCache.set(cacheKey, { value, expiresAt: Date.now() + SEARCH_CACHE_TTL_MS })
        while (this._searchCache.size > 256) this._searchCache.delete(this._searchCache.keys().next().value)
        return value
      })
      .catch((error) => {
        if (!cached) throw error
        return cached.value
      })
      .finally(() => this._searchInflight.delete(cacheKey))
    const operation = { complete, preview: preview.promise }
    this._searchInflight.set(cacheKey, operation)
    if (cached) { this._searchStats.stale += 1; return formatComplete(cached.value) }
    this._searchStats.misses += 1
    return read(operation)
  }

  async _searchUncached(query, limit = 25, onReady = null, onPreview = null) {
    if (/^https:\/\/(?:www\.)?open\.spotify\.com\//i.test(query)) {
      const info = await this.parseSpotifyUrl(query, limit)
      return info?.track ? [info.track] : info?.tracks || []
    }
    // YouTube bağlantısı/handle yapıştırldıysa doğrudan çöz: video linki → oEmbed ile
    // tek sonuç; kanal handle'ı → kanalın yüklemeleri. Kullanıcı "linki yapıştır,
    // çalsın" akışını bekliyor.
    const ytUrl = parseYouTubeUrl(query)
    if (ytUrl?.videoId) {
      const meta = await getYouTubeVideoMeta(ytUrl.videoId)
      if (meta) {
        const track = youtubeTrack({ id: ytUrl.videoId, title: meta.title, channel: meta.channel, duration: 0 })
        if (track) return [track]
      }
      return []
    }
    if (ytUrl?.handle || ytUrl?.channelId) {
      let channelId = ytUrl.channelId
      if (!channelId) {
        const channels = await searchYouTubeChannels(ytUrl.handle, { limit: 3 }).catch(() => [])
        channelId = channels[0]?.channelId
      }
      if (channelId) {
        const videos = await getChannelVideos(channelId, { limit: 10 }).catch(() => [])
        const results = videos.map(youtubeTrack).filter(Boolean)
        if (results.length) return results.slice(0, limit)
      }
    }
    // Sonuçlar Spotify (resmi katalog) + YouTube + SoundCloud birleşiminden oluşur:
    // resmi olmayan sürümler, cover/remix'ler ve yalnızca bu platformlarda olan
    // parçalar da aramada görünür. Aynı parça iki kaynaktan geliyorsa tekilleştirilir.
    const cleanQuery = this._normalizeSearchQuery(query)
    let spotifyError = null
    let previewSent = false
    const publishPreview = (results) => {
      if (!onPreview || previewSent || results.length < Math.min(3, limit)) return
      const batch = collectSearchTracks()
      batch.add(results.filter((track) => track.is_playable !== false))
      if (batch.tracks.length < Math.min(3, limit)) return
      previewSent = true
      onPreview(rankSearchTracks(cleanQuery || query, batch.tracks, limit))
    }
    const spotifyPromise = (async () => {
      let results = []
      try {
        results = await this._searchSpotify(query, Math.min(50, limit))
      } catch (error) { spotifyError = error }
      publishPreview(results)
      if (cleanQuery && cleanQuery.toLowerCase() !== query.toLowerCase() && results.length < Math.min(5, limit)) {
        try {
          results = results.concat(await this._searchSpotify(cleanQuery, 10))
        } catch (error) { spotifyError ||= error }
      }
      publishPreview(results)
      return results
    })()
    const soundcloudPromise = searchSoundCloudTracks(cleanQuery || query, { limit: Math.min(15, limit) }).catch(() => [])
    const youtubeQuery = cleanQuery || query
    const youtubeMusicPromise = searchYouTubeMusicTracks(youtubeQuery)
      .then((songs) => {
        const tracks = songs.filter((item) => isRelevantMusicTrack(item, youtubeQuery)).map(youtubeTrack).filter(Boolean)
        publishPreview(tracks)
        return tracks
      })
      .catch(() => [])
    const youtubeVideosPromise = searchYouTubeTracks(youtubeQuery, { limit: 15, timeoutMs: 6_000 }).catch(() => [])
    const youtubePromise = Promise.all([youtubeMusicPromise, youtubeVideosPromise]).then(([songs, videos]) => {
      const musicVideos = videos
        .filter((item) => isLikelyMusicVideo(item, youtubeQuery) && isRelevantSearchResult(item, youtubeQuery))
        .map(youtubeTrack)
        .filter(Boolean)
      const results = [...songs, ...musicVideos]
      publishPreview(results)
      return results
    })
    // Kanal niyeti güçlü ise (ör. "kabile şefi") kanal kesitleri müzik sonuçlarıyla
    // birlikte gösterilir; "duman" gibi kısmi sanatçı eşleşmeleri kanal sayılmaz.
    const channelPromise = searchYouTubeChannels(query.replace(/^@/, '').trim(), { limit: 3, timeoutMs: 5_000 })
      .then(async (channels) => {
        const matchedChannel = channels.find((channel) => isChannelIntent(query, channel))
        if (!matchedChannel) return []
        const videos = await getChannelVideos(matchedChannel.channelId, { limit: 10 })
        const results = videos
          .filter((item) => isLikelyMusicVideo(item, query) && isRelevantSearchResult(item, query))
          .map(youtubeTrack)
          .filter(Boolean)
        if (isExactChannelMatch(query, matchedChannel)) publishPreview(results)
        return results
      })
      .catch(() => [])
    const ranked = collectSearchTracks()
    const rankedSources = [
      channelPromise,
      spotifyPromise,
      youtubePromise,
      soundcloudPromise.then((tracks) => tracks.map(soundcloudTrack).filter(Boolean)),
    ]
    let earlyReadySent = false
    const publishReadyIfFull = () => {
      // Yalnızca tek/iki sonuçluk isteklerde hazır olan kaynakla hemen dön;
      // normal aramalarda tüm sağlayıcıların katkısını beklemek gerekir.
      if (!onReady || earlyReadySent || limit > 2 || ranked.tracks.length < limit) return
      const early = rankSearchTracks(cleanQuery || query, ranked.tracks, limit)
      if (early.length < limit) return
      earlyReadySent = true
      onReady(early)
    }
    for (const source of rankedSources) {
      source.then((tracks) => {
        ranked.add(tracks)
        publishReadyIfFull()
      }).catch(() => {})
    }
    for (const source of await Promise.allSettled(rankedSources)) {
      if (source.status === 'fulfilled') ranked.add(source.value)
    }
    if (!ranked.tracks.length && spotifyError) throw spotifyError
    const results = rankSearchTracks(cleanQuery || query, ranked.tracks, limit)
    onReady?.(results)
    return results
  }

  async _searchSpotify(query, limit) {
    const checkRateLimit = () => {
      if (Date.now() >= this._searchRetryAt) return
      const error = new Error('Spotify arama şu anda kullanılamıyor (sağlayıcı istek sınırı).')
      error.statusCode = 502; error.code = 'SPOTIFY_UNAVAILABLE'
      throw error
    }
    checkRateLimit()
    let token = await this._getSpotifyToken()
    if (!token) {
      // Sağlayıcı kesintisini boş arama sonucundan ayır.
      const error = new Error('Spotify arama şu anda kullanılamıyor (erişim belirteci alınamadı).')
      error.statusCode = 502; error.code = 'SPOTIFY_UNAVAILABLE'
      throw error
    }
    const searchUrl = `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=track&limit=${Math.min(50, limit)}`
    const request = async (accessToken) => {
      checkRateLimit()
      const data = await fetchJson(searchUrl, { headers: { Authorization: `Bearer ${accessToken}` } }, 6000, (response) => {
        if (response.status !== 429) return
        const now = Date.now()
        const retryAfter = response.headers.get('retry-after')?.trim() || ''
        const retryAt = /^\d+$/u.test(retryAfter) ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter)
        const availableAt = Number.isFinite(retryAt) ? Math.max(now + 1_000, retryAt) : now + SPOTIFY_SEARCH_RETRY_DELAY_MS
        this._searchRetryAt = Math.max(this._searchRetryAt, availableAt)
      })
      if (!data) checkRateLimit()
      return data
    }
    let data = await request(token)
    if (!data) {
      this._token = null; this._tokenExpiresAt = 0
      token = await this._getSpotifyToken()
      if (token) data = await request(token)
    }
    if (!data) {
      const error = new Error('Spotify arama şu anda kullanılamıyor (sağlayıcı yanıt vermedi).')
      error.statusCode = 502; error.code = 'SPOTIFY_UNAVAILABLE'
      throw error
    }
    return (data?.tracks?.items || []).map((item) => spotifyTrack(item)).filter(Boolean)
  }
  async parseSpotifyUrl(rawUrl, limit = MAX_COLLECTION_TRACKS) {
    let url; try { url = new URL(rawUrl) } catch { return { type: 'unknown', error: 'Geçersiz Spotify linki' } }
    if (url.protocol !== 'https:' || !['open.spotify.com', 'www.open.spotify.com'].includes(url.hostname)) return { type: 'unknown', error: 'Geçersiz Spotify linki' }
    const [type, id] = url.pathname.split('/').filter(Boolean).slice(-2)
    if (!['track', 'album', 'playlist'].includes(type) || !SPOTIFY_ID_RE.test(id || '')) return { type: 'unknown', error: 'Geçersiz Spotify linki' }
    if (type === 'track') return this._getSpotifyTrackInfo(id)
    if (type === 'album') return this._getSpotifyAlbumInfo(id, limit)
    return this._getSpotifyPlaylistInfo(id, limit)
  }
async _getSpotifyTrackInfo(id) {
    const token = await this._getSpotifyToken()
    if (token) {
      const item = await fetchJson(`https://api.spotify.com/v1/tracks/${id}?market=TR`, { headers: { Authorization: `Bearer ${token}` } }, 6000)
      const track = spotifyTrack(item); if (track) return { type: 'track', track }
    }
    const embedTrack = await this._getSpotifyEmbedTrackInfo(id)
    if (embedTrack) return { type: 'track', track: embedTrack }
    const data = await fetchJson(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/track/${id}`)}`, {}, 5000)
    if (!data?.title) return { type: 'unknown', error: 'Spotify parçası çözülemedi' }
    const titleFull = normalize(data.title); const split = titleFull.lastIndexOf(' by ')
    const title = split > 0 ? titleFull.slice(0, split) : titleFull; const artist = split > 0 ? titleFull.slice(split + 4) : 'Spotify Artist'
    return { type: 'track', track: { id: generateTrackId('spotify', id, artist, title), source: 'spotify', source_id: id, spotify_id: id, title, artist, album: 'Spotify Track', duration: 0, duration_str: '0:00', cover_url: data.thumbnail_url || '', preview_url: '', release_date: '', spotify_url: `https://open.spotify.com/track/${id}` } }
  }
  async _getSpotifyEmbedTrackInfo(id) {
    const html = await fetchText(embedPageUrl(id), { headers: { 'User-Agent': UA } }, 8000)
    const match = html?.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s)
    if (!match) return null
    try {
      const entity = JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity || {}
      const title = normalize(entity.name); if (!title) return null
      const artist = Array.isArray(entity.artists) ? entity.artists.map((a) => normalize(a?.name)).filter(Boolean).join(', ') : 'Spotify Artist'
      const duration = spotifyEmbedDurationSeconds(entity.duration)
const image = Array.isArray(entity.visualIdentity?.image) ? entity.visualIdentity.image : []
      const cover = image.at(-1)?.url || image[0]?.url || ''
      const preview = typeof entity.audioPreview?.url === 'string' ? entity.audioPreview.url.replace(/\\u0026/g, '&').replace(/\\\//g, '/') : ''
      return { id: generateTrackId('spotify', id, artist, title), source: 'spotify', source_id: id, spotify_id: id, title, artist, album: 'Spotify Track', duration, duration_str: formatDuration(duration), cover_url: cover, preview_url: preview, release_date: normalize(entity.releaseDate?.isoString).slice(0, 10), spotify_url: `https://open.spotify.com/track/${id}` }
    } catch { return null }
  }
  async _getAllSpotifyPages(firstUrl, token, limit, mapTrack = (item) => item) {
    const items = []; let url = firstUrl; const visited = new Set()
    while (typeof url === 'string' && url && items.length < limit && visited.size < 20) {
      let endpoint
      try { endpoint = new URL(url) } catch { break }
      if (endpoint.origin !== 'https://api.spotify.com' || endpoint.username || endpoint.password || visited.has(endpoint.href)) break
      visited.add(endpoint.href)
      const data = await fetchJson(endpoint.href, { headers: { Authorization: `Bearer ${token}` }, redirect: 'error' }, 7000)
      if (!Array.isArray(data?.items)) break
      const tracks = data.items.map(mapTrack).filter((track) => track && track.is_playable !== false)
      items.push(...tracks.slice(0, limit - items.length))
      url = data.next
    }
    return items.slice(0, limit)
  }
  async _getSpotifyAlbumInfo(id, limit = MAX_COLLECTION_TRACKS) {
    const token = await this._getSpotifyToken()
    if (!token) return this._getSpotifyEmbedFallback('album', id, limit)
    const data = await fetchJson(`https://api.spotify.com/v1/albums/${id}?market=TR`, { headers: { Authorization: `Bearer ${token}` } }, 7000)
    if (!data?.name) return this._getSpotifyEmbedFallback('album', id, limit)
    const cover = data.images?.[0]?.url || ''; const artist = (data.artists || []).map((a) => normalize(a?.name)).filter(Boolean).join(', ')
    const album = { name: data.name, images: data.images, release_date: data.release_date }
    const mapTrack = (item) => item && spotifyTrack({ ...item, album }, cover, data.name)
    const tracks = await this._getSpotifyCollectionTracks(data.tracks, token, limit, mapTrack)
    return { type: 'album', spotify_id: id, title: normalize(data.name), artist, cover_url: cover, release_date: normalize(data.release_date).slice(0, 10), track_count: tracks.length, tracks }
  }
  async _getSpotifyPlaylistInfo(id, limit = MAX_COLLECTION_TRACKS) {
    const token = await this._getSpotifyToken()
    if (!token) return this._getSpotifyEmbedFallback('playlist', id, limit)
    const data = await fetchJson(`https://api.spotify.com/v1/playlists/${id}?market=TR`, { headers: { Authorization: `Bearer ${token}` } }, 7000)
    if (!data?.name) return this._getSpotifyEmbedFallback('playlist', id, limit)
    const mapTrack = (entry) => spotifyTrack(entry?.track, data.images?.[0]?.url || '', data.name)
    const tracks = await this._getSpotifyCollectionTracks(data.tracks, token, limit, mapTrack)
    return { type: 'playlist', spotify_id: id, title: normalize(data.name), description: normalize(data.description), owner: normalize(data.owner?.display_name), cover_url: data.images?.[0]?.url || '', track_count: tracks.length, tracks }
  }
  async _getSpotifyCollectionTracks(collection, token, limit, mapTrack) {
    const firstPage = Array.isArray(collection?.items) ? collection.items : []
    const tracks = firstPage.map(mapTrack).filter((track) => track && track.is_playable !== false).slice(0, limit)
    if (collection?.next && tracks.length < limit) {
      tracks.push(...await this._getAllSpotifyPages(collection.next, token, limit - tracks.length, mapTrack))
    }
    return tracks
  }

  async _getSpotifyEmbedFallback(type, id, limit = MAX_COLLECTION_TRACKS) {
    const html = await fetchText(`https://open.spotify.com/embed/${type}/${id}`, { headers: { 'User-Agent': UA } }, 6000)
    const match = html?.match(/<script id="__NEXT_DATA__" type="application\/json">(.+?)<\/script>/s)
    if (!match) return { type: 'unknown', error: `Spotify ${type} çözülemedi` }
    try {
      const entity = JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity || {}
      const title = normalize(entity.name); if (!title) throw new Error('missing entity')
      const cover = entity.images?.[0]?.url || entity.coverArt?.sources?.[0]?.url || ''
      const tracks = (entity.trackList || entity.tracks?.items || []).map((entry) => {
        const item = entry?.track || entry; const trackTitle = normalize(item?.name || item?.title)
        const artist = Array.isArray(item?.artists) ? item.artists.map((a) => normalize(a?.name)).filter(Boolean).join(', ') : normalize(item?.subtitle || 'Various Artists')
        const sourceId = normalize(item?.id || item?.uri).replace(/^spotify:track:/, '')
        if (!trackTitle || !artist) return null
        const duration = spotifyEmbedDurationSeconds(item?.duration_ms ?? item?.duration)
        return { id: generateTrackId('spotify', sourceId, artist, trackTitle, title), source: 'spotify', source_id: sourceId, spotify_id: sourceId || null, title: trackTitle, artist, album: title, duration, duration_str: formatDuration(duration), cover_url: cover, spotify_url: sourceId ? `https://open.spotify.com/track/${sourceId}` : '' }
      }).filter(Boolean).slice(0, limit)
      return { type, spotify_id: id, title, cover_url: cover, track_count: tracks.length, tracks }
    } catch { return { type: 'unknown', error: `Spotify ${type} çözülemedi` } }
  }
  async getTrending() {
    const now = Date.now()
    if (this._trendingCache && now - this._trendingCacheTime < TRENDING_CACHE_TTL_MS) return this._trendingCache
    if (this._trendingCache) {
      if (!this._trendingPromise) {
        this._trendingPromise = this._refreshTrending()
          .catch(() => this._trendingCache)
          .finally(() => { this._trendingPromise = null })
      }
      return this._trendingCache
    }
    if (!this._trendingPromise) this._trendingPromise = this._refreshTrending().finally(() => { this._trendingPromise = null })
    return this._trendingPromise
  }

  async _refreshTrending() {
    // Embed sayfası sıralamanın tamamını, liste sayfası parça kapaklarını ve albümleri verir.
    const [embed, html, featured] = await Promise.all([
      this._getSpotifyEmbedFallback('playlist', TURKEY_CHART_ID, TURKEY_CHART_SIZE),
      fetchText(`https://open.spotify.com/playlist/${TURKEY_CHART_ID}`),
      this._getFeaturedPlaylists(),
    ])
    const pageTracks = new Map(spotifyPlaylistPageTracks(html, TURKEY_CHART_ID).map((item) => [item.track.spotify_id, item]))
    const rankedTracks = new Map()
    for (const track of embed.tracks || []) {
      const id = track.spotify_id
      if (!SPOTIFY_ID_RE.test(id || '') || rankedTracks.has(id)) continue
      rankedTracks.set(id, pageTracks.get(id)?.track || {
        ...track,
        album: '',
        cover_url: '',
        artist_names: track.artist.split(', ').filter(Boolean),
      })
    }
    const tracks = rankedTracks.size ? [...rankedTracks.values()] : [...pageTracks.values()].map(({ track }) => track)
    if (!tracks.length) {
      const error = new Error('Spotify Türkiye Top 50 listesi şu anda yüklenemiyor.')
      error.statusCode = 502
      error.code = 'TURKEY_CHART_UNAVAILABLE'
      throw error
    }
    const artistIds = new Map()
    for (const track of tracks) {
      const credits = pageTracks.get(track.spotify_id)?.credits || track.artist_names.map((name) => ({ name }))
      for (const { id, name } of credits) {
        if (artistIds.has(name) || artistIds.size < HOME_ARTIST_LIMIT) {
          artistIds.set(name, artistIds.get(name) || id)
        }
      }
    }
    const portraits = await Promise.all([...artistIds].map(async ([name, id]) => [name, id ? await spotifyArtistPortrait(id) : '']))
    this._trendingCache = {
      trending_tracks: tracks,
      artist_portraits: Object.fromEntries(portraits.filter(([, url]) => url)),
      featured_playlists: featured,
      source: 'spotify-chart-tr',
      updated_at: new Date().toISOString(),
    }
    this._trendingCacheTime = Date.now()
    return this._trendingCache
  }

  async _getFeaturedPlaylists() {
    const playlists = await Promise.all(FEATURED_PLAYLISTS.map(async ({ id, description }) => {
      const { title, cover_url, track_count } = await this._getSpotifyEmbedFallback('playlist', id, 1)
      if (!title || !cover_url || !track_count) return null
      return { id, title, description, cover_url, spotify_url: `https://open.spotify.com/playlist/${id}` }
    }))
    return playlists.filter(Boolean)
  }

  clearTrendingCache() { this._trendingCache = null; this._trendingCacheTime = 0; this._trendingPromise = null }
  getStats() { return { search: { ...this._searchStats, cacheEntries: this._searchCache.size }, trendingCached: Boolean(this._trendingCache) } }
}

// SoundCloud arama sonucunu uygulamanın parça biçimine çevirir. id, kaynak+SC ID'sinden
// üretilir; böylece çalındığında eşleşme yok, doğrudan o SC kaydı akıtılır.
function soundcloudTrack(item) {
  if (!item?.id || !item?.title) return null
  const title = normalize(item.title)
  const artist = normalize(item.user) || 'SoundCloud'
  const duration = Math.max(0, Math.round(Number(item.duration) || 0))
  const sourceId = String(item.id)
  return {
    id: generateTrackId('soundcloud', sourceId, artist, title), source: 'soundcloud', source_id: sourceId,
    spotify_id: null, title, artist, album: 'SoundCloud', duration, duration_str: formatDuration(duration),
    cover_url: item.artwork_url || '', preview_url: '', release_date: '', spotify_url: '',
    is_playable: true,
  }
}

// YouTube başlıkları "Sanatçı - Şarkı (Official Video)" biçimindedir; sanatçı ve şarkı
// adı buradan ayrıştırılır. Ayraç yoksa kanal adı ("X - Topic", "XVEVO" temizlenmiş)
// sanatçı olur. Kapak olarak video küçük resmi (mqdefault: 16:9, bantsız) kullanılır.
function parseYouTubeTitle(rawTitle, channel) {
  let text = normalize(rawTitle)
  text = text.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
  const pipeCut = text.split(/\s+\|\s+/)[0].trim()
  if (pipeCut.length >= 3) text = pipeCut
  let artist = ''
  let title = text
  const parts = text.split(/\s+[-–—]\s+/)
  if (parts.length >= 2 && parts[0].trim().length >= 2) {
    artist = parts[0].trim()
    title = parts.slice(1).join(' - ').trim()
  }
  title = title
    .replace(/\((?:[^()]*\b(?:official\s+)?(?:music\s+)?(?:video|audio|lyrics?|visualizer|visualiser|MV|HD|4K)\b[^()]*)\)/gi, '')
    .replace(/\[(?:[^\[\]]*\b(?:official\s+)?(?:music\s+)?(?:video|audio|lyrics?|visualizer|visualiser|MV|HD|4K)\b[^\[\]]*)\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*[#＃](?:shorts?|ytshorts?|music|song|viral|fyp)\b/gi, '')
    .replace(/\s+#\w+(?:\s+#\w+)*$/u, '')
    .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '')
    .trim()
  if (!artist) {
    artist = normalize(channel)
      .replace(/\s*-\s*Topic$/i, '')
      .replace(/VEVO$/i, '')
      .replace(/\s*\bofficial\b.*$/i, '')
      .trim() || 'YouTube'
  }
  if (!title) title = text
  return { artist, title }
}

function youtubeTrack(item) {
  if (!item?.id || !item?.title) return null
  const sourceId = String(item.id)
  const { artist, title: parsedTitle } = item.isMusicTrack
    ? { artist: item.artists.join(', '), title: item.title }
    : parseYouTubeTitle(item.title, item.channel)
  const title = !item.isMusicTrack && isDanceVideo(item.title) && !isDanceVideo(parsedTitle)
    ? `${parsedTitle} (Dans Videosu)`
    : parsedTitle
  const duration = Math.max(0, Math.round(Number(item.duration) || 0))
  const track = {
    id: generateTrackId('youtube', sourceId, artist, title), source: 'youtube', source_id: sourceId,
    spotify_id: null, title, display_title: compactDisplayTitle(title), artist, album: item.album || 'YouTube', duration, is_short: Boolean(item.is_short || (duration > 0 && duration < 30)), duration_str: formatDuration(duration),
    cover_url: `https://i.ytimg.com/vi/${sourceId}/mqdefault.jpg`, preview_url: '', release_date: '', spotify_url: '',
    is_playable: true, is_music_track: item.isMusicTrack === true,
  }
  youtubeSearchMetadata.set(track, {
    title: item.title,
    channel: item.channel,
    channelId: item.channel_id || '',
    views: Number(item.views) || 0,
    verified: item.verified === true,
    isMusicTrack: item.isMusicTrack === true,
  })
  return track
}

export const spotifyService = new SpotifyService()
