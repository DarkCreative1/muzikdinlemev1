import assert from 'node:assert/strict'
import { isChannelIntent, isChannelMatch, isLikelyMusicVideo, isRelevantSearchResult, rankScoredResults, scoreTrackSearch } from '../server/src/searchFilters.js'

const track = (overrides = {}) => ({
  source: 'youtube',
  is_playable: true,
  duration: 210,
  ...overrides,
})
const video = (overrides = {}) => ({
  channel: '',
  title: '',
  views: 0,
  verified: false,
  ...overrides,
})

assert.equal(isLikelyMusicVideo({ title: 'Mor ve Ötesi - Bir Derdim Var (Official Video)', channel: 'Mor ve Ötesi', duration: 240 }), true)
assert.equal(isLikelyMusicVideo({ title: 'Bir Derdim Var aile vlog', channel: 'Daily Channel', duration: 240 }), false)
assert.equal(isLikelyMusicVideo({ title: 'Bir Derdim Var - short', channel: 'Band', duration: 20 }), false)
assert.equal(isChannelMatch('sebnem ferah', { title: 'Şebnem Ferah' }), true)
assert.equal(isChannelIntent('@sebnemferah', { title: 'Şebnem Ferah', handle: '@sebnemferah' }), true)
assert.equal(isChannelIntent('mor', { title: 'Mor ve Ötesi', handle: '@morveotesi' }), false)

// Sanatçı adı sorgusunda, aynı ada sahip başka bir sanatçının şarkısı
// resmi sanatçı kaydının önüne geçmemeli.
const duman = scoreTrackSearch(
  'duman',
  track({ artist: 'Duman', title: 'Her Şeyi Yak' }),
  video({ channel: 'Duman', title: 'Duman - Her Şeyi Yak', views: 85_701_887, verified: true }),
)
const edisDuman = scoreTrackSearch(
  'duman',
  track({ artist: 'Edis', title: 'Duman' }),
  video({ channel: 'Edis', title: 'Edis - Duman', views: 1_000_000, verified: true }),
)
assert.ok(duman > edisDuman, 'Duman kendi parçasıyla Edis\'in “Duman”ından yüksek puan almalı')

// Resmi/doğrulanmış sürüm, aynı adlı cover ve fan yüklemelerinden önde olmalı.
const blindingLights = scoreTrackSearch(
  'blinding lights',
  track({ artist: 'The Weeknd', title: 'Blinding Lights' }),
  video({ channel: 'The Weeknd', title: 'The Weeknd - Blinding Lights (Official Audio)', views: 887_018_567, verified: true }),
)
const blindingLightsCover = scoreTrackSearch(
  'blinding lights',
  track({ artist: 'Jump Singers', title: 'Blinding Lights' }),
  video({ channel: 'Jump Singers', title: 'Blinding Lights', views: 5_000_000, verified: false }),
)
assert.ok(blindingLights > blindingLightsCover + 20, 'resmi kayıt cover yüklemesinden belirgin şekilde önde olmalı')

const snap = track({ artist: 'manifest', title: 'Snap', duration: 150 })
const studioSnap = scoreTrackSearch('manifest snap', snap, video({
  channel: 'manifest', title: 'Snap', views: 157_000_000, isMusicTrack: true,
}))
const musicVideoSnap = scoreTrackSearch('manifest snap', { ...snap, duration: 177 }, video({
  channel: 'manifest', title: 'manifest - Snap | Official Music Video', views: 22_000_000, verified: true,
}))
assert.ok(studioSnap > musicVideoSnap, 'sanatçı ve şarkı adı birlikte arandığında albüm kaydı üstte olmalı')

// Uzun konser/playlist videoları stüdyo kayıtlarının önüne geçmemeli.
const studio = scoreTrackSearch(
  'mor ve ötesi',
  track({ artist: 'mor ve ötesi', title: 'Bir Derdim Var' }),
  video({ channel: 'mor ve ötesi', title: 'mor ve ötesi - Bir Derdim Var', views: 50_000_000, verified: true }),
)
const concert = scoreTrackSearch(
  'mor ve ötesi',
  track({ artist: 'mor ve ötesi', title: 'Bir Derdim Var (Canlı)', duration: 5_600 }),
  video({ channel: 'mor ve ötesi', title: 'mor ve ötesi - Bir Derdim Var (Canlı)', views: 1_000_000, verified: true }),
)
assert.ok(studio > concert, 'stüdyo kaydı uzun konser kaydından yüksek puan almalı')

assert.equal(isRelevantSearchResult({ title: 'The Blinding Lights - The Refugee (Charity Single)', channel: 'The Blinding Lights' }, 'blinding lights'), false)
assert.equal(isRelevantSearchResult({ title: 'The Weeknd - Blinding Lights (Official Video)', channel: 'The Weeknd' }, 'blinding lights'), true)
assert.equal(isRelevantSearchResult({ title: 'Call Out My Name', channel: 'The Weeknd' }, 'the weeknd'), true)
assert.equal(isRelevantSearchResult({ title: 'Her Şeyi Yak', channel: 'Duman' }, 'duman'), true)
assert.equal(isRelevantSearchResult({ title: 'Aşık Olmak İçin Bir Sebep Daha | Bir Derdim Var', channel: 'Bir Derdim Var', verified: false }, 'bir derdim var'), false)
assert.equal(isRelevantSearchResult({ title: 'mor ve ötesi - Bir Derdim Var', channel: 'mor ve ötesi', verified: true }, 'bir derdim var'), true)
assert.equal(isRelevantSearchResult({ title: 'The Weeknd - Blinding Lights (Cover by Loi)', channel: 'loimusic', verified: true }, 'blinding lights'), true)
assert.equal(isRelevantSearchResult({ title: 'The Weeknd - Blinding Lights (Cover by Loi)', channel: 'loimusic', verified: true }, 'blinding lights cover'), true)
assert.equal(isRelevantSearchResult({ title: 'The Weeknd - Blinding Lights (Lyrics)', channel: '7clouds', verified: false }, 'blinding lights'), false)
assert.equal(isRelevantSearchResult({ title: 'The Weeknd - Blinding Lights (Dance Video) @ghetto.spider', channel: 'Ghetto Spider', verified: false }, 'blinding lights'), false)
assert.equal(isRelevantSearchResult({ title: 'The Weeknd, blinding lights. US NAVY', channel: 'Raniery Dias', verified: false }, 'blinding lights'), false)
assert.equal(isRelevantSearchResult({ title: 'Blinding Lights by The Weeknd', channel: 'ButenkoDV', verified: false }, 'blinding lights'), true)

// Doğrulanmış ve çok daha popüler resmi kayıt varken düşük görüntülenmeli
// farklı sanatçı sürümleri üst sıralarda kalmamalı.
const official = { artist: 'The Weeknd', title: 'Blinding Lights' }
const cover = { artist: 'Jump Singers', title: 'Blinding Lights' }
const live = { artist: 'The Weeknd', title: 'Blinding Lights (Live)' }
const metadata = new Map([
  [official, { views: 887_000_000, verified: true }],
  [cover, { views: 2_500_000, verified: true }],
  [live, { views: 5_000_000, verified: true }],
])
const rankedFixture = rankScoredResults('blinding lights', [
  { track: official, score: 125 },
  { track: cover, score: 110 },
  { track: live, score: 95 },
], (track) => metadata.get(track))
assert.equal(rankedFixture[0].track.artist, 'The Weeknd')
assert.equal(rankedFixture.find((entry) => entry.track === cover).suppressed, true, 'aynı adlı düşük popülerlikli cover gizlenmeli')

assert.equal(isLikelyMusicVideo({ title: 'Bir Derdim Var 1. Bölüm', channel: 'Bir Derdim Var', duration: 2_700 }, 'bir derdim var'), false)
assert.equal(isLikelyMusicVideo({ title: 'THE WEEKND PLAYLIST | Blinding Lights, Starboy', channel: 'chill tide music', duration: 3_710 }, 'blinding lights'), false)
assert.equal(isLikelyMusicVideo({ title: 'The Weeknd - Blinding Lights (Official Video)', channel: 'The Weeknd', duration: 263 }, 'blinding lights'), true)

console.log('search-quality: ranking, music-vs-vlog, and Turkish channel matching cases passed')
