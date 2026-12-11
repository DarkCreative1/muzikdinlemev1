import assert from 'node:assert/strict'
import { dedupeTracks, groupSearchResults } from '../src/lib/catalogSelectors.js'

const rows = [
  { id: 'a', artist: 'Mor ve Ötesi', album: 'Dünya Yalan Söylüyor', title: 'Bir Derdim Var', source: 'spotify', cover_url: '/cover.jpg' },
  { id: 'a', artist: 'Mor ve Ötesi', album: 'Duplicate', title: 'Duplicate' },
  { id: 'b', artist: 'Mor ve Ötesi', album: 'YouTube', title: 'Other song', source: 'youtube' },
  { id: 'c', artist: 'unknown', album: 'SoundCloud', title: 'Independent track', source: 'soundcloud' },
  { title: 'Missing ID', artist: 'No ID', album: 'Ignored' },
]
assert.deepEqual(dedupeTracks(rows).map((row) => row.id), ['a', 'b', 'c'])
const grouped = groupSearchResults(rows)
assert.deepEqual(grouped.tracks.map((row) => row.id), ['a', 'b', 'c'])
assert.equal(grouped.artists.length, 1)
assert.equal(grouped.artists[0].tracks.length, 2)
assert.equal(grouped.albums.length, 1)
assert.equal(grouped.albums[0].title, 'Dünya Yalan Söylüyor')
console.log('catalog-selectors: stable de-duplication and source-label filtering passed')
