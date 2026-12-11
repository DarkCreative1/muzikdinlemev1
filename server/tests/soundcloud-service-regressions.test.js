import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wavebox-soundcloud-cookies-'))
const cookieFile = path.join(tempDir, 'cookies.txt')
fs.writeFileSync(cookieFile, [
  '# Netscape HTTP Cookie File',
  '#HttpOnly_.soundcloud.com\tTRUE\t/\tTRUE\t2147483647\toauth_token\tfixture-oauth-token',
  '.example.com\tTRUE\t/\tTRUE\t2147483647\tsessionid\tprivate-other-site-cookie',
  '.soundcloud.com\tTRUE\t/\tFALSE\t2147483647\tclient_id\tfixture-client-id',
].join('\n'))

const previousEnv = {
  SC_CLIENT_ID: process.env.SC_CLIENT_ID,
  SC_COOKIE: process.env.SC_COOKIE,
  SC_COOKIES_FILE: process.env.SC_COOKIES_FILE,
}
process.env.SC_CLIENT_ID = 'fixture-explicit-soundcloud-client-id'
process.env.SC_COOKIE = ''
process.env.SC_COOKIES_FILE = cookieFile
const { getSoundCloudCookieHeader, getSoundCloudOAuthToken, searchSoundCloudTracks } = await import('../src/soundcloudService.js')
after(() => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  fs.rmSync(tempDir, { recursive: true, force: true })
})

test('Netscape cookies include HttpOnly SoundCloud auth and exclude other domains', () => {
  assert.equal(getSoundCloudOAuthToken(), 'fixture-oauth-token')
  assert.equal(getSoundCloudCookieHeader(), 'oauth_token=fixture-oauth-token; client_id=fixture-client-id')
})

test('a configured SoundCloud client ID stays usable after its discovery-cache TTL', async (t) => {
  const originalNow = Date.now
  Date.now = () => originalNow() + 60 * 60_000 + 1
  const urls = []
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input)
    urls.push(url)
    if (url.startsWith('https://api-v2.soundcloud.com/search/tracks?')) {
      return new Response(JSON.stringify({ collection: [{ id: 42, title: 'Fixture Song', duration: 180_000, user: { username: 'Fixture Artist' } }] }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response('<html></html>', { status: 200 })
  })

  try {
    const tracks = await searchSoundCloudTracks('fixture query', { limit: 4 })
    assert.equal(tracks.length, 1, 'the explicit client ID should continue to be used')
    assert.match(urls[0], /client_id=fixture-explicit-soundcloud-client-id/u)
    assert.equal(urls.some((url) => url === 'https://soundcloud.com/'), false, 'configured ID should not trigger discovery')
  } finally {
    Date.now = originalNow
  }
})
