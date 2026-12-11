import assert from 'node:assert/strict'
import { after, test } from 'node:test'

const originalArl = process.env.DEEZER_ARL
process.env.DEEZER_ARL = 'fixture-deezer-arl'
const { getDeezerTrackStream, invalidateDeezerSession } = await import('../src/deezerService.js')
after(() => {
  invalidateDeezerSession()
  if (originalArl === undefined) delete process.env.DEEZER_ARL
  else process.env.DEEZER_ARL = originalArl
})

test('stale Deezer song API sessions are refreshed once after an auth response', async (t) => {
  invalidateDeezerSession()
  let sessionCalls = 0
  let songCalls = 0
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input)
    if (url === 'https://www.deezer.com/') return new Response('', { status: 200 })
    if (url.includes('method=deezer.getUserData')) {
      sessionCalls += 1
      return new Response(JSON.stringify({ results: { checkForm: `form-${sessionCalls}`, USER: { OPTIONS: { license_token: `license-${sessionCalls}` } } } }), { headers: { 'content-type': 'application/json' } })
    }
    if (url.includes('method=song.getData')) {
      songCalls += 1
      if (songCalls === 1) return new Response('{}', { status: 401 })
      return new Response(JSON.stringify({ results: { TRACK_TOKEN: 'fresh-track-token', DURATION: 180, SNG_TITLE: 'Fixture Song' } }), { headers: { 'content-type': 'application/json' } })
    }
    if (url.includes('/v1/get_url')) {
      return new Response(JSON.stringify({ data: [{ media: [{ sources: [{ url: 'https://audio.example/fixture.mp3' }], filesize: 1_000_000 }] }] }), { headers: { 'content-type': 'application/json' } })
    }
    throw new Error(`Unexpected Deezer request: ${url}`)
  })

  const result = await getDeezerTrackStream('12345')
  assert.equal(sessionCalls, 2)
  assert.equal(songCalls, 2)
  assert.equal(result.url, 'https://audio.example/fixture.mp3')
})

test('parallel Deezer auth failures join the in-flight session refresh', async (t) => {
  invalidateDeezerSession()
  let sessionCalls = 0
  let oldSessionSongCalls = 0
  let releaseRefresh
  let signalRefreshStarted
  let signalOldRequestsReady
  const refreshStarted = new Promise((resolve) => { signalRefreshStarted = resolve })
  const oldRequestsReady = new Promise((resolve) => { signalOldRequestsReady = resolve })
  const refreshResponse = new Promise((resolve) => { releaseRefresh = resolve })
  const sessionResponse = (number) => new Response(JSON.stringify({
    results: { checkForm: `form-${number}`, USER: { OPTIONS: { license_token: `license-${number}` } } },
  }), { headers: { 'content-type': 'application/json' } })

  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input)
    if (url === 'https://www.deezer.com/') return new Response('', { status: 200 })
    if (url.includes('method=deezer.getUserData')) {
      sessionCalls += 1
      if (sessionCalls === 2) {
        signalRefreshStarted()
        return refreshResponse
      }
      return sessionResponse(sessionCalls)
    }
    if (url.includes('method=song.getData')) {
      if (url.includes('api_token=form-1')) {
        oldSessionSongCalls += 1
        if (oldSessionSongCalls === 2) signalOldRequestsReady()
        return new Response('{}', { status: 401 })
      }
      return new Response(JSON.stringify({ results: { TRACK_TOKEN: 'fresh-token', DURATION: 180, SNG_TITLE: 'Fixture Song' } }), { headers: { 'content-type': 'application/json' } })
    }
    if (url.includes('/v1/get_url')) {
      return new Response(JSON.stringify({ data: [{ media: [{ sources: [{ url: 'https://audio.example/fixture.mp3' }], filesize: 1_000_000 }] }] }), { headers: { 'content-type': 'application/json' } })
    }
    throw new Error(`Unexpected Deezer request: ${url}`)
  })

  const first = getDeezerTrackStream('111')
  const second = getDeezerTrackStream('222')
  await oldRequestsReady
  await refreshStarted
  await new Promise((resolve) => setImmediate(resolve))
  releaseRefresh(sessionResponse(2))
  await Promise.all([first, second])
  assert.equal(sessionCalls, 2, 'parallel stale-session failures should share one replacement session')
})
