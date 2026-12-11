import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { getJson, openIsolatedDatabase, startIsolatedServer } from '../../tests/helpers/isolated-server.mjs'

test('D1 auth rejects incomplete settings and remote cleartext transport', async () => {
  for (const [extraEnv, expected] of [
    [{ D1_AUTH_API_URL: 'https://auth.example.invalid' }, /D1_AUTH_API_URL and D1_AUTH_PROXY_KEY must be configured together/],
    [{ D1_AUTH_PROXY_KEY: 'fixture-proxy-key' }, /D1_AUTH_API_URL and D1_AUTH_PROXY_KEY must be configured together/],
    [{ D1_AUTH_API_URL: 'http://auth.example.invalid', D1_AUTH_PROXY_KEY: 'fixture-proxy-key' }, /D1_AUTH_API_URL must use HTTPS/],
  ]) {
    await assert.rejects(async () => {
      const server = await startIsolatedServer({ extraEnv: { YT_DISABLE: '1', ...extraEnv }, captureOutput: true })
      await server.close()
    }, expected)
  }
})

test('D1 outages preserve guest endpoints and report service errors to protected endpoints', async () => {
  const proxyKey = 'fixture-proxy-key'
  const token = 'fixture-session-token'
  const user = { id: 'd1-fixture-user', email: 'd1@example.invalid', display_name: 'D1 fixture' }
  let authStatus = 200
  const worker = createServer((req, res) => {
    const authorized = req.url === '/api/auth/me'
      && req.headers.authorization === `Bearer ${token}`
      && req.headers['x-wavebox-proxy-key'] === proxyKey
    const status = authorized ? authStatus : 401
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(status === 200 ? { user } : { detail: 'Fixture identity response' }))
  })
  await new Promise((resolve, reject) => {
    worker.once('error', reject)
    worker.listen(0, '127.0.0.1', resolve)
  })

  let server
  try {
    server = await startIsolatedServer({
      extraEnv: {
        YT_DISABLE: '1',
        D1_AUTH_API_URL: `http://127.0.0.1:${worker.address().port}`,
        D1_AUTH_PROXY_KEY: proxyKey,
      },
    })
    const db = openIsolatedDatabase(server.dbPath)
    try {
      db.prepare('INSERT INTO tracks (id, title, artist) VALUES (?, ?, ?)').run('d1-fixture-track', 'Fixture track', 'Fixture artist')
    } finally {
      db.close()
    }

    assert.equal((await getJson(server.baseUrl, '/api/favorites', token)).response.status, 200)
    authStatus = 401
    const denied = await getJson(server.baseUrl, '/api/favorites', token)
    assert.equal(denied.response.status, 401)
    assert.equal(denied.payload.code, 'AUTH_REQUIRED')

    authStatus = 503
    for (const route of ['/api/favorites', '/api/auth/me']) {
      const unavailable = await getJson(server.baseUrl, route, token)
      assert.equal(unavailable.response.status, 502)
      assert.equal(unavailable.payload.code, 'AUTH_BACKEND_UNAVAILABLE')
      assert.notEqual(unavailable.payload.detail, 'Fixture identity response')
    }
    const guestTrack = await getJson(server.baseUrl, '/api/track/d1-fixture-track', token)
    assert.equal(guestTrack.response.status, 200)
    assert.equal(guestTrack.payload.is_favorite, false)
  } finally {
    await server?.close()
    await new Promise((resolve) => worker.close(resolve))
  }
})
