import { Agent, request } from 'node:https'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { createPublicLookup } from './publicLookup.js'

const MEDIA_HOSTS = new Map([
  ['soundcloud', 'sndcdn.com'],
  ['deezer', 'dzcdn.net'],
  ['rapid', 'googlevideo.com'],
  ['piped', 'googlevideo.com'],
])
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 4
const MEDIA_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const mediaAgent = new Agent({ keepAlive: true, maxTotalSockets: 64, lookup: createPublicLookup() })

export function requestMedia(url, { signal, requestImpl = request } = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = requestImpl(url, {
      agent: mediaAgent,
      rejectUnauthorized: true,
      signal,
      headers: { 'User-Agent': MEDIA_USER_AGENT, 'Accept-Encoding': 'identity' },
    }, (incoming) => {
      try {
        const status = incoming.statusCode
        const headers = new Headers(incoming.headers)
        const encoding = headers.get('content-encoding')?.trim().toLowerCase()
        if (status >= 200 && status < 300 && encoding && encoding !== 'identity') {
          throw new Error('Sağlayıcı sıkıştırılmış medya yanıtı döndürdü.')
        }
        const body = [204, 205, 304].includes(status) ? null : Readable.toWeb(incoming, {
          strategy: { highWaterMark: 64 * 1024, size: (chunk) => chunk.byteLength },
        })
        if (!body) incoming.destroy()
        resolve(new Response(body, { status, headers }))
      } catch (error) {
        incoming.destroy()
        reject(error)
      }
    })
    outgoing.once('error', reject)
    outgoing.once('upgrade', (_response, socket) => {
      socket.destroy()
      reject(new Error('Sağlayıcı beklenmeyen bir protokol yükseltmesi döndürdü.'))
    })
    outgoing.end()
  })
}

function isHttpsMediaOrigin(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password
    && url.hostname.includes('.') && !url.hostname.endsWith('.')
    && !url.hostname.endsWith('.localhost') && !isIP(url.hostname)
}

function configuredOrigins() {
  const origins = new Set()
  for (const value of (process.env.MEDIA_TRUSTED_ORIGINS || '').split(',')) {
    if (!value.trim()) continue
    try {
      const url = new URL(value.trim())
      if (isHttpsMediaOrigin(url) && url.pathname === '/' && !url.search && !url.hash) {
        origins.add(url.origin)
      }
    } catch {}
  }
  return origins
}

export async function fetchProviderMedia(input, provider, { signal, transport = requestMedia } = {}) {
  const suffix = MEDIA_HOSTS.get(provider)
  if (!suffix) throw new Error('Medya sağlayıcısına izin verilmiyor.')
  const origins = configuredOrigins()
  const deadline = signal ?? AbortSignal.timeout(5 * 60_000)
  let url = new URL(input)

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const knownHost = url.hostname === suffix || url.hostname.endsWith(`.${suffix}`)
      || (provider === 'soundcloud' && url.hostname === 'playback.media-streaming.soundcloud.cloud')
    if (!isHttpsMediaOrigin(url) || (!knownHost && !origins.has(url.origin))) {
      throw new Error('Sağlayıcı medya adresine izin verilmiyor.')
    }

    const response = await transport(url, { signal: deadline })
    if (!REDIRECT_STATUS.has(response.status)) return response

    const location = response.headers.get('location')
    response.body?.cancel().catch(() => {})
    if (!location || hop === MAX_REDIRECTS) throw new Error('Sağlayıcı medya yönlendirmesi geçersiz.')
    url = new URL(location, url)
  }
}
