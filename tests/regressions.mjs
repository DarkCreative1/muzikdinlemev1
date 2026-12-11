import assert from 'node:assert/strict'
import { waitForDownloadReady } from '../src/lib/streamAvailability.js'
import { getMe, getRadio } from '../src/lib/api.js'

const alreadyAborted = new AbortController()
alreadyAborted.abort()
const originalFetch = globalThis.fetch
const radioIds = Array.from({ length: 80 }, (_, index) => 'fixture-' + index + '_' + 'x'.repeat(90))
globalThis.fetch = async (url) => {
  const exclude = new URL(url, 'https://wavebox.example.test').searchParams.get('exclude')
  assert.ok(exclude.length <= 1600)
  assert.equal(exclude.split(',')[0], radioIds[0])
  assert.ok(exclude.split(',').every((id) => radioIds.includes(id)))
  return new Response('{}', { headers: { 'content-type': 'application/json' } })
}
try {
  await getRadio('fixture-track', radioIds)
} finally {
  globalThis.fetch = originalFetch
}
let preAbortedFetchCalled = false
globalThis.fetch = async () => {
  preAbortedFetchCalled = true
  return new Response('{}', { headers: { 'content-type': 'application/json' } })
}
try {
  await assert.rejects(getMe({ signal: alreadyAborted.signal }), (error) => error.name === 'AbortError')
  assert.equal(preAbortedFetchCalled, false, 'a request must not be sent when its caller signal is already aborted')
} finally {
  globalThis.fetch = originalFetch
}

const listeners = new Set()
const signal = {
  aborted: false,
  addEventListener(type, listener) { if (type === 'abort') listeners.add(listener) },
  removeEventListener(type, listener) { if (type === 'abort') listeners.delete(listener) },
}
const statuses = [{ status: 'downloading' }, { status: 'downloading' }, { status: 'completed', is_downloaded: true }]
const ready = await waitForDownloadReady(async () => statuses.shift(), 'stream-regression', {
  signal,
  timeoutMs: 500,
  intervalMs: 1,
})
assert.equal(ready.status, 'completed')
assert.equal(listeners.size, 0, 'each finished status poll must remove its abort listener')

const controller = new AbortController()
const pending = waitForDownloadReady(async () => ({ status: 'downloading' }), 'cancelled-stream', {
  signal: controller.signal,
  timeoutMs: 1_000,
  intervalMs: 500,
})
setTimeout(() => controller.abort(), 5)
await assert.rejects(pending, (error) => error.name === 'AbortError')
console.log('regressions: ready polling releases abort listeners and propagates caller cancellation')
