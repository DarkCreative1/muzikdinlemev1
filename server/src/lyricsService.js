import { runProviderWork } from './workBudget.js'

import { searchYouTubeMusicTracks } from './youtubeSearch.js'

const SYNCED_CACHE_TTL = 24 * 60 * 60_000
const PLAIN_CACHE_TTL = 5 * 60_000
const cache = new Map()
const inFlight = new Map()
const RE_FEATURING = /\((?:feat\.?|ft\.?|featuring|with)\s+[^)]*\)|\s+[-–—]\s+(?:feat\.?|ft\.?|featuring)\s+.+$/giu
const RE_VIDEO_LABEL = /\s*[([{]\s*(?:(?:official\s+)?(?:music\s+video|lyric\s+video|video|audio|lyrics?|visuali[sz]er))\s*[)\]}]\s*$/iu
const LRC_TIMESTAMPS = /^(?:\[\d+:[0-5]?\d(?:[.:]\d{1,3})?\]\s*)+/
const LRC_TIMESTAMP_CUE = /\[\d+:[0-5]?\d(?:[.:]\d{1,3})?\]/g
const LYRICS_TIMEOUT_MS = 2500
const MAX_DURATION_DIFFERENCE = 2
const MAX_YOUTUBE_LEAD_IN_SECONDS = 8

async function fetchJson(url) {
  try {
    const response = await fetch(url, { headers: { 'User-Agent': 'Wavebox/1.0' }, signal: AbortSignal.timeout(LYRICS_TIMEOUT_MS) })
    if (!response.ok) {
      response.body?.cancel().catch(() => {})
      return [400, 404, 422].includes(response.status) ? {} : null
    }
    return await response.json()
  } catch {
    return null
  }
}
function cleanName(value) {
  return String(value || '').normalize('NFKC').replace(RE_FEATURING, '').replace(/\s+/g, ' ').trim()
}

const cleanTrackName = (value) => cleanName(value).replace(RE_VIDEO_LABEL, '').replace(/[!?.]+$/u, '').trim()
const matchKey = (value) => value.toLowerCase().replace(/i\u0307|ı/g, 'i')

function timedLyrics(record) {
  const lyrics = record?.syncedLyrics
  if (typeof lyrics !== 'string') return ''
  return lyrics.split(/\r?\n/).some((line) => {
    const text = line.trim()
    return LRC_TIMESTAMPS.test(text) && text.replace(LRC_TIMESTAMPS, '').trim()
  }) ? lyrics : ''
}

function timedLyricsQuality(lyrics) {
  let lineCount = 0
  let cueCount = 0
  let contentCharacters = 0
  for (const line of String(lyrics || '').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!LRC_TIMESTAMPS.test(trimmed)) continue
    const text = trimmed.replace(LRC_TIMESTAMPS, '').replace(/\s+/gu, ' ').trim()
    if (!text) continue
    lineCount += 1
    cueCount += trimmed.match(LRC_TIMESTAMP_CUE)?.length || 0
    contentCharacters += text.length
  }
  return { lineCount, cueCount, contentCharacters }
}

function preferRecording(candidate, current) {
  if (!current) return true
  if (candidate.albumMatches !== current.albumMatches) return candidate.albumMatches
  if (candidate.contentCharacters !== current.contentCharacters) return candidate.contentCharacters > current.contentCharacters
  if (candidate.cueCount !== current.cueCount) return candidate.cueCount > current.cueCount
  if (candidate.lineCount !== current.lineCount) return candidate.lineCount > current.lineCount
  if (candidate.difference !== current.difference) return candidate.difference < current.difference
  return candidate.lyrics.length > current.lyrics.length
}

function youtubeLeadInSeconds(records, title, artist, album, playbackDuration, source, sourceId, catalogDuration) {
  if (!Array.isArray(records) || !playbackDuration) return 0
  const requestedArtist = matchKey(cleanName(artist))
  const matches = records.filter((record) => {
    const duration = Number(record?.duration)
    const titleMatches = matchKey(cleanTrackName(record?.title)) === matchKey(title)
    const artists = String(record?.channel || '').split(/\s*,\s*/u).map((name) => matchKey(cleanName(name)))
    return titleMatches && artists.includes(requestedArtist) && Number.isFinite(duration) && duration > 0
  })
  if (!matches.length) return 0
  if (source === 'youtube' && matches.some((record) => String(record.id) === String(sourceId))) return 0
  const albumMatches = matches.filter((record) => matchKey(cleanName(record.album)) === matchKey(album))
  const candidates = albumMatches.length ? albumMatches : matches
  const referenceDuration = source === 'youtube' || !catalogDuration ? playbackDuration : catalogDuration
  const reference = [...candidates].sort((first, second) => (
    Math.abs(Number(first.duration) - referenceDuration) - Math.abs(Number(second.duration) - referenceDuration)
  ))[0]
  const leadIn = source === 'youtube'
    ? Math.round(playbackDuration - Number(reference.duration))
    : Math.abs(Number(reference.duration) - catalogDuration) <= MAX_DURATION_DIFFERENCE
      ? Math.round(playbackDuration - catalogDuration)
      : 0
  return leadIn > 0 && leadIn <= MAX_YOUTUBE_LEAD_IN_SECONDS ? leadIn : 0
}

function findTimedRecording(records, title, artist, album, seconds) {
  if (!Array.isArray(records) || !seconds) return null
  let best = null
  for (const record of records) {
    const duration = Number(record?.duration)
    const difference = Math.abs(duration - seconds)
    if (!Number.isFinite(duration) || duration <= 0 || difference > MAX_DURATION_DIFFERENCE) continue
    if (matchKey(cleanTrackName(record.trackName || record.name)) !== matchKey(title) || matchKey(cleanName(record.artistName)) !== matchKey(artist)) continue
    const lyrics = timedLyrics(record)
    if (!lyrics) continue
    const albumMatches = Boolean(album) && matchKey(cleanName(record.albumName)) === matchKey(album)
    const candidate = { difference, albumMatches, lyrics, plain: record.plainLyrics || '', ...timedLyricsQuality(lyrics) }
    if (preferRecording(candidate, best)) best = candidate
  }
  return best
}

function exactTimedRecording(record, title, artist, album, seconds) {
  if (!record) return null
  const lyrics = timedLyrics(record)
  if (!lyrics) return null
  const duration = Number(record.duration)
  const difference = Number.isFinite(duration) && duration > 0 ? Math.abs(duration - seconds) : Number.POSITIVE_INFINITY
  if (seconds && Number.isFinite(difference) && difference > MAX_DURATION_DIFFERENCE) return null
  return {
    difference,
    albumMatches: Boolean(album) && matchKey(cleanName(record.albumName)) === matchKey(album),
    lyrics,
    plain: record.plainLyrics || '',
    ...timedLyricsQuality(lyrics),
    trackName: title,
    artistName: artist,
  }
}

class LyricsService {
  async getLyrics(trackTitle, artist, duration = 0, album = '', source = '', sourceId = '', catalogDuration = 0) {
    const cleanTitle = cleanTrackName(trackTitle)
    const cleanArtist = cleanName(artist)
    const cleanAlbum = cleanName(album)
    if (!cleanTitle || !cleanArtist) return { found: false, synced: false, lyrics: '', plain: '', message: 'Şarkı adı ve sanatçı gerekli.' }
    const requestedDuration = Number(duration)
    const seconds = Number.isFinite(requestedDuration) ? Math.max(0, Math.round(requestedDuration)) : 0
    const requestedCatalogDuration = Number(catalogDuration)
    const catalogSeconds = Number.isFinite(requestedCatalogDuration) ? Math.max(0, Math.round(requestedCatalogDuration)) : 0
    const normalizedSource = String(source || '').trim().toLowerCase()
    const normalizedSourceId = String(sourceId || '').trim()
    const key = JSON.stringify([matchKey(cleanArtist), matchKey(cleanTitle), matchKey(cleanAlbum), seconds, catalogSeconds, normalizedSource, normalizedSourceId])
    const cached = cache.get(key)
    if (cached && Date.now() < cached.expiresAt) return cached.value
    const pending = inFlight.get(key)
    if (pending) return pending

    const lookup = runProviderWork(async () => {
      const params = new URLSearchParams({ track_name: cleanTitle, artist_name: cleanArtist })
      const signature = new URLSearchParams(params)
      if (seconds) signature.set('duration', String(seconds))
      if (cleanAlbum) signature.set('album_name', cleanAlbum)
      const exactRequest = fetchJson(`https://lrclib.net/api/get?${signature}`)
      const plainRequest = fetchJson(`https://api.lyrics.ovh/v1/${encodeURIComponent(cleanArtist)}/${encodeURIComponent(cleanTitle)}`)
      const needsYouTubeMatch = normalizedSource === 'youtube' && normalizedSourceId
        || catalogSeconds > 0 && seconds > catalogSeconds && seconds - catalogSeconds <= MAX_YOUTUBE_LEAD_IN_SECONDS
      const youtubeMusicRequest = needsYouTubeMatch
        ? searchYouTubeMusicTracks(`${cleanArtist} ${cleanTitle}`, { limit: 20, timeoutMs: 1800 }).catch(() => [])
        : Promise.resolve([])
      const [exact, youtubeMusicRecords] = await Promise.all([exactRequest, youtubeMusicRequest])
      const syncOffsetSeconds = needsYouTubeMatch
        ? youtubeLeadInSeconds(youtubeMusicRecords, cleanTitle, cleanArtist, cleanAlbum, seconds, normalizedSource, normalizedSourceId, catalogSeconds)
        : 0
      const recordDuration = Number(exact?.duration)
      const durationMatches = !seconds || !recordDuration || Math.abs(recordDuration - seconds) <= MAX_DURATION_DIFFERENCE
      const instrumental = durationMatches && exact?.instrumental === true
      const exactRecording = durationMatches
        ? exactTimedRecording({ ...exact, trackName: exact?.trackName || cleanTitle, artistName: exact?.artistName || cleanArtist, albumName: exact?.albumName || cleanAlbum }, cleanTitle, cleanArtist, cleanAlbum, seconds)
        : null
      let syncedRecording = exactRecording
      let plain = exact?.plainLyrics || ''
      let cacheable = exact !== null
      if (seconds && !instrumental) {
        const candidates = await fetchJson(`https://lrclib.net/api/search?${params}`)
        const match = findTimedRecording(candidates, cleanTitle, cleanArtist, cleanAlbum, seconds)
        if (match && preferRecording(match, syncedRecording)) syncedRecording = match
        cacheable = candidates !== null
      }

      const synced = syncedRecording?.lyrics || ''
      if (syncedRecording?.plain) plain = syncedRecording.plain
      let source = 'LRCLIB'
      if (!synced && !plain && !instrumental) {
        plain = (await plainRequest)?.lyrics || ''
        source = 'LyricsOVH'
      }
      const resolvedResult = synced || plain ? {
        found: true, synced: Boolean(synced), lyrics: synced || plain, plain, source, syncOffsetSeconds,
      } : {
        found: false, synced: false, lyrics: '', plain: '', message: 'Bu parça için şarkı sözü bulunamadı.',
      }
      if (resolvedResult.found && cacheable) {
        const ttl = synced ? SYNCED_CACHE_TTL : PLAIN_CACHE_TTL
        cache.set(key, { expiresAt: Date.now() + ttl, value: resolvedResult })
        if (cache.size > 500) cache.delete(cache.keys().next().value)
      }
      return resolvedResult
    })
    inFlight.set(key, lookup)
    try {
      return await lookup
    } finally {
      if (inFlight.get(key) === lookup) inFlight.delete(key)
    }
  }
}
export const lyricsService = new LyricsService()
