import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { after, test } from 'node:test'
import { performance } from 'node:perf_hooks'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wavebox-backend-regressions-'))
const downloadDir = path.join(testRoot, 'downloads')
fs.mkdirSync(downloadDir, { recursive: true })
const existingCacheFile = path.join(downloadDir, 'old-cache.mp3')
fs.writeFileSync(existingCacheFile, Buffer.alloc(16_000))

process.env.DB_PATH = path.join(testRoot, 'test.sqlite')
process.env.DOWNLOADS_DIR = downloadDir
process.env.MAX_CACHE_BYTES = '20000'
process.env.SC_CLIENT_ID = 'configured-soundcloud-client-id'
process.env.USERPROFILE = testRoot
process.env.HOME = testRoot

const [{ audioDownloader }, { spotifyService }, { searchSoundCloudTracks }, { default: db, createUser, verifyUser }] = await Promise.all([
  import('../src/audioDownloader.js'),
  import('../src/spotifyService.js'),
  import('../src/soundcloudService.js'),
  import('../src/db.js'),
])
const { parseBoundedInteger } = await import('../src/config.js')

after(() => {
  audioDownloader.shutdown()
  db.close()
  fs.rmSync(testRoot, { recursive: true, force: true })
})

test('invalid bounded integer configuration values use safe defaults', () => {
  assert.equal(parseBoundedInteger('not-a-number', 3, { min: 1, max: 100 }), 3)
  assert.equal(parseBoundedInteger('0', 3, { min: 1, max: 100 }), 3)
  assert.equal(parseBoundedInteger('101', 3, { min: 1, max: 100 }), 3)
  assert.equal(parseBoundedInteger('4.5', 3, { min: 1, max: 100 }), 3)
  assert.equal(parseBoundedInteger('', 3, { min: 1, max: 100 }), 3)
  assert.equal(parseBoundedInteger('12', 3, { min: 1, max: 100 }), 12)

  const configProbe = spawnSync(process.execPath, ['--input-type=module', '-e', "const config = await import('./server/src/config.js'); console.log(JSON.stringify([config.MAX_CONCURRENT_DOWNLOADS, config.MAX_PENDING_DOWNLOADS, config.MAX_DOWNLOAD_BYTES, config.MAX_CACHE_BYTES]))"], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      DB_PATH: path.join(testRoot, 'invalid-config.sqlite'),
      DOWNLOADS_DIR: path.join(testRoot, 'invalid-config-downloads'),
      MAX_CONCURRENT_DOWNLOADS: 'not-a-number',
      MAX_PENDING_DOWNLOADS: 'not-a-number',
      MAX_DOWNLOAD_BYTES: 'NaN',
      MAX_CACHE_BYTES: 'Infinity',
    },
  })
  assert.equal(configProbe.status, 0, configProbe.stderr)
  assert.deepEqual(JSON.parse(configProbe.stdout.trim()), [3, 60, 100 * 1024 * 1024, 2 * 1024 * 1024 * 1024])
})

test('Spotify search cache keeps limits 1 and 5 separate', async () => {
  const originalSearch = spotifyService._searchUncached
  const calls = []
  spotifyService._searchUncached = async (_query, limit) => {
    calls.push(limit)
    return Array.from({ length: limit }, (_, index) => ({ index }))
  }

  try {
    const one = await spotifyService.search('cache-limit-one-to-five', 1)
    const five = await spotifyService.search('cache-limit-one-to-five', 5)
    assert.equal(one.length, 1)
    assert.equal(five.length, 5)

    const fiveFirst = await spotifyService.search('cache-limit-five-to-one', 5)
    const oneSecond = await spotifyService.search('cache-limit-five-to-one', 1)
    assert.equal(fiveFirst.length, 5)
    assert.equal(oneSecond.length, 1)
    assert.deepEqual(calls, [1, 5, 5, 1])
  } finally {
    spotifyService._searchUncached = originalSearch
  }
})

test('SoundCloud search uses the configured client ID without discovery', async () => {
  const originalFetch = globalThis.fetch
  const requestedUrls = []
  globalThis.fetch = async (input) => {
    const url = String(input)
    requestedUrls.push(url)
    if (url.startsWith('https://api-v2.soundcloud.com/search/tracks?')) {
      return new Response(JSON.stringify({
        collection: [{ id: 123, title: 'Test Track', user: { username: 'Test Artist' }, duration: 210_000 }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url === 'https://soundcloud.com/') return new Response('<html></html>', { status: 200 })
    throw new Error(`Unexpected request: ${url}`)
  }

  try {
    const tracks = await searchSoundCloudTracks('configured-id-regression', { limit: 1 })
    assert.equal(tracks.length, 1)
    assert.match(requestedUrls[0], /client_id=configured-soundcloud-client-id/u)
    assert.equal(requestedUrls.length, 1)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('Spotify, SoundCloud, and YouTube searches start before any provider finishes', async () => {
  const originalFetch = globalThis.fetch
  const previousId = process.env.SPOTIFY_CLIENT_ID
  const previousSecret = process.env.SPOTIFY_CLIENT_SECRET
  process.env.SPOTIFY_CLIENT_ID = 'fixture-client-id'
  process.env.SPOTIFY_CLIENT_SECRET = 'fixture-client-secret'
  spotifyService._token = null
  spotifyService._tokenExpiresAt = 0
  const starts = []
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    if (url.hostname === 'accounts.spotify.com') {
      starts.push({ provider: 'spotify-token', at: performance.now() })
      await delay(15)
      return new Response(JSON.stringify({ access_token: 'fixture-token', expires_in: 3600 }), { status: 200 })
    }
    if (url.hostname === 'api.spotify.com') {
      starts.push({ provider: 'spotify-search', at: performance.now() })
      await delay(15)
      return new Response(JSON.stringify({ tracks: { items: [] } }), { status: 200 })
    }
    if (url.hostname === 'api-v2.soundcloud.com') {
      starts.push({ provider: 'soundcloud', at: performance.now() })
      await delay(15)
      return new Response(JSON.stringify({ collection: [{ id: 321, title: 'Fixture Result', user: 'Fixture Artist', duration: 180_000 }] }), { status: 200 })
    }
    if (url.hostname === 'www.youtube.com') {
      starts.push({ provider: 'youtube', at: performance.now() })
      await delay(15)
      return new Response('{}', { status: 200 })
    }
    throw new Error(`Unexpected provider request: ${url.hostname}${url.pathname}`)
  }

  try {
    const results = await spotifyService._searchUncached('parallel-provider-fixture', 5)
    assert.equal(results.length, 1)
    const spotifySearchAt = starts.find((call) => call.provider === 'spotify-search')?.at
    const soundcloudAt = starts.find((call) => call.provider === 'soundcloud')?.at
    const youtubeAt = starts.find((call) => call.provider === 'youtube')?.at
    assert.ok(Number.isFinite(spotifySearchAt) && Number.isFinite(soundcloudAt) && Number.isFinite(youtubeAt))
    assert.ok(soundcloudAt < spotifySearchAt, 'SoundCloud should start while Spotify token acquisition is pending')
    assert.ok(youtubeAt < spotifySearchAt, 'YouTube should start while Spotify token acquisition is pending')
  } finally {
    globalThis.fetch = originalFetch
    spotifyService._token = null
    spotifyService._tokenExpiresAt = 0
    if (previousId === undefined) delete process.env.SPOTIFY_CLIENT_ID
    else process.env.SPOTIFY_CLIENT_ID = previousId
    if (previousSecret === undefined) delete process.env.SPOTIFY_CLIENT_SECRET
    else process.env.SPOTIFY_CLIENT_SECRET = previousSecret
  }
})

test('password registration and verification yield to event-loop timers', async () => {
  const email = 'async-kdf@example.test'
  const registrationStartedAt = performance.now()
  let registrationTimerMs
  const registrationTimer = new Promise((resolve) => {
    setTimeout(() => { registrationTimerMs = performance.now() - registrationStartedAt; resolve() }, 1)
  })
  await createUser({ email, password: 'async-kdf-password', displayName: 'Async KDF' })
  await registrationTimer
  const registrationElapsedMs = performance.now() - registrationStartedAt
  assert.ok(registrationTimerMs < registrationElapsedMs * 0.75, 'Registration password hashing must not block unrelated timers')

  const verificationStartedAt = performance.now()
  let verificationTimerMs
  const verificationTimer = new Promise((resolve) => {
    setTimeout(() => { verificationTimerMs = performance.now() - verificationStartedAt; resolve() }, 1)
  })
  assert.equal(await verifyUser(email, 'wrong-async-kdf-password'), null)
  await verificationTimer
  const verificationElapsedMs = performance.now() - verificationStartedAt
  assert.ok(verificationTimerMs < verificationElapsedMs * 0.75, 'Password verification must not block unrelated timers')
})

test('registering a completed download keeps cache bytes within the configured cap', () => {
  const newCacheFile = path.join(downloadDir, 'new-cache.mp3')
  fs.writeFileSync(newCacheFile, Buffer.alloc(8_000))

  try {
    assert.equal(audioDownloader.registerCachedFile(newCacheFile, 'new-track'), true)
    assert.equal(audioDownloader.cacheBytes, 8_000)
    assert.equal(fs.existsSync(existingCacheFile), false)
    assert.equal(fs.existsSync(newCacheFile), true)
  } finally {
    fs.rmSync(newCacheFile, { force: true })
    audioDownloader.reconcileCache()
  }
})

test('rejecting a cache file larger than the cap preserves existing cache files', () => {
  const preservedFile = path.join(downloadDir, 'preserved-cache.mp3')
  const oversizedFile = path.join(downloadDir, 'oversized-cache.mp3')
  fs.writeFileSync(preservedFile, Buffer.alloc(12_000))
  assert.equal(audioDownloader.registerCachedFile(preservedFile, 'preserved-track'), true)
  fs.writeFileSync(oversizedFile, Buffer.alloc(21_000))

  try {
    assert.equal(audioDownloader.registerCachedFile(oversizedFile, 'oversized-track'), false)
    assert.equal(fs.existsSync(preservedFile), true)
    assert.equal(audioDownloader.cacheBytes, 12_000)
  } finally {
    fs.rmSync(oversizedFile, { force: true })
    fs.rmSync(preservedFile, { force: true })
    audioDownloader.reconcileCache()
  }
})

test('a cache insertion that cannot fit around protected files preserves evictable files', () => {
  const protectedPartial = path.join(downloadDir, 'protected-cache.mp3.part')
  const evictableFile = path.join(downloadDir, 'evictable-cache.mp3')
  const incomingFile = path.join(downloadDir, 'incoming-cache.mp3')
  fs.writeFileSync(protectedPartial, Buffer.alloc(14_000))
  assert.equal(audioDownloader.registerCachedFile(protectedPartial, 'protected-track'), true)
  fs.writeFileSync(evictableFile, Buffer.alloc(6_000))
  assert.equal(audioDownloader.registerCachedFile(evictableFile, 'evictable-track'), true)
  fs.writeFileSync(incomingFile, Buffer.alloc(7_000))

  try {
    assert.equal(audioDownloader.registerCachedFile(incomingFile, 'incoming-track'), false)
    assert.equal(fs.existsSync(evictableFile), true)
    assert.equal(audioDownloader.cacheBytes, 20_000)
  } finally {
    fs.rmSync(protectedPartial, { force: true })
    fs.rmSync(evictableFile, { force: true })
    fs.rmSync(incomingFile, { force: true })
    audioDownloader.reconcileCache()
  }
})

test('a cache insertion that cannot fit around a protected track preserves evictable files', () => {
  const protectedFile = path.join(downloadDir, 'protected-track.mp3')
  const evictableFile = path.join(downloadDir, 'protected-case-evictable.mp3')
  const incomingFile = path.join(downloadDir, 'protected-track.m4a')
  fs.writeFileSync(protectedFile, Buffer.alloc(14_000))
  assert.equal(audioDownloader.registerCachedFile(protectedFile, 'protected-track'), true)
  fs.writeFileSync(evictableFile, Buffer.alloc(6_000))
  assert.equal(audioDownloader.registerCachedFile(evictableFile, 'protected-case-evictable'), true)
  fs.writeFileSync(incomingFile, Buffer.alloc(7_000))

  try {
    assert.equal(audioDownloader.registerCachedFile(incomingFile, 'protected-track'), false)
    assert.equal(fs.existsSync(protectedFile), true)
    assert.equal(fs.existsSync(evictableFile), true)
    assert.equal(audioDownloader.cacheBytes, 20_000)
  } finally {
    fs.rmSync(protectedFile, { force: true })
    fs.rmSync(evictableFile, { force: true })
    fs.rmSync(incomingFile, { force: true })
    audioDownloader.reconcileCache()
  }
})

test('an older terminal timer does not clear a newer download state', async () => {
  const { activeDownloads, setDownloadState, setTerminalState } = await import('../src/downloadState.js')
  const trackId = 'terminal-timer-regression'
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  const timers = []
  globalThis.setTimeout = (callback, delay) => {
    const timer = { callback, delay, cleared: false, unref() {} }
    timers.push(timer)
    return timer
  }
  globalThis.clearTimeout = (timer) => { if (timer) timer.cleared = true }

  try {
    setTerminalState(trackId, { status: 'completed', progress: 100 })
    const staleTimer = timers[0]
    assert.equal(staleTimer.delay, 15 * 60_000)
    setDownloadState(trackId, { status: 'queued', progress: 0 })
    assert.equal(staleTimer.cleared, true)
    staleTimer.callback()
    assert.equal(activeDownloads.get(trackId)?.status, 'queued')
  } finally {
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
    setDownloadState(trackId, { status: 'idle', progress: 0 })
    activeDownloads.delete(trackId)
  }
})

test('live partial streams ignore byte ranges until a complete file is available', async () => {
  const trackId = 'live-range-fixture'
  const fixtureDownloads = path.join(testRoot, 'live-range-downloads')
  const fixtureDb = path.join(testRoot, 'live-range.sqlite')
  const partialFile = path.join(fixtureDownloads, `${trackId}.mp3.part`)
  const partialBytes = Buffer.from(Array.from({ length: 16384 }, (_, index) => index % 251))
  fs.mkdirSync(fixtureDownloads, { recursive: true })
  fs.writeFileSync(partialFile, partialBytes)

  const portProbe = net.createServer()
  await new Promise((resolve, reject) => {
    portProbe.once('error', reject)
    portProbe.listen(0, '127.0.0.1', resolve)
  })
  const port = portProbe.address().port
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()))

  const childScript = `
    const { default: db } = await import('./server/src/db.js')
    const { setDownloadState, setTerminalState } = await import('./server/src/downloadState.js')
    db.prepare('INSERT INTO tracks (id, title, artist, source) VALUES (?, ?, ?, ?)').run('${trackId}', 'Live Range Fixture', 'Fixture Artist', 'unknown')
    setDownloadState('${trackId}', { status: 'downloading', progress: 90 })
    db.prepare('INSERT INTO tracks (id, title, artist, source) VALUES (?, ?, ?, ?)').run('stale-range-fixture', 'Stale', 'Fixture Artist', 'unknown')
    setTerminalState('stale-range-fixture', { status: 'completed', progress: 100 })
    await import('./server/src/server.js')
  `
  const serverProcess = spawn(process.execPath, ['--input-type=module', '-e', childScript], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DB_PATH: fixtureDb,
      DOWNLOADS_DIR: fixtureDownloads,
      YT_DISABLE: '1',
      R2_ENABLED: 'false',
      R2_WORKER_URL: '',
      R2_PROXY_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let serverOutput = ''
  serverProcess.stdout.on('data', (chunk) => { serverOutput += chunk })
  serverProcess.stderr.on('data', (chunk) => { serverOutput += chunk })

  try {
    const url = `http://127.0.0.1:${port}/api/stream/${trackId}`
    const deadline = Date.now() + 10_000
    let response
    while (Date.now() < deadline) {
      if (serverProcess.exitCode !== null) break
      try {
        response = await fetch('http://127.0.0.1:' + port + '/api/health')
        if (response.ok) break
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.ok(response?.ok, `HTTP fixture server did not start: ${serverOutput}`)

    fs.writeFileSync(path.join(fixtureDownloads, 'stale-range-fixture.mp3.part'), partialBytes)
    const stale = await fetch('http://127.0.0.1:' + port + '/api/stream/stale-range-fixture')
    assert.equal(stale.status, 404, 'a terminal download must not expose leftover partial bytes')
    await stale.arrayBuffer()

    const rangeResponse = await fetch(url, { headers: { Range: 'bytes=100-199' }, signal: AbortSignal.timeout(5000) })
    assert.equal(rangeResponse.status, 200)
    assert.equal(rangeResponse.headers.get('accept-ranges'), null)
    assert.equal(rangeResponse.headers.get('content-range'), null)
    // Once the first bytes are flowing, publish the file as the downloader does.
    fs.renameSync(partialFile, path.join(fixtureDownloads, `${trackId}.mp3`))
    assert.deepEqual(Buffer.from(await rangeResponse.arrayBuffer()), partialBytes)

    const completed = await fetch(url, { headers: { Range: 'bytes=100-199' } })
    assert.equal(completed.status, 206)
    assert.equal(completed.headers.get('content-range'), `bytes 100-199/${partialBytes.length}`)
    assert.deepEqual(Buffer.from(await completed.arrayBuffer()), partialBytes.subarray(100, 200))
  } finally {
    serverProcess.kill()
    await new Promise((resolve) => {
      if (serverProcess.exitCode !== null) return resolve()
      serverProcess.once('exit', resolve)
      setTimeout(resolve, 2_000).unref?.()
    })
    fs.rmSync(fixtureDownloads, { recursive: true, force: true })
  }
})

test('R2-backed tracks keep download status and stream byte ranges without a local file', async () => {
  const trackId = 'r2-stream-route-fixture'
  const fixtureRoot = path.join(testRoot, 'r2-stream-route')
  const fixtureDownloads = path.join(fixtureRoot, 'downloads')
  const fixtureDb = path.join(fixtureRoot, 'r2-stream.sqlite')
  fs.mkdirSync(fixtureDownloads, { recursive: true })

  const portProbe = net.createServer()
  await new Promise((resolve, reject) => {
    portProbe.once('error', reject)
    portProbe.listen(0, '127.0.0.1', resolve)
  })
  const port = portProbe.address().port
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()))

  const childScript = `
    const { default: db, saveOrUpdateTrack } = await import('./server/src/db.js')
    const id = '${trackId}'
    saveOrUpdateTrack({ id, title: 'R2 Fixture', artist: 'Test Artist', file_name: 'R2 Fixture.mp3', file_size: 8, is_downloaded: true })
    db.prepare('UPDATE tracks SET r2_key = ? WHERE id = ?').run('audio/' + id + '.mp3', id)
    const bytes = Buffer.from([10, 20, 30, 40, 50, 60, 70, 80])
    globalThis.fetch = async (_input, init = {}) => {
      if (init.headers?.Range === 'bytes=8-') {
        return new Response(null, { status: 416, headers: { 'content-range': 'bytes */8' } })
      }
      if (init.headers?.Range === 'bytes=2-4') {
        return new Response(bytes.subarray(2, 5), { status: 206, headers: { 'content-type': 'audio/mpeg', 'content-length': '3', 'content-range': 'bytes 2-4/8', 'accept-ranges': 'bytes' } })
      }
      return new Response(bytes, { status: 206, headers: { 'content-type': 'audio/mpeg', 'content-length': '8', 'content-range': 'bytes 0-7/8', 'accept-ranges': 'bytes' } })
    }
    await import('./server/src/server.js')
  `
  const serverProcess = spawn(process.execPath, ['--input-type=module', '-e', childScript], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DB_PATH: fixtureDb,
      DOWNLOADS_DIR: fixtureDownloads,
      YT_DISABLE: '1',
      R2_ENABLED: 'true',
      R2_WORKER_URL: 'https://r2-route.fixture.invalid',
      R2_PROXY_KEY: 'fixture-proxy-key',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let serverOutput = ''
  serverProcess.stdout.on('data', (chunk) => { serverOutput += chunk })
  serverProcess.stderr.on('data', (chunk) => { serverOutput += chunk })

  try {
    const deadline = Date.now() + 10_000
    let response
    while (Date.now() < deadline) {
      if (serverProcess.exitCode !== null) break
      try {
        response = await fetch(`http://127.0.0.1:${port}/api/health`)
        if (response.ok) break
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.ok(response?.ok, `HTTP fixture server did not start: ${serverOutput}`)

    const stream = await fetch(`http://127.0.0.1:${port}/api/stream/${trackId}`, { headers: { Range: 'bytes=2-4' } })
    assert.equal(stream.status, 206)
    assert.equal(stream.headers.get('content-range'), 'bytes 2-4/8')
    assert.deepEqual(Buffer.from(await stream.arrayBuffer()), Buffer.from([30, 40, 50]))

    const unsatisfiable = await fetch(`http://127.0.0.1:${port}/api/stream/${trackId}`, { headers: { Range: 'bytes=8-' } })
    assert.equal(unsatisfiable.status, 416)
    assert.equal(unsatisfiable.headers.get('content-range'), 'bytes */8')
    await unsatisfiable.text()
    const persisted = new Database(fixtureDb, { readonly: true })
    try {
      assert.equal(persisted.prepare('SELECT r2_key FROM tracks WHERE id=?').pluck().get(trackId), `audio/${trackId}.mp3`)
    } finally {
      persisted.close()
    }

    const downloadFile = await fetch(`http://127.0.0.1:${port}/api/download-file/${trackId}`)
    assert.equal(downloadFile.status, 200)
    assert.equal(downloadFile.headers.get('content-range'), null)
    assert.match(downloadFile.headers.get('content-disposition'), /^attachment;/u)
    assert.deepEqual(Buffer.from(await downloadFile.arrayBuffer()), Buffer.from([10, 20, 30, 40, 50, 60, 70, 80]))

    const status = await fetch(`http://127.0.0.1:${port}/api/status/${trackId}`).then((r) => r.json())
    assert.equal(status.status, 'completed')
    assert.equal(status.is_downloaded, true)
    const resolved = await fetch(`http://127.0.0.1:${port}/api/resolve/${trackId}`).then((r) => r.json())
    assert.equal(resolved.mode, 'file')
    assert.equal(resolved.is_downloaded, true)
    const track = await fetch(`http://127.0.0.1:${port}/api/track/${trackId}`).then((r) => r.json())
    assert.equal(track.is_downloaded, true)
    assert.equal(Object.hasOwn(track, 'r2_key'), false)
  } finally {
    serverProcess.kill()
    await new Promise((resolve) => {
      if (serverProcess.exitCode !== null) return resolve()
      serverProcess.once('exit', resolve)
      setTimeout(resolve, 2_000).unref?.()
    })
    fs.rmSync(fixtureRoot, { recursive: true, force: true })
  }
})

test('trending endpoint honors the requested limit', async () => {
  const fixtureRoot = path.join(testRoot, 'trending-limit-fixture')
  const fixtureDownloads = path.join(fixtureRoot, 'downloads')
  const fixtureDb = path.join(fixtureRoot, 'trending.sqlite')
  fs.mkdirSync(fixtureDownloads, { recursive: true })

  const portProbe = net.createServer()
  await new Promise((resolve, reject) => {
    portProbe.once('error', reject)
    portProbe.listen(0, '127.0.0.1', resolve)
  })
  const port = portProbe.address().port
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()))

  const childScript = `
    const { spotifyService } = await import('./server/src/spotifyService.js')
    const { audioDownloader } = await import('./server/src/audioDownloader.js')
    spotifyService.getTrending = async () => ({
      trending_tracks: [
        { id: 'trending-one', title: 'One', artist: 'Fixture Artist', duration: 180 },
        { id: 'trending-two', title: 'Two', artist: 'Fixture Artist', duration: 180 },
        { id: 'trending-three', title: 'Three', artist: 'Fixture Artist', duration: 180 },
      ],
      featured_playlists: [],
    })
    audioDownloader.startBackgroundDownload = () => ({ started: false, state: { status: 'idle' } })
    await import('./server/src/server.js')
  `
  const serverProcess = spawn(process.execPath, ['--input-type=module', '-e', childScript], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DB_PATH: fixtureDb,
      DOWNLOADS_DIR: fixtureDownloads,
      D1_AUTH_API_URL: '',
      D1_AUTH_PROXY_KEY: '',
      YT_DISABLE: '1',
      R2_ENABLED: 'false',
      R2_WORKER_URL: '',
      R2_PROXY_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let serverOutput = ''
  serverProcess.stdout.on('data', (chunk) => { serverOutput += chunk })
  serverProcess.stderr.on('data', (chunk) => { serverOutput += chunk })

  try {
    const deadline = Date.now() + 10_000
    let response
    while (Date.now() < deadline) {
      if (serverProcess.exitCode !== null) break
      try {
        response = await fetch(`http://127.0.0.1:${port}/api/health`)
        if (response.ok) break
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.ok(response?.ok, `HTTP fixture server did not start: ${serverOutput}`)

    const limitedResponse = await fetch(`http://127.0.0.1:${port}/api/trending?limit=1`)
    assert.equal(limitedResponse.status, 200)
    const limitedData = await limitedResponse.json()
    assert.deepEqual(limitedData.trending_tracks.map((track) => track.id), ['trending-one'])

    const defaultResponse = await fetch(`http://127.0.0.1:${port}/api/trending`)
    assert.equal(defaultResponse.status, 200)
    const defaultData = await defaultResponse.json()
    assert.equal(defaultData.trending_tracks.length, 3)
  } finally {
    serverProcess.kill()
    await new Promise((resolve) => {
      if (serverProcess.exitCode !== null) return resolve()
      serverProcess.once('exit', resolve)
      setTimeout(resolve, 2_000).unref?.()
    })
    fs.rmSync(fixtureRoot, { recursive: true, force: true })
  }
})

test('download requests do not overwrite metadata for an existing catalog track', async () => {
  const fixtureRoot = path.join(testRoot, 'catalog-metadata-fixture')
  const fixtureDownloads = path.join(fixtureRoot, 'downloads')
  const fixtureDb = path.join(fixtureRoot, 'catalog.sqlite')
  fs.mkdirSync(fixtureDownloads, { recursive: true })

  const portProbe = net.createServer()
  await new Promise((resolve, reject) => {
    portProbe.once('error', reject)
    portProbe.listen(0, '127.0.0.1', resolve)
  })
  const port = portProbe.address().port
  await new Promise((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()))

  const childScript = `
    const { saveOrUpdateTrack } = await import('./server/src/db.js')
    const { audioDownloader } = await import('./server/src/audioDownloader.js')
    saveOrUpdateTrack({ id: 'catalog-metadata-fixture', title: 'Canonical Song', artist: 'Canonical Artist', source: 'spotify', source_id: 'spotify-fixture-id', duration: 180 })
    audioDownloader.startBackgroundDownload = () => ({ started: true, state: { status: 'queued', progress: 0 } })
    await import('./server/src/server.js')
  `
  const serverProcess = spawn(process.execPath, ['--input-type=module', '-e', childScript], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DB_PATH: fixtureDb,
      DOWNLOADS_DIR: fixtureDownloads,
      D1_AUTH_API_URL: '',
      D1_AUTH_PROXY_KEY: '',
      YT_DISABLE: '1',
      R2_ENABLED: 'false',
      R2_WORKER_URL: '',
      R2_PROXY_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let serverOutput = ''
  serverProcess.stdout.on('data', (chunk) => { serverOutput += chunk })
  serverProcess.stderr.on('data', (chunk) => { serverOutput += chunk })

  try {
    const deadline = Date.now() + 10_000
    let response
    while (Date.now() < deadline) {
      if (serverProcess.exitCode !== null) break
      try {
        response = await fetch(`http://127.0.0.1:${port}/api/health`)
        if (response.ok) break
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.ok(response?.ok, `HTTP fixture server did not start: ${serverOutput}`)

    const downloadResponse = await fetch(`http://127.0.0.1:${port}/api/download`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: 'catalog-metadata-fixture',
        title: 'Poisoned Song',
        artist: 'Untrusted Artist',
        source: 'youtube',
        source_id: 'different-source-id',
        duration: 19,
      }),
    })
    assert.equal(downloadResponse.status, 202)

    const trackResponse = await fetch(`http://127.0.0.1:${port}/api/track/catalog-metadata-fixture`)
    assert.equal(trackResponse.status, 200)
    const track = await trackResponse.json()
    assert.equal(track.title, 'Canonical Song')
    assert.equal(track.artist, 'Canonical Artist')
    assert.equal(track.source, 'spotify')
    assert.equal(track.source_id, 'spotify-fixture-id')
    assert.equal(track.duration, 180)
  } finally {
    serverProcess.kill()
    await new Promise((resolve) => {
      if (serverProcess.exitCode !== null) return resolve()
      serverProcess.once('exit', resolve)
      setTimeout(resolve, 2_000).unref?.()
    })
    fs.rmSync(fixtureRoot, { recursive: true, force: true })
  }
})
