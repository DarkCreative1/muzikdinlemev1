import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { createServer } from 'node:http'
import net from 'node:net'
import { test } from 'node:test'
import { createRustYtdlmGateway, parseRustGatewayStartTimeout, rustGatewayEndpointUrl } from '../src/rustYtdlmGateway.js'

async function freePort() {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  const port = server.address().port
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  return port
}

test('an external Rust gateway is health checked with its API key and is not owned', async (t) => {
  let healthKey = ''
  const server = createServer((request, response) => {
    healthKey = request.headers['x-api-key'] || ''
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end('{"ok":true}')
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const url = `http://127.0.0.1:${server.address().port}`
  const gateway = createRustYtdlmGateway({
    env: { YTDLM_RUST_GATEWAY_URL: url, YTDLM_API_KEY: 'fixture-key' },
    startTimeoutMs: 1_000,
  })

  assert.equal(await gateway.start(), url)
  assert.equal(healthKey, 'fixture-key')
  assert.equal(gateway.ownsProcess, false)
  await gateway.stop()
})

test('the backend starts one Rust serve process, waits for health, then stops only that child', async () => {
  const port = await freePort()
  let server
  let child
  let spawnCall
  const gateway = createRustYtdlmGateway({
    env: {
      YTDLM_RUST_HOST: '127.0.0.1',
      YTDLM_API_KEY: 'fixture-rust-key',
      YTDLM_YOUTUBE_COOKIE_FILE: '/tmp/wavebox-youtube-cookies.txt',
      SPOTIFY_CLIENT_SECRET: 'fixture-spotify-secret',
    },
    startTimeoutMs: 2_000,
    reservePort: async () => port,
    binaryResolver: () => 'fixture-ytdlm',
    spawnProcess: (binary, args, options) => {
      spawnCall = { binary, args, options }
      child = new EventEmitter()
      child.stderr = new PassThrough()
      child.kill = () => {
        server.close(() => {
          child.exitCode = 0
          child.emit('exit', 0, null)
        })
        return true
      }
      server = createServer((_request, response) => {
        response.writeHead(200, { 'Content-Type': 'application/json' })
        response.end('{"ok":true}')
      })
      server.once('error', (error) => child.emit('error', error))
      server.listen(port, '127.0.0.1')
      return child
    },
  })

  assert.equal(await gateway.start(), `http://127.0.0.1:${port}`)
  assert.equal(gateway.ownsProcess, true)
  assert.equal(spawnCall.binary, 'fixture-ytdlm')
  assert.deepEqual(spawnCall.args, ['serve', '--host', '127.0.0.1', '--port', String(port), '--guest', '--quiet'])
  assert.equal(spawnCall.options.env.YTDLM_PORT, String(port))
  assert.equal(spawnCall.options.env.YTDLM_API_KEY, 'fixture-rust-key')
  assert.equal(spawnCall.options.env.YTDLM_YOUTUBE_COOKIE_FILE, '/tmp/wavebox-youtube-cookies.txt')
  assert.equal(Object.hasOwn(spawnCall.options.env, 'SPOTIFY_CLIENT_SECRET'), false)

  await gateway.stop()
  assert.equal(gateway.ownsProcess, false)
})

test('stopping during local gateway port selection prevents a late child spawn', async () => {
  let finishPortSelection
  let markPortSelectionStarted
  const portSelectionStarted = new Promise((resolve) => { markPortSelectionStarted = resolve })
  const portSelection = new Promise((resolve) => { finishPortSelection = resolve })
  let spawnCount = 0
  const gateway = createRustYtdlmGateway({
    env: { YTDLM_RUST_HOST: '127.0.0.1' },
    startTimeoutMs: 40,
    reservePort: async () => { markPortSelectionStarted(); return portSelection },
    binaryResolver: () => 'fixture-ytdlm',
    spawnProcess: () => {
      spawnCount += 1
      const child = new EventEmitter()
      child.stderr = new PassThrough()
      child.kill = () => { child.emit('exit', null, 'SIGTERM'); return true }
      return child
    },
  })

  const starting = gateway.start()
  await portSelectionStarted
  await gateway.stop()
  finishPortSelection(await freePort())

  await assert.rejects(starting)
  assert.equal(spawnCount, 0, 'a stopped startup must not spawn a process after port selection completes')
  assert.equal(gateway.ownsProcess, false)
})

test('invalid external gateway URLs fail clearly without starting a process', async () => {
  let spawned = false
  const gateway = createRustYtdlmGateway({
    env: { YTDLM_RUST_GATEWAY_URL: 'file:///not-http' },
    spawnProcess: () => { spawned = true },
  })
  await assert.rejects(gateway.start(), /YTDLM_RUST_GATEWAY_URL must be an http\(s\) URL/u)
  assert.equal(spawned, false)
})

test('an authenticated external gateway must use HTTPS outside loopback', async () => {
  let requestCount = 0
  const gateway = createRustYtdlmGateway({
    env: { YTDLM_RUST_GATEWAY_URL: 'http://audio.example.test', YTDLM_API_KEY: 'fixture-key' },
    fetchImpl: async () => { requestCount += 1; return new Response() },
  })
  await assert.rejects(gateway.start(), /HTTPS/u)
  assert.equal(requestCount, 0)
})

test('Rust gateway endpoints retain reverse-proxy path prefixes', () => {
  assert.equal(
    rustGatewayEndpointUrl('https://audio.example/ytdlm/', '/stream').toString(),
    'https://audio.example/ytdlm/stream',
  )
})

test('invalid Rust gateway startup timeouts fall back to the finite default', () => {
  assert.equal(parseRustGatewayStartTimeout('Infinity'), 25_000)
  assert.equal(parseRustGatewayStartTimeout('-10'), 25_000)
  assert.equal(parseRustGatewayStartTimeout('999999999999999999999'), 25_000)
  assert.equal(parseRustGatewayStartTimeout('1200'), 1200)
})
