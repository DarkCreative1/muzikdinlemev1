import { performance } from 'node:perf_hooks'

const fixtureCalls = []
let peakRss = process.memoryUsage.rss()
const rssSampler = setInterval(() => {
  peakRss = Math.max(peakRss, process.memoryUsage.rss())
}, 50)
rssSampler.unref?.()

const originalFetch = globalThis.fetch.bind(globalThis)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Search results normally prewarm downloads. Keep this local benchmark network-free.
const { audioDownloader } = await import('../src/audioDownloader.js')
audioDownloader.startBackgroundDownload = () => ({ started: false, state: { status: 'queued' } })
const { default: applicationDb } = await import('../src/db.js')

function send(message) {
  if (typeof process.send === 'function' && process.connected) process.send(message)
}

globalThis.fetch = async (input, init) => {
  const rawUrl = typeof input === 'string' || input instanceof URL ? String(input) : input.url
  const url = new URL(rawUrl)
  if (url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1') {
    return originalFetch(input, init)
  }

  const startedAt = performance.now()
  let response
  if (url.hostname === 'accounts.spotify.com' && url.pathname === '/api/token') {
    await sleep(50)
    response = new Response(JSON.stringify({ access_token: 'fixture-token', expires_in: 3600 }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } else if (url.hostname === 'api.spotify.com' && url.pathname === '/v1/search') {
    await sleep(50)
    response = new Response(JSON.stringify({ tracks: { items: [] } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } else if (url.hostname === 'api.spotify.com' && /^\/v1\/tracks\/[A-Za-z0-9]{22}$/u.test(url.pathname)) {
    await sleep(50)
    response = new Response(JSON.stringify({
      type: 'track',
      id: url.pathname.split('/').at(-1),
      name: 'Fixture Spotify Track',
      artists: [{ name: 'Fixture Artist' }],
      album: { name: 'Fixture Album', images: [] },
      duration_ms: 185_000,
      preview_url: null,
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  } else if (url.hostname === 'api-v2.soundcloud.com' && url.pathname === '/search/tracks') {
    await sleep(50)
    response = new Response(JSON.stringify({ collection: [{
      id: 987654321,
      title: 'Fixture Benchmark Song',
      user: { username: 'Fixture Artist' },
      duration: 185_000,
      permalink_url: 'https://soundcloud.com/fixture/benchmark-song',
      artwork_url: '',
    }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } else if (url.hostname === 'www.youtube.com' && url.pathname === '/youtubei/v1/search') {
    await sleep(50)
    response = new Response('{}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } else if (url.hostname === 'lrclib.net' && url.pathname === '/api/get') {
    await sleep(50)
    response = new Response(JSON.stringify({ syncedLyrics: '[00:01.00] Fixture lyric', plainLyrics: 'Fixture lyric' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } else if (url.hostname === 'api.lyrics.ovh' && url.pathname.startsWith('/v1/')) {
    await sleep(50)
    response = new Response(JSON.stringify({ lyrics: 'Fixture lyric' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  } else {
    throw new Error(`Perf fixture blocked unknown outbound request: ${url.hostname}${url.pathname}`)
  }

  const elapsedMs = Number((performance.now() - startedAt).toFixed(3))
  fixtureCalls.push({ host: url.hostname, path: url.pathname, elapsedMs, status: response.status })
  send({ type: 'perf_fixture_call', call: fixtureCalls.at(-1) })
  return response
}

process.on('message', (message) => {
  if (message?.type !== 'perf_snapshot' || typeof process.send !== 'function') return
  const cpu = process.cpuUsage()
  const memory = process.memoryUsage()
  send({
    type: 'perf_snapshot_result',
    id: message.id,
    at: performance.now(),
    cpuUserMs: cpu.user / 1000,
    cpuSystemMs: cpu.system / 1000,
    rssBytes: memory.rss,
    heapUsedBytes: memory.heapUsed,
    peakRssBytes: peakRss,
    fixtureCalls: [...fixtureCalls],
    dbPragmas: {
      journalMode: applicationDb.pragma('journal_mode', { simple: true }),
      synchronous: applicationDb.pragma('synchronous', { simple: true }),
      foreignKeys: applicationDb.pragma('foreign_keys', { simple: true }),
      busyTimeoutMs: applicationDb.pragma('busy_timeout', { simple: true }),
      tempStore: applicationDb.pragma('temp_store', { simple: true }),
      mmapSizeBytes: applicationDb.pragma('mmap_size', { simple: true }),
    },
  })
})
