import path from 'node:path'
import fs from 'node:fs'
import { PassThrough, Readable } from 'node:stream'
import { DOWNLOADS_DIR, MAX_CACHE_BYTES, MAX_DOWNLOAD_BYTES, MAX_CONCURRENT_DOWNLOADS, MAX_PENDING_DOWNLOADS, PIPED_API_URLS } from './config.js'
import { saveOrUpdateTrack, markTrackDownloadMissing, markTrackR2Stored, clearTrackR2Key, getTrack } from './db.js'
import { searchDeezerTracks, getDeezerTrackStream, hasDeezerAuth } from './deezerService.js'
import { searchYouTubeMusicTracks, searchYouTubeTracks, fetchPipedStream } from './youtubeSearch.js'
import { isDanceVideo } from './searchFilters.js'
import { fetchRapidCandidates, rapidEnabled } from './rapidApi.js'
import { searchSoundCloudTracks, getSoundCloudFullStream } from './soundcloudService.js'
import { createSoundCloudHlsAudio } from './soundcloudHls.js'
import { createDeezerDecryptor } from './deezerDecrypt.js'
import { uploadFile, isR2Enabled, getObject, probeR2, keyFor } from './r2Storage.js'
import { activeDownloads, setDownloadState, setTerminalState } from './downloadState.js'
import { rustGatewayEndpointUrl, rustYtdlmGateway } from './rustYtdlmGateway.js'
import { fetchProviderMedia, requestMedia } from './providerMedia.js'

export { activeDownloads }
const activeDirectPipes = new Map()
const activeFollowAttachers = new Map()
const activeDirectStreams = new Set()
const activeDirectReplayBuffers = new Map()
const AUDIO_EXTS = ['.m4a', '.mp3', '.mp4', '.webm', '.opus', '.aac', '.wav']
const GENERIC_ARTISTS = new Set(['spotify', 'search result', 'various artists', 'various', 'unknown artist', 'unknown', 'sanatçı'])
const FOLLOW_POLL_MS = 120
// Bekleyen her dinleyici 10 ms'de ayrı disk yoklamasın; yüksek fan-out'ta fs işini N*10/s'ye düşürür.
const FOLLOW_INITIAL_POLL_MS = 100
const FOLLOW_CHUNK_BYTES = 512 * 1024
const DIRECT_REPLAY_BUFFER_BYTES = 128 * 1024
const DIRECT_REPLAY_FILE_CHUNK_BYTES = 64 * 1024
const FOLLOW_STALL_MS = 45_000
const FOLLOW_MAX_RESTARTS = 2
const FOLLOW_MIN_RESTART_MS = 1_500
const PRIORITY_EXTRA_SLOTS = 2
const PRELOAD_SPACING_MS = 1_500
// Provider search and first-byte setup can take longer than a fast cache hit.
const STREAM_FORMAT_WAIT_MS = 60_000
// Bir indirme en fazla ~10 dk sürer; 1 saatten eski .part dosyaları ölü kalıntıdır.
const STALE_PART_MS = 60 * 60_000
const EBML_SEGMENT_ID = Buffer.from([0x18, 0x53, 0x80, 0x67])
const EBML_INFO_ID = Buffer.from([0x15, 0x49, 0xa9, 0x66])
const EBML_SEEK_HEAD_ID = Buffer.from([0x11, 0x4d, 0x9b, 0x74])
const EBML_TIMECODE_SCALE_ID = Buffer.from([0x2a, 0xd7, 0xb1])
const EBML_DURATION_ID = Buffer.from([0x44, 0x89])
const webmDurationCache = new Map()

function ebmlIdLength(firstByte) {
  if (!firstByte) return 0
  let marker = 0x80
  let length = 1
  while ((firstByte & marker) === 0 && length <= 4) {
    marker >>= 1
    length += 1
  }
  return length <= 4 ? length : 0
}

function readEbmlSize(buffer, offset) {
  const firstByte = buffer[offset]
  if (!firstByte) return null
  let marker = 0x80
  let length = 1
  while ((firstByte & marker) === 0 && length <= 8) {
    marker >>= 1
    length += 1
  }
  if (length > 8 || offset + length > buffer.length) return null
  let value = BigInt(firstByte & (marker - 1))
  for (let index = 1; index < length; index += 1) value = (value << 8n) | BigInt(buffer[offset + index])
  const unknown = value === (1n << BigInt(7 * length)) - 1n
  if (!unknown && value > BigInt(Number.MAX_SAFE_INTEGER)) return null
  return { length, value: unknown ? 0 : Number(value), unknown }
}

function writeEbmlSize(value, minimumLength = 1) {
  const size = BigInt(value)
  let length = minimumLength
  while (length <= 8 && size > (1n << BigInt(7 * length)) - 2n) length += 1
  if (length > 8) return null
  let encoded = size | (1n << BigInt(7 * length))
  const result = Buffer.alloc(length)
  for (let index = length - 1; index >= 0; index -= 1) {
    result[index] = Number(encoded & 0xffn)
    encoded >>= 8n
  }
  return result
}

function readEbmlElement(buffer, offset) {
  const idLength = ebmlIdLength(buffer[offset])
  if (!idLength || offset + idLength >= buffer.length) return null
  const sizeOffset = offset + idLength
  const size = readEbmlSize(buffer, sizeOffset)
  if (!size) return null
  const dataOffset = sizeOffset + size.length
  const end = size.unknown ? buffer.length : dataOffset + size.value
  if (end > buffer.length) return null
  return { id: buffer.subarray(offset, sizeOffset), size, sizeOffset, dataOffset, end, offset }
}

function findEbmlChild(buffer, start, end, id) {
  let offset = start
  while (offset < end) {
    const element = readEbmlElement(buffer, offset)
    if (!element || element.end > end) return null
    if (element.id.equals(id)) return element
    if (element.size.unknown || element.end <= offset) return null
    offset = element.end
  }
  return null
}

function readEbmlUnsigned(buffer, element) {
  if (!element || element.size.unknown || element.size.value < 1 || element.size.value > 8) return 0
  let value = 0n
  for (const byte of buffer.subarray(element.dataOffset, element.end)) value = (value << 8n) | BigInt(byte)
  return Number(value)
}

function withWebmDuration(buffer, durationSeconds) {
  const duration = Number(durationSeconds)
  if (!Buffer.isBuffer(buffer) || !Number.isFinite(duration) || duration <= 0) return null

  const segmentOffset = buffer.indexOf(EBML_SEGMENT_ID)
  if (segmentOffset < 0) return null
  const segment = readEbmlElement(buffer, segmentOffset)
  if (!segment) return null

  let info = null
  let offset = segment.dataOffset
  while (offset < segment.end) {
    const element = readEbmlElement(buffer, offset)
    if (!element) return null
    if (element.id.equals(EBML_SEEK_HEAD_ID)) return null
    if (element.id.equals(EBML_INFO_ID)) { info = element; break }
    if (element.size.unknown || element.end <= offset) return null
    offset = element.end
  }
  if (!info || info.size.unknown) return null

  const timecodeScaleElement = findEbmlChild(buffer, info.dataOffset, info.end, EBML_TIMECODE_SCALE_ID)
  const timecodeScale = readEbmlUnsigned(buffer, timecodeScaleElement) || 1_000_000
  const durationTicks = duration * 1_000_000_000 / timecodeScale
  const existingDuration = findEbmlChild(buffer, info.dataOffset, info.end, EBML_DURATION_ID)
  if (existingDuration) {
    if (existingDuration.size.value !== 8) return null
    const currentDuration = buffer.readDoubleBE(existingDuration.dataOffset)
    if (Math.abs(currentDuration - durationTicks) < 0.01) return null
    const updated = Buffer.from(buffer)
    updated.writeDoubleBE(durationTicks, existingDuration.dataOffset)
    return updated
  }

  const durationElement = Buffer.alloc(11)
  EBML_DURATION_ID.copy(durationElement, 0)
  durationElement[2] = 0x88
  durationElement.writeDoubleBE(durationTicks, 3)
  const infoPayload = Buffer.concat([buffer.subarray(info.dataOffset, info.end), durationElement])
  const encodedInfoSize = writeEbmlSize(infoPayload.length, info.size.length)
  if (!encodedInfoSize || encodedInfoSize.length !== info.size.length) return null
  const updatedInfo = Buffer.concat([EBML_INFO_ID, encodedInfoSize, infoPayload])
  const delta = updatedInfo.length - (info.end - info.offset)
  const updated = Buffer.concat([
    buffer.subarray(0, info.offset),
    updatedInfo,
    buffer.subarray(info.end),
  ])

  if (!segment.size.unknown) {
    const encodedSegmentSize = writeEbmlSize(segment.size.value + delta, segment.size.length)
    if (!encodedSegmentSize || encodedSegmentSize.length !== segment.size.length) return null
    encodedSegmentSize.copy(updated, segment.sizeOffset)
  }
  return updated
}

function ensureCachedWebmDuration(file, durationSeconds) {
  const stat = fs.statSync(file)
  const cacheKey = `${stat.size}:${stat.mtimeMs}:${Number(durationSeconds) || 0}`
  if (webmDurationCache.get(file) === cacheKey) return 0

  const original = fs.readFileSync(file)
  const patched = withWebmDuration(original, durationSeconds)
  if (!patched) {
    webmDurationCache.set(file, cacheKey)
    return 0
  }

  const temp = `${file}.duration.part`
  const backup = `${file}.duration.bak`
  fs.writeFileSync(temp, patched)
  try {
    fs.renameSync(file, backup)
    try {
      fs.renameSync(temp, file)
      fs.rmSync(backup, { force: true })
    } catch (error) {
      try { if (!fs.existsSync(file) && fs.existsSync(backup)) fs.renameSync(backup, file) } catch {}
      throw error
    }
  } finally {
    fs.rmSync(temp, { force: true })
  }
  const updatedStat = fs.statSync(file)
  webmDurationCache.set(file, `${updatedStat.size}:${updatedStat.mtimeMs}:${Number(durationSeconds) || 0}`)
  return updatedStat.size - stat.size
}

export function createRustPlaybackStream(videoId, options = {}) {
  const controller = new AbortController()
  const parentSignal = options.signal
  const abortFromParent = () => controller.abort(parentSignal.reason || new Error('Rust playback was cancelled.'))
  const removeParentAbort = () => parentSignal?.removeEventListener('abort', abortFromParent)
  if (parentSignal?.aborted) abortFromParent()
  else parentSignal?.addEventListener('abort', abortFromParent, { once: true })

  const readable = Readable.from((async function* () {
    let source
    try {
      if (controller.signal.aborted) throw controller.signal.reason
      const gatewayUrl = await rustYtdlmGateway.start()
      const streamUrl = rustGatewayEndpointUrl(gatewayUrl, 'stream')
      streamUrl.searchParams.set('v', videoId)
      streamUrl.searchParams.set('itag', String(options.itag || 251))
      streamUrl.searchParams.set('guest', options.guest === false ? '0' : '1')
      const headers = process.env.YTDLM_API_KEY ? { 'x-api-key': process.env.YTDLM_API_KEY } : undefined
      const response = await fetch(streamUrl, { headers, redirect: 'error', signal: controller.signal })
      if (!response.ok || !response.body) {
        try { await response.body?.cancel() } catch {}
        throw new Error(`Rust ytdlm serve returned HTTP ${response.status}.`)
      }
      source = Readable.fromWeb(response.body)
      for await (const chunk of source) yield chunk
    } finally {
      if (source && !source.destroyed) source.destroy()
      if (!controller.signal.aborted) controller.abort()
      removeParentAbort()
    }
  })(), { highWaterMark: options.highWaterMark })
  readable.once('close', () => {
    if (!controller.signal.aborted) controller.abort()
    removeParentAbort()
  })
  return readable
}

function rememberDirectPlaybackChunk(trackId, chunk) {
  const replay = activeDirectReplayBuffers.get(trackId)
  if (!replay || replay.overflowed) return
  replay.bytes += chunk.length
  if (replay.bytes > DIRECT_REPLAY_BUFFER_BYTES) {
    replay.overflowed = true
    replay.chunks.length = 0
    return
  }
  replay.chunks.push(Buffer.from(chunk))
}

export function sanitizeFilename(name) {
  return String(name || '').replace(/[\u0000-\u001f\u007f\\/*?:"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)
}
function tokenize(value) {
  // Türkçe "İ" lowercase'i JS'te "i" + combining dot verir; tek "i"ye indir.
  // ç/ş/ü/ö dönüşümü BURADA YAPILMAZ: "ölür"~"olur", "gül"~"gul" gibi farklı kelimeler
  // aynı token'a düşüp yanlış parça seçtirir. O varyasyonlar normalizeTr ile BONUS olarak işlenir.
  let s = String(value || '').toLowerCase()
  s = s.replace(/i[\u0300-\u036f]+/g, 'i')
  s = s.normalize('NFKC')
  return s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(/\s+/).filter(Boolean)
}
// Türkçe karakter varyasyonlarını birleştirir ("Şebnem"~"Sebnem", "İsyan"~"Isyan").
// Sadece BONUS eşleşmede kullanılır – ana eşleşme orijinal tokenlarla yapılır.
function normalizeTr(value) {
  // Önce küçük harfe in: büyük Türkçe harfler (Ç, Ş, İ...) aşağıdaki eşlemelere
  // girmez; lowercase sonrası "i̇" combining dot'u da aynı adımda temizlenir.
  return String(value || '').toLowerCase()
    .replace(/ç/g, 'c').replace(/ğ/g, 'g').replace(/ı/g, 'i')
    .replace(/ö/g, 'o').replace(/ş/g, 's').replace(/ü/g, 'u')
    .replace(/i[\u0300-\u036f]+/g, 'i')
}
const recordingKey = (value) => tokenize(value).join(' ')
const VIDEO_LABEL = /\s*(?:[([{]\s*|[-–—|]\s*)(?:(?:official\s+)?(?:music\s+video|video|audio|visuali[sz]er)|resm[iî]\s+klip)\s*[)\]}]?\s*$/iu

function matchesRecording(candidate, track, duration, artists, video = false) {
  const expected = Number(duration)
  const seconds = Number(candidate.duration)
  if (expected >= 30 && (!seconds || Math.abs(seconds - expected) > Math.max(4, expected * 0.04))) return false

  const artist = recordingKey(track.artist)
  const primaryArtist = recordingKey(String(track.artist || '').split(/,\s+/u)[0])
  const knownArtist = (name) => name === artist || name === primaryArtist
  const titleKey = recordingKey(track.title)
  if (video && isDanceVideo(candidate.title) && !isDanceVideo(track.title)) return false
  const candidateTitle = video ? String(candidate.title || '').replace(VIDEO_LABEL, '') : candidate.title
  if (!titleKey) return false
  if (recordingKey(candidateTitle) === titleKey) {
    return !artist || GENERIC_ARTISTS.has(artist) || artists.some((name) => knownArtist(recordingKey(name)))
  }
  if (!video || !artist) return false
  const parts = String(candidateTitle || '').split(/\s+[-–—|:]\s+/u)
  const credit = recordingKey(parts[0])
  return knownArtist(credit) && recordingKey(parts.slice(1).join(' ')) === titleKey
}
const BAD_TITLE_RE = /preview|teaser|\bloop\b|1 hour|10 hours|karaoke|sped ?up|speed ?up|slowed|instrumental|radio edit|\bremix\b|\bcover\b|\bacoustic\b|\bconcert\b|akustik|lyrics|sözleri|sözler/i
// Parantez/tire/boşluk ile ayrılmış net "yanlış versiyon" işaretleri: asla seçilmez.
// Örn. "Gülpembe (cover)", "Blinding Lights Hardstyle Remix" (tiresiz!), "Dibine Kadar (Performans)".
// isWanted koruması: aranan title'da aynı kelime geçiyorsa (ör. "Live Forever", "Mendil (Hardstyle Remix)") serbesttir.
const HARD_BLOCK_RE = /(?:[-([/]\s*|\b(?:hardstyle\s+)?)(slowed|sped ?up|speed ?up|remix|cover|live|karaoke|acoustic|instrumental|reverb|concert|loop|1 ?hour|10 ?hours|radio ?edit|preview|teaser|dj ?mix|mashup|performans|canlı|boosted|\bmix\b|fancam|fan ?cam|konser|seyirci|stage ?mix|lansman|showcase)\b|\d+\s*bpm\s*mix\b/i
const GOOD_TITLE_RE = /official (audio|video)|official|full (song|version|track)|lyrics|lyric/i
// Kaynak bazlı skorlama ayarları — her kaynağın doğası farklı:
// - YouTube: başlıklar kalabalık (sanatçı+parantezler), kanal sinyali var, cover/lyrics spam'i yoğun → katı.
// - Deezer: resmi katalog, başlık kısa (sanatçı ayrı alanda), cover yok ama aynı isimli farklı sanatçı
//   şarkıları olabilir → tek-token kırpma daha yumuşak, cover cezası hafif, sanatçı alanı bonus.
// - SoundCloud: remix/cover/dj-mix dolu, en az güvenilir → en yüksek eşik, son çare.
const SOURCE_CFG = {
  youtube: { singleTokenCap: 15, coverPenalty: 25, channelBonus: 15, artistBonus: 0, threshold: 60, minCoverage: 0.35, fallbackScore: 85, fallbackCoverage: 0.6 },
  deezer: { singleTokenCap: 25, coverPenalty: 10, channelBonus: 0, artistBonus: 15, threshold: 55, minCoverage: 0.35 },
  soundcloud: { singleTokenCap: 15, coverPenalty: 25, channelBonus: 15, artistBonus: 0, threshold: 60, minCoverage: 0.4 },
}
export function pickBestCandidate(candidates, artist, title, expectedDuration = 0, source = 'youtube') {
  const cfg = SOURCE_CFG[source] || SOURCE_CFG.youtube
  const artistTokens = new Set(tokenize(artist))
  const titleTokens = tokenize(title)
  const titleTokenSet = new Set(titleTokens)
  const allTokens = new Set([...artistTokens, ...titleTokens])
  const expected = Number(expectedDuration) >= 30 ? Number(expectedDuration) : 0
  // "Birileri Var (Hardstyle Remix)" gibi istekler: aranan title'ın KENDİSİNDE yasaklı
  // kelime varsa o kelime aday başlıkta serbesttir (kullanıcı o versiyonu istiyor).
  // "Birileri Var" aranırken remix sürümü yine -999 ile engellenir (yanlış parça koruması).
  // "hardstyle" türü aranırken remix/mix/edit sürümleri kabul edilir (hardstyle remix kültürü).
  const wantedHard = []
  for (const t of titleTokens) {
    if (/(slowed|sped|speed|remix|cover|live|karaoke|acoustic|akustik|instrumental|reverb|concert|loop|hour|radio|preview|teaser|mix|mashup|edit|flip|bootleg|bass|hardstyle|fancam|konser|seyirci|lansman|showcase)/.test(t)) wantedHard.push(t)
  }
  if (titleTokens.some((t) => /hardstyle/.test(t))) wantedHard.push('remix', 'mix', 'edit')
  const isWanted = (w) => wantedHard.some((x) => w.includes(x))
  const BAD_WORDS = ['preview', 'teaser', 'loop', '1 hour', '10 hours', 'karaoke', 'sped up', 'speed up', 'slowed', 'instrumental', 'radio edit', 'remix', 'cover', 'acoustic', 'concert', 'akustik', 'lyrics', 'sözleri', 'sözler']
  let best = null
  let bestScore = -Infinity
  for (const candidate of candidates || []) {
    if (!candidate?.title) continue
    const duration = Number(candidate.duration) || 0
    const normCandTitle = String(candidate.title).normalize('NFKC')
    let score = 0
    if (duration >= 30) {
      if (expected > 0) {
        // Süre, doğru parçanın en güçlü sinyali: kademeli puan.
        // ~1.0 oran resmi parça; 0.45-0.7 arası (remix/cover/farklı parça) zayıf.
        // Oran 0.45'in altındaysa (yarısından kısa/uzun) bu KESİN farklı bir kayıttır
        // (2 dk'luk parçaya 30 dk'luk bölüm videosu, konser kaydı vb.) → sert ceza.
        const ratio = Math.min(duration, expected) / Math.max(duration, expected)
        score += ratio >= 0.95 ? 50 : ratio >= 0.85 ? 35 : ratio >= 0.7 ? 20 : ratio >= 0.45 ? 8 : -40
      } else {
        score += 10
      }
    } else if (duration > 0) {
      score -= 40
    }
    const candidateTokens = new Set(tokenize(candidate.title))
    // Örtüşme SADECE şarkı adı token'larıyla ölçülür. Sanatçı token'ları buraya karışırsa
    // "Sezen Aksu Güllerim Soldu" (sanatçı doğru, şarkı yanlış) yanlışlıkla yüksek puan alır.
    let overlap = 0
    for (const token of candidateTokens) if (titleTokenSet.has(token)) overlap += 1
    const titleCoverage = titleTokens.length ? overlap / titleTokens.length : 0
    // Tek kelimelik şarkı adları ("Sen", "Rüzgar", "Yalan") başlıklarda çok kolay çakışır;
    // coverage 45 puanı onları şişirir. Tek token'lık adlarda coverage katkısı kırpılır.
    let coveragePoints = Math.min(1, titleCoverage) * 45
    if (titleTokens.length === 1) coveragePoints = Math.min(coveragePoints, cfg.singleTokenCap)
    score += coveragePoints
    // Türkçe karakter varyasyonu BONUSU: "Şebnem"~"Sebnem" gibi yazım farkları ana
    // eşleşmeyi kaçırdıysa küçük bir bonus verir. Asla "ölür"~"olur" çakışması yaratmaz
    // (bonus sınırlı + ana eşleşme orijinal tokenlarla yapıldı).
    const normCandidateTokens = new Set(tokenize(normalizeTr(candidate.title)))
    const normTargetTokens = new Set(tokenize(normalizeTr(title)))
    let normOverlap = 0
    for (const token of normCandidateTokens) if (normTargetTokens.has(token)) normOverlap += 1
    const normCoverage = normTargetTokens.size ? normOverlap / normTargetTokens.size : 0
    if (titleCoverage < 0.6 && normCoverage >= 0.6) score += 10
    // Başlık tamamen eşleştiyse güçlü sinyal: "Mendil (Hardstyle Remix)" aranırken
    // SC'deki aynı başlık eşiğe ulaşabilsin. Tek token'lı adlarda verilmez —
    // "Sen" aranırken "Sen Gel Diyorsun" gibi adaylar eşiği delmesin (süre+cap yeterli).
    if (titleTokens.length > 1 && titleTokens.every((t) => candidateTokens.has(t))) score += 10
    if (BAD_WORDS.some((w) => new RegExp(`\\b${w.replace(' ', ' ?')}\\b`, 'i').test(normCandTitle) && !isWanted(w))) score -= 35
    if (GOOD_TITLE_RE.test(candidate.title)) score += 8
    // Başlık "Sanatçı - Şarkı" desenindeyse ve şarkı adı SADECE ilk segmentte (sanatçı
    // pozisyonunda) geçiyorsa, bu başka birinin şarkısıdır: "RÜZGAR - KADINIM" (aradığımız
    // Kolpa'nın "Rüzgar"ı değil). İlk segment dışında hiçbir yerde geçmiyorsa ağır ceza.
    const segments = candidate.title.split(/[-–—]/).map((s) => s.trim()).filter(Boolean)
    if (segments.length > 1 && titleTokenSet.size > 0) {
      const firstSegTokens = new Set(tokenize(segments[0]))
      const laterSegTokens = new Set(tokenize(segments.slice(1).join(' ')))
      const inFirst = [...titleTokenSet].some((t) => firstSegTokens.has(t))
      const inLater = [...titleTokenSet].some((t) => laterSegTokens.has(t))
      // "RÜZGAR - KADINIM"da şarkı adı sanatçı pozisyonunda (ilk segment) ve ikinci segmentte
      // aranan sanatçı yok → başka birinin şarkısı. Ama "Lan - Zeynep Bastık | Lyric Video"
      // formatında şarkı adı doğru pozisyonda, ikinci segmentte aranan sanatçı var → ceza yok.
      if (inFirst && !inLater) {
        const laterHasArtist = segments.slice(1).some((s) => tokenize(s).some((t) => artistTokens.has(t)))
        if (!laterHasArtist) score -= 50
      }
    }
    // Kanal (upload sahibi) sanatçıyla örtüşüyorsa güçlü doğruluk sinyali (YouTube/SoundCloud'da geçerli).
    const channelTokens = tokenize(candidate.channel)
    const channelIsArtist = channelTokens.length > 0 && artistTokens.size > 0 && channelTokens.some((t) => artistTokens.has(t))
    if (channelIsArtist) score += cfg.channelBonus
    // Deezer'da sanatçı ayrı alandadır: user (ana sanatçı) veya contributors (düetler!) aranıyor.
    // "Antidepresan" (Mert Demir + Mabel Matiz düeti) gibi parçalar buradan +bonus alır.
    if (cfg.artistBonus > 0) {
      const names = [candidate.user, ...(candidate.contributors || [])].filter(Boolean)
      const artistMatch = names.some((name) => tokenize(name).some((t) => artistTokens.has(t)))
      if (artistMatch) score += cfg.artistBonus
    }
    // SANATÇI İZİ KONTROLÜ ("bambaşka şarkı çalıyor" düzeltmesi): aranan sanatçının
    // HİÇBİR token'ı adayda yoksa bu büyük ihtimalle aynı adlı BAŞKA bir şarkıdır
    // ("Türkiye", "Deli", "Crush" gibi yaygın adlar). Süre+başlık puanı bile eşiği
    // geçse yanlış parça çalınmasın: sert ceza.
    // Adayın AYRI sanatçı alanı varsa (Deezer: user/contributors) iz SADECE oradan
    // aranır — başlığa bakılmaz. Sanatçı adı şarkı adıyla çakıştığında ("CRUSH" adlı
    // sanatçının "Crush" şarkısı vs Jennifer Paige'in "Crush"ı) başlık izi yanlış
    // sanatçıya da geçer; ayrı alan bu tuzakları kapatır. YouTube'da sanatçı yalnızca
    // başlık/kanalda yazılı olabilir, orada ikisi de geçerlidir.
    const artistIsGeneric = GENERIC_ARTISTS.has(String(artist || '').trim().toLowerCase())
    if (artistTokens.size > 0 && !artistIsGeneric) {
      const hasArtistFields = Boolean(candidate.user || candidate.contributors?.length)
      const traceFields = hasArtistFields
        ? [candidate.user, ...(candidate.contributors || [])]
        : [candidate.title, candidate.channel]
      const normArtistTokens = new Set(tokenize(normalizeTr(artist)))
      const traceTokens = new Set()
      for (const field of traceFields) {
        const text = String(field || '')
        for (const token of tokenize(text)) traceTokens.add(token)
        for (const token of tokenize(normalizeTr(text))) traceTokens.add(token)
      }
      let artistHits = 0
      for (const token of artistTokens) if (traceTokens.has(token)) artistHits += 1
      for (const token of normArtistTokens) if (traceTokens.has(token)) artistHits += 1
      if (artistHits === 0) score -= 60
    }
    // Cover şüphesi: başlıkta sanatçı adı yoksa VE kanal da sanatçı değilse,
    // bu büyük ihtimalle başka birinin cover'ı ("Uğur Özdemir - Sigara" gibi).
    // Resmi parçalarda süre+başlık puanı yine yeter (örn. plak kanalındaki parçalar).
    const titleHasArtist = artistTokens.size > 0 && tokenize(candidate.title).some((t) => artistTokens.has(t))
    // Sanatçı bilgisi YOKSA cover tespiti yapılamaz (karşılaştırılacak isim yok):
    // "Mendil (Hardstyle Remix)" gibi sanatçısız aramalarda haksız ceza verilmez.
    if (artistTokens.size > 0 && !titleHasArtist && !channelIsArtist) score -= cfg.coverPenalty
    // Şarkı adı başlıkta hiç geçmiyorsa: kanal sanatçı olsa bile yanlış parça olabilir
    // ("Tarkan" kanalında "Kuzu Kuzu" videosu – aranan "Dudu" değil).
    // Türkçe varyasyon kontrolü normCoverage ile yapılır: "Çakıl Taşları" ~ "Cakil Taslari"
    // yazımı farklı olduğu için doğru aday cezalanmasın.
    if (titleCoverage < 0.3 && normCoverage < 0.3) score -= 40
    // Normalize edilmiş TAM başlık eşleşmesi de tam eşleşme kadar değerlidir
    // ("Sebnem Ferah - Cakil Taslari" ↔ "Şebnem Ferah - Çakıl Taşları");
    // birebir eşleşme zaten +10 aldığından çifte puan verilmez.
    if (titleTokens.length > 1 && normCoverage >= 0.99 && !titleTokens.every((t) => candidateTokens.has(t))) score += 10
    // Tek kelimelik şarkı adı + kalabalık başlık: "Sen" aranırken "Sen Ağlama" gibi farklı bir
    // şarkı da "sen" token'ı yüzünden eşleşir. Ama "Mert Demir feat. Mabel Matiz - Antidepresan"
    // gibi DÜET başlıkları da kalabalıktır — sanatçılar ve etiketler (feat/official/lyrics...)
    // ekstra sayılmaz, yalnızca GERÇEK ekstra kelimeler ("ağlama") cezalandırılır.
    // 'music'/'müzik' eksikti: "Official Music Video" kanonik resmi yükleme biçimidir,
    // 'music' fazladan kelime sayılıp resmi video -40 cezasıyla eleniyordu (CRUSH vakası).
    const SEG_EXTRA_TOKENS = new Set(['official', 'audio', 'video', 'music', 'müzik', 'visualizer', 'visualiser', 'klibi', 'lyrics', 'sözleri', 'sözler', 'lyric', 'full', 'song', 'version', 'track', 'clip', 'hd', '4k', 'feat', 'ft', 'mv', 'şarkı', 'video', 'official', 'audio'])
    if (titleTokens.length === 1 && candidateTokens.size >= 4 && expected > 0 && duration > 0 && segments.length > 0) {
      const lastSegTokens = new Set(tokenize(segments.at(-1) || candidate.title))
      const extraTokens = [...lastSegTokens].filter((t) => !titleTokenSet.has(t) && !artistTokens.has(t) && !SEG_EXTRA_TOKENS.has(t))
      if (extraTokens.length > 0) score -= 40
    }
    if (score > bestScore) { best = candidate; bestScore = score }
  }
  if (best) {
    // NFKC: "𝘀𝗽𝗲𝗲𝗱 𝘂𝗽" gibi matematik/emoji harfleri normal harflere çevir — yoksa
    // hard-block regex'leri görünmez yazımlarla atlanır ("lan(𝙨𝙥𝙚𝙚𝙙 𝙪𝙥)" vakası).
    const normTitle = String(best.title).normalize('NFKC')
    // Aranan title'da geçen yasaklı kelimeler serbest ("Mendil Hardstyle" → "Mendil (Hardstyle Remix)" kabul).
    const hardMatch = HARD_BLOCK_RE.exec(normTitle)
    if (hardMatch && !isWanted(String(hardMatch[1] || '').toLowerCase())) bestScore = -999
    // Parantez İÇİNDE herhangi bir yerde yasaklı kelime varsa da engelle: "(Major Lazer Remix)",
    // "(Kurd Maverick Remix)", "(Faze2 Edit)" gibi başlıklar baştaki "(remix)" kalıbına uymaz
    // ama yine de remix/edit'tir. Lyrics/Sözleri burada DEĞİL — o doğru şarkının versiyonudur,
    // sadece -35 ceza alır (BAD_TITLE_RE).
    const parenContent = (normTitle.match(/\(([^)]*)\)/g) || []).join(' ')
    const PAREN_HARD_WORDS = ['remix', 'cover', 'live', 'sped ?up', 'speed ?up', 'slowed', 'acoustic', 'akustik', 'instrumental', 'reverb', 'karaoke', 'preview', 'teaser', 'dj ?mix', 'mashup', 'mix', 'loop', '1 ?hour', '10 ?hours', 'radio edit', 'concert', 'edit', 'flip', 'bootleg', 'bass ?boosted']
    if (PAREN_HARD_WORDS.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(parenContent) && !isWanted(w))) bestScore = -999
    // SoundCloud tarzı tuzaklar (her kaynakta korur):
    // - Köşeli parantez içeriği: "[FREE DOWNLOAD]", "[EDM]" gibi işaretler versiyon değildir.
    // - "Şarkı A / Şarkı B / Şarkı C": 2+ slash → mashup.
    // - "by <yabancı isim>": "Queen – Bohemian Rhapsody ThaiVersion By Arseed" → başkasının cover'ı.
    const bracketContent = (normTitle.match(/\[([^\]]*)\]/g) || []).join(' ')
    if (/\b(free ?download|download|edit|flip|bootleg|bass ?boosted|dj set|dubstep)\b/i.test(bracketContent)) bestScore = -999
    if ((normTitle.match(/\//g) || []).length >= 2) bestScore = -999
    if (bestScore > -999 && /\bby\s+\S+/i.test(normTitle)) {
      const byMatch = /\bby\s+([a-z0-9]+)/i.exec(normTitle)
      if (byMatch && !artistTokens.has(byMatch[1].toLowerCase())) bestScore -= 40
    }
    best._score = bestScore
    const origCov = Math.min(1, tokenize(best.title).filter((t) => titleTokenSet.has(t)).length / Math.max(1, titleTokens.length))
    const normBest = new Set(tokenize(normalizeTr(best.title)))
    const normTarget = new Set(tokenize(normalizeTr(title)))
    const normCov = normTarget.size ? [...normTarget].filter((t) => normBest.has(t)).length / normTarget.size : 0
    best._coverage = Math.max(origCov, normCov)
  }
  return best
}
function buildSearchQueries(artist, title) {
  const artistClean = String(artist || '').trim()
  const titleClean = String(title || '').trim()
  const generic = !artistClean || GENERIC_ARTISTS.has(artistClean.toLowerCase())
  const queries = []
  if (generic) {
    queries.push(titleClean, `${titleClean} official audio`, `${titleClean} full song`)
  } else if (titleClean.toLowerCase().includes(artistClean.toLowerCase())) {
    queries.push(titleClean, `${titleClean} official audio`, `${titleClean} full song`)
  } else {
    queries.push(`${artistClean} - ${titleClean} official audio`, `${artistClean} - ${titleClean}`, `${titleClean} ${artistClean}`, `${titleClean} official audio`)
  }
  return [...new Set(queries)]
}
function scanCacheBytes() {
  return fs.readdirSync(DOWNLOADS_DIR, { withFileTypes: true }).filter((e) => e.isFile()).reduce((n, e) => {
    try { return n + fs.statSync(path.join(DOWNLOADS_DIR, e.name)).size } catch { return n }
  }, 0)
}
let cacheBytesTotal = scanCacheBytes()
const trackedCacheFiles = new Set(fs.readdirSync(DOWNLOADS_DIR, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(DOWNLOADS_DIR, e.name)))
const pendingDownloads = []
const inflightDownloads = new Map()
let activeDownloadJobs = 0
let lastSpawnAt = 0
let shuttingDown = false
let queueDrainTimer = null
function safeErrorForLog(error) {
  return String(error?.message || error)
    .replace(/https?:\/\/[^\s"'<>]+/giu, '[upstream]')
    .replace(/(client[_-]?secret|access[_-]?token|refresh[_-]?token|api[_-]?key|authorization|cookie|password|token|secret|arl)(\s*[:=]\s*)[^&\s,;]+/giu, '$1$2[redacted]')
    .replace(/[A-Za-z]:\\[^\s]+/gu, '[path]')
    .replace(/[\r\n]+/gu, ' ')
    .slice(0, 240)
}
function extractDownloadError(error) {
  const raw = String(error?.message || '').trim()
  if (!raw) return 'İndirme başarısız oldu.'
  if (/private|login required|sign in/i.test(raw)) return 'Bu kaynak giriş gerektiriyor veya gizli.'
  if (/unavailable|removed|deleted|not available/i.test(raw)) return 'Kaynak artık kullanılamıyor veya kaldırılmış.'
  if (/429|too many requests|rate.?limit/i.test(raw)) return 'Kaynak geçici olarak istekleri sınırlıyor. Biraz sonra tekrar deneyin.'
  if (/403|forbidden|denied/i.test(raw)) return 'Kaynak erişimi engellendi. Farklı bir kaynak deneniyor.'
  if (/timeout|timed out|network|connection/i.test(raw)) return 'Ağ zaman aşımı. Tekrar deneyin.'
  if (/age|confirm your age/i.test(raw)) return 'Bu içerik yaş doğrulaması gerektiriyor.'
  if (/geo|region|blocked in your country/i.test(raw)) return 'Bu içerik bölgenizde kullanılamıyor.'
  if (/premiere|upcoming|live event/i.test(raw)) return 'Bu yayın henüz başlamamış veya canlı etkinlik.'
  return 'İndirme başarısız oldu.'
}
function minimumSourceBytes(source, duration) {
  const normalizedSource = String(source || '').toLowerCase()
  if (normalizedSource === 'soundcloud') {
    const expected = Math.round((Number(duration) || 0) * 12_000)
    return expected > 100_000 ? expected : 800_000
  }
  if (['youtube', 'piped', 'rapid'].includes(normalizedSource)) {
    const expected = Math.round((Number(duration) || 0) * 4_000)
    return expected > 100_000 ? expected : 120_000
  }
  return 0
}

function cancelR2Response(response) {
  try { Promise.resolve(response?.body?.cancel?.()).catch(() => {}) } catch {}
}

function getR2ResponseSize(response) {
  const range = /\/(\d+)\s*$/u.exec(String(response?.headers?.get('content-range') || ''))
  if (range) return Number(range[1])
  const length = Number(response?.headers?.get('content-length'))
  return Number.isSafeInteger(length) && length >= 0 ? length : 0
}

class AudioDownloader {
  constructor() {
    this.requestMedia = requestMedia
    this.localReaderCounts = new Map()
    this.pendingR2Deletes = new Map()
    this.r2SweepPromise = null
    this.r2OffloadTimer = null
    this.r2KeyLookups = new Map()
  }

  prepareYouTubeDownloader() {
    if (process.env.YT_DISABLE === '1') return
    return rustYtdlmGateway.start()
  }

  get cacheBytes() {
    return cacheBytesTotal
  }

  reconcileCache() {
    this.evictStalePartials()
    const files = fs.readdirSync(DOWNLOADS_DIR, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(DOWNLOADS_DIR, e.name))
    cacheBytesTotal = scanCacheBytes()
    trackedCacheFiles.clear()
    for (const file of files) trackedCacheFiles.add(file)
    return cacheBytesTotal
  }

  scheduleR2OffloadSweep(delayMs = 10_000) {
    if (this.r2OffloadTimer) clearTimeout(this.r2OffloadTimer)
    this.r2OffloadTimer = setTimeout(() => {
      this.r2OffloadTimer = null
      this.offloadPendingCacheToR2().catch((error) => {
        console.warn('[AudioDownloader] R2 önbellek taraması başarısız: ' + safeErrorForLog(error))
      })
    }, delayMs)
    this.r2OffloadTimer.unref?.()
  }

  async offloadPendingCacheToR2() {
    if (!isR2Enabled()) return { uploaded: 0, failed: 0, skipped: 0 }
    if (this.r2SweepPromise) return this.r2SweepPromise
    if (activeDownloadJobs > 0 || pendingDownloads.length > 0) return { uploaded: 0, failed: 0, skipped: 1 }

    this.r2SweepPromise = (async () => {
      this.reconcileCache()
      const files = fs.readdirSync(DOWNLOADS_DIR, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(DOWNLOADS_DIR, entry.name))
        .filter((file) => AUDIO_EXTS.includes(path.extname(file).toLowerCase()))
        .sort((a, b) => {
          try { return fs.statSync(a).mtimeMs - fs.statSync(b).mtimeMs } catch { return 0 }
        })
      const result = { uploaded: 0, failed: 0, skipped: 0 }

      for (const file of files) {
        if (activeDownloadJobs > 0 || pendingDownloads.length > 0) {
          result.skipped += 1
          break
        }
        const extension = path.extname(file).toLowerCase()
        const trackId = path.basename(file, extension)
        if (!/^[A-Za-z0-9_-]{1,128}$/u.test(trackId)) continue
        const track = getTrack(trackId)
        if (!track?.is_downloaded || track.r2_key || this.isDownloadActive(trackId)) continue
        let stat
        try { stat = fs.statSync(file) } catch { continue }
        if (!stat.isFile() || stat.size <= 10_000) continue

        const uploaded = await this.offloadCachedFileToR2(trackId, file)
        if (!uploaded) {
          result.failed += 1
          // Worker/ağ erişimi sorunluysa aynı turda tekrar tekrar deneme; sonraki boş zamanda yeniden dene.
          break
        }
        result.uploaded += 1
      }
      if (result.uploaded) {
        console.log('[AudioDownloader] Bekleyen R2 önbellek taraması: ' + result.uploaded + ' dosya yüklendi, ' + result.failed + ' hata')
      }
      return result
    })()

    try { return await this.r2SweepPromise }
    finally { this.r2SweepPromise = null }
  }

  // Aktif olmayan yarım indirmeler (.part) diskte birikir ve önbellek kotasını
  // sessizce şişirir; follow stream error durumunda bunları asla okumaz.
  evictStalePartials(maxAgeMs = STALE_PART_MS) {
    const cutoff = Date.now() - maxAgeMs
    for (const entry of fs.readdirSync(DOWNLOADS_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.part')) continue
      const full = path.join(DOWNLOADS_DIR, entry.name)
      try { if (fs.statSync(full).mtimeMs < cutoff) { this.forgetCachedFile(full); fs.rmSync(full, { force: true }) } } catch {}
    }
  }

  // Deneme aralarında yalnızca geçici dosyaları temizler (başarısız denemenin .part'ı,
  // sonraki denemenin "zaten indirilmiş" sanmasına yol açmasın).
  cleanupParts(trackId) {
    for (const suffix of ['.part', '.ytdl', '.rust.webm.part', ...AUDIO_EXTS.map((e) => `${e}.part`), ...AUDIO_EXTS.map((e) => `${e}.ytdl`)]) {
      const file = path.join(DOWNLOADS_DIR, `${trackId}${suffix}`)
      try {
        this.forgetCachedFile(file)
        fs.rmSync(file, { force: true })
      } catch {}
    }
    for (const entry of fs.readdirSync(DOWNLOADS_DIR, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.startsWith(`${trackId}.race-`) || !entry.name.endsWith('.part')) continue
      const file = path.join(DOWNLOADS_DIR, entry.name)
      try {
        this.forgetCachedFile(file)
        fs.rmSync(file, { force: true })
      } catch {}
    }
  }

  // Önceki başarısız denemeden kalan kalıntıları temizler; yeni deneme her zaman taze başlamalı.
  cleanupTrackArtifacts(trackId) {
    const names = new Set([`${trackId}.part`])
    for (const ext of AUDIO_EXTS) {
      names.add(`${trackId}${ext}`)
      names.add(`${trackId}${ext}.part`)
      names.add(`${trackId}${ext}.ytdl`)
    }
    for (const name of names) {
      const full = path.join(DOWNLOADS_DIR, name)
      const isTemp = name.endsWith('.part') || name.endsWith('.ytdl')
      try {
        if (isTemp || fs.statSync(full).size <= 10_000) {
          this.forgetCachedFile(full)
          fs.rmSync(full, { force: true })
        }
      } catch {}
    }
    this.cleanupParts(trackId)
  }

  registerCachedFile(file, protectedTrackId = '') {
    try {
      const size = fs.statSync(file).size
      if (size > MAX_CACHE_BYTES) return false
      if (trackedCacheFiles.has(file)) return true
      if (!this.evictCache(size, protectedTrackId)) return false
      cacheBytesTotal += size
      trackedCacheFiles.add(file)
      return true
    } catch { return false }
  }

  forgetCachedFile(file) {
    if (!trackedCacheFiles.has(file)) return
    try {
      cacheBytesTotal = Math.max(0, cacheBytesTotal - fs.statSync(file).size)
      trackedCacheFiles.delete(file)
    } catch {
      // A reconciled partial may have been renamed or removed while downloading.
      // Re-scan instead of keeping its old path/bytes in the cache budget.
      this.reconcileCache()
    }
  }

  evictCache(requiredBytes = 0, protectedTrackId = '') {
    if (cacheBytesTotal + requiredBytes <= MAX_CACHE_BYTES) return true
    const candidates = []
    for (const file of trackedCacheFiles) {
      if (file.includes(`${path.sep}${protectedTrackId}.`) || file.endsWith('.part')) continue
      try {
        const stat = fs.statSync(file)
        candidates.push({ file, mtime: stat.mtimeMs, size: stat.size })
      } catch {}
    }
    const evictableBytes = candidates.reduce((total, candidate) => total + candidate.size, 0)
    if (cacheBytesTotal - evictableBytes + requiredBytes > MAX_CACHE_BYTES) return false
    candidates.sort((a, b) => a.mtime - b.mtime)
    for (const { file, size } of candidates) {
      if (cacheBytesTotal + requiredBytes <= MAX_CACHE_BYTES) break
      try {
        fs.rmSync(file, { force: true })
        if (!fs.existsSync(file)) {
          cacheBytesTotal = Math.max(0, cacheBytesTotal - size)
          trackedCacheFiles.delete(file)
        }
      } catch {}
    }
    return cacheBytesTotal + requiredBytes <= MAX_CACHE_BYTES
  }

  getCachedFile(trackId) {
    for (const ext of AUDIO_EXTS) {
      const candidate = path.join(DOWNLOADS_DIR, `${trackId}${ext}`)
      try {
        let stat = fs.statSync(candidate)
        if (!stat.isFile() || stat.size <= 10_000) continue
        if (ext === '.webm') {
          const duration = Number(getTrack(trackId)?.duration) || 0
          if (duration > 0) {
            try {
              const sizeDelta = ensureCachedWebmDuration(candidate, duration)
              if (trackedCacheFiles.has(candidate)) cacheBytesTotal = Math.max(0, cacheBytesTotal + sizeDelta)
              stat = fs.statSync(candidate)
            } catch { webmDurationCache.delete(candidate) }
          }
        }
        return candidate
      } catch {}
    }
    return null
  }

  isR2Cached(trackId) {
    return Boolean(isR2Enabled() && getTrack(trackId)?.r2_key)
  }

  async findR2Key(trackId) {
    if (!isR2Enabled()) return ''
    const pending = this.r2KeyLookups.get(trackId)
    if (pending) return pending
    const lookup = this.lookupR2Key(trackId).finally(() => this.r2KeyLookups.delete(trackId))
    this.r2KeyLookups.set(trackId, lookup)
    return lookup
  }

  async lookupR2Key(trackId) {
    let track = getTrack(trackId)
    if (!track) return ''

    if (track.r2_key) {
      let response = null
      try { response = await getObject(track.r2_key, 'bytes=0-0') } catch { return '' }
      if (response) {
        cancelR2Response(response)
        return track.r2_key
      }
      clearTrackR2Key(trackId, track.r2_key)
      track = getTrack(trackId)
    }
    if (!track?.is_downloaded) return ''

    const preferredExtension = path.extname(track.file_name || track.file_path || '').toLowerCase()
    if (AUDIO_EXTS.includes(preferredExtension)) {
      try {
        const key = keyFor(trackId, preferredExtension.slice(1))
        const response = await getObject(key, 'bytes=0-0')
        if (response) {
          const size = getR2ResponseSize(response)
          cancelR2Response(response)
          markTrackR2Stored(trackId, key, track.file_name || `${trackId}${preferredExtension}`, size || track.file_size)
          return key
        }
      } catch {}
    }

    const hit = await probeR2(trackId, { timeoutMs: 5_000, excludeExt: preferredExtension.slice(1) })
    if (hit) {
      markTrackR2Stored(trackId, hit.key, track.file_name || `${trackId}${path.extname(hit.key)}`, track.file_size)
      return hit.key
    }

    return ''
  }

  async getR2Response(trackId, range = '', signal) {
    if (!isR2Enabled() || signal?.aborted) return null
    let key = getTrack(trackId)?.r2_key || await this.findR2Key(trackId)
    if (!key || signal?.aborted) return null
    try {
      let response = await getObject(key, range, signal, { allowUnsatisfiable: true })
      if (response) return response
      if (signal?.aborted) return null
      clearTrackR2Key(trackId, key)
      key = await this.findR2Key(trackId)
      if (key && !signal?.aborted) {
        response = await getObject(key, range, signal, { allowUnsatisfiable: true })
        if (response) return response
      }
    } catch {
      return null
    }
    return null
  }

  createCachedReadStream(trackId, filePath, options = undefined) {
    const count = this.localReaderCounts.get(trackId) || 0
    this.localReaderCounts.set(trackId, count + 1)
    let released = false
    const release = () => {
      if (released) return
      released = true
      const readers = Math.max(0, (this.localReaderCounts.get(trackId) || 1) - 1)
      if (readers) this.localReaderCounts.set(trackId, readers)
      else this.localReaderCounts.delete(trackId)
      this.finalizePendingR2Delete(trackId)
    }
    try {
      const stream = fs.createReadStream(filePath, options)
      stream.once('close', release)
      stream.once('error', release)
      return stream
    } catch (error) {
      release()
      throw error
    }
  }

  finalizePendingR2Delete(trackId) {
    const filePath = this.pendingR2Deletes.get(trackId)
    if (!filePath || this.localReaderCounts.has(trackId) || activeFollowAttachers.get(trackId)?.size) return false
    let size = 0
    try { size = fs.statSync(filePath).size } catch {}
    try { fs.rmSync(filePath, { force: true, maxRetries: 5, retryDelay: 100 }) } catch { return false }
    if (fs.existsSync(filePath)) return false
    if (trackedCacheFiles.has(filePath)) {
      if (size > 0) cacheBytesTotal = Math.max(0, cacheBytesTotal - size)
      trackedCacheFiles.delete(filePath)
    }
    this.pendingR2Deletes.delete(trackId)
    return true
  }

  async offloadCachedFileToR2(trackId, filePath) {
    if (!isR2Enabled()) return null
    const track = getTrack(trackId)
    if (!track || !/^[A-Za-z0-9_-]{1,128}$/u.test(String(trackId))) return null
    const absolutePath = path.resolve(filePath)
    const relativePath = path.relative(DOWNLOADS_DIR, absolutePath)
    if (!relativePath || relativePath.startsWith(`..${path.sep}`) || relativePath === '..' || path.isAbsolute(relativePath)) return null
    const extension = path.extname(absolutePath).toLowerCase()
    if (!AUDIO_EXTS.includes(extension) || path.basename(absolutePath) !== `${trackId}${extension}`) return null

    let initialStat
    try { initialStat = fs.statSync(absolutePath) } catch { return null }
    if (!initialStat.isFile() || initialStat.size <= 10_000) return null

    let verification = null
    try {
      const uploaded = await uploadFile(trackId, absolutePath, '', extension.slice(1))
      if (!uploaded.enabled) return null
      verification = await getObject(uploaded.key, 'bytes=0-0')
      if (!verification || verification.status !== 206 || getR2ResponseSize(verification) !== initialStat.size) return null
      const currentStat = fs.statSync(absolutePath)
      if (currentStat.size !== initialStat.size || currentStat.mtimeMs !== initialStat.mtimeMs) return null
      const stored = markTrackR2Stored(trackId, uploaded.key, track.file_name || path.basename(absolutePath), initialStat.size)
      if (!stored.changes) return null
      this.pendingR2Deletes.set(trackId, absolutePath)
      this.finalizePendingR2Delete(trackId)
      return { key: uploaded.key, size: initialStat.size }
    } catch {
      return null
    } finally {
      cancelR2Response(verification)
    }
  }

  async mirrorToR2(trackId, filePath) {
    if (!isR2Enabled()) return null
    const result = await this.offloadCachedFileToR2(trackId, filePath)
    if (result) console.log(`[AudioDownloader] ${trackId} R2’ye yüklendi; yerel önbellek kaldırıldı (${(result.size / 1024).toFixed(0)}KB)`)
    else console.warn(`[AudioDownloader] ${trackId} R2 offload doğrulanamadı; yerel dosya korundu`)
    return result
  }

  getCompleteSourceFile(trackId, source, duration) {
    const file = this.getCachedFile(trackId)
    if (!file) return null
    const minimum = minimumSourceBytes(source, duration)
    try {
      if (fs.statSync(file).size >= minimum) return file
    } catch { return null }
    this.forgetCachedFile(file)
    fs.rmSync(file, { force: true })
    return null
  }

  reconcileTrack(trackId) {
    const cached = this.getCachedFile(trackId)
    if (!cached && !this.isR2Cached(trackId)) markTrackDownloadMissing(trackId)
    return cached
  }

  getPartialFile(trackId) {
    const candidates = [
      path.join(DOWNLOADS_DIR, `${trackId}.rust.webm.part`),
      ...AUDIO_EXTS.map((ext) => path.join(DOWNLOADS_DIR, `${trackId}${ext}.part`)),
    ]
    let firstExisting = null
    for (const candidate of candidates) {
      try {
        const stat = fs.statSync(candidate)
        if (!stat.isFile()) continue
        if (stat.size > 0) return candidate
        firstExisting ||= candidate
      } catch {}
    }
    return firstExisting
  }

  async waitForPlayableExtension(trackId, response, timeoutMs = STREAM_FORMAT_WAIT_MS) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (response?.destroyed) return null

      const cached = this.getCachedFile(trackId)
      if (cached) return path.extname(cached).toLowerCase()

      const state = activeDownloads.get(trackId)
      if (['error', 'failed'].includes(state?.status) || !this.isDownloadActive(trackId)) return null

      // A queued job has not cleaned up crash leftovers yet; never treat them as
      // this attempt's bytes. Only a running downloader owns a partial file.
      const partial = state?.status === 'downloading' ? this.getPartialFile(trackId) : null
      if (partial) {
        try {
          if (fs.statSync(partial).size > 0) {
            return path.extname(partial.replace(/\.part$/u, '')).toLowerCase()
          }
        } catch {}
      }

      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    return null
  }

  isDownloadActive(trackId) {
    const state = activeDownloads.get(trackId)
    return Boolean(state && ['queued', 'downloading'].includes(state.status))
  }

  get activeDownloadCount() {
    return activeDownloadJobs
  }

  get queuedDownloadCount() {
    return pendingDownloads.length
  }

  // Eşzamanlı medya isteklerini sınırlayarak geçici 403/429 oran sınırlamalarını azaltır.

  createFollowStream(trackId, start = 0, { stallTimeoutMs = FOLLOW_STALL_MS, pollMs = FOLLOW_POLL_MS, maxRestarts = FOLLOW_MAX_RESTARTS, minRestartMs = FOLLOW_MIN_RESTART_MS } = {}) {
    let pos = start
    let lastProgress = Date.now()
    let timer = null
    let ended = false
    let restarts = 0
    let attemptStart = Date.now()
    let sawBytes = false
    let canPush = true
    let directPipe = null
    let replayFilePath = null
    const stream = new Readable({
      // Varsayılan 16KB HWM, akış modundaki tüketicide bile 16KB'den büyük
      // chunk'larda push()'un false dönmesine yol açıyor; bu da canlı pipe'ı
      // gereksiz yere ayırıp geç gelen chunk'ların dosya yoklamasına kalmasına
      // (yarışta kaybolmasına) neden oluyordu. Poll/pipe chunk boyutuyla aynı HWM.
      highWaterMark: FOLLOW_CHUNK_BYTES,
      read() {
        canPush = true
        if (!directPipe) void poll()
      },
      destroy(error, cb) { finish(); cb(error) },
    })
    // Temiz kapatma (clean FIN): akış her durumda hatasız bitirilir.
    // destroy(Error) veya destroy() Fastify'da ERR_STREAM_PREMATURE_CLOSE →
    // FST_ERR_REP_INVALID_PAYLOAD_TYPE 500'üne yol açıyordu. Kesik akışı
    // istemci (audio elementi) kendi hata mantığıyla ele alır.
    const finish = () => {
      if (ended) return
      ended = true
      if (timer) { clearInterval(timer); timer = null }
      detachDirectPipe()
      const attachers = activeFollowAttachers.get(trackId)
      attachers?.delete(attachDirectPipe)
      if (!attachers?.size) activeFollowAttachers.delete(trackId)
      try { stream.push(null) } catch { /* soket zaten ölmüş olabilir */ }
      this.finalizePendingR2Delete(trackId)
    }
    const detachDirectPipe = () => {
      if (!directPipe) return
      directPipe.off('data', onDirectData)
      directPipe.off('end', finish)
      directPipe.off('error', finish)
      directPipe = null
    }
    const onDirectData = (chunk) => {
      if (ended) return
      sawBytes = true
      lastProgress = Date.now()
      pos += chunk.length
      canPush = stream.push(chunk)
      if (!canPush) {
        // A slow response resumes from its own offset in the growing cache file.
        detachDirectPipe()
        startPolling()
      }
    }
    const attachDirectPipe = (pipe) => {
      if (ended || directPipe || replayFilePath) return
      const replay = activeDirectReplayBuffers.get(trackId)
      replayFilePath = replay?.path
      if (replay?.overflowed || pos > 0 || polling) return
      directPipe = pipe
      if (timer) { clearInterval(timer); timer = null }
      pipe.on('data', onDirectData)
      pipe.once('end', finish)
      pipe.once('error', finish)
      if (replay?.bytes) onDirectData(Buffer.concat(replay.chunks, replay.bytes))
    }
    // Dışarıdan kapatma (istemci koptuğunda server.js çağırır): zamanlayıcıyı
    // durdurur, akışı temiz bitirir. Idempotent'tir.
    stream.closeFollow = finish
    const restartOrFinish = () => {
      if (ended) return
      if (restarts < maxRestarts && sawBytes && Date.now() - attemptStart >= minRestartMs) {
        const track = getTrack(trackId)
        if (track?.title && track?.artist) {
          restarts += 1
          attemptStart = Date.now()
          lastProgress = Date.now()
          sawBytes = false
          this.startBackgroundDownload(track)
          return
        }
      }
      return finish()
    }
    let polling = false
    const poll = async () => {
      if (ended) return
      if (directPipe) return
      if (!canPush && Date.now() - lastProgress > stallTimeoutMs) return finish()
      if (activeDirectStreams.has(trackId) && !replayFilePath) return
      if (!canPush) return
      if (polling) return
      polling = true
      const full = this.getCachedFile(trackId)
      const partial = full ? null : (replayFilePath && fs.existsSync(replayFilePath)
        ? replayFilePath
        : this.getPartialFile(trackId))
      const file = partial || full
      try {
        if (file) {
          const stat = await fs.promises.stat(file)
          const size = stat.size
          if (size > pos) {
            const handle = await fs.promises.open(file, 'r')
            try {
              const maxChunkBytes = replayFilePath ? DIRECT_REPLAY_FILE_CHUNK_BYTES : FOLLOW_CHUNK_BYTES
              const chunk = Buffer.alloc(Math.min(maxChunkBytes, size - pos))
              const { bytesRead } = await handle.read(chunk, 0, chunk.length, pos)
              if (ended) return
              pos += bytesRead
              if (bytesRead > 0) {
                if (!sawBytes && timer && pollMs > FOLLOW_INITIAL_POLL_MS) {
                  clearInterval(timer)
                  timer = setInterval(() => { void poll() }, pollMs)
                  timer.unref?.()
                }
                sawBytes = true
                lastProgress = Date.now()
                canPush = stream.push(chunk.subarray(0, bytesRead))
              }
            } finally { await handle.close() }
          }
          if (full && pos >= size) return finish()
          if (partial) {
            const state = activeDownloads.get(trackId)
            if (!state || state.status === 'error' || state.status === 'completed') return restartOrFinish()
          }
        } else {
          const state = activeDownloads.get(trackId)
          if (!state || state.status === 'error' || state.status === 'completed') return restartOrFinish()
        }
        if (Date.now() - lastProgress > stallTimeoutMs) return finish()
      } catch (error) {
        // The finished file can replace a partial between stat and open.
        if (error?.code !== 'ENOENT' || !partial || Date.now() - lastProgress > stallTimeoutMs) return finish()
      } finally {
        polling = false
      }
    }
    const startPolling = () => {
      if (timer || ended) return
      timer = setInterval(() => { void poll() }, Math.min(pollMs, FOLLOW_INITIAL_POLL_MS))
      timer.unref?.()
      void poll()
    }
    const attachers = activeFollowAttachers.get(trackId) || new Set()
    attachers.add(attachDirectPipe)
    activeFollowAttachers.set(trackId, attachers)
    const existingDirectPipe = activeDirectPipes.get(trackId)
    if (existingDirectPipe) attachDirectPipe(existingDirectPipe)
    if (!directPipe) startPolling()
    return stream
  }

  startDirectPlayback(trackId, sourcePath = null) {
    const existing = activeDirectPipes.get(trackId)
    if (existing) return existing
    const pipe = new PassThrough({ highWaterMark: FOLLOW_CHUNK_BYTES })
    activeDirectPipes.set(trackId, pipe)
    activeDirectReplayBuffers.set(trackId, { path: sourcePath, bytes: 0, chunks: [], overflowed: false })
    for (const attach of activeFollowAttachers.get(trackId) || []) attach(pipe)
    pipe.once('close', () => {
      if (activeDirectPipes.get(trackId) === pipe) {
        activeDirectPipes.delete(trackId)
        activeDirectReplayBuffers.delete(trackId)
      }
    })
    return pipe
  }

  finishDirectPlayback(trackId) {
    const pipe = activeDirectPipes.get(trackId)
    if (!pipe) return
    activeDirectPipes.delete(trackId)
    activeDirectReplayBuffers.delete(trackId)
    pipe.end()
  }

  async findDownloadableSource(track, { searchBudgetMs = 30_000, perVariantMs = 14_000 } = {}) {
    const artist = String(track?.artist || '').trim()
    const title = String(track?.title || '').trim()
    if (!title) return null
    const expectedDuration = Number(track?.duration) || 0
    const started = Date.now()
    const ytBudgetMs = Math.min(searchBudgetMs, 20_000)

    // SoundCloud arama sonucunun kimliği seçilen kayda aittir (remix/cover dahil).
    const isSoundCloudTrack = String(track.source || '').toLowerCase() === 'soundcloud' && track.source_id
    if (isSoundCloudTrack) {
      return this.findSoundCloudSource(track, Math.min(searchBudgetMs, 12_000)).catch(() => null)
    }

    // YouTube arama sonucunun kimliği çalınacak videoyu belirler.
    const isYouTubeTrack = String(track.source || '').toLowerCase() === 'youtube' && track.source_id
    if (isYouTubeTrack) {
      const videoId = String(track.source_id)
      return {
        url: `https://www.youtube.com/watch?v=${videoId}`,
        title,
        source: 'youtube',
        videoId,
        duration: expectedDuration,
        matchConfidence: 'direct',
        alternatives: [],
      }
    }

    // Katalogdan seçilmiş bir parçada Deezer'i öncele: YouTube araması daha hızlı
    // döndüğünde aynı isimli başka bir şarkının kazanması engellenir. YouTube/SoundCloud
    // sonucu seçilmişse doğrudan kaynak kimliği zaten üstte birebir korunur.
    const preferCatalog = ['spotify', 'curated'].includes(String(track.source || '').toLowerCase())
    // Deezer ve YouTube yarışır (ikisi de resmi kaynaklar).
    // YT_DISABLE=1 / DZ_DISABLE=1: test amaçlı kaynak kapatma (normal çalışmada set edilmez).
    const ytPromise = process.env.YT_DISABLE === '1'
      ? Promise.resolve({ best: null, alternatives: [] })
      : this.findYouTubeCandidates(track, expectedDuration, started, ytBudgetMs, perVariantMs)
          .catch(() => ({ best: null, alternatives: [] }))
    const deezerPromise = process.env.DZ_DISABLE === '1'
      ? Promise.resolve(null)
      : this.findDeezerSource(track, expectedDuration, started, Math.min(searchBudgetMs, 4_000))
          .catch(() => null)
    const asYoutubeSource = (youtube) => ({
      ...youtube.best,
      alternatives: youtube.alternatives || [],
      deferredDeezerPromise: deezerPromise,
    })

    if (preferCatalog) {
      // Aramalar paralel başlar. Deezer katalog kaynağı ilk hazır kaynaksa tercih edilir;
      // ancak yüksek güvenli YouTube eşleşmesi daha önce hazırsa yavaş katalog aramasını
      // indirme başlangıcının önünde bekletme. Daha zayıf eşleşmeler Deezer'ı beklemeye devam eder.
      const first = await Promise.race([
        deezerPromise.then((source) => ({ kind: 'deezer', source })),
        ytPromise.then((result) => ({ kind: 'youtube', result })),
      ])
      if (first.kind === 'deezer') {
        if (first.source) return first.source
        const youtube = await ytPromise
        if (youtube?.best) return asYoutubeSource(youtube)
      } else {
        const youtube = first.result
        if (youtube?.best?.matchConfidence === 'high') {
          return asYoutubeSource(youtube)
        }
        const deezer = await deezerPromise
        if (deezer) return deezer
        if (youtube?.best) return asYoutubeSource(youtube)
      }
    } else {
      const raced = await new Promise((resolve) => {
        let remaining = 2
        const done = (result) => {
          if (result) return resolve(result)
          remaining -= 1
          if (remaining === 0) resolve(null)
        }
        deezerPromise.then((source) => done(source))
        ytPromise.then((yt) => done(yt?.best ? { ...yt.best, alternatives: yt.alternatives } : null))
      })
      if (raced) return raced.source === 'youtube'
        ? { ...raced, deferredDeezerPromise: deezerPromise }
        : raced
    }

    // Son çare: SoundCloud — Spotify/Deezer/YouTube'ta bulunamayan parçalar (remix,
    // cover, enstrümantal, SC özgü yayınlar) buradan gelir.
    const remainingBudget = Math.max(4_000, searchBudgetMs - (Date.now() - started))
    return this.findSoundCloudSource(track, remainingBudget).catch(() => null)
  }

  // SoundCloud kaynağı: SC'den seçilmiş bir parça ise doğrudan ID ile (eşleşme hatası
  // imkânsız), değilse sanatçı+başlık aramasıyla katı eşikle (60/0.4) eşleştirilir.
  async findSoundCloudSource(track, budgetMs) {
    const artist = String(track?.artist || '').trim()
    const title = String(track?.title || '').trim()
    if (!title) return null
    const expectedDuration = Number(track?.duration) || 0
    const deadline = Date.now() + Math.max(3_000, budgetMs)

    if (String(track.source || '').toLowerCase() === 'soundcloud' && track.source_id) {
      try {
        const stream = await getSoundCloudFullStream(String(track.source_id))
        if (stream?.url) return { url: stream.url, title, source: 'soundcloud', protocol: stream.protocol, duration: stream.duration, scId: String(track.source_id) }
      } catch {}
      return null
    }

    const query = artist && !GENERIC_ARTISTS.has(artist.toLowerCase()) ? `${artist} ${title}` : title
    const candidates = await searchSoundCloudTracks(query, { limit: 10 }).catch(() => [])
    const cfg = SOURCE_CFG.soundcloud
    const scored = candidates.filter((c) => matchesRecording(c, track, expectedDuration, [c.user], true)).map((c) => {
      // SC'de sanatçı ayrı alanda (user): skorlama başlığı birleştirerek yapılır.
      const proxy = { ...c, title: `${c.user || ''} ${c.title || ''}`.trim(), duration: c.duration }
      pickBestCandidate([proxy], artist, title, expectedDuration, 'soundcloud')
      c._score = proxy._score
      c._coverage = proxy._coverage
      return c
    })
      .filter((c) => c?.id && c._score >= cfg.threshold && c._coverage >= cfg.minCoverage && (!c.duration || c.duration >= 30))
      .sort((a, b) => b._score - a._score)
    for (const candidate of scored.slice(0, 2)) {
      if (Date.now() > deadline) break
      try {
        const stream = await getSoundCloudFullStream(candidate.id)
        if (stream?.url) return { url: stream.url, title: candidate.title, source: 'soundcloud', protocol: stream.protocol, duration: stream.duration, scId: String(candidate.id) }
      } catch {}
    }
    return null
  }

  async findYouTubeCandidates(track, expectedDuration, started, budgetMs, perVariantMs) {
    const artist = String(track?.artist || '').trim()
    const title = String(track?.title || '').trim()
    const songs = await searchYouTubeMusicTracks(`${artist} ${title}`.trim(), {
      timeoutMs: Math.min(3_000, budgetMs, perVariantMs),
    }).catch(() => [])
    const studioMatches = songs
      .filter((song) => matchesRecording(song, track, expectedDuration, song.artists))
      .sort((a, b) => expectedDuration ? Math.abs(a.duration - expectedDuration) - Math.abs(b.duration - expectedDuration) : 0)
      .slice(0, 3)
      .map((song) => ({
        url: song.url, title: song.title, source: 'youtube', videoId: song.id, duration: song.duration, matchConfidence: 'high',
      }))
    if (studioMatches.length) return { best: studioMatches[0], alternatives: studioMatches.slice(1) }

    let fallbackBest = null
    const altList = []
    for (const query of buildSearchQueries(artist, title)) {
      const remainingMs = budgetMs - (Date.now() - started)
      if (remainingMs <= 0) break
      let candidates = []
      try {
        candidates = await searchYouTubeTracks(query, { limit: 20, timeoutMs: Math.min(6_000, remainingMs, perVariantMs) })
      } catch {}
      if (!candidates.length) continue
      // DİKKAT: kanal adı başlığa EKLENMEZ – kanal adı şarkı adıyla çakışırsa
      // ("Rüzgar" adlı lyrics kanalı, "Yalnız Ölür" kanalı vb.) coverage yapay şişer
      // ve alakasız video yanlışlıkla seçilir. Kanal örtüşmesi ayrı +15 bonus'tur.
      const scored = candidates.filter((c) => matchesRecording(c, track, expectedDuration, [
        String(c.channel || '').replace(/\s*-\s*Topic$|VEVO$/iu, ''),
      ], true)).map((c) => {
        const proxy = { ...c, title: c.title, _origTitle: c.title }
        pickBestCandidate([proxy], artist, title, expectedDuration, 'youtube')
        return { ...proxy, _score: proxy._score, _coverage: proxy._coverage }
      })
        // Sıkı eşik: skor düşükse (ör. sadece bir token örtüşmesi) aday elenir – yanlış parça çalınmasın.
        .filter((c) => c._score >= SOURCE_CFG.youtube.threshold && c._coverage >= SOURCE_CFG.youtube.minCoverage && (c.duration === 0 || c.duration >= 30))
        .sort((a, b) => b._score - a._score)
      for (const picked of scored) {
        const url = picked?.url || (picked?.id ? `https://www.youtube.com/watch?v=${picked.id}` : '')
        if (!url) continue
        const label = picked._origTitle || picked.title
        const isHighConfidence = picked._score >= SOURCE_CFG.youtube.fallbackScore && picked._coverage >= SOURCE_CFG.youtube.fallbackCoverage
        const entry = { url, title: label, source: 'youtube', videoId: picked.id, duration: Number(picked.duration) || Number(expectedDuration) || 0, matchConfidence: isHighConfidence ? 'high' : 'standard' }
        // En güçlü eşleşme "best" olur; daha zayıflar yedek aday olarak kalır.
        if (isHighConfidence && !fallbackBest) fallbackBest = entry
        else if (altList.length < 5 && !altList.some((a) => a.url === url)) altList.push(entry)
      }
      if (fallbackBest) break
    }
    if (fallbackBest) return { best: fallbackBest, alternatives: altList.filter((a) => a.url !== fallbackBest.url) }
    const top = altList[0]
    return { best: top || null, alternatives: altList.slice(1) }
  }

  async findDeezerSource(track, expectedDuration, started, budgetMs) {
    if (!hasDeezerAuth()) return null
    const artist = String(track?.artist || '').trim()
    const title = String(track?.title || '').trim()
    const seen = new Set()
    // Deezer'a özel sorgular: "official audio" gibi YouTube kalıpları Deezer aramasını bozar (0 sonuç).
    // Sanatçı + şarkı adı (tireli ve tiresiz) en hedefli sonucu verir.
    const queries = [...new Set([`${artist} ${title}`, `${artist} - ${title}`])].filter(Boolean)
    // İki sorguyu paralel at: biri yavaş olursa diğeri beklenmez.
    const results = await Promise.allSettled(queries.map((query) => searchDeezerTracks(query, { limit: 10 }).catch(() => [])))
    for (const result of results) {
      if (Date.now() - started > budgetMs) break
      const candidates = result.status === 'fulfilled' ? result.value : []
      const scored = candidates.filter((c) => matchesRecording(c, track, expectedDuration, [c.user, ...(c.contributors || [])])).map((c) => {
        // Deezer sanatçıyı ayrı alanda döndürüyor; skorlama başlık üzerinden yapıldığı için birleştir.
        const proxy = { ...c, title: `${c.user || ''} ${c.title || ''}`.trim(), duration: c.duration }
        pickBestCandidate([proxy], artist, title, expectedDuration, 'deezer')
        c._score = proxy._score
        c._coverage = proxy._coverage
        return c
      })
        // Deezer resmi katalog: eşik YouTube'dan düşük (55) ama tek-token/sanatçı kuralları yanlış adayı eler.
        .filter((c) => c?.id && !seen.has(c.id) && c._score >= SOURCE_CFG.deezer.threshold && c._coverage >= SOURCE_CFG.deezer.minCoverage && (c.duration === 0 || c.duration >= 30))
        .sort((a, b) => b._score - a._score)
      for (const candidate of scored.slice(0, 2)) {
        seen.add(candidate.id)
        try {
          const stream = await getDeezerTrackStream(candidate.id)
          if (stream?.url) return { url: stream.url, title: candidate.title || stream.title, source: 'deezer', duration: stream.duration, sngId: candidate.id, filesize: stream.filesize }
        } catch {}
      }
    }
    return null
  }

  async downloadDeezerSync(source, trackId, trackData) {
    const partPath = path.join(DOWNLOADS_DIR, `${trackId}.mp3.part`)
    const finalPath = path.join(DOWNLOADS_DIR, `${trackId}.mp3`)
    const decryptor = createDeezerDecryptor(source.sngId)
    const expected = Number(source.filesize) || 0
    const expectedMinBytes = Math.round((Number(trackData.duration) || 0) * 12_000)
    const minBytes = expectedMinBytes > 100_000 ? expectedMinBytes : 800_000
    const res = await fetchProviderMedia(source.url, 'deezer', {
      signal: AbortSignal.timeout(10 * 60_000),
      transport: this.requestMedia,
    })
    if (!res.ok || !res.body) {
      res.body?.cancel().catch(() => {})
      throw new Error(`Deezer indirme ${res.status}`)
    }
    const total = expected > 0 ? expected : Number(res.headers.get('content-length')) || 0
    let received = 0
    let fd
    let reader
    try {
      fd = fs.openSync(partPath, 'w')
      reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.length
        // Şişirilmiş/bozuk yanıt diski doldurmadan durdurulur.
        if (received > MAX_DOWNLOAD_BYTES) {
          try { await reader.cancel() } catch {}
          throw new Error('Deezer yanıtı boyut sınırını aştı.')
        }
        for (const chunk of decryptor.write(value)) fs.writeSync(fd, chunk)
        if (total > 0) setDownloadState(trackId, { status: 'downloading', progress: Math.min(99, Math.round((received / total) * 100)) })
      }
      if (expected > 0 && received !== expected) {
        throw new Error(`Deezer yanıtı filesize ile eşleşmedi (${received}/${expected}).`)
      }
      const tail = decryptor.end()
      if (tail.length) fs.writeSync(fd, tail)
    } catch (error) {
      try { if (reader) await reader.cancel(); else await res.body.cancel() } catch {}
      try { if (fd !== undefined) fs.closeSync(fd) } catch {}
      fs.rmSync(partPath, { force: true })
      throw error
    }
    try { fs.closeSync(fd) } catch {}
    if (fs.statSync(partPath).size < minBytes) {
      fs.rmSync(partPath, { force: true })
      throw new Error('Deezer tam parçası alınamadı (yalnızca önizleme erişimi olabilir).')
    }
    // Windows'ta rename hedef dosya varsa EPERM verebilir; önce eskiyi kaldır.
    try { fs.rmSync(finalPath, { force: true }) } catch {}
    this.forgetCachedFile(partPath)
    fs.renameSync(partPath, finalPath)
    return finalPath
  }

  // Doğrudan medya URL'sini (SoundCloud progressive vb.) akış halinde indirir.
  // Boyut sınırı aktarım sırasında uygulanır.
  async downloadDirectUrl(url, trackId, ext = '.mp3', { provider, onFirstChunk, onChunk, firstByteTimeoutMs = 0, signal, partSuffix = '' } = {}) {
    const partPath = path.join(DOWNLOADS_DIR, `${trackId}${partSuffix}${ext}.part`)
    const finalPath = path.join(DOWNLOADS_DIR, `${trackId}${ext}`)
    const controller = new AbortController()
    const overallTimeout = setTimeout(() => controller.abort(new Error('Doğrudan indirme zaman aşımına uğradı.')), 5 * 60_000)
    let firstByteTimeout = firstByteTimeoutMs > 0
      ? setTimeout(() => controller.abort(new Error('Ses akışının ilk baytı zamanında gelmedi.')), firstByteTimeoutMs)
      : null
    let res
    try {
      res = await fetchProviderMedia(url, provider, {
        signal: signal ? AbortSignal.any([controller.signal, signal]) : controller.signal,
        transport: this.requestMedia,
      })
    } catch (error) {
      clearTimeout(overallTimeout)
      clearTimeout(firstByteTimeout)
      throw error
    }
    if (!res.ok || !res.body) {
      try { await res.body?.cancel() } catch {}
      clearTimeout(overallTimeout)
      clearTimeout(firstByteTimeout)
      throw new Error(`Doğrudan indirme başarısız (${res.status}).`)
    }
    let received = 0
    let fd
    let reader
    let sawFirstChunk = false
    try {
      fd = fs.openSync(partPath, 'w')
      reader = res.body.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.length
        if (received > MAX_DOWNLOAD_BYTES) {
          try { await reader.cancel() } catch {}
          throw new Error('Dosya izin verilen boyutu aşıyor.')
        }
        fs.writeSync(fd, value)
        if (!sawFirstChunk) {
          sawFirstChunk = true
          clearTimeout(firstByteTimeout)
          firstByteTimeout = null
          const accepted = await onFirstChunk?.({ partPath, bytes: received })
          if (accepted === false) throw new Error('Doğrudan kaynak yarışı kaybedildi.')
        }
        await onChunk?.(Buffer.from(value))
      }
    } catch (error) {
      try { if (reader) await reader.cancel(); else await res.body.cancel() } catch {}
      try { if (fd !== undefined) fs.closeSync(fd) } catch {}
      fs.rmSync(partPath, { force: true })
      throw error
    } finally {
      clearTimeout(overallTimeout)
      clearTimeout(firstByteTimeout)
    }
    try { fs.closeSync(fd) } catch {}
    try { fs.rmSync(finalPath, { force: true }) } catch {}
    this.forgetCachedFile(partPath)
    fs.renameSync(partPath, finalPath)
    return finalPath
  }

  async downloadReadableStream(readable, trackId, ext, { onFirstChunk, onChunk, firstByteTimeoutMs = 1_600, signal, onAbort, partSuffix = '' } = {}) {
    const partPath = path.join(DOWNLOADS_DIR, `${trackId}${partSuffix}${ext}.part`)
    const finalPath = path.join(DOWNLOADS_DIR, `${trackId}${ext}`)
    if (signal?.aborted) {
      readable.destroy(signal.reason instanceof Error ? signal.reason : new Error('Akış iptal edildi.'))
      throw signal.reason || new Error('Akış iptal edildi.')
    }
    const abortStream = () => readable.destroy(signal.reason instanceof Error ? signal.reason : new Error('Akış iptal edildi.'))
    signal?.addEventListener('abort', abortStream, { once: true })
    const abortRead = (reason) => {
      try { onAbort?.(reason) } catch {}
      readable.destroy(reason)
    }
    const overallTimeout = setTimeout(() => abortRead(new Error('Ses akışı zaman aşımına uğradı.')), 5 * 60_000)
    let firstByteTimeout = firstByteTimeoutMs > 0
      ? setTimeout(() => abortRead(new Error('Ses akışının ilk baytı zamanında gelmedi.')), firstByteTimeoutMs)
      : null
    let fd
    let received = 0
    let sawFirstChunk = false
    try {
      fd = fs.openSync(partPath, 'w')
      for await (const value of readable) {
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
        received += chunk.length
        if (received > MAX_DOWNLOAD_BYTES) throw new Error('Dosya izin verilen boyutu aşıyor.')
        fs.writeSync(fd, chunk)
        if (!sawFirstChunk) {
          sawFirstChunk = true
          clearTimeout(firstByteTimeout)
          firstByteTimeout = null
          const accepted = await onFirstChunk?.({ partPath, bytes: received })
          if (accepted === false) throw new Error('Doğrudan kaynak yarışı kaybedildi.')
        }
        await onChunk?.(chunk)
      }
      if (!received) throw new Error('Ses akışı boş döndü.')
    } catch (error) {
      readable.destroy()
      try { if (fd !== undefined) fs.closeSync(fd) } catch {}
      fs.rmSync(partPath, { force: true })
      throw error
    } finally {
      clearTimeout(overallTimeout)
      clearTimeout(firstByteTimeout)
      signal?.removeEventListener('abort', abortStream)
    }
    try { fs.closeSync(fd) } catch {}
    try { fs.rmSync(finalPath, { force: true }) } catch {}
    this.forgetCachedFile(partPath)
    fs.renameSync(partPath, finalPath)
    return finalPath
  }

  async downloadSoundCloudSource(source, trackId) {
    if (source.protocol === 'hls') {
      const controller = new AbortController()
      const audio = createSoundCloudHlsAudio(source.url, { transport: this.requestMedia, signal: controller.signal })
      try {
        return await this.downloadReadableStream(audio, trackId, '.mp3', {
          firstByteTimeoutMs: 20_000,
          onAbort: (reason) => controller.abort(reason),
        })
      } finally {
        controller.abort()
      }
    }
    return this.downloadDirectUrl(source.url, trackId, '.mp3', { provider: 'soundcloud' })
  }

  async streamYoutubeViaRust(trackId, candidate, {
    createRustStream = createRustPlaybackStream,
    expectedDuration = Number(candidate?.duration) || 0,
  } = {}) {
    const videoId = String(candidate.videoId || candidate.source_id || '').trim()
    if (process.env.YT_DISABLE === '1' || !/^[\w-]{11}$/u.test(videoId)) return null

    const streamController = new AbortController()
    let pipe = null
    let streamedBytes = 0
    let firstChunkStarted = false
    const streamStartedAt = Date.now()
    const streamDebug = (message) => {
      if (process.env.YTDLM_RUST_DIAGNOSTICS !== '1') return
      console.log(`[AudioDownloader] ${trackId} rust-stream +${Date.now() - streamStartedAt}ms ${message}`)
    }
    activeDirectStreams.add(trackId)
    const beginPlayback = (sourcePath) => {
      if (firstChunkStarted) return true
      firstChunkStarted = true
      streamDebug('first playable chunk received')
      pipe = this.startDirectPlayback(trackId, sourcePath)
      return true
    }
    const stream = async () => {
      streamDebug('Rust serve request started')
      const sourceStream = createRustStream(videoId, {
        itag: process.env.YTDLM_RUST_AUTH === '1' ? 774 : 251,
        guest: process.env.YTDLM_RUST_AUTH !== '1',
        highWaterMark: 256 * 1024,
        signal: streamController.signal,
      })
      if (!sourceStream || typeof sourceStream[Symbol.asyncIterator] !== 'function') {
        throw new Error('Rust serve geçerli bir ses akışı döndürmedi.')
      }
      const readable = Readable.from((async function* () {
        const pending = []
        let pendingBytes = 0
        let foundFirstCluster = false
        const clusterId = Buffer.from([0x1f, 0x43, 0xb6, 0x75])
        try {
          for await (const value of sourceStream) {
            const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value)
            if (foundFirstCluster) {
              yield chunk
              continue
            }
            pending.push(chunk)
            pendingBytes += chunk.length
            if (pendingBytes > 2 * 1024 * 1024) throw new Error('Rust serve ilk WebM ses kümesini zamanında vermedi.')
            if (Buffer.concat(pending, pendingBytes).indexOf(clusterId) !== -1) {
              foundFirstCluster = true
              streamDebug(`first WebM Cluster after ${pendingBytes} bytes`)
              const prefix = Buffer.concat(pending, pendingBytes)
              const playablePrefix = withWebmDuration(prefix, expectedDuration)
              if (playablePrefix) streamDebug(`WebM duration header set to ${Number(expectedDuration)}s`)
              yield playablePrefix || prefix
              pending.length = 0
            }
          }
          if (!foundFirstCluster) throw new Error('Rust serve WebM ses kümesi üretmeden sonlandı.')
        } finally {
          if (!sourceStream.destroyed) sourceStream.destroy()
        }
      })())
      return this.downloadReadableStream(readable, trackId, '.webm', {
        signal: streamController.signal,
        onAbort: (reason) => streamController.abort(reason),
        partSuffix: '.rust',
        firstByteTimeoutMs: 1_600,
        onFirstChunk: ({ partPath } = {}) => beginPlayback(partPath),
        onChunk: (chunk) => {
          streamedBytes += chunk.length
          rememberDirectPlaybackChunk(trackId, chunk)
          if (pipe?.listenerCount('data')) pipe.write(chunk)
        },
      })
    }
    try {
      const file = await stream()
      streamDebug(`stream completed (${path.extname(file)})`)
      return { path: file, source: 'rust' }
    } catch (error) {
      streamDebug(`stream failed: ${safeErrorForLog(error)}`)
      if (firstChunkStarted && streamedBytes > 0) throw error
      return null
    } finally {
      activeDirectStreams.delete(trackId)
      if (!streamController.signal.aborted) streamController.abort(new Error('Rust stream completed.'))
      this.finishDirectPlayback(trackId)
    }
  }

  async downloadTrackSync(input) {
    const trackData = saveOrUpdateTrack(input)
    const trackId = trackData.id
    const cached = this.getCachedFile(trackId)
    if (cached) {
      setTerminalState(trackId, { status: 'completed', progress: 100, file_path: cached })
      return cached
    }
    if (!this.evictCache(0, trackId)) {
      const error = 'İndirme önbelleği kotası dolu.'
      setTerminalState(trackId, { status: 'error', progress: 0, error })
      throw new Error(error)
    }
    this.cleanupTrackArtifacts(trackId)

    // Daha önce R2'ye alınmış parçayı diske tekrar indirmeden kullan.
    if (!cached && isR2Enabled()) {
      try {
        const r2Key = await this.findR2Key(trackId)
        if (r2Key) {
          setTerminalState(trackId, { status: 'completed', progress: 100, file_name: trackData.file_name, file_url: `/api/stream/${encodeURIComponent(trackId)}` })
          return null
        }
      } catch (error) {
        console.log(`[AudioDownloader] ${trackId} R2 kontrolü başarısız (${safeErrorForLog(error)}), kaynak aramaya geçiliyor`)
      }
    }

    setDownloadState(trackId, { status: 'downloading', progress: 0 })
    try {
      let source = await this.findDownloadableSource(trackData)
      if (!source) throw new Error('Aramada uygun kaynak bulunamadı.')
      console.log(`[AudioDownloader] ${trackId} kaynak: ${source.source} — ${source.title}`)
      if (source.source === 'deezer') {
        try {
          const downloadedFile = await this.downloadDeezerSync(source, trackId, trackData)
          const fileSize = fs.statSync(downloadedFile).size
          if (fileSize > MAX_DOWNLOAD_BYTES) {
            this.forgetCachedFile(downloadedFile)
            fs.rmSync(downloadedFile, { force: true })
            throw new Error('Dosya izin verilen boyutu aşıyor.')
          }
          if (!this.registerCachedFile(downloadedFile, trackId)) {
            fs.rmSync(downloadedFile, { force: true })
            throw new Error('İndirme önbelleği kotası dolu.')
          }
          const fileName = `${sanitizeFilename(trackData.artist) || 'Artist'} - ${sanitizeFilename(trackData.title) || trackId}${path.extname(downloadedFile)}`
          saveOrUpdateTrack({ ...trackData, file_path: downloadedFile, file_name: fileName, file_size: fileSize, is_downloaded: true })
          await this.mirrorToR2(trackId, downloadedFile)
          setTerminalState(trackId, { status: 'completed', progress: 100, file_name: fileName, file_url: `/api/stream/${encodeURIComponent(trackId)}` })
          return downloadedFile
        } catch (error) {
          // Önizleme-only (free) ARL veya bozuk Deezer yanıtı: ölü çıkış yok,
          // YT adaylarına düş; onlar da yoksa SC yedeği aşağıdaki blokta denenir.
          console.log(`[AudioDownloader] ${trackId} Deezer yetersiz (${safeErrorForLog(error)}), YT/SC yedeğine geçiliyor`)
          const ytFallback = await this.findYouTubeCandidates(trackData, Number(trackData.duration) || 0, Date.now(), 8_000, 10_000).catch(() => null)
          const fallback = ytFallback?.best
            ? { ...ytFallback.best, alternatives: ytFallback.alternatives || [] }
            : await this.findSoundCloudSource(trackData, 12_000).catch(() => null)
          if (!fallback) throw error
          source = fallback
          console.log(`[AudioDownloader] ${trackId} yedek kaynak: ${source.source} — ${source.title}`)
        }
      }

      const attemptUrls = [source, ...(source.alternatives || [])]
      let lastError = null
      let originSource = source.source
      const selectedYouTubeVideo = source.matchConfidence === 'direct' && source.videoId
      for (let attempt = 0; attempt < attemptUrls.length; attempt += 1) {
        const candidate = attemptUrls[attempt]
        let result = { done: false, error: null }
        if (candidate.source === 'youtube') {
          try {
            const streamed = await this.streamYoutubeViaRust(trackId, candidate, {
              expectedDuration: Number(candidate.duration) || Number(trackData.duration) || 0,
            })
            if (streamed?.path) {
              result.done = true
              originSource = 'youtube'
              console.log(`[AudioDownloader] ${trackId} Rust serve akışı tamamlandı (${path.extname(streamed.path)})`)
            } else {
              result.error = new Error('Rust serve ses akışını başlatamadı.')
            }
          } catch (error) {
            result.error = error
          }
        } else if (candidate.source === 'soundcloud') {
          try {
            await this.downloadSoundCloudSource(candidate, trackId)
            result.done = Boolean(this.getCachedFile(trackId))
            originSource = 'soundcloud'
          } catch (error) {
            result.error = error
          }
        } else {
          result.error = new Error(`Desteklenmeyen ses kaynağı: ${candidate.source || 'unknown'}`)
        }
        if (result.done && !this.getCompleteSourceFile(trackId, candidate.source, trackData.duration)) {
          result.done = false
          result.error = new Error(candidate.source === 'soundcloud'
            ? 'SoundCloud tam parçası alınamadı (yalnızca önizleme erişimi olabilir).'
            : 'Ses dosyası tam inmedi (kaynak kesildi veya bot engellendi).')
        }
        if (result.error && !lastError) lastError = result.error
        if (result.done) {
          break
        }
        if (attempt < attemptUrls.length - 1) {
          console.log(`[AudioDownloader] ${trackId} aday #${attempt + 1} başarısız, yedek deneniyor (${candidate.title?.slice(0, 40)})`)
          await new Promise((resolve) => setTimeout(resolve, 600))
        }
      }

      // Çapraz kaynak yedekliği. Rust YouTube akışı başarısız olursa diğer sağlayıcılar denenir.
      // Seçilen YouTube videosu için Rapid ve Piped aynı kimliği kullanır.
      if (!this.getCachedFile(trackId) && source.source !== 'soundcloud' && source.source !== 'deezer') {
        const isYtTrack = String(trackData.source || '').toLowerCase() === 'youtube' || source.source === 'youtube'
        // Aday video ID'leri (Rapid + Piped ortak kullanır).
        const fallbackIds = []
        for (const c of [source, ...(source.alternatives || [])]) {
          const vid = String(c?.videoId || (c?.source === 'youtube' ? c?.source_id : '') || '')
          if (/^[\w-]{11}$/u.test(vid) && !fallbackIds.includes(vid)) fallbackIds.push(vid)
          if (fallbackIds.length >= 2) break
        }
        const directId = String(trackData.source === 'youtube' ? trackData.source_id || '' : '')
        if (/^[\w-]{11}$/u.test(directId) && !fallbackIds.includes(directId)) fallbackIds.unshift(directId)
        const tryDeezer = async () => {
          if (this.getCachedFile(trackId)) return
          try {
            const dz = source.deferredDeezerPromise
              ? await source.deferredDeezerPromise
              : await this.findDeezerSource(trackData, Number(trackData.duration) || 0, Date.now(), 8_000).catch(() => null)
            if (dz?.url) {
              console.log(`[AudioDownloader] ${trackId} YT tıkandı, Deezer yedeği deneniyor — ${(dz.title || '').slice(0, 60)}`)
              await this.downloadDeezerSync(dz, trackId, trackData)
              if (this.getCachedFile(trackId)) originSource = 'deezer'
            }
          } catch (error) {
            console.log(`[AudioDownloader] ${trackId} Deezer yedeği yetersiz (${safeErrorForLog(error)})`)
            if (!lastError) lastError = error
          }
        }
        const tryRapid = async () => {
          if (this.getCompleteSourceFile(trackId, originSource, trackData.duration) || !rapidEnabled() || !fallbackIds.length) return
          try {
            for (const vid of fallbackIds.slice(0, 2)) {
              if (this.getCompleteSourceFile(trackId, originSource, trackData.duration)) break
              // Aynı videonun TÜM aday URL'leri denenir: biri IP-kilitli (403)
              // çıkarsa sıradaki (farklı host/redirector) çalışabilir.
              const candidates = await fetchRapidCandidates(vid).catch(() => [])
              for (const rapid of candidates.slice(0, 4)) {
                if (this.getCompleteSourceFile(trackId, originSource, trackData.duration)) break
                console.log(`[AudioDownloader] ${trackId} RapidAPI yedeği deneniyor (${rapid.via}) — ${(rapid.title || vid).slice(0, 60)}`)
                try {
                  await this.downloadDirectUrl(rapid.url, trackId, '.mp3', { provider: 'rapid' })
                } catch (error) {
                  console.log(`[AudioDownloader] ${trackId} RapidAPI adayı başarısız (${rapid.via}: ${safeErrorForLog(error)})`)
                  if (!lastError) lastError = error
                  continue
                }
                if (this.getCompleteSourceFile(trackId, 'rapid', trackData.duration)) { originSource = 'rapid'; break }
              }
              if (this.getCompleteSourceFile(trackId, originSource, trackData.duration)) break
            }
          } catch (error) {
            console.log(`[AudioDownloader] ${trackId} RapidAPI yedeği başarısız (${safeErrorForLog(error)})`)
            if (!lastError) lastError = error
          }
        }
        const trySoundCloud = async () => {
          if (this.getCompleteSourceFile(trackId, originSource, trackData.duration)) return
          try {
            const sc = await this.findSoundCloudSource(trackData, 12_000).catch(() => null)
            if (sc?.url) {
              console.log(`[AudioDownloader] ${trackId} YT tıkandı, SoundCloud yedeği deneniyor — ${(sc.title || '').slice(0, 60)}`)
              await this.downloadSoundCloudSource(sc, trackId)
              if (!this.getCompleteSourceFile(trackId, 'soundcloud', trackData.duration)) {
                throw new Error('SoundCloud tam parçası alınamadı (yalnızca önizleme erişimi olabilir).')
              }
              originSource = 'soundcloud'
            }
          } catch (error) {
            if (!lastError) lastError = error
          }
        }
        const tryPiped = async () => {
          if (this.getCompleteSourceFile(trackId, originSource, trackData.duration) || !PIPED_API_URLS.length || (source.source !== 'youtube' && source.source !== 'spotify')) return
          for (const vid of fallbackIds.slice(0, 2)) {
            const piped = await fetchPipedStream(vid, { apiBases: PIPED_API_URLS }).catch(() => null)
            if (!piped?.url) continue
            console.log(`[AudioDownloader] ${trackId} Piped yedeği deneniyor — ${(piped.title || vid).slice(0, 60)}`)
            try {
              await this.downloadDirectUrl(piped.url, trackId, '.mp3', { provider: 'piped' })
              if (this.getCompleteSourceFile(trackId, 'piped', trackData.duration)) {
                originSource = 'piped'
                return
              }
            } catch (error) {
              console.log(`[AudioDownloader] ${trackId} Piped yedeği başarısız (${safeErrorForLog(error)})`)
              if (!lastError) lastError = error
            }
          }
        }
        if (isYtTrack) {
          await tryRapid()
          if (!selectedYouTubeVideo) {
            await tryDeezer()
            await trySoundCloud()
          }
        } else {
          await tryDeezer()
          await tryRapid()
          await trySoundCloud()
        }
        await tryPiped()
      }

      const downloadedFile = this.getCachedFile(trackId)
      if (!downloadedFile) throw lastError || new Error('İndirilen ses dosyası doğrulanamadı.')
      const fileSize = fs.statSync(downloadedFile).size
      if (fileSize > MAX_DOWNLOAD_BYTES) {
        this.forgetCachedFile(downloadedFile)
        fs.rmSync(downloadedFile, { force: true })
        throw new Error('Dosya izin verilen boyutu aşıyor.')
      }
      const minimumBytes = minimumSourceBytes(originSource, trackData.duration)
      if (minimumBytes > 0) {
        // SoundCloud'da preview tuzağına karşı eşik 12KB/sn; YouTube/Piped/Rapid için
        // değişken bitrate nedeniyle daha temkinli 4KB/sn tabanı kullanılır.
        if (fileSize < minimumBytes) {
          this.forgetCachedFile(downloadedFile)
          fs.rmSync(downloadedFile, { force: true })
          throw new Error(originSource === 'soundcloud'
            ? 'SoundCloud tam parçası alınamadı (yalnızca önizleme erişimi olabilir).'
            : 'Ses dosyası tam inmedi (kaynak kesildi veya bot engellendi).')
        }
      }
      if (!this.registerCachedFile(downloadedFile, trackId)) {
        fs.rmSync(downloadedFile, { force: true })
        throw new Error('İndirme önbelleği kotası dolu.')
      }
      const fileName = `${sanitizeFilename(trackData.artist) || 'Artist'} - ${sanitizeFilename(trackData.title) || trackId}${path.extname(downloadedFile)}`
      saveOrUpdateTrack({ ...trackData, file_path: downloadedFile, file_name: fileName, file_size: fileSize, is_downloaded: true })
      await this.mirrorToR2(trackId, downloadedFile)
      setTerminalState(trackId, { status: 'completed', progress: 100, file_name: fileName, file_url: `/api/stream/${encodeURIComponent(trackId)}` })
      return downloadedFile
    } catch (error) {
      // Hata durumunda kalıntılar tamamen temizlenir: follow stream error state'te
      // bu dosyaları asla okumaz, diskte tutmak yalnızca kotayı şişirir.
      this.cleanupTrackArtifacts(trackId)
      markTrackDownloadMissing(trackId)
      setTerminalState(trackId, { status: 'error', error: extractDownloadError(error), progress: 0 })
      throw error
    }
  }

  drainQueueAfterResponse(response) {
    if (!response || typeof response.once !== 'function') {
      this.drainQueue()
      return
    }

    let scheduled = false
    const scheduleDrain = () => {
      if (scheduled) return
      scheduled = true
      response.off?.('finish', scheduleDrain)
      response.off?.('close', scheduleDrain)
      setImmediate(() => this.drainQueue())
    }
    response.once('finish', scheduleDrain)
    response.once('close', scheduleDrain)
  }

  startBackgroundDownload(trackData, { priority = false, deferUntilResponse = null } = {}) {
    const drainQueue = () => {
      if (deferUntilResponse) this.drainQueueAfterResponse(deferUntilResponse)
      else this.drainQueue()
    }
    const trackId = trackData.id
    const current = activeDownloads.get(trackId)
    if (current && ['downloading', 'queued'].includes(current.status)) {
      // Zaten sırada bekliyorsa ve artık kullanıcı bunu dinlemek istiyorsa öne al.
      if (priority && current.status === 'queued') {
        const at = pendingDownloads.findIndex((t) => t.id === trackId)
        if (at >= 0) {
          const [item] = pendingDownloads.splice(at, 1)
          item._priority = true
          pendingDownloads.unshift(item)
          drainQueue()
        }
      }
      return { started: false, state: current }
    }
    if (shuttingDown) return { started: false, state: { status: 'error', progress: 0, error: 'Sunucu kapanıyor.' } }
    if (pendingDownloads.length >= MAX_PENDING_DOWNLOADS) {
      return { started: false, state: { status: 'error', progress: 0, error: 'İndirme kuyruğu dolu.', code: 'DOWNLOAD_QUEUE_FULL' } }
    }
    // Aynı parça hem bekleyen kuyrukta hem işlemde teklenir (çift indirme/.part yarışı önlenir).
    if (inflightDownloads.has(trackId) || pendingDownloads.some((t) => t.id === trackId)) {
      return { started: false, state: activeDownloads.get(trackId) || { status: 'queued', progress: 0 } }
    }
    setDownloadState(trackId, { status: 'queued', progress: 0 })
    const item = { ...trackData, _priority: priority }
    if (priority) pendingDownloads.unshift(item)
    else pendingDownloads.push(item)
    drainQueue()
    return { started: true, state: activeDownloads.get(trackId) }
  }

drainQueue() {
    if (shuttingDown || !pendingDownloads.length) {
      if (queueDrainTimer) clearTimeout(queueDrainTimer)
      queueDrainTimer = null
      return
    }
    if (pendingDownloads[0]?._priority && queueDrainTimer) {
      clearTimeout(queueDrainTimer)
      queueDrainTimer = null
    }
    while (!shuttingDown && pendingDownloads.length) {
      // Öncelikli (kullanıcı çalmak istediği) işler için ek slot: ön-ısıtmalar dinlemeyi geciktirmesin.
      const isPriority = Boolean(pendingDownloads[0]?._priority)
      const limit = isPriority ? MAX_CONCURRENT_DOWNLOADS + PRIORITY_EXTRA_SLOTS : MAX_CONCURRENT_DOWNLOADS
      if (activeDownloadJobs >= limit) break
      // Önceliksiz indirmeleri zamana yay; kullanıcının çaldığı şarkı önceliğini korur.
      if (!isPriority && pendingDownloads[0]?.source !== 'deezer') {
        const waitMs = PRELOAD_SPACING_MS - (Date.now() - lastSpawnAt)
        if (waitMs > 0) {
          if (!queueDrainTimer) {
            const timer = setTimeout(() => {
              if (queueDrainTimer !== timer) return
              queueDrainTimer = null
              this.drainQueue()
            }, waitMs)
            timer.unref?.()
            queueDrainTimer = timer
          }
          break
        }
      }
      const trackData = pendingDownloads.shift()
      const trackId = trackData.id
      activeDownloadJobs += 1
      lastSpawnAt = Date.now()
      const promise = this.downloadTrackSync(trackData)
        .catch((error) => {
          if (this.isDownloadActive(trackId)) {
            setTerminalState(trackId, { status: 'error', error: extractDownloadError(error), progress: 0 })
          }
          console.error(`[AudioDownloader] download failed for ${trackId}: ${safeErrorForLog(error)}`)
        })
        .finally(() => {
          activeDownloadJobs = Math.max(0, activeDownloadJobs - 1)
          inflightDownloads.delete(trackId)
          this.drainQueue()
          if (!activeDownloadJobs && !pendingDownloads.length) this.scheduleR2OffloadSweep()
        })
      inflightDownloads.set(trackId, promise)
    }
  }

  async shutdown() {
    shuttingDown = true
    for (const trackId of activeDirectPipes.keys()) this.finishDirectPlayback(trackId)
    if (queueDrainTimer) clearTimeout(queueDrainTimer)
    queueDrainTimer = null
    clearInterval(cacheReconcileTimer)
    if (this.r2OffloadTimer) clearTimeout(this.r2OffloadTimer)
    this.r2OffloadTimer = null
    for (const track of pendingDownloads.splice(0)) setTerminalState(track.id, { status: 'error', progress: 0, error: 'Sunucu kapanıyor.' })
    await rustYtdlmGateway.stop()
  }
}

export const audioDownloader = new AudioDownloader()
const cacheReconcileTimer = setInterval(() => {
  audioDownloader.reconcileCache()
  audioDownloader.offloadPendingCacheToR2().catch((error) => {
    console.warn('[AudioDownloader] R2 önbellek taraması başarısız: ' + safeErrorForLog(error))
  })
}, 5 * 60_000)
cacheReconcileTimer.unref?.()
audioDownloader.scheduleR2OffloadSweep(15_000)
