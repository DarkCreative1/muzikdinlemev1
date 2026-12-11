import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { MAX_DOWNLOAD_BYTES } from './config.js'
import { fetchProviderMedia } from './providerMedia.js'

const MANIFEST_LIMIT = 256 * 1024
const SEGMENT_LIMIT = 2_000

async function openMedia(url, signal, transport) {
  const response = await fetchProviderMedia(url, 'soundcloud', { signal, transport })
  if (response.ok && response.body) return response.body
  await response.body?.cancel().catch(() => {})
  throw new Error(`SoundCloud HLS isteği başarısız (${response.status}).`)
}

async function readMediaPlaylist(url, signal, transport) {
  const body = await openMedia(url, signal, transport)
  const chunks = []
  let bytes = 0
  for await (const chunk of body) {
    bytes += chunk.length
    if (bytes > MANIFEST_LIMIT) throw new Error('SoundCloud HLS listesi çok büyük.')
    chunks.push(chunk)
  }
  const lines = Buffer.concat(chunks).toString('utf8').split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
  const maps = lines.filter((line) => line.startsWith('#EXT-X-MAP:'))
  const unsupported = /^#EXT-X-(?:KEY|SESSION-KEY|BYTERANGE|STREAM-INF|I-FRAME-STREAM-INF|DISCONTINUITY)(?::|$)/u
  if (lines[0] !== '#EXTM3U' || !lines.includes('#EXT-X-ENDLIST') || maps.length !== 1 || lines.some((line) => unsupported.test(line))) {
    throw new Error('SoundCloud HLS akış biçimi desteklenmiyor.')
  }
  const initialization = /^#EXT-X-MAP:URI="([^"]+)"$/u.exec(maps[0])?.[1]
  const segments = lines.filter((line) => !line.startsWith('#'))
  if (!initialization || !segments.length || segments.length > SEGMENT_LIMIT) {
    throw new Error('SoundCloud HLS parça listesi geçersiz.')
  }
  return [initialization, ...segments].map((segment) => new URL(segment, url))
}

async function* readSegments(urls, signal, transport) {
  let bytes = 0
  for (const url of urls) {
    const body = await openMedia(url, signal, transport)
    for await (const chunk of body) {
      bytes += chunk.length
      if (bytes > MAX_DOWNLOAD_BYTES) throw new Error('Dosya izin verilen boyutu aşıyor.')
      yield chunk
    }
  }
}

export function createSoundCloudHlsAudio(url, { transport, signal: requestSignal } = {}) {
  const controller = new AbortController()
  const signals = [controller.signal, AbortSignal.timeout(5 * 60_000)]
  if (requestSignal) signals.push(requestSignal)
  const signal = AbortSignal.any(signals)

  return Readable.from((async function* () {
    const urls = await readMediaPlaylist(url, signal, transport)
    // FFmpeg only receives audio bytes over stdin. Node verifies every CDN URL.
    const child = spawn('ffmpeg', [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe',
      '-xerror', '-f', 'mov', '-i', 'pipe:0', '-map', '0:a:0',
      '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'ignore'], signal, windowsHide: true })
    let processError
    const exited = new Promise((resolve) => {
      child.once('error', (error) => { processError = error })
      child.once('close', (code) => resolve(code))
    })
    let inputError
    const writing = pipeline(Readable.from(readSegments(urls, signal, transport)), child.stdin, { signal })
      .catch((error) => { inputError = error; child.kill() })
    try {
      for await (const chunk of child.stdout) yield chunk
      const code = await exited
      await writing
      if (processError?.code === 'ENOENT') throw new Error('SoundCloud HLS için FFmpeg bulunamadı.')
      if (inputError && inputError.code !== 'EPIPE') throw inputError
      if (code !== 0 || processError || inputError) throw new Error('SoundCloud HLS sesi dönüştürülemedi.')
    } finally {
      controller.abort()
      if (!child.killed && child.exitCode === null) child.kill()
    }
  })(), { objectMode: false })
}
