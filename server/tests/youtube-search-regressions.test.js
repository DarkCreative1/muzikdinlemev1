import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLikelyMusicVideo } from '../src/searchFilters.js'
import { clearYouTubeSearchCache, getChannelVideos } from '../src/youtubeSearch.js'
import { spotifyService } from '../src/spotifyService.js'

test('music filtering recognizes Turkish marker words at Unicode word boundaries', () => {
  assert.equal(
    isLikelyMusicVideo({ title: 'Şarkı kayıtları', channel: '', duration: 120 }),
    true,
  )
})

test('music filtering excludes Turkish non-music marker words next to ASCII markers', () => {
  assert.equal(
    isLikelyMusicVideo({ title: 'Alışveriş Official', channel: '', duration: 120 }),
    false,
  )
})

test('query matching does not accept a query embedded inside an unrelated word', () => {
  assert.equal(
    isLikelyMusicVideo({ title: 'Smartphone review', channel: '', duration: 120 }, 'art'),
    false,
  )
})

test('partial and complete searches prefer the studio recording over a popular dance video', async (t) => {
  clearYouTubeSearchCache()
  t.after(clearYouTubeSearchCache)
  t.mock.method(spotifyService, '_searchSpotify', async () => [])
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input)
    if (url.hostname === 'www.youtube.com') {
      if (JSON.parse(options.body).params === 'EgIQAg%3D%3D') return Response.json({})
      return Response.json({ videoRenderer: {
        videoId: 'jVQNc2XfCPk',
        title: { simpleText: 'manifest - Snap | Official Dance Video' },
        ownerText: { simpleText: 'manifest' },
        lengthText: { simpleText: '2:40' },
        viewCountText: { simpleText: '96891290' },
        ownerBadges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_VERIFIED_ARTIST' } }],
      } })
    }
    if (url.hostname === 'music.youtube.com') {
      const browseRun = (title, type) => ({
        text: title,
        navigationEndpoint: { browseEndpoint: { browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType: type } } } },
      })
      const column = (runs) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs } } })
      return Response.json({ musicResponsiveListItemRenderer: {
        playlistItemData: { videoId: 'PauIcvh7cfY' },
        flexColumns: [
          column([{ text: 'Snap', navigationEndpoint: { watchEndpoint: { watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' } } } } }]),
          column([browseRun('manifest', 'MUSIC_PAGE_TYPE_ARTIST'), { text: ' • ' }, browseRun('manifestival', 'MUSIC_PAGE_TYPE_ALBUM'), { text: ' • ' }, { text: '2:30' }]),
        ],
      } })
    }
    return new Response(null, { status: 404 })
  })
  const preview = await spotifyService.searchPreview('manifwest', 1)
  const results = await spotifyService.search('manifwest', 1)
  for (const tracks of [preview.tracks, results]) {
    assert.deepEqual(tracks.map(({ title, source_id, album, duration }) => ({ title, source_id, album, duration })), [
      { title: 'Snap', source_id: 'PauIcvh7cfY', album: 'manifestival', duration: 150 },
    ])
  }
})

test('lockup parsing does not treat a time-like title as the video duration', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    contents: {
      richGridRenderer: {
        contents: [{
          richItemRenderer: {
            content: {
              lockupViewModel: {
                contentId: 'abc123XYZ78',
                contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                metadata: { lockupMetadataViewModel: { title: { content: '4:44' } } },
                contentImage: { thumbnails: [{ url: 'https://example.invalid/thumb.jpg' }] },
              },
            },
          },
        }],
      },
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })

  try {
    clearYouTubeSearchCache()
    const videos = await getChannelVideos('UC-lockup-title-duration-fixture', { timeoutMs: 1_000 })
    assert.deepEqual(videos, [])
  } finally {
    globalThis.fetch = originalFetch
    clearYouTubeSearchCache()
  }
})
