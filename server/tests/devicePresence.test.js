import assert from 'node:assert/strict'
import test from 'node:test'
import { createDevicePresence, DEVICE_TTL_MS } from '../src/devicePresence.js'
import { getJson, postJson, startIsolatedServer } from '../../tests/helpers/isolated-server.mjs'

test('device presence is account-scoped and expires without a heartbeat', () => {
  let time = 1_000
  const presence = createDevicePresence({ now: () => time })
  const device = { id: 'test-phone', name: 'Test Phone', platform: 'android' }
  presence.refresh('account-a', 'mobile-session', device)
  assert.deepEqual(presence.list('account-b'), [])
  assert.equal(presence.list('account-a')[0].name, 'Test Phone')
  time += DEVICE_TTL_MS - 1
  presence.refresh('account-a', 'mobile-session', { ...device, name: 'New Name' })
  time += DEVICE_TTL_MS - 1
  assert.equal(presence.list('account-a')[0].name, 'New Name')
  time += 1
  assert.deepEqual(presence.list('account-a'), [])
})

test('only the session announcing a device can remove it and session revocation is scoped', () => {
  const presence = createDevicePresence()
  const device = { id: 'test-phone', name: 'Test Phone', platform: 'android' }
  presence.refresh('account-a', 'a-phone', device)
  presence.refresh('account-b', 'b-phone', device)
  presence.remove('account-a', 'a-web', device.id)
  assert.equal(presence.list('account-a').length, 1)
  presence.removeSession('a-phone')
  assert.equal(presence.list('account-a').length, 0)
  assert.equal(presence.list('account-b').length, 1)
})

test('the native presence API lists devices on the signed-in account and clears them on logout', async (t) => {
  const server = await startIsolatedServer()
  t.after(() => server.close())
  const { baseUrl } = server
  const password = 'fixture-device-password'
  function authenticate(route, email) {
    return postJson(baseUrl, `/api/auth/${route}`, { email, password })
  }
  const owner = await authenticate('register', 'device-owner@example.test')
  const phone = await authenticate('login', 'device-owner@example.test')
  const tablet = await authenticate('login', 'device-owner@example.test')
  const tv = await authenticate('login', 'device-owner@example.test')
  const stranger = await authenticate('register', 'other-user@example.test')
  assert.equal(owner.response.status, 201)
  assert.equal(phone.response.status, 200)
  assert.equal(tablet.response.status, 200)
  assert.equal(tv.response.status, 200)
  assert.equal(stranger.response.status, 201)

  const phoneDevice = { id: 'example-phone', name: 'Nothing Phone (3a)', platform: 'android' }
  const write = (device, token) => postJson(baseUrl, '/api/devices/presence', device, token)
  const list = (token) => getJson(baseUrl, '/api/devices', token)
  const leave = (token, deviceId) => fetch(`${baseUrl}/api/devices/presence/${deviceId}`, {
    method: 'DELETE', headers: { Authorization: `Bearer ${token}` },
  })
  assert.equal((await list()).response.status, 401)
  assert.equal((await write(phoneDevice)).response.status, 401)
  assert.equal((await write({ ...phoneDevice, platform: 'unknown' }, phone.payload.token)).response.status, 422)
  const heartbeat = await write(phoneDevice, phone.payload.token)
  assert.equal(heartbeat.response.status, 200)
  assert.deepEqual(heartbeat.payload, { ttl_seconds: 60, heartbeat_seconds: 20 })

  const visible = await list(owner.payload.token)
  assert.equal(visible.response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(visible.payload.devices, [{ ...phoneDevice, last_seen: visible.payload.devices[0].last_seen }])
  assert.deepEqual((await list(stranger.payload.token)).payload.devices, [])
  assert.equal((await leave(stranger.payload.token, phoneDevice.id)).status, 204)
  assert.equal((await list(owner.payload.token)).payload.devices.length, 1)

  assert.equal((await leave(phone.payload.token, phoneDevice.id)).status, 204)
  assert.deepEqual((await list(owner.payload.token)).payload.devices, [])

  const webDevice = { id: 'example-web', name: 'Bilgisayar', platform: 'web' }
  const tabletDevice = { id: 'example-tablet', name: 'Tablet', platform: 'ios' }
  const tvDevice = { id: 'example-tv', name: 'Android TV', platform: 'tv' }
  assert.equal((await write(webDevice, owner.payload.token)).response.status, 200)
  assert.equal((await write(tabletDevice, tablet.payload.token)).response.status, 200)
  assert.equal((await write(phoneDevice, phone.payload.token)).response.status, 200)
  assert.equal((await write(tvDevice, tv.payload.token)).response.status, 200)
  for (const token of [owner.payload.token, phone.payload.token, tablet.payload.token, tv.payload.token]) {
    const online = await list(token)
    assert.deepEqual(online.payload.devices.map(({ id }) => id).sort(), [phoneDevice.id, tabletDevice.id, tvDevice.id, webDevice.id])
  }
  assert.equal((await postJson(baseUrl, '/api/auth/logout', {}, phone.payload.token)).response.status, 200)
  assert.deepEqual((await list(owner.payload.token)).payload.devices.map(({ id }) => id).sort(), [tabletDevice.id, tvDevice.id, webDevice.id])
  assert.equal((await write(phoneDevice, phone.payload.token)).response.status, 401)
})
