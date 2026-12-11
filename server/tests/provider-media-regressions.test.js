import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { fetchProviderMedia, requestMedia } from '../src/providerMedia.js'
import { createPublicLookup } from '../src/publicLookup.js'

test('media lookup forwards public IPv4 and IPv6 results with the expected callback shape', async () => {
  const candidates = [{ address: '10.1.2.3', family: 4 }, { address: '8.8.8.8', family: 4 },
    { address: '2606:4700:4700::1111', family: 6 }]
  const lookup = createPublicLookup((hostname, options, callback) => {
    assert.equal(hostname, 'media.fixture.example')
    assert.equal(options.all, true)
    callback(null, candidates)
  })
  const resolve = (options) => new Promise((done, reject) => {
    lookup('media.fixture.example', options, (error, address, family) => error ? reject(error) : done({ address, family }))
  })
  assert.deepEqual(await resolve({ all: true }), { address: candidates.slice(1), family: undefined })
  assert.deepEqual(await resolve({ all: false, family: 4 }), { address: '8.8.8.8', family: 4 })
})

test('media lookup stops when the resolver only returns restricted addresses', async () => {
  const lookup = createPublicLookup((_hostname, _options, callback) => callback(null, [
    { address: '127.0.0.1', family: 4 },
    { address: '192.0.2.1', family: 4 },
    { address: '::ffff:10.1.2.3', family: 6 },
    { address: 'fd00::1', family: 6 },
  ]))
  await assert.rejects(new Promise((resolve, reject) => {
    lookup('media.fixture.example', { all: true }, (error, addresses) => error ? reject(error) : resolve(addresses))
  }), { code: 'EHOSTUNREACH' })
})

test('media transport preserves the HTTPS host and streams the response with certificate checks', async () => {
  const input = new URL('https://media.fixture.example/audio')
  const signal = new AbortController().signal
  const response = await requestMedia(input, { signal, requestImpl(url, options, onResponse) {
    assert.equal(url.hostname, 'media.fixture.example')
    assert.equal(options.rejectUnauthorized, true)
    assert.equal(options.signal, signal)
    assert.equal(typeof options.agent.options.lookup, 'function')
    assert.equal(options.headers['Accept-Encoding'], 'identity')
    const request = new EventEmitter()
    request.end = () => {
      const body = Readable.from([Buffer.from('fixture audio')])
      body.statusCode = 200
      body.headers = { 'content-type': 'audio/mpeg' }
      onResponse(body)
    }
    return request
  } })
  assert.equal(response.headers.get('content-type'), 'audio/mpeg')
  assert.equal(await response.text(), 'fixture audio')
})

test('media transport closes an unused bodyless response without waiting for more data', async () => {
  const incoming = new Readable({ read() {} })
  incoming.statusCode = 205
  incoming.headers = {}
  const response = await requestMedia(new URL('https://media.fixture.example/audio'), { requestImpl(_url, _options, onResponse) {
    const request = new EventEmitter()
    request.end = () => onResponse(incoming)
    return request
  } })
  assert.equal(response.status, 205)
  assert.equal(response.body, null)
  assert.equal(incoming.destroyed, true)
})

test('media fetch follows a redirect between approved provider hosts', async () => {
  let redirectCancelled = false
  const urls = []
  const transport = async (url) => {
    urls.push(String(url))
    if (urls.length === 1) {
      return new Response(new ReadableStream({
        cancel() { redirectCancelled = true },
      }), { status: 302, headers: { location: 'https://cdn.sndcdn.com/next' } })
    }
    return new Response('fixture audio')
  }

  const response = await fetchProviderMedia('https://media.sndcdn.com/track', 'soundcloud', { transport })
  assert.equal(await response.text(), 'fixture audio')
  assert.deepEqual(urls, ['https://media.sndcdn.com/track', 'https://cdn.sndcdn.com/next'])
  assert.equal(redirectCancelled, true)
})

test('media fetch does not forward a request to an unapproved redirect origin', async () => {
  let requests = 0
  const transport = async () => {
    requests += 1
    return new Response(null, { status: 302, headers: { location: 'https://unapproved.example/track' } })
  }

  await assert.rejects(
    fetchProviderMedia('https://media.dzcdn.net/track', 'deezer', { transport }),
    /medya adresine izin verilmiyor/u,
  )
  assert.equal(requests, 1)
})

test('an extra configured media origin is matched exactly', async (t) => {
  const previous = process.env.MEDIA_TRUSTED_ORIGINS
  process.env.MEDIA_TRUSTED_ORIGINS = 'https://media.fixture.example'
  const transport = t.mock.fn(async () => new Response(null, { status: 204 }))

  try {
    assert.equal((await fetchProviderMedia('https://media.fixture.example/track', 'piped', { transport })).status, 204)
    await assert.rejects(fetchProviderMedia('https://other.fixture.example/track', 'piped', { transport }), /medya adresine izin verilmiyor/u)
    await assert.rejects(fetchProviderMedia('http://media.fixture.example/track', 'piped', { transport }), /medya adresine izin verilmiyor/u)
    assert.equal(transport.mock.callCount(), 1)
  } finally {
    if (previous === undefined) delete process.env.MEDIA_TRUSTED_ORIGINS
    else process.env.MEDIA_TRUSTED_ORIGINS = previous
  }
})
