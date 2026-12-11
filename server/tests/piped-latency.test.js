import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fetchPipedStream } from '../src/youtubeSearch.js'

const videoId = 'abc123XYZ78'
const audioResponse = (title) => new Response(JSON.stringify({
  title,
  audioStreams: [{ url: `https://media.example/${title}.m4a`, mimeType: 'audio/mp4', bitrate: 128_000 }],
}), { status: 200, headers: { 'Content-Type': 'application/json' } })

test('Piped resolver returns the first valid same-video endpoint and aborts slower requests', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url: String(url), signal: options.signal })
    if (String(url).startsWith('https://slow.example')) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 150)
        options.signal.addEventListener('abort', () => { clearTimeout(timer); reject(options.signal.reason) }, { once: true })
      })
      return audioResponse('slow')
    }
    return audioResponse('fast')
  })

  const candidate = await fetchPipedStream(videoId, {
    apiBases: ['https://slow.example', 'https://fast.example'],
    timeoutMs: 500,
  })

  assert.equal(candidate?.title, 'fast')
  assert.equal(candidate?.url, 'https://media.example/fast.m4a')
  assert.equal(candidate?.endpoint, 'https://fast.example')
  assert.deepEqual(calls.map((call) => call.url), [
    `https://slow.example/streams/${videoId}`,
    `https://fast.example/streams/${videoId}`,
  ])
  assert.equal(calls[0].signal.aborted, true)
})

test('aborting a Piped race cancels every outstanding endpoint request', async (t) => {
  let requestSignal
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requestSignal = options.signal
    await new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }))
    return audioResponse('never')
  })
  const controller = new AbortController()
  const pending = fetchPipedStream(videoId, { apiBases: ['https://cancel.fixture'], timeoutMs: 10_000, signal: controller.signal })
  await new Promise((resolve) => setTimeout(resolve, 5))
  controller.abort(new Error('Rust serve source won'))

  assert.equal(await pending, null)
  assert.equal(requestSignal?.aborted, true)
})

test('legacy single Piped API setting remains supported', async (t) => {
  const videoId = 'sMcWOaJFuw0'
  const apiBase = 'https://legacy-piped.fixture'
  let requestedUrl = ''
  t.mock.method(globalThis, 'fetch', async (url) => {
    requestedUrl = String(url)
    return Response.json({ audioStreams: [{ url: 'https://media.fixture/audio.m4a', mimeType: 'audio/mp4', bitrate: 128_000 }] })
  })

  const candidate = await fetchPipedStream(videoId, { apiBase, timeoutMs: 100 })

  assert.equal(candidate?.url, 'https://media.fixture/audio.m4a')
  assert.equal(requestedUrl, `${apiBase}/streams/${videoId}`)
})

test('Piped endpoint failures are cooled down while a healthy endpoint remains usable', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url))
    return String(url).startsWith('https://bad.example')
      ? new Response('', { status: 503 })
      : audioResponse('healthy')
  })

  const endpoints = ['https://bad.example', 'https://good.example']
  await fetchPipedStream(videoId, { apiBases: endpoints })
  await fetchPipedStream(videoId, { apiBases: endpoints })
  await fetchPipedStream(videoId, { apiBases: endpoints })

  assert.equal(calls.filter((url) => url.startsWith('https://bad.example')).length, 2)
  assert.equal(calls.filter((url) => url.startsWith('https://good.example')).length, 3)
})

test('an endpoint that repeatedly loses the latency race is temporarily skipped', async (t) => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(String(url))
    if (String(url).startsWith('https://lagging.example')) {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 100)
        options.signal.addEventListener('abort', () => { clearTimeout(timer); reject(options.signal.reason) }, { once: true })
      })
      return audioResponse('lagging')
    }
    return audioResponse('fast')
  })

  const endpoints = ['https://lagging.example', 'https://winner.example']
  await fetchPipedStream(videoId, { apiBases: endpoints })
  await fetchPipedStream(videoId, { apiBases: endpoints })
  const third = await fetchPipedStream(videoId, { apiBases: endpoints })

  assert.equal(third?.title, 'fast')
  assert.equal(calls.filter((url) => url.startsWith('https://lagging.example')).length, 2)
  assert.equal(calls.filter((url) => url.startsWith('https://winner.example')).length, 3)
})
