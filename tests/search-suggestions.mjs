import assert from 'node:assert/strict'
import { buildSuggestionGroups, uniqueSuggestions, variantLabel } from '../src/lib/searchSuggestions.js'

const rows = [
  { id: '1', title: 'Blinding Lights', artist: 'The Weeknd', album: 'After Hours', source: 'spotify' },
  { id: '2', title: 'Save Your Tears', artist: 'The Weeknd', album: 'After Hours', source: 'spotify' },
  { id: '3', title: 'Blinding Lights (Live)', artist: 'The Weeknd', album: 'After Hours', source: 'youtube' },
  { id: '4', title: 'Stay', artist: 'The Kid LAROI', album: 'F*CK LOVE', source: 'spotify' },
  { id: '5', title: 'After Hours', artist: 'The Weeknd', album: 'After Hours', source: 'spotify' },
]

const artistQuery = buildSuggestionGroups(rows, 'the weeknd')
assert.equal(artistQuery.artists.length, 1, 'only matching artists belong in the artist group')
assert.equal(artistQuery.artists[0].name, 'The Weeknd')
assert.equal(artistQuery.albums.length, 0, 'albums unrelated to the typed query must not be suggested')
assert.ok(artistQuery.tracks.length >= 2)
assert.equal(artistQuery.tracks[0].artist, 'The Weeknd')

const albumQuery = buildSuggestionGroups(rows, 'after hours')
assert.equal(albumQuery.albums.length, 1)
assert.equal(albumQuery.albums[0].title, 'After Hours')
assert.equal(albumQuery.albums[0].artist, 'The Weeknd')
assert.equal(albumQuery.artists.length, 0)

const oneOffAlbum = buildSuggestionGroups([
  ...rows,
  { id: 'cover', title: 'After Hours', artist: 'Cover Band', album: 'After Hours', source: 'youtube' },
], 'after hours')
assert.equal(oneOffAlbum.albums.length, 1, 'single-track cover albums must not masquerade as albums')

const combinedQuery = buildSuggestionGroups(rows, 'the weeknd after hours')
assert.equal(combinedQuery.artists[0]?.name, 'The Weeknd')
assert.equal(combinedQuery.albums[0]?.title, 'After Hours')
assert.ok(combinedQuery.tracks.length >= 2, 'entity groups must not crowd out every playable track')

const variantRows = [
  { id: 'a', title: 'Senden Daha Güzel', artist: 'Duman' },
  { id: 'b', title: 'Senden Daha Güzel (Live)', artist: 'Duman' },
]
assert.equal(uniqueSuggestions(variantRows, 'duman').length, 1, 'plain queries collapse duplicate versions')
assert.equal(uniqueSuggestions(variantRows, 'duman canlı').length, 2, 'explicit variant queries keep both versions')
assert.equal(variantLabel('Senden Daha Güzel (Live)'), 'Canlı')
assert.equal(variantLabel('Senden Daha Güzel (Canlı)'), 'Canlı')

const crowded = buildSuggestionGroups([
  ...rows,
  { id: '6', title: 'After Hours (Remix)', artist: 'The Weeknd', album: 'After Hours', source: 'youtube' },
  { id: '7', title: 'After Hours', artist: 'The Weeknd', album: 'After Hours (Deluxe)', source: 'spotify' },
], 'the weeknd after hours')
assert.ok(crowded.artists.length <= 2)
assert.ok(crowded.albums.length <= 2)
assert.ok(crowded.tracks.length >= 2, 'track suggestions keep a usable minimum')
console.log('search-suggestions: grouping, relevance, variant handling, and limits passed')