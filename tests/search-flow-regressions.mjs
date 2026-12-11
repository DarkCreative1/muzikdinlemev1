import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { transform } from 'esbuild'

const source = fs.readFileSync(new URL('../src/pages/SearchPage.jsx', import.meta.url), 'utf8')
const componentSource = source
  .replace(/^import .+\r?\n/gmu, '')
  .replace('export default function SearchPage()', 'function SearchPage()')
const { code } = await transform(componentSource, {
  loader: 'jsx',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
})

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const flushPromises = () => new Promise((resolve) => setImmediate(resolve))

function createHarness(initialQuery, api) {
  const hookValues = []
  const effects = []
  let hookIndex = 0
  let query = initialQuery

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
    if (previous?.cleanup) previous.cleanup()
    effects[index].cleanup = effect() || null
  }
  const useSearchParams = () => [
    new URLSearchParams(query ? `q=${encodeURIComponent(query)}` : ''),
    (next) => {
      const params = new URLSearchParams(next)
      query = params.get('q') || ''
    },
  ]
  const makePage = new Function(
    'React', 'useEffect', 'useRef', 'useState', 'Link', 'useSearchParams', 'api',
    'dedupeTracks', 'groupSearchResults', 'usePlayer',
    'MediaShelf', 'TrackOptions', 'TrackTable', 'Artwork', 'StateView', 'Disc', 'Mic2', 'Music', 'Radio', 'Search', 'Sparkles',
    'CatalogSearch', 'BaseButton', 'Input', 'Form', 'Skeleton', 'Collapsible',
    `${code}\nreturn SearchPage;`,
  )
  const SearchPage = makePage(
    React, useEffect, useRef, useState, 'link', useSearchParams, api,
    (tracks) => tracks,
    (tracks) => ({ tracks, artists: [], albums: [] }),
    () => ({ playContext() {} }),
    'MediaShelf', 'TrackOptions', 'TrackTable', 'Artwork', 'StateView', 'Disc', 'Mic2', 'Music', 'Radio', 'Search', 'Sparkles',
    'CatalogSearch', 'button', 'input', 'form', 'Skeleton',
    { Root: 'collapsible', Trigger: 'button', Panel: 'panel' },
  )

  return {
    render() {
      hookIndex = 0
      return SearchPage()
    },
    setQuery(value) { query = value },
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

test('a submitted URL query starts immediately and cancels the previous search', async () => {
  const calls = []
  const api = {
    search(query, _limit, options) {
      const request = deferred()
      calls.push({ query, signal: options.signal, request })
      return request.promise
    },
    getTrending() { throw new Error('unexpected trending request') },
  }
  const harness = createHarness('old query', api)

  harness.render()
  harness.setQuery('new query')
  harness.render()

  assert.deepEqual(calls.map(({ query }) => query), ['old query', 'new query'])
  assert.equal(calls[0].signal.aborted, true, 'the old request should be cancelled as soon as the URL query changes')
  calls[0].request.resolve({ results: [{ id: 'old', title: 'Old result', artist: 'Old artist' }] })
  calls[1].request.resolve({ results: [{ id: 'new', title: 'New result', artist: 'New artist' }] })
  await flushPromises()
  const tree = harness.render()
  assert.equal(JSON.stringify(tree).includes('Old result'), false, 'a stale response must not render under the new query')
  assert.equal(JSON.stringify(tree).includes('New result'), true, 'the new response should render')
  assert.equal(calls.length, 2, 'a complete response should not trigger another search')
})

test('partial results are playable before the full list replaces them', async () => {
  const calls = []
  const harness = createHarness('quick query', {
    search(query, limit, options) {
      const request = deferred()
      calls.push({ query, limit, options, request })
      return request.promise
    },
  })

  harness.render()
  assert.equal(calls[0].options.quick, true)
  calls[0].request.resolve({ partial: true, results: [{ id: 'preview', title: 'Preview result', artist: 'Preview artist' }] })
  await flushPromises()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].query, calls[0].query)
  assert.equal(calls[1].limit, calls[0].limit)
  assert.equal(calls[1].options.quick, undefined)
  assert.equal(calls[1].options.signal, calls[0].options.signal)
  const preview = harness.render()
  assert.ok(findNode(preview, (node) => node.type === 'TrackTable' && node.props.tracks[0]?.id === 'preview'))

  calls[1].request.resolve({ results: [{ id: 'full', title: 'Full result', artist: 'Full artist' }] })
  await flushPromises()
  const full = harness.render()
  assert.equal(JSON.stringify(full).includes('Preview result'), false)
  assert.equal(JSON.stringify(full).includes('Full result'), true)
})

test('a failed full search leaves playable preview results visible', async () => {
  const harness = createHarness('quick query', {
    search(_query, _limit, options) {
      if (options.quick) return Promise.resolve({ partial: true, results: [{ id: 'preview', title: 'Preview result', artist: 'Preview artist' }] })
      return Promise.reject(new Error('offline'))
    },
  })

  harness.render()
  await flushPromises()
  const tree = harness.render()
  assert.ok(findNode(tree, (node) => node.type === 'TrackTable' && node.props.tracks[0]?.id === 'preview'))
  assert.equal(findNode(tree, (node) => node.type === 'StateView' && node.props.kind === 'error'), null)
})

test('retrying a failed search starts another request for the same query', async () => {
  const calls = []
  const api = {
    search() {
      const request = deferred()
      calls.push(request)
      return request.promise
    },
    getTrending() { throw new Error('unexpected trending request') },
  }
  const harness = createHarness('same query', api)

  harness.render()
  calls[0].reject(new Error('offline'))
  await flushPromises()
  const tree = harness.render()
  const errorState = findNode(tree, (node) => node.type === 'StateView' && node.props.kind === 'error')
  assert.ok(errorState, 'the failed request should expose its error action')
  errorState.props.onAction()
  harness.render()

  assert.equal(calls.length, 2, 'retry must rerun the request even when the query param is unchanged')
})

test('a timed out search shows an error state instead of silently clearing loading', async () => {
  const api = {
    search() {
      const request = deferred()
      queueMicrotask(() => request.reject(Object.assign(new Error('request timed out'), { code: 'TIMEOUT' })))
      return request.promise
    },
    getTrending() { throw new Error('unexpected trending request') },
  }
  const harness = createHarness('slow query', api)

  harness.render()
  await flushPromises()
  const tree = harness.render()
  const errorState = findNode(tree, (node) => node.type === 'StateView' && node.props.kind === 'error')
  assert.ok(errorState, 'timeouts must be visible as recoverable search errors')
})

test('an empty search offers genre recovery instead of a dead end', async () => {
  const harness = createHarness('nothing matches', {
    search() { return Promise.resolve({ results: [] }) },
    getTrending() { throw new Error('unexpected trending request') },
  })

  harness.render()
  await flushPromises()
  const tree = harness.render()
  assert.ok(findNode(tree, (node) => node.props?.className === 'search-empty-state'))
  assert.ok(findNode(tree, (node) => node.type === 'StateView' && node.props.kind === 'search'))
  const pills = findNode(tree, (node) => node.props?.className === 'search-genres')
  assert.ok(pills, 'genre pills should remain available after an empty result')
  assert.ok(findNode(pills, (node) => node.type === 'button'))
})

test('Spotify links support a single track, and late imports cannot overwrite a search', async () => {
  const pending = deferred()
  const url = 'https://open.spotify.com/track/example'
  const harness = createHarness(url, {
    getSpotifyLink: async (link) => link === url
      ? { track: { id: 'single', title: 'Single', artist: 'Artist' } }
      : pending.promise,
    search: async () => ({ results: [{ id: 'next', title: 'Next', artist: 'Artist' }] }),
  })
  harness.render()
  await flushPromises()
  const firstId = () => findNode(harness.render(), (node) => node.type === 'TrackTable').props.tracks[0].id
  assert.equal(firstId(), 'single')
  harness.setQuery('https://open.spotify.com/playlist/example')
  harness.render()
  harness.setQuery('next search')
  harness.render()
  await flushPromises()
  pending.resolve({ tracks: [{ id: 'late', title: 'Late', artist: 'Artist' }] })
  await flushPromises()
  assert.equal(firstId(), 'next')
})

test('a failed new query clears previous tracks and both search tables share one queue', async () => {
  const tracks = Array.from({ length: 9 }, (_, i) => ({ id: String(i), title: 'Song ' + i, artist: 'Artist' }))
  const harness = createHarness('songs', {
    search: async (query) => {
      if (query === 'failed') throw new Error('offline')
      return { results: tracks }
    },
  })
  harness.render()
  await flushPromises()
  const tree = harness.render()
  for (const offset of [2, 7]) {
    const table = findNode(tree, (node) => node.type === 'TrackTable' && node.props.startIndex === offset)
    assert.equal(table.props.queue, tracks)
    assert.equal(table.props.tracks[0], tracks[offset - 1])
  }
  harness.setQuery('failed')
  harness.render()
  await flushPromises()
  const error = harness.render()
  assert.ok(findNode(error, (node) => node.type === 'StateView'))
  assert.equal(findNode(error, (node) => node.type === 'TrackTable'), null)
})
