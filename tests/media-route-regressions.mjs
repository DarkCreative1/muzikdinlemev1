import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { transform } from 'esbuild'
import { matchRoutes } from 'react-router-dom'
import { catalogAlbumName } from '../src/lib/catalogSelectors.js'

const flushPromises = () => new Promise((resolve) => setImmediate(resolve))

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

async function loadPage(file, componentName) {
  const source = fs.readFileSync(new URL(`../src/pages/${file}`, import.meta.url), 'utf8')
    .replace(/^import .+\r?\n/gmu, '')
    .replace(`export default function ${componentName}()`, `function ${componentName}()`)
  const { code } = await transform(source, {
    loader: 'jsx',
    jsxFactory: 'React.createElement',
    jsxFragment: 'React.Fragment',
  })
  return code
}

const pageCode = {
  AlbumPage: await loadPage('AlbumPage.jsx', 'AlbumPage'),
  ArtistPage: await loadPage('ArtistPage.jsx', 'ArtistPage'),
  PlaylistPage: await loadPage('PlaylistPage.jsx', 'PlaylistPage'),
  TrackPage: await loadPage('TrackPage.jsx', 'TrackPage'),
}

function createHarness({ page, routeKey, initialId, api, artistQuery = '' }) {
  const hookValues = []
  const effects = []
  let hookIndex = 0
  let routeId = initialId
  let user = { id: 'owner' }
  let sessionRevision = 1

  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
  }
  const useState = (initialValue) => {
    const index = hookIndex++
    if (!(index in hookValues)) hookValues[index] = initialValue
    return [hookValues[index], (next) => {
      hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next
    }]
  }
  const useRef = (initialValue) => {
    const index = hookIndex++
    if (!(index in hookValues)) hookValues[index] = { current: initialValue }
    return hookValues[index]
  }
  const useEffect = (effect, dependencies) => {
    const index = hookIndex++
    const previous = effects[index]
    if (previous && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return
    effects[index] = { dependencies, cleanup: null }
    previous?.cleanup?.()
    effects[index].cleanup = effect() || null
  }
  const useParams = () => ({ [routeKey]: routeId })
  const useSearchParams = () => [new URLSearchParams(artistQuery ? `artist=${encodeURIComponent(artistQuery)}` : '')]
  const useNavigate = () => () => {}
  const useLibrary = () => ({ deletePlaylist: async () => {}, removeFromPlaylist: async () => {} })
  const useAuth = () => ({ user, sessionRevision, loading: false })
  const useUI = () => ({ toast() {}, openAuthPrompt() {} })
  const makePage = new Function(
    'React', 'useEffect', 'useLayoutEffect', 'useRef', 'useState', 'useParams', 'useSearchParams', 'useNavigate', 'useLibrary', 'useAuth', 'useUI', 'api',
    'groupSearchResults', 'dedupeTracks', 'formatTime', 'catalogAlbumName', 'CollectionHero', 'TrackTable', 'MediaShelf', 'StateView', 'Skeleton', 'Button', 'PlaylistDialog', 'ConfirmDialog',
    `${pageCode[page]}\nreturn ${page};`,
  )
  const component = makePage(
    React, useEffect, useEffect, useRef, useState, useParams, useSearchParams, useNavigate, useLibrary, useAuth, useUI, api,
    (tracks) => ({ tracks, artists: [], albums: [] }),
    (tracks) => tracks, (duration) => String(duration), catalogAlbumName,
    'CollectionHero', 'TrackTable', 'MediaShelf', 'StateView', 'Skeleton', 'Button', 'PlaylistDialog', 'ConfirmDialog',
  )

  return {
    render() {
      hookIndex = 0
      return component()
    },
    setRouteId(value) { routeId = value },
    setAccount(value) { user = value; sessionRevision += 1 },
  }
}

function findNode(node, predicate) {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findNode(child, predicate)
      if (found) return found
    }
    return null
  }
  if (!node || typeof node !== 'object') return null
  if (predicate(node)) return node
  return findNode(node.children, predicate)
}

function trackTableTracks(tree) {
  return findNode(tree, (node) => node.type === 'TrackTable')?.props.tracks || []
}

test('album route accepts a decoded percent character from React Router', async () => {
  const albumId = matchRoutes([{ path: '/album/:albumId' }], '/album/100%25%20Love')[0].params.albumId
  assert.equal(albumId, '100% Love')
  const harness = createHarness({
    page: 'AlbumPage', routeKey: 'albumId', initialId: albumId,
    api: { search: async () => ({ results: [] }) },
  })

  assert.doesNotThrow(() => harness.render())
  await flushPromises()
})

test('artist route accepts a decoded percent character from React Router', async () => {
  const artistId = matchRoutes([{ path: '/artist/:artistId' }], '/artist/P%25nk')[0].params.artistId
  assert.equal(artistId, 'P%nk')
  const harness = createHarness({
    page: 'ArtistPage', routeKey: 'artistId', initialId: artistId,
    api: { search: async () => ({ results: [] }) },
  })

  assert.doesNotThrow(() => harness.render())
  await flushPromises()
})

test('album page ignores a response from the previous route', async () => {
  const calls = []
  const api = { search(query, _limit, { signal }) {
    const request = deferred()
    calls.push({ query, signal, ...request })
    return request.promise
  } }
  const harness = createHarness({ page: 'AlbumPage', routeKey: 'albumId', initialId: 'Old Album', api })

  harness.render()
  harness.setRouteId('New Album')
  harness.render()
  calls[1].resolve({ results: [{ id: 'new', title: 'New Track', artist: 'Artist', album: 'New Album' }] })
  await flushPromises()
  assert.equal(trackTableTracks(harness.render())[0]?.id, 'new')

  calls[0].resolve({ results: [{ id: 'old', title: 'Old Track', artist: 'Artist', album: 'Old Album' }] })
  await flushPromises()
  assert.equal(trackTableTracks(harness.render())[0]?.id, 'new')
})

test('artist page ignores a response from the previous route', async () => {
  const calls = []
  const api = { search(query, _limit, { signal }) {
    const request = deferred()
    calls.push({ query, signal, ...request })
    return request.promise
  } }
  const harness = createHarness({ page: 'ArtistPage', routeKey: 'artistId', initialId: 'Old Artist', api })

  harness.render()
  harness.setRouteId('New Artist')
  harness.render()
  calls[1].resolve({ results: [{ id: 'new', title: 'New Track', artist: 'New Artist' }] })
  await flushPromises()
  assert.equal(trackTableTracks(harness.render())[0]?.id, 'new')

  calls[0].resolve({ results: [{ id: 'old', title: 'Old Track', artist: 'Old Artist' }] })
  await flushPromises()
  assert.equal(trackTableTracks(harness.render())[0]?.id, 'new')
})

test('playlist page ignores a response from the previous route', async () => {
  const calls = []
  const api = { getPlaylist(id, { signal }) {
    const request = deferred()
    calls.push({ id, signal, ...request })
    return request.promise
  } }
  const harness = createHarness({ page: 'PlaylistPage', routeKey: 'playlistId', initialId: 'old', api })

  harness.render()
  harness.setRouteId('new')
  harness.render()
  calls[1].resolve({ id: 'new', name: 'New Playlist', tracks: [] })
  await flushPromises()
  assert.equal(findNode(harness.render(), (node) => node.type === 'CollectionHero')?.props.title, 'New Playlist')

  calls[0].resolve({ id: 'old', name: 'Old Playlist', tracks: [] })
  await flushPromises()
  assert.equal(findNode(harness.render(), (node) => node.type === 'CollectionHero')?.props.title, 'New Playlist')
})

test('playlist details are hidden at logout and reloaded for a replacement account', async () => {
  const calls = []
  const api = { getPlaylist(id, { signal }) {
    const request = deferred()
    calls.push({ id, signal, ...request })
    return request.promise
  } }
  const harness = createHarness({ page: 'PlaylistPage', routeKey: 'playlistId', initialId: 'private', api })
  const hero = (tree) => findNode(tree, (node) => node.type === 'CollectionHero')

  harness.render()
  calls[0].resolve({ id: 'private', name: 'Owned Playlist', tracks: [] })
  await flushPromises()
  assert.equal(hero(harness.render())?.props.title, 'Owned Playlist')

  harness.setAccount(null)
  assert.equal(hero(harness.render()), null)
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(calls.length, 1, 'anonymous views must not request private details')

  harness.setAccount({ id: 'replacement' })
  assert.equal(hero(harness.render()), null)
  assert.equal(calls.length, 2, 'the replacement account gets a fresh access check')
  calls[1].reject(new Error('Çalma listesi bulunamadı.'))
  await flushPromises()
  assert.equal(hero(harness.render()), null)
})

test('track recommendations from the previous account never become visible after replacement', async () => {
  const calls = []
  const api = {
    getTrack: async () => ({ id: 'seed', title: 'Seed', artist: 'Artist' }),
    getRadio(_id, _exclude, _count, { signal }) {
      const request = deferred()
      calls.push({ signal, ...request })
      return request.promise
    },
  }
  const harness = createHarness({ page: 'TrackPage', routeKey: 'trackId', initialId: 'seed', api })
  const recommendations = (tree) => findNode(tree, (node) => node.type === 'MediaShelf')?.props.items
  harness.render()
  await flushPromises()
  harness.setAccount({ id: 'replacement' })
  assert.equal(recommendations(harness.render()), undefined)
  assert.equal(calls[0].signal.aborted, true)
  await flushPromises()
  calls[0].resolve({ tracks: [{ id: 'previous' }] })
  calls[1].resolve({ tracks: [{ id: 'current' }] })
  await flushPromises()
  assert.deepEqual(recommendations(harness.render()), [{ id: 'current' }])
})
