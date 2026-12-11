import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { getJson, postJson, startIsolatedServer } from './helpers/isolated-server.mjs'

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const server = await startIsolatedServer({
  captureOutput: true,
  extraEnv: { NODE_ENV: 'production', TRUSTED_PROXY_ADDRESSES: '127.0.0.1', CORS_ORIGINS: 'https://frontend.example.test' },
})
try {
  const first = await postJson(server.baseUrl, '/api/auth/register', {
    email: 'owner@example.test', password: 'owner-test-password', display_name: 'Owner',
  })
  const second = await postJson(server.baseUrl, '/api/auth/register', {
    email: 'other@example.test', password: 'other-test-password', display_name: 'Other',
  })
  assert.equal(first.response.status, 201)
  assert.equal(second.response.status, 201)

  const duplicate = await postJson(server.baseUrl, '/api/auth/register', {
    email: 'owner@example.test', password: 'different-password', display_name: 'Other Name',
  })
  assert.equal(duplicate.response.status, 409)
  assert.equal(duplicate.payload.code, 'EMAIL_IN_USE')
  const malformedRegistration = await postJson(server.baseUrl, '/api/auth/register', {
    email: 'malformed@example.test', password: { value: 'fixture-password' },
  })
  assert.equal(malformedRegistration.response.status, 422)
  assert.equal(malformedRegistration.payload.code, 'INVALID_PASSWORD')

  const knownLoginMs = []
  const missingLoginMs = []
  for (let index = 0; index < 6; index += 1) {
    const knownStartedAt = performance.now()
    const knownLogin = await postJson(server.baseUrl, '/api/auth/login', { email: 'owner@example.test', password: 'incorrect-password' })
    knownLoginMs.push(performance.now() - knownStartedAt)
    assert.equal(knownLogin.response.status, 401)
    assert.equal(knownLogin.payload.code, 'INVALID_CREDENTIALS')

    const missingStartedAt = performance.now()
    const missingLogin = await postJson(server.baseUrl, '/api/auth/login', { email: 'missing@example.test', password: 'incorrect-password' })
    missingLoginMs.push(performance.now() - missingStartedAt)
    assert.equal(missingLogin.response.status, 401)
    assert.equal(missingLogin.payload.code, 'INVALID_CREDENTIALS')
  }
  const knownLoginMedianMs = median(knownLoginMs)
  const missingLoginMedianMs = median(missingLoginMs)
  assert.ok(
    missingLoginMedianMs >= knownLoginMedianMs * 0.5,
    `Unknown email login median (${missingLoginMedianMs.toFixed(1)}ms) should include password-hash work comparable to a known email (${knownLoginMedianMs.toFixed(1)}ms)`,
  )
  const playlist = await postJson(server.baseUrl, '/api/playlists', { name: 'Private' }, first.payload.token)
  assert.equal(playlist.response.status, 201)
  assert.equal((await getJson(server.baseUrl, '/api/playlists', second.payload.token)).response.status, 200)
  const idor = await getJson(server.baseUrl, `/api/playlists/${playlist.payload.id}`, second.payload.token)
  assert.equal(idor.response.status, 404)
  assert.equal(idor.payload.code, 'PLAYLIST_NOT_FOUND')

  assert.equal((await getJson(server.baseUrl, '/api/favorites')).response.status, 401)
  assert.equal((await getJson(server.baseUrl, '/api/track/bad.id!')).response.status, 400)
  const invalidLink = await getJson(server.baseUrl, '/api/spotify-link?url=http%3A%2F%2Fevil.example%2Ftrack%2Fbad')
  assert.equal(invalidLink.response.status, 400)

  const crossOrigin = await fetch(`${server.baseUrl}/api/health`, { headers: { Origin: 'https://untrusted.invalid' } })
  assert.equal(crossOrigin.status, 200)
  assert.equal(crossOrigin.headers.get('access-control-allow-origin'), null)
  assert.equal(crossOrigin.headers.get('x-content-type-options'), 'nosniff')
  const preflight = await fetch(`${server.baseUrl}/api/history`, { method: 'OPTIONS', headers: {
    Origin: 'https://frontend.example.test', 'Access-Control-Request-Method': 'DELETE',
    'Access-Control-Request-Headers': 'authorization',
  } })
  assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://frontend.example.test')
  assert.ok(preflight.headers.get('access-control-allow-methods')?.split(',').map((method) => method.trim()).includes('DELETE'))
  const viaTlsProxy = await fetch(`${server.baseUrl}/api/health`, { headers: { 'X-Forwarded-Proto': 'https' } })
  assert.ok(viaTlsProxy.headers.get('strict-transport-security'))
  const serverLogs = server.getOutput()
  for (const secret of [first.payload.token, second.payload.token, 'owner-test-password', 'other-test-password', 'incorrect-password']) {
    assert.equal(serverLogs.includes(secret), false, 'Server logs must not contain credentials or session tokens')
  }
  console.log('security-regressions: email conflict contract, login timing, playlist IDOR, auth, validation, URL, CORS, and headers passed')
} finally {
  await server.close()
}
