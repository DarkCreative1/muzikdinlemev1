import assert from 'node:assert/strict'
import { after, test } from 'node:test'

const originalApiKey = process.env.RAPIDAPI_KEY
process.env.RAPIDAPI_KEY = 'fixture-rapid-api-key'
const { fetchRapidCandidates } = await import('../src/rapidApi.js')
after(() => {
  if (originalApiKey === undefined) delete process.env.RAPIDAPI_KEY
  else process.env.RAPIDAPI_KEY = originalApiKey
})

test('RapidAPI muxed audio candidates reject non-HTTP URLs', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input)
    if (url.includes('youtube-video-and-shorts-downloader')) {
      return new Response(JSON.stringify({ results: [] }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({
      adaptiveFormats: [
        { url: 'file:///tmp/fixture.mp3', mimeType: 'audio/mp4; codecs="mp4a.40.2"' },
      ],
      formats: [
        { url: 'javascript:alert(1)', mimeType: 'audio/mp4; codecs="mp4a.40.2"' },
        { url: 'https://audio.example/valid.m4a', mimeType: 'audio/mp4; codecs="mp4a.40.2"' },
      ],
    }), { headers: { 'content-type': 'application/json' } })
  })

  const candidates = await fetchRapidCandidates('abcdefghijk')
  assert.deepEqual(candidates.map((candidate) => candidate.url), ['https://audio.example/valid.m4a'])
})
