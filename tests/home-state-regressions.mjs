import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { transform } from 'esbuild'
import { groupSearchResults } from '../src/lib/catalogSelectors.js'

const source = fs.readFileSync(new URL('../src/pages/HomePage.jsx', import.meta.url), 'utf8')
  .replace(/^import .+\r?\n/gmu, '')
  .replace('export default function HomePage()', 'function HomePage()')
const { code } = await transform(source, {
  loader: 'jsx',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
})

function deferred() {
  let reject
  const promise = new Promise((_resolve, rejectPromise) => { reject = rejectPromise })
  return { promise, reject }
}

const findNode = (node, predicate) => {
  if (Array.isArray(node)) {
    for (const child of node) {
      const match = findNode(child, predicate)
      if (match) return match
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  return findNode(node.children, predicate)
}

function createHarness({ api, history }) {
  const states = []
  const effects = []
  let hookIndex = 0
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
  }
  const useState = (initial) => {
    const index = hookIndex++
    if (!(index in states)) states[index] = initial
    return [states[index], (next) => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
  }
  const useEffect = (effect, dependencies) => {
    const index = hookIndex++
    const previous = effects[index]
    if (previous && dependencies.every((value, position) => Object.is(value, previous.dependencies[position]))) return
    previous?.cleanup?.()
    effects[index] = { dependencies, cleanup: effect() || null }
  }
  const HomePage = new Function(
    'React', 'useEffect', 'useState', 'Link', 'api', 'dedupeTracks', 'groupSearchResults', 'useLibrary', 'useAuth', 'usePlayer',
    'MediaShelf', 'ResumeListening', 'TrackOptions', 'Artwork', 'StateView', 'Clock', 'Download', 'Flame', 'Heart', 'ListMusic', 'Play', 'Radio', 'Sparkles', 'Skeleton', 'BaseButton',
    `${code}\nreturn HomePage;`,
  )(
    React, useEffect, useState, 'Link', api,
    (tracks) => tracks,
    groupSearchResults,
    () => ({ favorites: [], history, library: [], loading: false }),
    () => ({ user: null }),
    () => ({ current: null, playing: false, playContext() {}, toggle() {} }),
    'MediaShelf', 'ResumeListening', 'TrackOptions', 'Artwork', 'StateView', 'Clock', 'Download', 'Flame', 'Heart', 'ListMusic', 'Play', 'Radio', 'Sparkles', 'Skeleton', 'BaseButton',
  )
  return {
    render() { hookIndex = 0; return HomePage() },
    cleanup() { effects.forEach((effect) => effect?.cleanup?.()) },
  }
}

test('home shows retry when trending fails but recent history is still available', async () => {
  const request = deferred()
  const harness = createHarness({
    api: { getTrending: () => request.promise },
    history: [{ id: 'recent-track', title: 'Recent', artist: 'Artist' }],
  })

  try {
    harness.render()
    request.reject(new Error('provider offline'))
    await new Promise((resolve) => setImmediate(resolve))
    const tree = harness.render()
    const retry = findNode(tree, (node) => node.type === 'StateView' && node.props.kind === 'error')

    assert.ok(retry, 'recommendation failure should remain visible when history content can still render')
    assert.equal(retry.props.actionLabel, 'Tekrar Dene')
  } finally {
    harness.cleanup()
  }
})

test('home displays chart artist portraits and links featured playlists by Spotify URL', async () => {
  const track = {
    id: 'chart-track', title: 'Chart Song', artist: 'First Artist, Guest Artist',
    artist_names: ['First Artist', 'Guest Artist'], cover_url: 'https://i.scdn.co/image/album-cover',
  }
  const portrait = 'https://i.scdn.co/image/artist-portrait'
  const playlist = { id: 'rock', title: 'Türkçe Rock', spotify_url: 'https://open.spotify.com/playlist/37i9dQZF1DX3RfxtU3KC3j' }
  const harness = createHarness({ api: { getTrending: async () => ({
    trending_tracks: [track], artist_portraits: { 'First Artist': portrait }, featured_playlists: [playlist],
  }) }, history: [] })

  try {
    harness.render()
    await new Promise((resolve) => setImmediate(resolve))
    const tree = harness.render()
    const chart = findNode(tree, (node) => node.props.id === 'home-trending')
    const artists = findNode(tree, (node) => node.props.id === 'home-artists')
    const featured = findNode(tree, (node) => node.props.id === 'home-featured')

    assert.equal(chart.props.subtitle, 'Spotify • Türkiye Top 50')
    assert.equal(artists.props.title, 'Trend Listesindeki Sanatçılar')
    assert.deepEqual(artists.props.items.map((artist) => artist.name), ['First Artist', 'Guest Artist'])
    assert.deepEqual(artists.props.items.map((artist) => artist.cover_url || ''), [portrait, ''])
    assert.ok(artists.props.items.every((artist) => artist.tracks[0] === track))
    assert.equal(featured.props.title, 'Öne Çıkan Çalma Listeleri')
    assert.equal(featured.props.to(playlist), `/search?q=${encodeURIComponent(playlist.spotify_url)}`)
  } finally {
    harness.cleanup()
  }
})

test('history stays playable while the chart is pending, and an empty chart can be retried', async () => {
  const request = Promise.withResolvers()
  const harness = createHarness({
    api: { getTrending: () => request.promise },
    history: [{ id: 'recent', title: 'Song', artist: 'Artist' }],
  })
  try {
    const pending = harness.render()
    assert.ok(findNode(pending, (node) => node.props.id === 'home-recent'))
    assert.equal(findNode(pending, (node) => node.props.id === 'home-trending').props.skeleton, true)
    request.resolve({ trending_tracks: [] })
    await new Promise((resolve) => setImmediate(resolve))
    const empty = harness.render()
    assert.ok(findNode(empty, (node) => node.props.id === 'home-recent'))
    assert.equal(findNode(empty, (node) => node.type === 'StateView').props.actionLabel, 'Tekrar Dene')
  } finally {
    harness.cleanup()
  }
})
