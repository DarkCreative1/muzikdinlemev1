import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { createWriteStream } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'

export const AUDIO_QUALITY_BITRATES = new Map([['low', 64], ['standard', 128], ['high', 192], ['very-high', 320]])
const run = promisify(execFile)
const MAX_VARIANT_BYTES = 32 * 1024 * 1024
const MAX_CACHE_BYTES = 64 * 1024 * 1024

export function createAudioQualityCache({ maxSourceBytes, ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg' }) {
  const cache = new Map()
  const pending = new Map()
  const shutdown = new AbortController()
  let cachedBytes = 0

  const keyFor = (id, quality) => `${id}:${quality}`
  function find(id, quality) {
    const key = keyFor(id, quality)
    const hit = cache.get(key)
    if (!hit) return null
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }

  async function encode(bitrate, getSource, signal) {
    let directory
    let source
    try {
      source = await getSource(signal)
      let input = source.path
      if (!input) {
        const body = Readable.fromWeb(source.body)
        try {
          directory = await mkdtemp(path.join(os.tmpdir(), 'wavebox-quality-'))
          input = path.join(directory, 'source')
          let size = 0
          const limit = new Transform({
            transform(chunk, _encoding, callback) {
              size += chunk.length
              if (size > maxSourceBytes) return callback(new Error('Audio source exceeds conversion size limit'))
              callback(null, chunk)
            },
          })
          await pipeline(body, limit, createWriteStream(input), { signal })
        } finally {
          body.destroy()
        }
      }

      const { stdout } = await run(ffmpeg, [
        '-hide_banner', '-nostdin', '-loglevel', 'error', '-xerror',
        '-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mp3,mov,matroska,webm,aac,ogg,wav,flac',
        '-i', input, '-map', '0:a:0', '-map_metadata', '-1',
        '-c:a', 'libmp3lame', '-ac', '2', '-ar', '44100', '-b:a', `${bitrate}k`, '-f', 'mp3', 'pipe:1',
      ], { encoding: 'buffer', maxBuffer: MAX_VARIANT_BYTES, signal, windowsHide: true })
      if (!stdout.length) throw new Error('Audio conversion produced no output')
      return stdout
    } finally {
      source?.release?.()
      if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {})
    }
  }

  async function get(id, quality, getSource) {
    const hit = find(id, quality)
    if (hit) return hit
    const key = keyFor(id, quality)
    const running = pending.get(key)
    if (running) return running
    if (pending.size >= 2 || shutdown.signal.aborted) {
      throw new Error('Audio conversion capacity is full')
    }

    const signal = AbortSignal.any([shutdown.signal, AbortSignal.timeout(35_000)])
    const work = encode(AUDIO_QUALITY_BITRATES.get(quality), getSource, signal).then((buffer) => {
      for (const [oldKey, oldBuffer] of cache) {
        if (cachedBytes + buffer.length <= MAX_CACHE_BYTES) break
        cache.delete(oldKey)
        cachedBytes -= oldBuffer.length
      }
      cache.set(key, buffer)
      cachedBytes += buffer.length
      return buffer
    }).finally(() => pending.delete(key))
    pending.set(key, work)
    return work
  }

  return {
    find,
    get,
    async stop() {
      shutdown.abort()
      await Promise.allSettled(pending.values())
      cache.clear()
      cachedBytes = 0
    },
  }
}
