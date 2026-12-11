import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spotifyService } from '../src/spotifyService.js'

const spotifyId = '0123456789012345678901'

function embedPage(entity) {
  return `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
    props: { pageProps: { state: { data: { entity } } } },
  })}</script>`
}

test('Spotify embed track metadata converts short millisecond durations to seconds', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(embedPage({
    name: 'Short Track',
    artists: [{ name: 'Fixture Artist' }],
    duration: 9_500,
  })))

  const result = await spotifyService._getSpotifyEmbedTrackInfo(spotifyId)

  assert.equal(result.duration, 9)
})

test('Spotify embed playlist metadata converts short duration_ms values to seconds', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(embedPage({
    name: 'Fixture Playlist',
    trackList: [{
      name: 'Short Track',
      artists: [{ name: 'Fixture Artist' }],
      duration_ms: 9_500,
    }],
  })))

  const result = await spotifyService._getSpotifyEmbedFallback('playlist', spotifyId)

  assert.equal(result.tracks[0].duration, 9)
})

test('Türkiye trends keep official chart order and use artwork and credits from matching tracks', async (t) => {
  const chartId = '37i9dQZEVXbIVYVBNw9D5K'
  const playlistUri = `spotify:playlist:${chartId}`
  const secondId = 'ABCDEFGHIJKabcdefghijk'
  const trackUri = `spotify:track:${spotifyId}`
  const cover = 'https://i.scdn.co/image/track-cover'
  const portrait = 'https://i.scdn.co/image/artist-portrait'
  const rockPlaylistId = '37i9dQZF1DX3RfxtU3KC3j'
  const initialState = { entities: { items: { [playlistUri]: { content: { items: [
    { itemV3: { data: {
      uri: trackUri,
      identityTrait: {
        name: 'Chart Song',
        contributors: { items: [{ name: 'First Artist', uri: `spotify:artist:${spotifyId}` }, { name: 'Guest Artist' }] },
        contentHierarchyParent: { identityTrait: { name: 'Real Album' } },
      },
      visualIdentityTrait: { squareCoverImage: { image: { data: { sources: [{ url: cover }] } } } },
      consumptionExperienceTrait: { duration: { seconds: 187 } },
    } } },
  ] } } } } }
  const playlistPage = `<script id="initialState">${Buffer.from(JSON.stringify(initialState)).toString('base64')}</script>`
  const embed = embedPage({
    name: 'Top 50 - Turkey',
    coverArt: { sources: [{ url: 'https://i.scdn.co/image/playlist-cover' }] },
    trackList: [
      { uri: `spotify:track:${secondId}`, title: 'Second Track', subtitle: 'Other Artist', duration: 191_000 },
      { uri: trackUri, title: 'Chart Song', subtitle: 'First Artist, Guest Artist', duration: 187_000 },
      { uri: trackUri, title: 'Chart Song', subtitle: 'First Artist, Guest Artist', duration: 187_000 },
      { uri: `spotify:episode:${secondId}`, title: 'Not a song', subtitle: 'Host', duration: 187_000 },
    ],
  })
  const search = t.mock.method(spotifyService, 'search', async () => [{ id: 'unrelated-upload', source: 'soundcloud' }])
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url === `https://open.spotify.com/embed/playlist/${chartId}`) return new Response(embed)
    if (url === `https://open.spotify.com/playlist/${chartId}`) return new Response(playlistPage)
    if (url === `https://open.spotify.com/artist/${spotifyId}`) {
      return new Response(`<meta property="og:image" content="${portrait}"/>`)
    }
    if (url === `https://open.spotify.com/embed/playlist/${rockPlaylistId}`) {
      return new Response(embedPage({ name: 'Türkçe Rock', coverArt: { sources: [{ url: cover }] }, trackList: [{
        uri: trackUri, title: 'Chart Song', subtitle: 'First Artist',
      }] }))
    }
    return new Response(null, { status: 503 })
  })

  try {
    const result = await spotifyService.getTrending()
    assert.equal(search.mock.callCount(), 0)
    assert.deepEqual(result.trending_tracks.map((track) => track.spotify_id), [secondId, spotifyId])
    assert.equal(result.trending_tracks[0].album, '')
    assert.equal(result.trending_tracks[0].cover_url, '')
    assert.equal(result.trending_tracks[1].album, 'Real Album')
    assert.equal(result.trending_tracks[1].cover_url, cover)
    assert.deepEqual(result.trending_tracks[1].artist_names, ['First Artist', 'Guest Artist'])
    assert.deepEqual(result.artist_portraits, { 'First Artist': portrait })
    assert.deepEqual(result.featured_playlists.map(({ title, cover_url, spotify_url }) => ({ title, cover_url, spotify_url })), [{
      title: 'Türkçe Rock', cover_url: cover, spotify_url: `https://open.spotify.com/playlist/${rockPlaylistId}`,
    }])
  } finally {
    spotifyService.clearTrendingCache()
  }
})

test('a cold Türkiye chart outage surfaces a retryable error', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }))
  t.mock.method(spotifyService, 'search', async () => [])

  try {
    await assert.rejects(spotifyService.getTrending(), { code: 'TURKEY_CHART_UNAVAILABLE', statusCode: 502 })
  } finally {
    spotifyService.clearTrendingCache()
  }
})

test('concurrent first trending requests share one refresh', async () => {
  const previous = {
    cache: spotifyService._trendingCache,
    cacheTime: spotifyService._trendingCacheTime,
    promise: spotifyService._trendingPromise,
    refresh: spotifyService._refreshTrending,
  }
  let calls = 0
  let finishRefresh
  const refreshResult = new Promise((resolve) => { finishRefresh = resolve })
  spotifyService._trendingCache = null
  spotifyService._trendingCacheTime = 0
  spotifyService._trendingPromise = null
  spotifyService._refreshTrending = () => { calls += 1; return refreshResult }

  try {
    const first = spotifyService.getTrending()
    const second = spotifyService.getTrending()
    finishRefresh({ trending_tracks: [], featured_playlists: [] })
    await Promise.all([first, second])
    assert.equal(calls, 1, 'parallel cache misses should not duplicate upstream trending searches')
  } finally {
    spotifyService._trendingCache = previous.cache
    spotifyService._trendingCacheTime = previous.cacheTime
    spotifyService._trendingPromise = previous.promise
    spotifyService._refreshTrending = previous.refresh
  }
})

test('Spotify pagination stops when a provider repeats an empty page URL', async (t) => {
  const repeatedUrl = 'https://api.spotify.com/v1/albums/fixture/tracks?offset=0'
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    if (requests > 2) return new Response('{}', { status: 503 })
    return new Response(JSON.stringify({ items: [], next: repeatedUrl }), { headers: { 'content-type': 'application/json' } })
  })

  const result = await spotifyService._getAllSpotifyPages(repeatedUrl, 'fixture-token', 10)
  assert.deepEqual(result, [])
  assert.equal(requests, 1, 'a repeated continuation URL must not trigger duplicate page fetches')
})

test('failed search refresh keeps a stale result for concurrent callers', async (t) => {
  const query = 'stale-search-fixture'
  const cacheKey = `${query}|5`
  const value = [{ id: 'stale-track' }]
  spotifyService._searchCache.set(cacheKey, { value, expiresAt: 0 })
  t.mock.method(spotifyService, '_searchUncached', async () => {
    throw new Error('fixture provider outage')
  })

  try {
    const stale = spotifyService.search(query, 5)
    const concurrent = spotifyService.search(query, 5)
    assert.equal(await stale, value)
    assert.equal(await concurrent, value)
    assert.equal(spotifyService._searchInflight.has(cacheKey), false)
  } finally {
    spotifyService._searchCache.delete(cacheKey)
  }
})

test('a cold search returns ranked results before a slower lower-ranked source', async (t) => {
  const lowerRanked = Promise.withResolvers()
  const track = { id: 'ranked-spotify-result', source: 'spotify', source_id: 'spotify-id', title: 'Track', artist: 'Artist' }
  const query = 'cold-ranked-results-fixture'
  t.mock.method(spotifyService, '_searchSpotify', async () => [track])
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (new URL(input).hostname !== 'www.youtube.com') return new Response('{}')
    if (JSON.parse(options.body).params === 'EgIQAg%3D%3D') return new Response('{}')
    return lowerRanked.promise
  })

  const search = spotifyService.search(query, 1)
  const deadline = Promise.withResolvers()
  const timer = setTimeout(() => deadline.resolve(null), 500)
  try {
    assert.deepEqual(await Promise.race([search, deadline.promise]), [track])
    assert.deepEqual(await spotifyService.search(query, 1), [track])
  } finally {
    clearTimeout(timer)
    lowerRanked.resolve(new Response('{}'))
    await search
    spotifyService._searchCache.delete(`${query}|1`)
  }
})

test('an opt-in search preview shares the canonical search and leaves its cache untouched', async (t) => {
  const query = 'progressive-cold-fixture'
  const cacheKey = `${query}|5`
  const spotify = Promise.withResolvers()
  const spotifyTrack = { id: 'canonical-spotify-track', source: 'spotify', source_id: 'spotify-id', title: 'Track', artist: 'Artist' }
  let spotifyCalls = 0
  let youtubeCalls = 0
  t.mock.method(spotifyService, '_searchSpotify', () => {
    spotifyCalls += 1
    return spotify.promise
  })
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    if (new URL(input).hostname !== 'www.youtube.com') return new Response('{}')
    if (JSON.parse(options.body).params === 'EgIQAg%3D%3D') return new Response('{}')
    youtubeCalls += 1
    const items = [
      ['media000001', 'First', '3:00'],
      ['media000002', 'First', '3:00'],
      ['media000003', 'Second', '4:00'],
      ['media000004', 'Third', '5:00'],
      ['media000005', 'Short', '0:15'],
    ]
    return Response.json(items.map(([videoId, title, length]) => ({
      videoRenderer: { videoId, title: { simpleText: `Fixture Artist - ${title}` }, lengthText: { simpleText: length } },
    })))
  })

  const preview = spotifyService.searchPreview(query, 5)
  const full = spotifyService.search(query, 5)
  const deadline = Promise.withResolvers()
  const timer = setTimeout(() => deadline.resolve(null), 500)
  try {
    const early = await Promise.race([preview, deadline.promise])
    assert.equal(early?.partial, true)
    assert.deepEqual(early.tracks.map((track) => track.source_id), ['media000001', 'media000003', 'media000004'])
    assert.equal(spotifyService._searchCache.has(cacheKey), false)

    spotify.resolve([spotifyTrack])
    const canonical = await full
    assert.deepEqual(canonical, [spotifyTrack, ...early.tracks])
    assert.deepEqual(await spotifyService.searchPreview(query, 5), { tracks: canonical, partial: false })
    assert.equal(spotifyCalls, 1)
    assert.equal(youtubeCalls, 1)
  } finally {
    clearTimeout(timer)
    spotify.resolve([spotifyTrack])
    await full
    spotifyService._searchCache.delete(cacheKey)
  }
})

test('matched channel uploads start before other providers finish', async (t) => {
  const spotify = Promise.withResolvers()
  const browseStarted = Promise.withResolvers()
  t.mock.method(spotifyService, '_searchSpotify', () => spotify.promise)
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input)
    if (url.pathname.endsWith('/browse')) {
      browseStarted.resolve(true)
      return Response.json({ videoRenderer: { videoId: 'abcdefghijk', title: { simpleText: 'Artist - Official Audio' }, lengthText: { simpleText: '3:05' } } })
    }
    if (url.hostname === 'www.youtube.com' && JSON.parse(options.body).params === 'EgIQAg%3D%3D') {
      return Response.json({ channelRenderer: { channelId: 'UC-fixture-channel', title: { simpleText: 'Fixture Channel' }, navigationEndpoint: { browseEndpoint: { canonicalBaseUrl: '/@fixture-channel' } } } })
    }
    return new Response('{}')
  })

  const search = spotifyService._searchUncached('@fixture-channel', 5)
  const timer = setTimeout(() => browseStarted.resolve(false), 500)
  try {
    assert.equal(await browseStarted.promise, true)
  } finally {
    clearTimeout(timer)
    spotify.resolve([])
  }
  assert.equal((await search)[0]?.source_id, 'abcdefghijk')
})

test('Spotify link searches stop at the search limit and omit unavailable tracks', async (t) => {
  const track = (name) => ({ name, type: 'track', artists: [{ name: 'Fixture Artist' }] })
  let calls = 0
  t.mock.method(spotifyService, '_getSpotifyToken', async () => 'fixture-token')
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    return new Response(JSON.stringify({
      name: 'Fixture Playlist',
      tracks: {
        items: [{ track: null }, { track: track('First') }, { track: track('Second') }, { track: track('Third') }],
        next: `https://api.spotify.com/v1/playlists/${spotifyId}/tracks?offset=4`,
      },
    }))
  })

  const url = `https://open.spotify.com/playlist/${spotifyId}`
  const results = await spotifyService._searchUncached(url, 2)
  assert.deepEqual(results.map((track) => track?.title), ['First', 'Second'])
  assert.equal(calls, 1)
})

test('Spotify search reports a provider outage after token refresh also fails', async (t) => {
  const originalTokenGetter = spotifyService._getSpotifyToken
  spotifyService._getSpotifyToken = async () => 'fixture-token'
  t.mock.method(globalThis, 'fetch', async () => new Response('{}', { status: 503 }))

  try {
    await assert.rejects(
      spotifyService._searchSpotify('provider-outage-fixture', 5),
      (error) => error.code === 'SPOTIFY_UNAVAILABLE' && error.statusCode === 502,
    )
  } finally {
    spotifyService._getSpotifyToken = originalTokenGetter
    spotifyService._token = null
    spotifyService._tokenExpiresAt = 0
  }
})

test('Spotify rate limits defer searches without discarding the access token', async (t) => {
  const previousRetryAt = spotifyService._searchRetryAt
  spotifyService._searchRetryAt = 0
  let tokenLookups = 0
  let upstreamCalls = 0
  t.mock.method(spotifyService, '_getSpotifyToken', async () => {
    tokenLookups += 1
    return 'fixture-token'
  })
  t.mock.method(globalThis, 'fetch', async () => {
    upstreamCalls += 1
    return new Response('{}', { status: 429, headers: { 'Retry-After': '8' } })
  })

  try {
    const since = Date.now()
    const expected = { code: 'SPOTIFY_UNAVAILABLE', statusCode: 502 }
    await assert.rejects(spotifyService._searchSpotify('throttled-query-one', 5), expected)
    await assert.rejects(spotifyService._searchSpotify('throttled-query-two', 5), expected)
    assert.equal(tokenLookups, 1)
    assert.equal(upstreamCalls, 1)
    assert.ok(spotifyService._searchRetryAt >= since + 8_000)
  } finally {
    spotifyService._searchRetryAt = previousRetryAt
  }
})

test('Spotify token warmup starts only for configured credentials and can stop', (t) => {
  const previousClientId = process.env.SPOTIFY_CLIENT_ID
  const previousSecret = process.env.SPOTIFY_CLIENT_SECRET
  const minimumLifetimes = []
  t.mock.method(spotifyService, '_getSpotifyToken', async (minimumLifetime) => { minimumLifetimes.push(minimumLifetime) })
  t.mock.timers.enable({ apis: ['setInterval'] })

  try {
    delete process.env.SPOTIFY_CLIENT_ID
    spotifyService.startSearchWarmup()()
    assert.deepEqual(minimumLifetimes, [])

    process.env.SPOTIFY_CLIENT_ID = 'fixture-client-id'
    process.env.SPOTIFY_CLIENT_SECRET = 'fixture-client-secret'
    const stop = spotifyService.startSearchWarmup()
    assert.deepEqual(minimumLifetimes, [300])
    t.mock.timers.tick(120_000)
    assert.deepEqual(minimumLifetimes, [300, 300])
    stop()
    t.mock.timers.tick(120_000)
    assert.deepEqual(minimumLifetimes, [300, 300])
  } finally {
    if (previousClientId === undefined) delete process.env.SPOTIFY_CLIENT_ID
    else process.env.SPOTIFY_CLIENT_ID = previousClientId
    if (previousSecret === undefined) delete process.env.SPOTIFY_CLIENT_SECRET
    else process.env.SPOTIFY_CLIENT_SECRET = previousSecret
  }
})

test('Spotify outage on a normalized retry is not reported as an empty result', async (t) => {
  const originalTokenGetter = spotifyService._getSpotifyToken
  spotifyService._getSpotifyToken = async () => 'fixture-token'
  let spotifySearchCalls = 0
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = String(input)
    if (url.startsWith('https://api.spotify.com/v1/search?')) {
      spotifySearchCalls += 1
      if (spotifySearchCalls === 1) return new Response(JSON.stringify({ tracks: { items: [] } }), { headers: { 'content-type': 'application/json' } })
    }
    return new Response('{}', { status: 503 })
  })

  try {
    await assert.rejects(
      spotifyService.search('normalized-retry-fixture (remix)', 5),
      (error) => error.code === 'SPOTIFY_UNAVAILABLE' && error.statusCode === 502,
    )
    assert.equal(spotifySearchCalls, 3, 'the normalized query retries once after its token refresh')
  } finally {
    spotifyService._getSpotifyToken = originalTokenGetter
    spotifyService._token = null
    spotifyService._tokenExpiresAt = 0
  }
})
