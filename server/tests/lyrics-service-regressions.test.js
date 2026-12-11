import assert from 'node:assert/strict'
import test from 'node:test'

test('an earlier plain response cannot win over synchronized lyrics', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    if (new URL(input).hostname === 'api.lyrics.ovh') return Response.json({ lyrics: 'Plain line' })
    await new Promise((resolve) => setImmediate(resolve))
    return Response.json({ duration: 120, syncedLyrics: '[00:03.00]Timed line' })
  })
  const { lyricsService } = await import('../src/lyricsService.js')
  const result = await lyricsService.getLyrics('Slower Timed Song', 'Fixture Artist', 120)
  assert.equal(result.synced, true)
  assert.equal(result.lyrics, '[00:03.00]Timed line')
})

test('the search fallback picks timed lyrics for the recording being played', async (t) => {
  const makeRecord = (trackName, artistName, duration, syncedLyrics) => ({ trackName, artistName, duration, syncedLyrics })
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.hostname === 'api.lyrics.ovh') return Response.json({ lyrics: 'Plain line' })
    if (url.pathname === '/api/get') return Response.json({ duration: 148, syncedLyrics: '[00:15.00]Wrong cut' })
    assert.equal(url.pathname, '/api/search')
    assert.equal(url.searchParams.get('track_name'), 'SEBEBİ YAR')
    return Response.json([
      makeRecord('Sebebi Yar [Live]', 'BLOK3', 186, '[00:10.00]Concert cut'),
      makeRecord('Sebebi Yar', 'Other Artist', 186, '[00:10.00]Cover'),
      makeRecord('Sebebi Yar', 'BLOK3', 186, '[00:05.00]Studio cut'),
    ])
  })
  const { lyricsService } = await import('../src/lyricsService.js')
  const result = await lyricsService.getLyrics('SEBEBİ YAR [Official Music Video]', 'BLOK3', 186)
  assert.equal(result.synced, true)
  assert.equal(result.lyrics, '[00:05.00]Studio cut')
})

test('a complete recording match replaces an exact lookup with an incomplete cut', async (t) => {
  const exactLyrics = [
    '[00:27.39]Wrong opening',
    ...Array.from({ length: 36 }, (_, index) => `[${String(Math.floor((32 + index * 4) / 60)).padStart(2, '0')}:${String((32 + index * 4) % 60).padStart(2, '0')}.00]Line ${index + 1}`),
  ].join('\n')
  const completeLyrics = Array.from({ length: 35 }, (_, index) => {
    const seconds = 14 + index * 5
    const stamp = `[${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.69]`
    const extraStamp = index < 5 ? `[${String(Math.floor((seconds + 1) / 60)).padStart(2, '0')}:${String((seconds + 1) % 60).padStart(2, '0')}.69]` : ''
    return `${stamp}${extraStamp}Correct complete lyric segment ${index + 1} with its full words`
  }).join('\n')
  let searched = false
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.hostname === 'api.lyrics.ovh') return Response.json({ lyrics: 'Plain line' })
    if (url.pathname === '/api/get') {
      return Response.json({
        trackName: 'Blinding Lights', artistName: 'The Weeknd', albumName: 'After Hours',
        duration: 200, syncedLyrics: exactLyrics,
      })
    }
    searched = true
    return Response.json([
      { trackName: 'Blinding Lights', artistName: 'The Weeknd', albumName: 'After Hours', duration: 200, syncedLyrics: exactLyrics },
      { trackName: 'Blinding Lights', artistName: 'The Weeknd', albumName: 'After Hours', duration: 203, syncedLyrics: completeLyrics },
    ])
  })
  const { lyricsService } = await import(`../src/lyricsService.js?recording-cut-${Date.now()}`)
  const result = await lyricsService.getLyrics('Blinding Lights', 'The Weeknd', 202, 'After Hours')
  assert.equal(searched, true, 'a valid exact endpoint response must still be checked against same-recording candidates')
  assert.equal(result.synced, true)
  assert.equal(result.lyrics, completeLyrics)
})

test('a YouTube music video lead-in is compensated from its matching audio track duration', async (t) => {
  const audioVideoId = 'hEriQaw20H4'
  const artistRun = { text: 'Poizi', navigationEndpoint: { browseEndpoint: { browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ARTIST' } } } } }
  const albumRun = { text: 'BARIŞ', navigationEndpoint: { browseEndpoint: { browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: 'MUSIC_PAGE_TYPE_ALBUM' } } } } }
  const musicItem = { musicResponsiveListItemRenderer: {
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{
        text: 'KİMSELER DUYMASIN',
        navigationEndpoint: { watchEndpoint: { videoId: audioVideoId, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' } } } },
      }] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [artistRun, { text: ' • ' }, albumRun, { text: ' • ' }, { text: '2:48' }] } } },
    ],
    playlistItemData: { videoId: audioVideoId },
  } }
  const musicSearchResponse = {
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [{
          tabRenderer: {
            content: {
              sectionListRenderer: { contents: [{ musicShelfRenderer: { contents: [musicItem] } }] },
            },
          },
        }],
      },
    },
  }
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.hostname === 'music.youtube.com') return Response.json(musicSearchResponse)
    if (url.hostname === 'api.lyrics.ovh') return Response.json({ lyrics: 'Plain line' })
    if (url.pathname === '/api/get') return Response.json({
      trackName: 'KİMSELER DUYMASIN', artistName: 'Poizi', albumName: 'BARIŞ', duration: 171,
      syncedLyrics: '[00:17.37]Opening line',
    })
    return Response.json([{ trackName: 'KİMSELER DUYMASIN', artistName: 'Poizi', albumName: 'BARIŞ', duration: 171, syncedLyrics: '[00:17.37]Opening line' }])
  })

  const { lyricsService } = await import(`../src/lyricsService.js?youtube-video-lead-in-${Date.now()}`)
  const videoResult = await lyricsService.getLyrics('KİMSELER DUYMASIN', 'Poizi', 171, '', 'youtube', 'ZK24xYT9Jvo')
  const audioResult = await lyricsService.getLyrics('KİMSELER DUYMASIN', 'Poizi', 168, 'BARIŞ', 'youtube', audioVideoId)
  const catalogResult = await lyricsService.getLyrics('KİMSELER DUYMASIN', 'Poizi', 171, 'BARIŞ', 'spotify', 'spotify-track-id', 168)

  assert.equal(videoResult.syncOffsetSeconds, 3)
  assert.equal(audioResult.syncOffsetSeconds, 0)
  assert.equal(catalogResult.syncOffsetSeconds, 3, 'a catalog track whose resolved video has a 3-second lead-in should also be corrected')
})

test('lyrics stay plain when the only timed result is for a different cut', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.hostname === 'api.lyrics.ovh') return Response.json({ lyrics: 'Plain line' })
    if (url.pathname === '/api/get') {
      assert.equal(url.searchParams.get('album_name'), 'Fixture Album')
      return new Response(null, { status: 404 })
    }
    return Response.json([{ trackName: 'Different Cut', artistName: 'Fixture Artist', duration: 135, syncedLyrics: '[00:04.00]Studio line' }])
  })
  const { lyricsService } = await import('../src/lyricsService.js')
  const result = await lyricsService.getLyrics('Different Cut', 'Fixture Artist', 147, 'Fixture Album')
  assert.equal(result.synced, false)
  assert.equal(result.lyrics, 'Plain line')
})

test('lyrics recover timings when artist credit and title punctuation differ', async (t) => {
  t.mock.method(globalThis, 'fetch', async (input) => {
    const url = new URL(input)
    if (url.hostname === 'api.lyrics.ovh') return Response.json({ lyrics: 'Plain line' })
    if (url.pathname === '/api/get') return new Response(null, { status: 404 })
    return Response.json([
      { trackName: 'Gözlerin (Live)', artistName: 'Fixture Artist', duration: 150, syncedLyrics: '[00:08.00]Live' },
      { trackName: 'Gözlerin', artistName: 'Fixture Artist', duration: 149.7, syncedLyrics: '[00:03.00]Studio' },
    ])
  })
  const { lyricsService } = await import('../src/lyricsService.js')
  const result = await lyricsService.getLyrics('Gözlerin! - feat. Guest', 'Fixture Artist', 150)
  assert.equal(result.synced, true)
  assert.equal(result.lyrics, '[00:03.00]Studio')
})

test('a temporary lyrics provider outage does not cache a false not-found result', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    if (calls <= 2) return new Response('{}', { status: 503 })
    return new Response(JSON.stringify({ syncedLyrics: '[00:01.00]Recovered line', plainLyrics: 'Recovered line' }), {
      headers: { 'content-type': 'application/json' },
    })
  })

  const { lyricsService } = await import(`../src/lyricsService.js?outage-${Date.now()}`)
  const first = await lyricsService.getLyrics('Fixture Song', 'Fixture Artist', 120)
  const second = await lyricsService.getLyrics('Fixture Song', 'Fixture Artist', 120)

  assert.equal(first.found, false)
  assert.equal(second.found, true, 'recovery after provider outage should retry instead of returning a cached miss')
  assert.equal(second.lyrics, '[00:01.00]Recovered line')
  assert.equal(calls, 6, 'all lyric providers should be retried after an outage')
})

test('concurrent lyric lookups for one track share provider requests', async (t) => {
  let calls = 0
  let releaseProviders
  const providersStarted = new Promise((resolve) => { releaseProviders = resolve })
  t.mock.method(globalThis, 'fetch', async () => {
    calls += 1
    if (calls === 2) releaseProviders()
    await providersStarted
    return new Response(JSON.stringify({ syncedLyrics: '[00:01.00]Shared line', plainLyrics: 'Shared line' }), {
      headers: { 'content-type': 'application/json' },
    })
  })

  const { lyricsService } = await import(`../src/lyricsService.js?single-flight-${Date.now()}`)
  const first = lyricsService.getLyrics('Concurrent Song', 'Fixture Artist', 121)
  const second = lyricsService.getLyrics('Concurrent Song', 'Fixture Artist', 121)
  const [a, b] = await Promise.all([first, second])

  assert.equal(a.lyrics, '[00:01.00]Shared line')
  assert.equal(b.lyrics, '[00:01.00]Shared line')
  assert.equal(calls, 3, 'exact, search, and plain lyric requests should be shared for a cache key')
})

test('lyrics cache keeps title and artist fields separate', async (t) => {
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (input) => {
    if (new URL(input).pathname === '/api/search') return Response.json([])
    calls += 1
    return new Response(JSON.stringify({ plainLyrics: 'fixture ' + calls }))
  })
  const { lyricsService } = await import('../src/lyricsService.js?structured-cache-key')
  const first = await lyricsService.getLyrics('Single', 'Artist | Band', 120)
  const second = await lyricsService.getLyrics('Band | Single', 'Artist', 120)
  assert.notEqual(first.plain, second.plain)
  assert.equal(calls, 4)
})
