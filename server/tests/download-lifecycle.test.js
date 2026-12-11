import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { after, test } from 'node:test'

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wavebox-download-lifecycle-'))
const downloadDir = path.join(testRoot, 'downloads')
fs.mkdirSync(downloadDir, { recursive: true })
process.env.DB_PATH = path.join(testRoot, 'isolated.sqlite')
process.env.DOWNLOADS_DIR = downloadDir
process.env.MAX_CACHE_BYTES = String(1024 * 1024)
process.env.MAX_DOWNLOAD_BYTES = String(1024 * 1024)
process.env.USERPROFILE = testRoot
process.env.HOME = testRoot
process.env.SC_CLIENT_ID = ''
process.env.SC_COOKIES_FILE = path.join(testRoot, 'no-sc-cookie')
process.env.DEEZER_ARL = ''
process.env.DEEZER_ARL_FILE = path.join(testRoot, 'no-deezer-arl')
process.env.YT_COOKIES_FILE = path.join(testRoot, 'no-youtube-cookie')
process.env.YT_COOKIES_B64 = 'bm90LWNvb2tpZXM='
process.env.PIPED_API_URL = ''
process.env.PIPED_API_URLS = ''
process.env.RAPIDAPI_KEY = ''
process.env.R2_ENABLED = 'false'
process.env.R2_WORKER_URL = ''
process.env.R2_PROXY_KEY = ''
process.env.D1_AUTH_API_URL = ''
process.env.D1_AUTH_PROXY_KEY = ''

const [{ audioDownloader, activeDownloads, createRustPlaybackStream }, { setDownloadState }, { default: db, getTrack, saveOrUpdateTrack }] = await Promise.all([
  import('../src/audioDownloader.js'),
  import('../src/downloadState.js'),
  import('../src/db.js'),
])
const { rustPlaybackUrl, selectPlaybackUrl } = await import('../src/playbackRouting.js')
const { fetchR2ToFile, probeR2, uploadFile } = await import('../src/r2Storage.js')

after(() => {
  audioDownloader.shutdown()
  db.close()
  fs.rmSync(testRoot, { recursive: true, force: true })
})

test('a selected YouTube source ID resolves without waiting for backup candidate search', async (t) => {
  const videoId = 'abc123XYZ78'
  let backupSearchStarted = false
  t.mock.method(audioDownloader, 'findYouTubeCandidates', () => {
    backupSearchStarted = true
    return new Promise(() => {})
  })

  const source = await Promise.race([
    audioDownloader.findDownloadableSource({
      id: 'direct-youtube-source-fixture',
      artist: 'Fixture Artist',
      title: 'Fixture Track',
      duration: 206,
      source: 'youtube',
      source_id: videoId,
    }),
    new Promise((resolve) => setTimeout(() => resolve(null), 75)),
  ])

  assert.equal(source?.source, 'youtube')
  assert.equal(source?.videoId, videoId)
  assert.equal(source?.url, `https://www.youtube.com/watch?v=${videoId}`)
  assert.equal(backupSearchStarted, false)
})

test('a Rust WebM playback stream carries the expected duration in its Info header', async () => {
  const trackId = 'webm-duration-header-fixture'
  const segmentHeader = Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
  const ebmlHeader = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80])
  const infoPayload = Buffer.from([0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40])
  const info = Buffer.concat([Buffer.from([0x15, 0x49, 0xa9, 0x66, 0x87]), infoPayload])
  const firstCluster = Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x81, 0x00])
  const webm = Buffer.concat([ebmlHeader, segmentHeader, info, firstCluster])
  const originalYoutubeDisabled = process.env.YT_DISABLE
  process.env.YT_DISABLE = '0'

  try {
    const result = await audioDownloader.streamYoutubeViaRust(trackId, { videoId: 'abc123XYZ78' }, {
      expectedDuration: 90,
      createRustStream: () => Readable.from([webm]),
    })
    assert.ok(result?.path)
    const output = fs.readFileSync(result.path)
    const durationOffset = output.indexOf(Buffer.from([0x44, 0x89]))
    assert.notEqual(durationOffset, -1, 'WebM Info must contain a Duration element')
    assert.equal(output[durationOffset + 2], 0x88, 'Duration must be an 8-byte float')
    assert.equal(output.readDoubleBE(durationOffset + 3), 90_000, '90 seconds must be encoded in millisecond timecode units')
  } finally {
    if (originalYoutubeDisabled === undefined) delete process.env.YT_DISABLE
    else process.env.YT_DISABLE = originalYoutubeDisabled
    for (const suffix of ['.webm', '.rust.webm.part']) {
      const file = path.join(downloadDir, `${trackId}${suffix}`)
      audioDownloader.forgetCachedFile(file)
      fs.rmSync(file, { force: true })
    }
    activeDownloads.delete(trackId)
  }
})

test('a cached legacy WebM receives duration metadata before playback', () => {
  const trackId = 'legacy-webm-duration-fixture'
  const file = path.join(downloadDir, `${trackId}.webm`)
  const segmentHeader = Buffer.from([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])
  const ebmlHeader = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80])
  const infoPayload = Buffer.from([0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40])
  const info = Buffer.concat([Buffer.from([0x15, 0x49, 0xa9, 0x66, 0x87]), infoPayload])
  const legacyWebm = Buffer.concat([
    ebmlHeader,
    segmentHeader,
    info,
    Buffer.from([0x1f, 0x43, 0xb6, 0x75, 0x81, 0x00]),
    Buffer.alloc(11_000),
  ])
  saveOrUpdateTrack({ id: trackId, artist: 'Fixture Artist', title: 'Fixture Track', duration: 90, source: 'spotify' })
  fs.writeFileSync(file, legacyWebm)
  audioDownloader.registerCachedFile(file)

  try {
    assert.equal(audioDownloader.getCachedFile(trackId), file)
    const output = fs.readFileSync(file)
    const durationOffset = output.indexOf(Buffer.from([0x44, 0x89]))
    assert.notEqual(durationOffset, -1, 'legacy WebM cache entries must be normalized before serving')
    assert.equal(output.readDoubleBE(durationOffset + 3), 90_000)
  } finally {
    audioDownloader.forgetCachedFile(file)
    fs.rmSync(file, { force: true })
    activeDownloads.delete(trackId)
  }
})

test('unavailable YouTube audio keeps the selected video ID across download attempts', async (t) => {
  const trackId = 'lazy-youtube-backup-fixture'
  const directVideoId = 'abc123XYZ78'
  const backupVideoId = 'def456UVW90'
  const order = []
  const cachedPath = path.join(downloadDir, `${trackId}.webm`)
  t.mock.method(audioDownloader, 'streamYoutubeViaRust', async (_id, candidate) => {
    order.push(`attempt:${candidate.videoId}`)
    if (candidate.videoId === directVideoId) return null
    fs.writeFileSync(cachedPath, Buffer.alloc(900_000))
    return { path: cachedPath, source: 'rust' }
  })
  t.mock.method(audioDownloader, 'findYouTubeCandidates', async () => {
    assert.deepEqual(order, [`attempt:${directVideoId}`])
    order.push('backup-search')
    return {
      best: { url: `https://www.youtube.com/watch?v=${directVideoId}`, title: 'Fixture Track', source: 'youtube', videoId: directVideoId },
      alternatives: [{ url: `https://www.youtube.com/watch?v=${backupVideoId}`, title: 'Fixture Track', source: 'youtube', videoId: backupVideoId }],
    }
  })
  try {
    await assert.rejects(audioDownloader.downloadTrackSync({
      id: trackId,
      artist: 'Fixture Artist',
      title: 'Fixture Track',
      duration: 206,
      source: 'youtube',
      source_id: directVideoId,
    }), /Rust serve/u)
    assert.deepEqual(order, [`attempt:${directVideoId}`])
  } finally {
    audioDownloader.forgetCachedFile(cachedPath)
    fs.rmSync(cachedPath, { force: true })
    activeDownloads.delete(trackId)
  }
})

test('a high-confidence YouTube candidate does not wait for slow Deezer discovery on catalog tracks', async (t) => {
  const youtubeCandidate = {
    url: 'https://www.youtube.com/watch?v=abc123XYZ78',
    title: 'Fixture Artist - Fixture Track (Official Audio)',
    source: 'youtube',
    videoId: 'abc123XYZ78',
    matchConfidence: 'high',
  }
  t.mock.method(audioDownloader, 'findYouTubeCandidates', async () => ({ best: youtubeCandidate, alternatives: [] }))
  t.mock.method(audioDownloader, 'findDeezerSource', () => new Promise(() => {}))

  const source = await Promise.race([
    audioDownloader.findDownloadableSource({
      id: 'catalog-fast-youtube-fixture',
      artist: 'Fixture Artist',
      title: 'Fixture Track',
      duration: 206,
      source: 'spotify',
      source_id: 'spotify-fixture-id',
    }),
    new Promise((resolve) => setTimeout(() => resolve(null), 75)),
  ])

  assert.equal(source?.source, 'youtube')
  assert.equal(source?.videoId, youtubeCandidate.videoId)
})

test('a strict full-length YouTube match is marked high-confidence for catalog arbitration', async () => {
  const originalFetch = globalThis.fetch
  const videoId = 'ghi789JKL01'
  const query = 'NoPrefetch Fixture Artist NoPrefetch Fixture Track'
  globalThis.fetch = async () => new Response(JSON.stringify({
    contents: {
      sectionListRenderer: {
        contents: [{
          itemSectionRenderer: {
            contents: [{
              videoRenderer: {
                videoId,
                title: { runs: [{ text: 'NoPrefetch Fixture Artist - NoPrefetch Fixture Track (Official Audio)' }] },
                ownerText: { runs: [{ text: 'NoPrefetch Fixture Artist' }] },
                lengthText: { simpleText: '3:26' },
              },
            }],
          },
        }],
      },
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })

  try {
    const candidates = await audioDownloader.findYouTubeCandidates({
      artist: 'NoPrefetch Fixture Artist',
      title: 'NoPrefetch Fixture Track',
      source: 'spotify',
    }, 206, Date.now(), 2_000, 1_000)
    assert.equal(candidates.best?.videoId, videoId)
    assert.equal(candidates.best?.matchConfidence, 'high')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('catalog downloads reject near-title matches and alternate video cuts', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    if (new URL(input).hostname === 'music.youtube.com') return Response.json({})
    const candidates = [
      ['jVQNc2XfCPk', 'Manifest - Snap | Official Dance Video', '2:40'],
      ['ghi789JKL01', 'Manifest - Snap | Official Music Video', '2:46'],
      ['abc123XYZ78', 'Manifest - Snap Back (Official Audio)', '2:30'],
      ['def456UVW90', 'Manifest - Snap (Official Audio)', '2:30'],
    ]
    return Response.json(candidates.map(([videoId, title, duration]) => ({
      videoRenderer: {
        videoId, title: { simpleText: title }, ownerText: { simpleText: 'Manifest' },
        lengthText: { simpleText: duration },
      },
    })))
  })
  const tracks = await audioDownloader.findYouTubeCandidates(
    { artist: 'Manifest', title: 'Snap', source: 'spotify' }, 149, Date.now(), 2_000, 1_000,
  )
  assert.equal(tracks.best?.videoId, 'def456UVW90')
  assert.deepEqual(tracks.alternatives, [])
})

test('a standard-confidence YouTube candidate continues to defer to a Deezer catalog result', async (t) => {
  let resolveDeezer
  let settled = false
  const deezerCandidate = { url: 'https://fixture.invalid/audio.mp3', title: 'Fixture Track', source: 'deezer', sngId: '12345' }
  t.mock.method(audioDownloader, 'findYouTubeCandidates', async () => ({
    best: { url: 'https://www.youtube.com/watch?v=abc123XYZ78', title: 'Fixture Track', source: 'youtube', videoId: 'abc123XYZ78', matchConfidence: 'standard' },
    alternatives: [],
  }))
  t.mock.method(audioDownloader, 'findDeezerSource', () => new Promise((resolve) => { resolveDeezer = resolve }))

  const resultPromise = audioDownloader.findDownloadableSource({
    id: 'catalog-deezer-preference-fixture',
    artist: 'Fixture Artist',
    title: 'Fixture Track',
    duration: 206,
    source: 'spotify',
    source_id: 'spotify-fixture-id',
  }).then((source) => { settled = true; return source })
  await new Promise((resolve) => setTimeout(resolve, 25))
  assert.equal(settled, false)

  resolveDeezer(deezerCandidate)
  assert.equal(await resultPromise, deezerCandidate)
})

test('a pending Deezer catalog lookup is reused if a fast YouTube candidate later fails', async (t) => {
  const trackId = 'catalog-reuse-deezer-fixture'
  const cachedPath = path.join(downloadDir, `${trackId}.mp3`)
  const deezerCandidate = { url: 'https://fixture.invalid/audio.mp3', title: 'Fixture Track', source: 'deezer', sngId: '12345' }
  let resolveDeezer
  let deezerSearchCalls = 0
  const deezerPromise = new Promise((resolve) => { resolveDeezer = resolve })

  t.mock.method(audioDownloader, 'streamYoutubeViaRust', async () => null)
  t.mock.method(audioDownloader, 'findYouTubeCandidates', async () => ({
    best: { url: 'https://www.youtube.com/watch?v=abc123XYZ78', title: 'Fixture Track', source: 'youtube', videoId: 'abc123XYZ78', matchConfidence: 'high' },
    alternatives: [],
  }))
  t.mock.method(audioDownloader, 'findDeezerSource', () => { deezerSearchCalls += 1; return deezerPromise })
  t.mock.method(audioDownloader, 'findSoundCloudSource', async () => null)
  t.mock.method(audioDownloader, 'downloadDeezerSync', async () => {
    fs.writeFileSync(cachedPath, Buffer.alloc(16_000))
    return cachedPath
  })
  setTimeout(() => resolveDeezer(deezerCandidate), 25)

  try {
    const downloadedPath = await audioDownloader.downloadTrackSync({
      id: trackId,
      artist: 'Fixture Artist',
      title: 'Fixture Track',
      duration: 206,
      source: 'spotify',
      source_id: 'spotify-fixture-id',
    })
    assert.equal(downloadedPath, cachedPath)
    assert.equal(deezerSearchCalls, 1)
  } finally {
    audioDownloader.forgetCachedFile(cachedPath)
    fs.rmSync(cachedPath, { force: true })
    activeDownloads.delete(trackId)
  }
})

test('a network interruption removes the partial file and preserves no completed cache entry', async (t) => {
  const trackId = 'network-interruption-fixture'
  let reads = 0
  t.mock.method(audioDownloader, 'requestMedia', async (url) => {
    assert.equal(new URL(url).hostname, 'media.sndcdn.com')
    const body = new ReadableStream({
      pull(controller) {
        reads += 1
        if (reads === 1) controller.enqueue(new Uint8Array([1, 2, 3, 4]))
        else controller.error(new Error('fixture network interruption'))
      },
    })
    return new Response(body, { status: 200 })
  })

  await assert.rejects(audioDownloader.downloadDirectUrl(`https://media.sndcdn.com/${trackId}`, trackId, '.mp3', { provider: 'soundcloud' }), /fixture network interruption/u)
  assert.equal(fs.existsSync(path.join(downloadDir, `${trackId}.mp3.part`)), false)
  assert.equal(fs.existsSync(path.join(downloadDir, `${trackId}.mp3`)), false)
})

test('a truncated Deezer response that misses its advertised filesize is discarded', async (t) => {
  const trackId = 'truncated-deezer-filesize-fixture'
  const finalPath = path.join(downloadDir, `${trackId}.mp3`)
  t.mock.method(audioDownloader, 'requestMedia', async () => new Response(Buffer.alloc(810_000, 3), { status: 200 }))

  try {
    await assert.rejects(
      audioDownloader.downloadDeezerSync({
        url: `https://media.dzcdn.net/${trackId}`,
        sngId: trackId,
        filesize: 900_000,
      }, trackId, { duration: 20 }),
      /filesize/u,
    )
    assert.equal(fs.existsSync(finalPath), false)
    assert.equal(fs.existsSync(`${finalPath}.part`), false)
  } finally {
    audioDownloader.forgetCachedFile(finalPath)
    fs.rmSync(finalPath, { force: true })
    fs.rmSync(`${finalPath}.part`, { force: true })
  }
})

test('a short YouTube stream is discarded before cross-provider fallback is skipped', async (t) => {
  const trackId = 'short-youtube-cross-provider-fallback-fixture'
  const shortPath = path.join(downloadDir, `${trackId}.webm`)
  const fallbackPath = path.join(downloadDir, `${trackId}.mp3`)
  let deezerFallbackCalls = 0

  t.mock.method(audioDownloader, 'findDownloadableSource', async () => ({
    source: 'youtube', videoId: 'abc123XYZ78', title: 'Fixture Track', alternatives: [],
  }))
  t.mock.method(audioDownloader, 'streamYoutubeViaRust', async () => {
    fs.writeFileSync(shortPath, Buffer.alloc(130_000, 1))
    return { path: shortPath, source: 'rust' }
  })
  t.mock.method(audioDownloader, 'findDeezerSource', async () => {
    deezerFallbackCalls += 1
    return { source: 'deezer', url: 'https://fixture.invalid/full.mp3', sngId: 'fixture-song' }
  })
  t.mock.method(audioDownloader, 'downloadDeezerSync', async () => {
    fs.writeFileSync(fallbackPath, Buffer.alloc(800_000, 2))
    return fallbackPath
  })

  try {
    const downloaded = await audioDownloader.downloadTrackSync({
      id: trackId, title: 'Fixture Track', artist: 'Fixture Artist', duration: 60,
      source: 'spotify', source_id: 'fixture-spotify-track',
    })

    assert.equal(downloaded, fallbackPath)
    assert.equal(deezerFallbackCalls, 1)
    assert.equal(fs.existsSync(shortPath), false, 'the truncated WebM must not remain cached')
  } finally {
    audioDownloader.forgetCachedFile(shortPath)
    audioDownloader.forgetCachedFile(fallbackPath)
    fs.rmSync(shortPath, { force: true })
    fs.rmSync(fallbackPath, { force: true })
    activeDownloads.delete(trackId)
  }
})

test('a direct audio response exposes each chunk before the cache file is complete', async (t) => {
  const trackId = 'direct-stream-tee-fixture'
  const firstChunk = Buffer.alloc(32_768, 7)
  let closeBody
  let resolveFirstChunk
  const firstChunkReceived = new Promise((resolve) => { resolveFirstChunk = resolve })
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(firstChunk)
      closeBody = () => controller.close()
    },
  })
  t.mock.method(audioDownloader, 'requestMedia', async () => new Response(body, { status: 200, headers: { 'Content-Type': 'audio/mp4' } }))
  let downloadFinished = false
  let pipe
  let resolveStreamedChunk
  const streamedChunk = new Promise((resolve) => { resolveStreamedChunk = resolve })
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  const follow = audioDownloader.createFollowStream(trackId, 0, { pollMs: 5, stallTimeoutMs: 1_000 })
  const received = []
  follow.on('data', (chunk) => { received.push(chunk); resolveStreamedChunk() })

  try {
    const download = audioDownloader.downloadDirectUrl(`https://media.sndcdn.com/${trackId}`, trackId, '.m4a', {
      provider: 'soundcloud',
      onFirstChunk: () => { pipe = audioDownloader.startDirectPlayback(trackId) },
      onChunk: (chunk) => { assert.deepEqual(chunk, firstChunk); pipe.write(chunk); resolveFirstChunk() },
    }).finally(() => { downloadFinished = true })
    await Promise.race([firstChunkReceived, new Promise((_, reject) => setTimeout(() => reject(new Error('direct stream callback was not invoked')), 200))])
    await Promise.race([streamedChunk, new Promise((_, reject) => setTimeout(() => reject(new Error('direct bytes did not reach follow stream')), 200))])
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(downloadFinished, false)
    assert.deepEqual(received[0], firstChunk)
    assert.equal(fs.statSync(path.join(downloadDir, `${trackId}.m4a.part`)).size, firstChunk.length)

    closeBody()
    const completed = await download
    assert.equal(fs.readFileSync(completed).equals(firstChunk), true)
  } finally {
    audioDownloader.finishDirectPlayback(trackId)
    follow.closeFollow()
    activeDownloads.delete(trackId)
    fs.rmSync(path.join(downloadDir, `${trackId}.m4a.part`), { force: true })
    fs.rmSync(path.join(downloadDir, `${trackId}.m4a`), { force: true })
  }
})

test('the Rust serve stream is the only primary YouTube audio source', async (t) => {
  const originalDisable = process.env.YT_DISABLE
  delete process.env.YT_DISABLE
  t.after(() => {
    if (originalDisable === undefined) delete process.env.YT_DISABLE
    else process.env.YT_DISABLE = originalDisable
  })
  const trackId = 'rust-serve-primary-fixture'
  const videoId = 'sMcWOaJFuw0'
  const firstChunk = Buffer.concat([Buffer.alloc(32_768, 7), Buffer.from([0x1f, 0x43, 0xb6, 0x75])])
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  const follow = audioDownloader.createFollowStream(trackId, 0, { pollMs: 5, stallTimeoutMs: 1_000 })
  const playerChunk = new Promise((resolve) => follow.once('data', resolve))
  t.after(() => {
    audioDownloader.finishDirectPlayback(trackId)
    follow.closeFollow()
    activeDownloads.delete(trackId)
    audioDownloader.forgetCachedFile(path.join(downloadDir, `${trackId}.webm`))
    fs.rmSync(path.join(downloadDir, `${trackId}.rust.webm.part`), { force: true })
    fs.rmSync(path.join(downloadDir, `${trackId}.webm`), { force: true })
  })

  const result = await audioDownloader.streamYoutubeViaRust(trackId, {
    source: 'youtube', videoId, url: `https://www.youtube.com/watch?v=${videoId}`,
  }, {
    createRustStream: (id, options) => {
      assert.equal(id, videoId)
      assert.ok(options.signal instanceof AbortSignal)
      return Readable.from([firstChunk])
    },
  })

  assert.ok(result?.path)
  await Promise.race([playerChunk, new Promise((_, reject) => setTimeout(() => reject(new Error('Rust serve bytes did not reach the player stream')), 250))])
  assert.equal(result?.source, 'rust')
  assert.equal(path.basename(result.path), `${trackId}.webm`)
  assert.equal(fs.readFileSync(result.path).equals(firstChunk), true)
})

test('the configured Rust gateway supplies the playback stream', async (t) => {
  const videoId = 'sMcWOaJFuw0'
  const firstChunk = Buffer.concat([Buffer.alloc(32_768, 7), Buffer.from([0x1f, 0x43, 0xb6, 0x75])])
  const originalGatewayUrl = process.env.YTDLM_RUST_GATEWAY_URL
  const originalApiKey = process.env.YTDLM_API_KEY
  const originalFetch = globalThis.fetch
  let requestedPath = ''
  let healthApiKey = ''
  let streamApiKey = ''
  const gateway = createServer((request, response) => {
    requestedPath = request.url
    if (request.url === '/health') {
      healthApiKey = request.headers['x-api-key'] || ''
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end('{"status":"ok"}')
      return
    }
    streamApiKey = request.headers['x-api-key'] || ''
    response.writeHead(200, { 'Content-Type': 'audio/webm; codecs="opus"' })
    response.end(firstChunk)
  })
  await new Promise((resolve, reject) => {
    gateway.once('error', reject)
    gateway.listen(0, '127.0.0.1', resolve)
  })
  const gatewayUrl = `http://127.0.0.1:${gateway.address().port}`
  process.env.YTDLM_RUST_GATEWAY_URL = gatewayUrl
  process.env.YTDLM_API_KEY = 'fixture-api-key'
  t.mock.method(globalThis, 'fetch', (input, init) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (url.origin !== gatewayUrl) return Promise.resolve(new Response('unexpected non-gateway request', { status: 503 }))
    return originalFetch(input, init)
  })

  t.after(async () => {
    if (originalGatewayUrl === undefined) delete process.env.YTDLM_RUST_GATEWAY_URL
    else process.env.YTDLM_RUST_GATEWAY_URL = originalGatewayUrl
    if (originalApiKey === undefined) delete process.env.YTDLM_API_KEY
    else process.env.YTDLM_API_KEY = originalApiKey
    await new Promise((resolve) => gateway.close(resolve))
  })

  assert.equal(typeof createRustPlaybackStream, 'function', 'the production stream factory must use Rust serve')
  const source = createRustPlaybackStream(videoId, { itag: 251, guest: true, signal: new AbortController().signal })
  const chunks = []
  for await (const chunk of source) chunks.push(Buffer.from(chunk))

  const requestedUrl = new URL(requestedPath, gatewayUrl)
  assert.equal(requestedUrl.pathname, '/stream')
  assert.equal(requestedUrl.searchParams.get('v'), videoId)
  assert.equal(requestedUrl.searchParams.get('itag'), '251')
  assert.equal(requestedUrl.searchParams.get('guest'), '1')
  assert.equal(healthApiKey, 'fixture-api-key')
  assert.equal(streamApiKey, 'fixture-api-key')
  assert.deepEqual(Buffer.concat(chunks), firstChunk)
})

test('direct Rust playback requires internal and public URLs and no API key', () => {
  const track = { source: 'youtube', source_id: 'sMcWOaJFuw0' }
  const environment = {
    YTDLM_RUST_GATEWAY_URL: 'http://rust-internal:8787',
    YTDLM_RUST_PUBLIC_GATEWAY_URL: 'https://audio.example/ytdlm/',
    YTDLM_API_KEY: '',
  }

  const directUrl = rustPlaybackUrl(track, environment)
  assert.ok(directUrl)
  const parsed = new URL(directUrl)
  assert.equal(parsed.href, 'https://audio.example/ytdlm/stream?v=sMcWOaJFuw0&itag=251&guest=1')
  assert.equal(parsed.searchParams.has('key'), false)
  assert.equal(selectPlaybackUrl(track, 'track-id', environment), directUrl)
})

test('direct Rust playback defers cache queue work until the resolve response is sent', async (t) => {
  const trackId = 'direct-rust-deferred-cache-fixture'
  const response = new EventEmitter()
  const originalDrainQueue = audioDownloader.drainQueue.bind(audioDownloader)
  let drainCalls = 0
  let downloadStarted = false
  t.mock.method(audioDownloader, 'downloadTrackSync', async () => { downloadStarted = true })
  t.mock.method(audioDownloader, 'drainQueue', () => {
    drainCalls += 1
    originalDrainQueue()
  })
  t.after(() => activeDownloads.delete(trackId))

  const result = audioDownloader.startBackgroundDownload({ id: trackId, source: 'youtube' }, {
    priority: true,
    deferUntilResponse: response,
  })

  assert.equal(result.started, true)
  assert.equal(result.state.status, 'queued')
  assert.equal(drainCalls, 0, 'cache work must not start before the Rust URL response is sent')
  assert.equal(downloadStarted, false)

  response.emit('finish')
  await new Promise((resolve) => setImmediate(resolve))
  assert.ok(drainCalls >= 1, 'the queue should be drained after the response finishes')
  assert.equal(downloadStarted, true, 'cache download should start after the response finishes')
})

test('Node stream fallback continues to start cache queue work immediately', (t) => {
  const trackId = 'node-fallback-immediate-cache-fixture'
  const originalDrainQueue = audioDownloader.drainQueue.bind(audioDownloader)
  let drainCalls = 0
  let downloadStarted = false
  t.mock.method(audioDownloader, 'downloadTrackSync', async () => { downloadStarted = true })
  t.mock.method(audioDownloader, 'drainQueue', () => {
    drainCalls += 1
    originalDrainQueue()
  })
  t.after(() => activeDownloads.delete(trackId))

  const result = audioDownloader.startBackgroundDownload({ id: trackId, source: 'youtube' }, { priority: true })

  assert.equal(result.started, true)
  assert.ok(drainCalls >= 1)
  assert.equal(downloadStarted, true)
})

test('missing, protected, or non-YouTube public gateways keep the Node stream URL', () => {
  const track = { source: 'youtube', source_id: 'sMcWOaJFuw0' }
  const base = {
    YTDLM_RUST_GATEWAY_URL: 'http://rust-internal:8787',
    YTDLM_RUST_PUBLIC_GATEWAY_URL: 'https://audio.example',
    YTDLM_API_KEY: '',
  }

  for (const environment of [
    { ...base, YTDLM_RUST_PUBLIC_GATEWAY_URL: '' },
    { ...base, YTDLM_RUST_GATEWAY_URL: '' },
    { ...base, YTDLM_API_KEY: 'private-secret' },
    { ...base, YT_DISABLE: '1' },
  ]) {
    assert.equal(rustPlaybackUrl(track, environment), null)
    assert.equal(selectPlaybackUrl(track, 'track-id', environment), '/api/stream/track-id')
  }

  assert.equal(rustPlaybackUrl({ source: 'spotify', source_id: track.source_id }, base), null)
  assert.equal(rustPlaybackUrl({ source: 'youtube', source_id: 'invalid' }, base), null)
  assert.equal(
    rustPlaybackUrl(track, { ...base, YTDLM_RUST_PUBLIC_GATEWAY_URL: 'https://audio.example/?key=secret' }),
    null,
  )
})

test('a late follow stream replays the start of an active Rust serve source', async (t) => {
  const trackId = 'rust-late-follow-replay-fixture'
  const videoId = 'sMcWOaJFuw0'
  const firstChunk = Buffer.concat([Buffer.alloc(32_768, 7), Buffer.from([0x1f, 0x43, 0xb6, 0x75])])
  const laterChunk = Buffer.from('later-audio-bytes')
  let signalFirstChunkWritten
  let releaseLaterChunk
  const firstChunkWritten = new Promise((resolve) => { signalFirstChunkWritten = resolve })
  const laterChunkGate = new Promise((resolve) => { releaseLaterChunk = resolve })
  let download
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  t.after(async () => {
    releaseLaterChunk()
    if (download) await download.catch(() => {})
    audioDownloader.finishDirectPlayback(trackId)
    activeDownloads.delete(trackId)
    audioDownloader.forgetCachedFile(path.join(downloadDir, `${trackId}.webm`))
    fs.rmSync(path.join(downloadDir, `${trackId}.rust.webm.part`), { force: true })
    fs.rmSync(path.join(downloadDir, `${trackId}.webm`), { force: true })
  })

  download = audioDownloader.streamYoutubeViaRust(trackId, {
    source: 'youtube', videoId, url: `https://www.youtube.com/watch?v=${videoId}`,
  }, {
    createRustStream: () => Readable.from((async function* () {
      yield firstChunk
      signalFirstChunkWritten()
      await laterChunkGate
      yield laterChunk
    })()),
  })

  await Promise.race([
    firstChunkWritten,
    new Promise((_, reject) => setTimeout(() => reject(new Error('initial Rust serve bytes were not written')), 500)),
  ])
  await new Promise((resolve) => setImmediate(resolve))

  const follow = audioDownloader.createFollowStream(trackId, 0, { pollMs: 5, stallTimeoutMs: 1_000 })
  t.after(() => follow.closeFollow())
  const chunks = []
  let resolveReplayedPrefix
  const replayedPrefix = new Promise((resolve) => { resolveReplayedPrefix = resolve })
  follow.on('data', (chunk) => {
    chunks.push(Buffer.from(chunk))
    if (Buffer.concat(chunks).length >= firstChunk.length) resolveReplayedPrefix()
  })

  await Promise.race([
    replayedPrefix,
    new Promise((_, reject) => setTimeout(() => reject(new Error('late follower did not receive the stream prefix')), 250)),
  ])
  assert.deepEqual(Buffer.concat(chunks).subarray(0, firstChunk.length), firstChunk)

  releaseLaterChunk()
  await download
  assert.equal(Buffer.concat(chunks).subarray(firstChunk.length).includes(laterChunk), true)
})

test('late follow streams use the partial file after the replay buffer is full', async (t) => {
  const trackId = 'rust-late-follow-file-replay-fixture'
  const videoId = 'sMcWOaJFuw0'
  const firstChunk = Buffer.concat([Buffer.alloc(32_768, 7), Buffer.from([0x1f, 0x43, 0xb6, 0x75])])
  const largeChunk = Buffer.alloc(110 * 1024, 8)
  let signalSourceAdvanced
  let releaseFinalChunk
  const sourceAdvanced = new Promise((resolve) => { signalSourceAdvanced = resolve })
  const finalChunkGate = new Promise((resolve) => { releaseFinalChunk = resolve })
  let download
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  t.after(async () => {
    releaseFinalChunk()
    if (download) await download.catch(() => {})
    audioDownloader.finishDirectPlayback(trackId)
    activeDownloads.delete(trackId)
    audioDownloader.forgetCachedFile(path.join(downloadDir, `${trackId}.webm`))
    fs.rmSync(path.join(downloadDir, `${trackId}.rust.webm.part`), { force: true })
    fs.rmSync(path.join(downloadDir, `${trackId}.webm`), { force: true })
  })

  download = audioDownloader.streamYoutubeViaRust(trackId, {
    source: 'youtube', videoId, url: `https://www.youtube.com/watch?v=${videoId}`,
  }, {
    createRustStream: () => Readable.from((async function* () {
      yield firstChunk
      yield largeChunk
      signalSourceAdvanced()
      await finalChunkGate
      yield Buffer.from('last-audio-bytes')
    })()),
  })

  await Promise.race([
    sourceAdvanced,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Rust serve source did not exceed replay capacity')), 500)),
  ])
  await new Promise((resolve) => setImmediate(resolve))

  const follow = audioDownloader.createFollowStream(trackId, 0, { pollMs: 5, stallTimeoutMs: 1_000 })
  t.after(() => follow.closeFollow())
  const chunks = []
  let resolveInitialBytes
  const initialBytes = new Promise((resolve) => { resolveInitialBytes = resolve })
  follow.on('data', (chunk) => {
    chunks.push(Buffer.from(chunk))
    if (Buffer.concat(chunks).length >= firstChunk.length) resolveInitialBytes()
  })

  await Promise.race([
    initialBytes,
    new Promise((_, reject) => setTimeout(() => reject(new Error('late follower did not read from the partial file')), 250)),
  ])
  assert.deepEqual(Buffer.concat(chunks).subarray(0, firstChunk.length), firstChunk)

  releaseFinalChunk()
  await download
})

test('Rust serve failure does not fall back to a Node extractor', async (t) => {
  const trackId = 'rust-serve-failure-fixture'
  const videoId = 'sMcWOaJFuw0'
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  t.after(() => {
    audioDownloader.finishDirectPlayback(trackId)
    activeDownloads.delete(trackId)
  })

  const result = await audioDownloader.streamYoutubeViaRust(trackId, {
    source: 'youtube', videoId, url: `https://www.youtube.com/watch?v=${videoId}`,
  }, {
    createRustStream: () => Readable.from((async function* () { throw new Error('fixture Rust serve failure') })()),
  })

  assert.equal(result, null)
})

test('a stalled Rust serve stream is cancelled at the first-byte deadline', async (t) => {
  const trackId = 'rust-delayed-first-cluster-fixture'
  const videoId = 'sMcWOaJFuw0'
  const firstChunk = Buffer.concat([Buffer.alloc(32_768, 4), Buffer.from([0x1f, 0x43, 0xb6, 0x75])])
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  const follow = audioDownloader.createFollowStream(trackId, 0, { pollMs: 5, stallTimeoutMs: 5_000 })
  t.after(() => {
    audioDownloader.finishDirectPlayback(trackId)
    follow.closeFollow()
    activeDownloads.delete(trackId)
    audioDownloader.forgetCachedFile(path.join(downloadDir, `${trackId}.webm`))
    fs.rmSync(path.join(downloadDir, `${trackId}.rust.webm.part`), { force: true })
    fs.rmSync(path.join(downloadDir, `${trackId}.webm`), { force: true })
  })

  const startedAt = Date.now()
  const result = await audioDownloader.streamYoutubeViaRust(trackId, {
    source: 'youtube', videoId, url: `https://www.youtube.com/watch?v=${videoId}`,
  }, {
    createRustStream: (_id, { signal }) => Readable.from((async function* () {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 2_500)
        signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
      })
      if (signal.aborted) throw signal.reason
      yield firstChunk
    })()),
  })

  assert.equal(result, null)
  assert.ok(Date.now() - startedAt < 2_200, 'the Rust request should be cancelled when the first audio cluster stalls')
  assert.equal(follow.readableLength, 0)
})

test('waiting follow streams do not poll the downloads directory every ten milliseconds each', async (t) => {
  const trackId = 'many-waiting-followers-poll-budget-fixture'
  let pollCalls = 0
  const follows = []
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  t.mock.method(audioDownloader, 'getCachedFile', () => { pollCalls += 1; return null })
  t.after(() => {
    for (const follow of follows) follow.closeFollow()
    activeDownloads.delete(trackId)
  })

  for (let index = 0; index < 80; index += 1) {
    follows.push(audioDownloader.createFollowStream(trackId, 0, { pollMs: 120 }))
  }
  await new Promise((resolve) => setTimeout(resolve, 75))

  assert.ok(pollCalls < 240, `80 waiting streams made ${pollCalls} directory checks in 75ms`)
})

test('waiting follow streams skip disk checks while the Rust source stream is active', async (t) => {
  const trackId = 'waiting-followers-during-youtube-race-fixture'
  const videoId = 'sMcWOaJFuw0'
  let pollCalls = 0
  setDownloadState(trackId, { status: 'downloading', progress: 0 })
  t.mock.method(audioDownloader, 'getCachedFile', () => { pollCalls += 1; return null })
  const delayedChunk = Buffer.concat([Buffer.alloc(32_768, 3), Buffer.from([0x1f, 0x43, 0xb6, 0x75])])
  const download = audioDownloader.streamYoutubeViaRust(trackId, {
    source: 'youtube', videoId, url: `https://www.youtube.com/watch?v=${videoId}`,
  }, {
    createRustStream: () => Readable.from((async function* () {
      await new Promise((resolve) => setTimeout(resolve, 650))
      yield delayedChunk
    })()),
  })
  const follow = audioDownloader.createFollowStream(trackId, 0, { pollMs: 120 })
  const playerChunk = new Promise((resolve) => follow.once('data', resolve))
  t.after(async () => {
    await download.catch(() => {})
    audioDownloader.finishDirectPlayback(trackId)
    follow.closeFollow()
    activeDownloads.delete(trackId)
    audioDownloader.forgetCachedFile(path.join(downloadDir, `${trackId}.webm`))
    fs.rmSync(path.join(downloadDir, `${trackId}.rust.webm.part`), { force: true })
    fs.rmSync(path.join(downloadDir, `${trackId}.webm`), { force: true })
  })

  await new Promise((resolve) => setTimeout(resolve, 250))
  assert.equal(pollCalls, 0)
  const result = await download
  assert.equal(result?.source, 'rust')
  await Promise.race([playerChunk, new Promise((_, reject) => setTimeout(() => reject(new Error('Rust serve bytes did not reach the waiting follow stream')), 250))])
})

test('stale partials are removed while recent partials remain accounted in the cache', () => {
  const stalePath = path.join(downloadDir, 'stale-partial.mp3.part')
  const recentPath = path.join(downloadDir, 'recent-partial.mp3.part')
  const bytes = 20_000
  const oldTime = new Date(Date.now() - 2 * 60 * 60_000)
  fs.writeFileSync(stalePath, Buffer.alloc(bytes))
  fs.writeFileSync(recentPath, Buffer.alloc(bytes))
  fs.utimesSync(stalePath, oldTime, oldTime)
  assert.equal(audioDownloader.registerCachedFile(stalePath, 'stale-partial'), true)
  assert.equal(audioDownloader.registerCachedFile(recentPath, 'recent-partial'), true)
  const bytesBeforeCleanup = audioDownloader.cacheBytes

  try {
    audioDownloader.evictStalePartials(60 * 60_000)
    assert.equal(fs.existsSync(stalePath), false)
    assert.equal(fs.existsSync(recentPath), true)
    assert.equal(audioDownloader.cacheBytes, bytesBeforeCleanup - bytes)
  } finally {
    audioDownloader.forgetCachedFile(recentPath)
    fs.rmSync(stalePath, { force: true })
    fs.rmSync(recentPath, { force: true })
    audioDownloader.reconcileCache()
  }
})

test('an ENOSPC write removes its partial file and closes the stream input', async (t) => {
  const trackId = 'disk-full-fixture'
  let sourceCancelled = false
  const body = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(16)) },
    cancel() { sourceCancelled = true },
  })
  t.mock.method(audioDownloader, 'requestMedia', async () => new Response(body, { status: 200 }))
  t.mock.method(fs, 'writeSync', () => {
    const error = new Error('fixture disk full')
    error.code = 'ENOSPC'
    throw error
  })

  await assert.rejects(audioDownloader.downloadDirectUrl(`https://media.sndcdn.com/${trackId}`, trackId, '.mp3', { provider: 'soundcloud' }), (error) => error.code === 'ENOSPC')
  assert.equal(fs.existsSync(path.join(downloadDir, `${trackId}.mp3.part`)), false)
  assert.equal(fs.existsSync(path.join(downloadDir, `${trackId}.mp3`)), false)
  assert.equal(sourceCancelled, true, 'The response body reader must be cancelled after a disk write fails')
})

test('an R2 probe returns its first hit and aborts a pending extension lookup', async () => {
  const originalFetch = globalThis.fetch
  const oldEnv = {
    R2_ENABLED: process.env.R2_ENABLED,
    R2_WORKER_URL: process.env.R2_WORKER_URL,
    R2_PROXY_KEY: process.env.R2_PROXY_KEY,
    R2_USAGE_FILE: process.env.R2_USAGE_FILE,
  }
  const trackId = 'r2-first-hit-fixture'
  let slowProbeAborted = false
  let winnerBodyCancelled = false
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-only-key'
  globalThis.fetch = async (input, init = {}) => {
    const ext = new URL(input).pathname.split('.').at(-1)
    if (ext === 'mp3') {
      return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array([1])) },
        cancel() { winnerBodyCancelled = true },
      }), { status: 206 })
    }
    if (ext === 'm4a') {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          slowProbeAborted = true
          reject(new Error('fixture probe aborted'))
        }, { once: true })
      })
    }
    return new Response(null, { status: 404 })
  }

  try {
    const result = await Promise.race([
      probeR2(trackId),
      new Promise((resolve) => setTimeout(() => resolve('probe-stalled'), 150)),
    ])
    assert.deepEqual(result, { ext: 'mp3', key: `audio/${trackId}.mp3` })
    assert.equal(slowProbeAborted, true, 'Other extension requests must be aborted after a hit')
    assert.equal(winnerBodyCancelled, true, 'The range response body must be cancelled after its key is confirmed')
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('R2 extension probes have a finite timeout when every request stalls', async () => {
  const originalFetch = globalThis.fetch
  const oldEnv = {
    R2_ENABLED: process.env.R2_ENABLED,
    R2_WORKER_URL: process.env.R2_WORKER_URL,
    R2_PROXY_KEY: process.env.R2_PROXY_KEY,
  }
  const trackId = 'r2-timeout-fixture'
  let abortedProbes = 0
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-only-key'
  globalThis.fetch = async (_input, init = {}) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => {
      abortedProbes += 1
      reject(new Error('fixture probe aborted'))
    }, { once: true })
  })

  try {
    const result = await Promise.race([
      probeR2(trackId, { timeoutMs: 20 }),
      new Promise((resolve) => setTimeout(() => resolve('probe-stalled'), 250)),
    ])
    assert.equal(result, null)
    assert.equal(abortedProbes, 7, 'Every extension request must be aborted at its deadline')
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('a stalled R2 upload is aborted at its deadline and preserves the ambiguous reservation', async (t) => {
  const oldEnv = {
    R2_ENABLED: process.env.R2_ENABLED,
    R2_WORKER_URL: process.env.R2_WORKER_URL,
    R2_PROXY_KEY: process.env.R2_PROXY_KEY,
    R2_USAGE_FILE: process.env.R2_USAGE_FILE,
  }
  const trackId = 'r2-upload-timeout-fixture'
  const filePath = path.join(downloadDir, `${trackId}.mp3`)
  const usagePath = path.join(testRoot, `${trackId}-usage.json`)
  fs.writeFileSync(filePath, Buffer.alloc(1024))
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-only-key'
  process.env.R2_USAGE_FILE = usagePath
  t.mock.method(fs, 'createReadStream', () => new PassThrough())
  t.mock.method(globalThis, 'fetch', async (_input, init = {}) => {
    init.body?.resume?.()
    if (!init.signal) throw new Error('R2 upload must have a timeout signal')
    return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => {
      init.body?.destroy?.()
      reject(init.signal.reason)
    }, { once: true }))
  })

  try {
    await assert.rejects(uploadFile(trackId, filePath, '', '', 10), (error) => error.name === 'TimeoutError')
    const usage = JSON.parse(fs.readFileSync(usagePath, 'utf8'))
    assert.equal(usage.classA, 1)
    assert.equal(usage.storedBytes, 1024)
  } finally {
    fs.rmSync(filePath, { force: true })
    fs.rmSync(usagePath, { force: true })
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('R2 lookup uses the persisted extension in one request', async () => {
  const originalFetch = globalThis.fetch
  const oldEnv = {
    R2_ENABLED: process.env.R2_ENABLED,
    R2_WORKER_URL: process.env.R2_WORKER_URL,
    R2_PROXY_KEY: process.env.R2_PROXY_KEY,
  }
  const trackId = 'r2-known-extension-fixture'
  const requests = []
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-only-key'
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    requests.push({ url, range: init.headers?.Range || '' })
    if (url.endsWith(`${trackId}.webm`)) {
      if (init.headers?.Range) return new Response(new Uint8Array([1]), { status: 206 })
      return new Response(Buffer.alloc(16_384, 3), { status: 200 })
    }
    return new Response(null, { status: 404 })
  }

  const outputPath = path.join(downloadDir, `${trackId}.webm`)
  try {
    const result = await fetchR2ToFile(trackId, downloadDir, 1024 * 1024, '.webm')
    assert.equal(requests.length, 1, `A persisted extension should avoid extra requests: ${JSON.stringify(requests)}`)
    assert.equal(result, outputPath)
    assert.equal(requests[0].url, `https://r2.fixture.invalid/internal/audio/${encodeURIComponent(`audio/${trackId}.webm`)}`)
    assert.equal(requests[0].range, '')
  } finally {
    fs.rmSync(outputPath, { force: true })
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('an R2 hit stays remote instead of restoring another local cache copy', async (t) => {
  const originalFetch = globalThis.fetch
  const oldEnv = {
    R2_ENABLED: process.env.R2_ENABLED,
    R2_WORKER_URL: process.env.R2_WORKER_URL,
    R2_PROXY_KEY: process.env.R2_PROXY_KEY,
    R2_USAGE_FILE: process.env.R2_USAGE_FILE,
  }
  const trackId = 'r2-download-restoration-fixture'
  const outputPath = path.join(downloadDir, `${trackId}.webm`)
  const requests = []
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-only-key'
  process.env.R2_USAGE_FILE = path.join(testRoot, 'r2-usage-restoration-fixture.json')
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    requests.push({ url, range: init.headers?.Range || '' })
    if (url.endsWith(`${trackId}.webm`)) {
      if (init.headers?.Range) return new Response(new Uint8Array([1]), { status: 206, headers: { 'content-range': 'bytes 0-0/16384', 'content-length': '1' } })
    }
    return new Response(null, { status: 404 })
  }
  t.mock.method(audioDownloader, 'findDownloadableSource', async () => { throw new Error('R2 hit must not resolve an upstream source') })

  try {
    const result = await audioDownloader.downloadTrackSync({
      id: trackId, title: 'R2 Fixture', artist: 'Test Artist', source: 'youtube', source_id: 'abc123XYZ78',
      file_name: 'Test Artist - R2 Fixture.webm',
      is_downloaded: true,
    })
    assert.equal(result, null)
    assert.equal(requests.length, 1, 'A saved file name should let a post-restart R2 hit skip extension probing')
    assert.equal(requests[0].range, 'bytes=0-0')
    assert.equal(fs.existsSync(outputPath), false)
    assert.equal(audioDownloader.isR2Cached(trackId), true)
    assert.equal(getTrack(trackId).file_path, '')
  } finally {
    audioDownloader.forgetCachedFile(outputPath)
    fs.rmSync(outputPath, { force: true })
    fs.rmSync(process.env.R2_USAGE_FILE, { force: true })
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('R2 falls back to other extensions when the saved extension is stale', async () => {
  const originalFetch = globalThis.fetch
  const oldEnv = {
    R2_ENABLED: process.env.R2_ENABLED,
    R2_WORKER_URL: process.env.R2_WORKER_URL,
    R2_PROXY_KEY: process.env.R2_PROXY_KEY,
  }
  const trackId = 'r2-stale-extension-fixture'
  const requests = []
  const outputPath = path.join(downloadDir, `${trackId}.mp3`)
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-only-key'
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    requests.push({ url, range: init.headers?.Range || '' })
    if (url.endsWith(`${trackId}.mp3`)) {
      if (init.headers?.Range) return new Response(new Uint8Array([1]), { status: 206 })
      return new Response(Buffer.alloc(16_384, 3), { status: 200 })
    }
    return new Response(null, { status: 404 })
  }

  try {
    const result = await fetchR2ToFile(trackId, downloadDir, 1024 * 1024, '.webm')
    assert.equal(result, outputPath)
    assert.equal(requests.filter((request) => request.url.endsWith(`${trackId}.webm`)).length, 1)
    assert.equal(requests.filter((request) => request.url.endsWith(`${trackId}.mp3`)).length, 2)
  } finally {
    fs.rmSync(outputPath, { force: true })
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('an ENOSPC R2 cache write cancels the response stream and removes its temporary file', async (t) => {
  const originalFetch = globalThis.fetch
  const oldEnv = {
    R2_ENABLED: process.env.R2_ENABLED,
    R2_WORKER_URL: process.env.R2_WORKER_URL,
    R2_PROXY_KEY: process.env.R2_PROXY_KEY,
  }
  const trackId = 'r2-disk-full-fixture'
  let transferCancelled = false
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-only-key'
  globalThis.fetch = async (_url, init = {}) => {
    if (init.headers?.Range) {
      return new Response(new Uint8Array([1]), { status: 206 })
    }
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(16)) },
      cancel() { transferCancelled = true },
    })
    return new Response(body, { status: 200 })
  }
  t.mock.method(fs, 'writeSync', () => {
    const error = new Error('fixture disk full')
    error.code = 'ENOSPC'
    throw error
  })

  try {
    await assert.rejects(fetchR2ToFile(trackId, downloadDir, 1024 * 1024), (error) => error.code === 'ENOSPC')
    assert.equal(transferCancelled, true, 'The R2 response reader must be cancelled after a disk write fails')
    assert.equal(fs.existsSync(path.join(downloadDir, `${trackId}.r2part`)), false)
    assert.equal(fs.existsSync(path.join(downloadDir, `${trackId}.mp3`)), false)
  } finally {
    globalThis.fetch = originalFetch
    for (const [key, value] of Object.entries(oldEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('closing a follow stream for a disconnected client ends cleanly and releases its partial-file handle', async () => {
  const trackId = 'cancel-stream-fixture'
  const partialPath = path.join(downloadDir, `${trackId}.mp3.part`)
  fs.writeFileSync(partialPath, Buffer.alloc(32_000, 3))
  setDownloadState(trackId, { status: 'downloading', progress: 20 })
  const originalSetInterval = globalThis.setInterval
  const originalClearInterval = globalThis.clearInterval
  let followTimer
  let followTimerCleared = false
  globalThis.setInterval = (callback, delay, ...args) => {
    const timer = originalSetInterval(callback, delay, ...args)
    if (delay === 5) followTimer = timer
    return timer
  }
  globalThis.clearInterval = (timer) => {
    if (timer === followTimer) followTimerCleared = true
    return originalClearInterval(timer)
  }
  const follow = audioDownloader.createFollowStream(trackId, 0, { pollMs: 5, stallTimeoutMs: 1_000 })

  try {
    const [chunk] = await new Promise((resolve, reject) => {
      follow.once('data', (value) => resolve([value]))
      follow.once('error', reject)
      const timeout = setTimeout(() => reject(new Error('follow stream did not read its partial file')), 1_000)
      follow.once('data', () => clearTimeout(timeout))
    })
    assert.ok(chunk.length > 0)
    const ended = new Promise((resolve, reject) => {
      follow.once('end', resolve)
      follow.once('error', reject)
    })
    follow.closeFollow()
    await ended
    assert.equal(follow.readableEnded, true)
    assert.equal(followTimerCleared, true, 'Closing the follow stream must clear its polling timer')
    fs.renameSync(partialPath, `${partialPath}.renamed`)
    fs.rmSync(`${partialPath}.renamed`, { force: true })
  } finally {
    follow.closeFollow()
    activeDownloads.delete(trackId)
    fs.rmSync(partialPath, { force: true })
    fs.rmSync(`${partialPath}.renamed`, { force: true })
    globalThis.setInterval = originalSetInterval
    globalThis.clearInterval = originalClearInterval
  }
})

test('the default follow stream checks for its first file bytes every 100ms', (t) => {
  const intervals = []
  t.mock.method(globalThis, 'setInterval', (_callback, delay) => {
    intervals.push(delay)
    return { unref() {} }
  })
  t.mock.method(globalThis, 'clearInterval', () => {})

  const follow = audioDownloader.createFollowStream('initial-poll-interval-fixture')
  follow.closeFollow()

  assert.deepEqual(intervals, [100])
})

test('a full partial-file cache rejects a new download without starting a job', async () => {
  const trackId = 'cache-full-reject-fixture'
  const protectedPartial = path.join(downloadDir, 'cache-capacity.mp3.part')
  fs.writeFileSync(protectedPartial, Buffer.alloc(1024 * 1024 + 1))
  audioDownloader.reconcileCache()
  const cacheBytesBefore = audioDownloader.cacheBytes

  try {
    await assert.rejects(
      audioDownloader.downloadTrackSync({ id: trackId, title: 'Cache Full', artist: 'Fixture' }),
      /önbelleği kotası dolu/u,
    )
    assert.equal(audioDownloader.cacheBytes, cacheBytesBefore)
    assert.equal(fs.existsSync(protectedPartial), true)
    assert.equal(audioDownloader.activeDownloadCount, 0)
    assert.equal(activeDownloads.get(trackId)?.status, 'error')
    assert.equal(db.prepare('SELECT is_downloaded FROM tracks WHERE id=?').get(trackId)?.is_downloaded, 0)
  } finally {
    fs.rmSync(protectedPartial, { force: true })
    audioDownloader.reconcileCache()
    activeDownloads.delete(trackId)
  }
})

test('promoting the head queued track uses an available priority slot', async (t) => {
  const blockers = ['priority-slot-blocker-one', 'priority-slot-blocker-two', 'priority-slot-blocker-three']
  const playbackTrack = { id: 'priority-slot-head-track', title: 'Priority Track', artist: 'Fixture', source: 'deezer' }
  const releases = []
  t.mock.method(audioDownloader, 'downloadTrackSync', (track) => {
    if (track.id === playbackTrack.id) return Promise.resolve('fixture-complete')
    return new Promise((resolve) => releases.push(resolve))
  })

  try {
    for (const id of blockers) {
      assert.equal(audioDownloader.startBackgroundDownload({ id, title: id, artist: 'Fixture', source: 'deezer' }).started, true)
    }
    assert.equal(audioDownloader.activeDownloadCount, 3)
    assert.equal(audioDownloader.startBackgroundDownload(playbackTrack).started, true)
    assert.equal(audioDownloader.queuedDownloadCount, 1)

    assert.equal(audioDownloader.startBackgroundDownload(playbackTrack, { priority: true }).started, false)
    assert.equal(audioDownloader.activeDownloadCount, 4, 'a queued playback request should use a priority-only slot even at queue index zero')
    assert.equal(audioDownloader.queuedDownloadCount, 0)
  } finally {
    releases.forEach((release) => release('fixture-complete'))
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    for (const id of [...blockers, playbackTrack.id]) activeDownloads.delete(id)
  }
})

test('an early background download failure releases the slot and clears the queued state', async (t) => {
  const track = { id: 'early-download-failure', title: 'Fixture', artist: 'Fixture', source: 'deezer' }
  t.mock.method(audioDownloader, 'downloadTrackSync', async () => {
    throw new Error('fixture failure before download bookkeeping')
  })

  try {
    assert.equal(audioDownloader.startBackgroundDownload(track, { priority: true }).started, true)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(activeDownloads.get(track.id)?.status, 'error')
    assert.equal(audioDownloader.activeDownloadCount, 0)
    assert.equal(audioDownloader.startBackgroundDownload(track, { priority: true }).started, true)
    await new Promise((resolve) => setImmediate(resolve))
  } finally {
    activeDownloads.delete(track.id)
  }
})

test('retry cleanup removes abandoned Rust media partials for the selected track', () => {
  const trackId = 'rust-retry-cleanup'
  const file = path.join(downloadDir, `${trackId}.rust.webm.part`)
  fs.writeFileSync(file, Buffer.alloc(1024))

  try {
    audioDownloader.cleanupParts(trackId)
    assert.equal(fs.existsSync(file), false)
  } finally {
    fs.rmSync(file, { force: true })
  }
})

test('a partial file included in cache reconciliation is not double-counted after download completes', async (t) => {
  const trackId = 'cache-reconcile-active-part-fixture'
  const bytes = Buffer.alloc(16_000, 7)
  let signalChunkWritten
  let releaseResponse
  const chunkWritten = new Promise((resolve) => { signalChunkWritten = resolve })
  const responseGate = new Promise((resolve) => { releaseResponse = resolve })
  let baseline
  let file
  t.mock.method(audioDownloader, 'requestMedia', async () => new Response(new ReadableStream({
    async start(controller) {
      controller.enqueue(bytes)
      await responseGate
      controller.close()
    },
  }), { status: 200 }))

  try {
    const pending = audioDownloader.downloadDirectUrl('https://media.sndcdn.com/cache-reconcile', trackId, '.mp3', {
      provider: 'soundcloud',
      onChunk: () => signalChunkWritten(),
    })
    await chunkWritten
    baseline = audioDownloader.reconcileCache()
    releaseResponse()
    file = await pending

    assert.equal(audioDownloader.registerCachedFile(file, trackId), true)
    assert.equal(audioDownloader.cacheBytes, baseline, 'the renamed complete file must replace its already-counted partial file')
  } finally {
    releaseResponse()
    if (file) {
      audioDownloader.forgetCachedFile(file)
      fs.rmSync(file, { force: true })
    }
    fs.rmSync(path.join(downloadDir, `${trackId}.mp3.part`), { force: true })
    audioDownloader.reconcileCache()
  }
})
