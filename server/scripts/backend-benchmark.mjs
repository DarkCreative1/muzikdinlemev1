import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { startIsolatedServer, openIsolatedDatabase, postJson } from '../../tests/helpers/isolated-server.mjs'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(scriptDir, '../..')
const serverSource = fs.readFileSync(path.join(repoRoot, 'server/src/server.js'), 'utf8')
const fixturePreload = path.join(scriptDir, 'perf-preload.mjs')
const TRACK_COUNT = 150
const FAVORITE_COUNT = 90
const HISTORY_COUNT = 120
const PLAYLIST_COUNT = 3
const DELETABLE_PLAYLIST_COUNT = 24
const PLAYLIST_TRACK_COUNT = 60
const FILE_BYTES = 32 * 1024
const API_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete'])

function discoverRoutes(source) {
  const routes = []
  const routePattern = /\bapp\.(get|post|put|patch|delete)\(\s*(['"])([^'"]+)\2/gu
  for (const match of source.matchAll(routePattern)) {
    const method = match[1].toUpperCase()
    if (API_METHODS.has(method.toLowerCase()) && match[3].startsWith('/api/')) routes.push({ method, path: match[3] })
  }
  return routes
}

function percentile(values, fraction) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return Number(sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)].toFixed(3))
}

function summarize(label, samples, elapsedMs) {
  const successful = samples.filter((sample) => sample.status >= 200 && sample.status < 400)
  const values = samples.map((sample) => sample.elapsedMs)
  const totalBytes = samples.reduce((sum, sample) => sum + sample.bytes, 0)
  const errors = samples.length - successful.length
  return {
    label,
    samples: samples.length,
    successes: successful.length,
    errors,
    errorRatePct: samples.length ? Number((errors / samples.length * 100).toFixed(2)) : 0,
    statuses: Object.fromEntries([...new Set(samples.map((sample) => sample.status))].sort((a, b) => a - b).map((status) => [status, samples.filter((sample) => sample.status === status).length])),
    avgMs: values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(3)) : null,
    p50Ms: percentile(values, 0.50),
    p95Ms: percentile(values, 0.95),
    p99Ms: percentile(values, 0.99),
    minMs: values.length ? Number(Math.min(...values).toFixed(3)) : null,
    maxMs: values.length ? Number(Math.max(...values).toFixed(3)) : null,
    requestsPerSecond: elapsedMs > 0 ? Number((samples.length / (elapsedMs / 1000)).toFixed(2)) : null,
    elapsedMs: Number(elapsedMs.toFixed(3)),
    responseBytes: totalBytes,
  }
}

function sqlPlan(db, name, sql, params = []) {
  const statement = db.prepare(`EXPLAIN QUERY PLAN ${sql}`)
  const rows = Array.isArray(params) ? statement.all(...params) : statement.all(params)
  return {
    name,
    detail: rows.map((row) => row.detail),
  }
}

function sqlDiagnostics(db, userId, playlistId) {
  const basePlans = [
    sqlPlan(db, 'track lookup', 'SELECT t.* FROM tracks t WHERE t.id = ?', ['bench-track-000']),
    sqlPlan(db, 'downloaded library page with user favorite flags', 'SELECT t.*, EXISTS(SELECT 1 FROM favorites f WHERE f.user_id=@userId AND f.track_id=t.id) AS is_favorite FROM tracks t WHERE t.is_downloaded = 1 ORDER BY t.created_at DESC LIMIT @limit OFFSET @offset', { userId, limit: 500, offset: 0 }),
    sqlPlan(db, 'downloaded track count', 'SELECT COUNT(*) AS count FROM tracks WHERE is_downloaded = 1'),
    sqlPlan(db, 'favorites page', 'SELECT t.*, f.created_at AS favorited_at, 1 AS is_favorite FROM favorites f JOIN tracks t ON f.track_id=t.id WHERE f.user_id=@userId ORDER BY f.created_at DESC LIMIT @limit OFFSET @offset', { userId, limit: 500, offset: 0 }),
    sqlPlan(db, 'favorite count', 'SELECT COUNT(*) AS count FROM favorites WHERE user_id=?', [userId]),
    sqlPlan(db, 'history page', 'SELECT t.*, h.id AS history_id, h.played_at, EXISTS(SELECT 1 FROM favorites f WHERE f.track_id=t.id AND f.user_id=h.user_id) AS is_favorite FROM history h JOIN tracks t ON h.track_id=t.id WHERE h.user_id=? ORDER BY h.played_at DESC, h.id DESC LIMIT ? OFFSET ?', [userId, 50, 0]),
    sqlPlan(db, 'playlist list and track counts', 'SELECT p.*, COUNT(pt.id) AS track_count FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id=p.id WHERE p.user_id=? GROUP BY p.id ORDER BY p.updated_at DESC', [userId]),
    sqlPlan(db, 'playlist detail tracks', 'SELECT t.*, EXISTS(SELECT 1 FROM favorites f WHERE f.track_id=t.id AND f.user_id=?) AS is_favorite FROM playlist_tracks pt JOIN tracks t ON pt.track_id=t.id WHERE pt.playlist_id=? ORDER BY pt.position, pt.id', [userId, playlistId]),
    sqlPlan(db, 'session lookup', 'SELECT u.id,u.email,u.display_name,u.created_at,s.expires_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?', ['synthetic-token-hash']),
  ]
  return {
    integrityCheck: db.pragma('integrity_check', { simple: true }),
    foreignKeyViolations: db.pragma('foreign_key_check'),
    plans: basePlans,
  }
}

function seedDatabase(db, userId, downloadsDir) {
  const tracks = Array.from({ length: TRACK_COUNT }, (_, index) => ({
    id: `bench-track-${String(index).padStart(3, '0')}`,
    spotify_id: null,
    source: 'fixture',
    source_id: `fixture-${index}`,
    title: `Fixture Track ${index}`,
    artist: `Fixture Artist ${index % 12}`,
    album: `Fixture Album ${index % 8}`,
    duration: 180 + index % 60,
    cover_url: '',
    preview_url: '',
    file_path: '',
    file_name: '',
    file_size: FILE_BYTES,
    is_downloaded: 1,
    play_count: index,
    created_at: new Date(Date.now() - index * 60_000).toISOString(),
    last_played_at: new Date(Date.now() - index * 15_000).toISOString(),
  }))

  const write = db.transaction(() => {
    const insertTrack = db.prepare(`INSERT INTO tracks
      (id, spotify_id, source, source_id, title, artist, album, duration, cover_url, preview_url, file_path, file_name, file_size, is_downloaded, play_count, created_at, last_played_at)
      VALUES (@id, @spotify_id, @source, @source_id, @title, @artist, @album, @duration, @cover_url, @preview_url, @file_path, @file_name, @file_size, @is_downloaded, @play_count, @created_at, @last_played_at)`)
    for (const track of tracks) insertTrack.run(track)

    const insertFavorite = db.prepare('INSERT INTO favorites (user_id, track_id, created_at) VALUES (?, ?, ?)')
    for (let index = 0; index < FAVORITE_COUNT; index += 1) {
      insertFavorite.run(userId, tracks[index].id, new Date(Date.now() - index * 1_000).toISOString())
    }

    const insertHistory = db.prepare('INSERT INTO history (user_id, track_id, played_at) VALUES (?, ?, ?)')
    for (let index = 0; index < HISTORY_COUNT; index += 1) {
      insertHistory.run(userId, tracks[index].id, new Date(Date.now() - index * 2_000).toISOString())
    }

    const insertPlaylist = db.prepare('INSERT INTO playlists (id, user_id, name, description, cover_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    const insertPlaylistTrack = db.prepare('INSERT INTO playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)')
    for (let listIndex = 0; listIndex < PLAYLIST_COUNT; listIndex += 1) {
      const playlistId = `bench-playlist-${listIndex + 1}`
      const timestamp = new Date(Date.now() - listIndex * 10_000).toISOString()
      insertPlaylist.run(playlistId, userId, `Fixture Playlist ${listIndex + 1}`, '', '', timestamp, timestamp)
      for (let trackIndex = 0; trackIndex < PLAYLIST_TRACK_COUNT; trackIndex += 1) {
        insertPlaylistTrack.run(playlistId, tracks[(trackIndex + listIndex * 20) % TRACK_COUNT].id, trackIndex)
      }
    }
    for (let index = 0; index < DELETABLE_PLAYLIST_COUNT; index += 1) {
      const playlistId = `bench-playlist-delete-${String(index).padStart(3, '0')}`
      insertPlaylist.run(playlistId, userId, `Disposable Fixture Playlist ${index}`, '', '', new Date().toISOString(), new Date().toISOString())
    }
  })
  write()

  const file = Buffer.alloc(FILE_BYTES, 0x2a)
  for (const track of tracks) fs.writeFileSync(path.join(downloadsDir, `${track.id}.m4a`), file)
  return tracks
}

function takeSnapshot(child, id) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off('message', onMessage)
      reject(new Error('Timed out waiting for isolated-server resource snapshot'))
    }, 2_000)
    const onMessage = (message) => {
      if (message?.type !== 'perf_snapshot_result' || message.id !== id) return
      clearTimeout(timer)
      child.off('message', onMessage)
      resolve(message)
    }
    child.on('message', onMessage)
    child.send({ type: 'perf_snapshot', id })
  })
}

async function performRequest(baseUrl, token, { method = 'GET', route, body, range } = {}, index = 0) {
  const requestRoute = typeof route === 'function' ? route(index) : route
  const requestBody = typeof body === 'function' ? body(index) : body
  const startedAt = performance.now()
  try {
    const response = await fetch(`${baseUrl}${requestRoute}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(requestBody ? { 'Content-Type': 'application/json' } : {}),
        ...(range ? { Range: range } : {}),
      },
      ...(requestBody ? { body: JSON.stringify(requestBody) } : {}),
    })
    const bytes = (await response.arrayBuffer()).byteLength
    return { status: response.status, bytes, elapsedMs: Number((performance.now() - startedAt).toFixed(3)) }
  } catch {
    return { status: 0, bytes: 0, elapsedMs: Number((performance.now() - startedAt).toFixed(3)) }
  }
}

async function runBatch(baseUrl, token, request, count, concurrency) {
  const samples = new Array(count)
  let nextIndex = 0
  const startedAt = performance.now()
  async function worker() {
    while (true) {
      const index = nextIndex
      nextIndex += 1
      if (index >= count) return
      samples[index] = await performRequest(baseUrl, token, request, index)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, count) }, () => worker()))
  return { samples, elapsedMs: performance.now() - startedAt }
}

async function benchmarkScenario(baseUrl, token, name, request, count = 12) {
  const serial = await runBatch(baseUrl, token, request, count, 1)
  const bounded = await runBatch(baseUrl, token, request, count, 4)
  return {
    route: name,
    method: request.method || 'GET',
    serial: summarize(`${name} serial`, serial.samples, serial.elapsedMs),
    concurrency4: summarize(`${name} concurrency=4`, bounded.samples, bounded.elapsedMs),
    ...(name.startsWith('cached search') ? { coldRequestMs: serial.samples[0]?.elapsedMs ?? null } : {}),
  }
}

function routeExists(routes, method, route) {
  return routes.some((item) => item.method === method && item.path === route)
}

const routes = discoverRoutes(serverSource)
const measuredRouteTemplates = [
  ['GET', '/api/health'],
  ['POST', '/api/auth/register'],
  ['POST', '/api/auth/login'],
  ['GET', '/api/auth/me'],
  ['POST', '/api/auth/logout'],
  ['GET', '/api/metrics'],
  ['GET', '/api/search'],
  ['GET', '/api/trending'],
  ['GET', '/api/spotify-link'],
  ['GET', '/api/track/:trackId'],
  ['POST', '/api/download'],
  ['GET', '/api/status/:trackId'],
  ['POST', '/api/play/:trackId'],
  ['GET', '/api/resolve/:trackId'],
  ['GET', '/api/stream/:trackId'],
  ['GET', '/api/download-file/:trackId'],
  ['GET', '/api/library'],
  ['GET', '/api/favorites'],
  ['POST', '/api/favorites/:trackId'],
  ['GET', '/api/history'],
  ['DELETE', '/api/history'],
  ['GET', '/api/lyrics'],
  ['GET', '/api/radio/:trackId'],
  ['GET', '/api/playlists'],
  ['POST', '/api/playlists'],
  ['GET', '/api/playlists/:playlistId'],
  ['DELETE', '/api/playlists/:playlistId'],
  ['POST', '/api/playlists/:playlistId/tracks/:trackId'],
  ['DELETE', '/api/playlists/:playlistId/tracks/:trackId'],
  ['GET', '/api/dokuman'],
]
for (const [method, route] of measuredRouteTemplates) {
  assert.ok(routeExists(routes, method, route), `Could not discover benchmark route template ${method} ${route}`)
}
assert.deepEqual(
  [...new Set(measuredRouteTemplates.map(([method, route]) => `${method} ${route}`))].sort(),
  routes.map(({ method, path: route }) => `${method} ${route}`).sort(),
  'Every discovered API route must have a benchmark scenario',
)

const server = await startIsolatedServer({
  extraEnv: {
    SC_CLIENT_ID: 'fixture-soundcloud-client-id',
    SPOTIFY_CLIENT_ID: 'fixture-spotify-client-id',
    SPOTIFY_CLIENT_SECRET: 'fixture-spotify-client-secret',
    YT_DISABLE: 'true',
    MAX_CACHE_BYTES: String(64 * 1024 * 1024),
    MAX_CONCURRENT_DOWNLOADS: '1',
  },
  preloadFiles: [fixturePreload],
  ipc: true,
  captureOutput: true,
})

let db
try {
  const registerStarted = performance.now()
  const registration = await postJson(server.baseUrl, '/api/auth/register', {
    email: `benchmark-${process.pid}@example.invalid`,
    password: 'Benchmark-password-20',
    display_name: 'Benchmark User',
  })
  const registerElapsedMs = performance.now() - registerStarted
  assert.equal(registration.response.status, 201, 'Benchmark fixture account registration must succeed')
  const token = registration.payload.token
  const userId = registration.payload.user?.id
  assert.ok(token && userId, 'Benchmark account must have an isolated session')

  db = openIsolatedDatabase(server.dbPath)
  const tracks = seedDatabase(db, userId, server.downloadsDir)
  const sqlite = sqlDiagnostics(db, userId, 'bench-playlist-1')
  assert.equal(sqlite.integrityCheck, 'ok', 'Isolated SQLite integrity check must pass')
  assert.deepEqual(sqlite.foreignKeyViolations, [], 'Isolated SQLite foreign keys must be consistent')

  const snapshotStart = await takeSnapshot(server.child, 'start')
  const firstTrackId = tracks[0].id
  const routesToMeasure = [
    ['health', { route: '/api/health' }],
    ['registration (scrypt hash)', {
      method: 'POST',
      route: '/api/auth/register',
      body: (() => { let index = 0; return () => ({ email: `benchmark-load-${process.pid}-${index++}@example.invalid`, password: 'Benchmark-password-20', display_name: 'Benchmark Load User' }) })(),
    }],
    ['track lookup', { route: `/api/track/${firstTrackId}` }],
    ['auth me (session lookup + local user upsert)', { route: '/api/auth/me' }],
    ['logout (synthetic unused session)', { method: 'POST', route: '/api/auth/logout', token: 'benchmark-unused-session-token' }],
    ['downloaded library (150 seeded tracks)', { route: `/api/library?limit=${TRACK_COUNT}`, token }],
    ['favorites (90 seeded rows)', { route: '/api/favorites?limit=100', token }],
    ['history (120 seeded rows, 100 row page)', { route: '/api/history?limit=100', token }],
    ['playlist list (3 seeded lists)', { route: '/api/playlists', token }],
    ['playlist detail (60 seeded tracks)', { route: '/api/playlists/bench-playlist-1', token }],
    ['download status (synthetic cache hit)', { route: `/api/status/${firstTrackId}` }],
    ['resolve (synthetic cache hit)', { route: `/api/resolve/${firstTrackId}` }],
    ['range stream (16 KiB)', { route: `/api/stream/${firstTrackId}`, range: 'bytes=0-16383' }],
    ['download file (32 KiB)', { route: `/api/download-file/${firstTrackId}` }],
    ['download request (cached file)', { method: 'POST', route: '/api/download', body: { id: firstTrackId, title: tracks[0].title, artist: tracks[0].artist, source: 'fixture', source_id: 'fixture-0' } }],
    ['cached search (fixture-only cold fill)', { route: '/api/search?q=backend-benchmark-fixture&limit=20' }],
    ['trending (fixture fill + cache hits)', { route: '/api/trending' }],
    ['Spotify link resolution (50ms provider fixtures)', { route: '/api/spotify-link?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F1234567890123456789012' }],
    ['play recording', { method: 'POST', route: `/api/play/${firstTrackId}` }],
    ['favorite toggle', { method: 'POST', route: `/api/favorites/${firstTrackId}`, token }],
    ['lyrics (unique query; fixture providers)', {
      route: (() => { let index = 0; return () => `/api/lyrics?title=Fixture-${index++}&artist=Fixture%20Artist&duration=185` })(),
    }],
    ['radio recommendations (fixture search cache)', { route: `/api/radio/${firstTrackId}?count=12`, token }],
    ['playlist create', { method: 'POST', route: '/api/playlists', body: { name: 'Disposable Benchmark Playlist', description: 'Isolated fixture' }, token }],
    ['playlist add track (duplicate-safe)', { method: 'POST', route: `/api/playlists/bench-playlist-1/tracks/${firstTrackId}`, token }],
    ['playlist remove track', { method: 'DELETE', route: `/api/playlists/bench-playlist-1/tracks/${firstTrackId}`, token }],
    ['playlist delete', {
      method: 'DELETE',
      route: (() => { let index = 0; return () => `/api/playlists/bench-playlist-delete-${String(index++).padStart(3, '0')}` })(),
      token,
    }],
    ['history clear (idempotent)', { method: 'DELETE', route: '/api/history', token }],
    ['metrics endpoint', { route: '/api/metrics', token }],
    ['API documentation shell', { route: '/api/dokuman' }],
  ]

  const results = []
  for (const [name, request] of routesToMeasure) {
    const iterations = name.startsWith('cached search') ? 10 : name.startsWith('registration') ? 5 : 12
    results.push(await benchmarkScenario(server.baseUrl, request.token || token, name, request, iterations))
  }

  const loginBody = { email: registration.payload.user.email, password: 'Benchmark-password-20' }
  const loginBatch = await runBatch(server.baseUrl, '', { method: 'POST', route: '/api/auth/login', body: loginBody }, 8, 1)
  const loginBounded = await runBatch(server.baseUrl, '', { method: 'POST', route: '/api/auth/login', body: loginBody }, 4, 4)
  results.push({
    route: 'login (scrypt verification)', method: 'POST',
    serial: summarize('login serial', loginBatch.samples, loginBatch.elapsedMs),
    concurrency4: summarize('login concurrency=4', loginBounded.samples, loginBounded.elapsedMs),
  })
  for (const result of results) {
    assert.equal(result.serial.errors, 0, `${result.route} serial benchmark must not return errors`)
    assert.equal(result.concurrency4.errors, 0, `${result.route} concurrency=4 benchmark must not return errors`)
  }
  assert.equal(loginBatch.samples.filter((sample) => sample.status === 200).length, 8, 'All serial logins must succeed')
  assert.equal(loginBounded.samples.filter((sample) => sample.status === 200).length, 4, 'All concurrency=4 logins must succeed')

  const snapshotEnd = await takeSnapshot(server.child, 'end')
  const workloadElapsedMs = snapshotEnd.at - snapshotStart.at
  const cpuDeltaMs = snapshotEnd.cpuUserMs + snapshotEnd.cpuSystemMs - snapshotStart.cpuUserMs - snapshotStart.cpuSystemMs
  sqlite.serverPragmas = snapshotStart.dbPragmas
  const summary = {
    benchmark: 'isolated-local-backend',
    capturedAt: new Date().toISOString(),
    runtime: { node: process.version, platform: process.platform, arch: process.arch },
    isolation: {
      host: '127.0.0.1',
      dbPath: '<temporary isolated database>',
      downloadsDir: '<temporary synthetic cache>',
      externalRequests: 'blocked except deterministic local Spotify, SoundCloud, YouTube, and lyrics fixtures',
      actualProviderTraffic: 0,
    },
    fixtureData: {
      tracks: TRACK_COUNT,
      favorites: FAVORITE_COUNT,
      history: HISTORY_COUNT,
      playlists: PLAYLIST_COUNT,
      disposablePlaylists: DELETABLE_PLAYLIST_COUNT,
      playlistTracksPerPlaylist: PLAYLIST_TRACK_COUNT,
      syntheticAudioFiles: TRACK_COUNT,
      bytesPerAudioFile: FILE_BYTES,
      totalAudioBytes: TRACK_COUNT * FILE_BYTES,
    },
    registration: { samples: 1, status: registration.response.status, elapsedMs: Number(registerElapsedMs.toFixed(3)) },
    discoveredApiRoutes: routes,
    routeResults: results,
    upstreamFixtures: snapshotEnd.fixtureCalls,
    process: {
      workloadWallMs: Number(workloadElapsedMs.toFixed(3)),
      cpuMs: Number(cpuDeltaMs.toFixed(3)),
      cpuUtilizationPct: workloadElapsedMs > 0 ? Number((cpuDeltaMs / workloadElapsedMs * 100).toFixed(2)) : null,
      rssBeforeMb: Number((snapshotStart.rssBytes / 1024 / 1024).toFixed(2)),
      rssAfterMb: Number((snapshotEnd.rssBytes / 1024 / 1024).toFixed(2)),
      sampledPeakRssMb: Number((Math.max(snapshotStart.peakRssBytes, snapshotEnd.peakRssBytes) / 1024 / 1024).toFixed(2)),
      heapBeforeMb: Number((snapshotStart.heapUsedBytes / 1024 / 1024).toFixed(2)),
      heapAfterMb: Number((snapshotEnd.heapUsedBytes / 1024 / 1024).toFixed(2)),
    },
    sqlite,
    warning: 'Small bounded local sample; timing is specific to this host and dataset. Provider timings are fixture-only.',
  }

  const outputArg = process.argv.indexOf('--out')
  if (outputArg >= 0 && process.argv[outputArg + 1]) {
    const outputPath = path.resolve(process.cwd(), process.argv[outputArg + 1])
    fs.mkdirSync(path.dirname(outputPath), { recursive: true })
    fs.writeFileSync(outputPath, `${JSON.stringify(summary, null, 2)}\n`)
    process.stdout.write(`Wrote isolated backend benchmark report: ${outputPath}\n`)
  }
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`)
} finally {
  if (db?.open) db.close()
  await server.close()
}
