import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { transform } from 'esbuild'
import { readFavoriteState } from '../src/lib/uiState.js'

const source = fs.readFileSync(new URL('../src/context/LibraryContext.jsx', import.meta.url), 'utf8')
const componentSource = source
  .replace(/^import .+\r?\n/gmu, '')
  .replace('export function mapLibraryRefreshResults(', 'function mapLibraryRefreshResults(')
  .replace('export function LibraryProvider(', 'function LibraryProvider(')
  .replace('export function useLibrary()', 'function useLibrary()')
const { code } = await transform(componentSource, {
  loader: 'jsx',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
})

function createHarness({ api, user = { id: 'user-1' } }) {
  const hookValues = []
  const effects = []
  let hookIndex = 0
  let contextValue
  let sessionRevision = 1
  const React = {
    createElement(type, props, ...children) { return { type, props: { ...(props || {}), children } } },
  }
  const nextHook = () => hookIndex++
  const useState = (initial) => {
    const index = nextHook()
    if (!(index in hookValues)) hookValues[index] = initial
    return [hookValues[index], (value) => { hookValues[index] = typeof value === 'function' ? value(hookValues[index]) : value }]
  }
  const useRef = (initial) => {
    const index = nextHook()
    if (!(index in hookValues)) hookValues[index] = { current: initial }
    return hookValues[index]
  }
  const useCallback = (callback, dependencies) => {
    const index = nextHook()
    const previous = hookValues[index]
    if (previous && dependencies?.every((value, i) => Object.is(value, previous.dependencies[i]))) return previous.callback
    hookValues[index] = { callback, dependencies }
    return callback
  }
  const useMemo = (factory, dependencies) => {
    const index = nextHook()
    const previous = hookValues[index]
    if (previous && dependencies?.every((value, i) => Object.is(value, previous.dependencies[i]))) return previous.value
    const value = factory()
    hookValues[index] = { value, dependencies }
    return value
  }
  const runEffect = (effect, dependencies) => {
    const index = nextHook()
    const previous = effects[index]
    if (previous && dependencies?.every((value, i) => Object.is(value, previous.dependencies[i]))) return
    previous?.cleanup?.()
    effects[index] = { dependencies, cleanup: effect() || null }
  }
  const context = { Provider: 'LibraryProvider' }
  const ui = { toast() {} }
  const makeProvider = new Function(
    'React', 'createContext', 'useCallback', 'useContext', 'useEffect', 'useLayoutEffect', 'useMemo', 'useRef', 'useState',
    'api', 'readFavoriteState', 'useAuth', 'useUI',
    `${code}\nreturn LibraryProvider;`,
  )
  const LibraryProvider = makeProvider(
    React, () => context, useCallback, () => null, runEffect, runEffect, useMemo, useRef, useState,
    api, readFavoriteState, () => ({ user, sessionRevision, loading: false }), () => ui,
  )

  return {
    render() {
      hookIndex = 0
      contextValue = LibraryProvider({ children: null }).props.value
      return contextValue
    },
    replaceSession() { sessionRevision += 1 },
    cleanup() { effects.forEach((effect) => effect?.cleanup?.()) },
  }
}

const flushPromises = () => new Promise((resolve) => setImmediate(resolve))

test('string-ID favorite toggles keep the favorite collection addressable', async () => {
  const track = { id: 'track-1', title: 'Fixture Track', artist: 'Fixture Artist', duration: 120 }
  let favorite = false
  const harness = createHarness({
    api: {
      getPlaylists: async () => ({ playlists: [] }),
      getFavorites: async () => ({ favorites: favorite ? [track] : [] }),
      getHistory: async () => ({ history: [] }),
      getLibrary: async () => ({ tracks: [] }),
      toggleFavorite: async () => { favorite = !favorite; return { favorite } },
    },
  })

  try {
    harness.render()
    await flushPromises()
    let library = harness.render()
    await library.toggleFavorite('track-1')
    library = harness.render()

    assert.equal(library.isFavorite('track-1'), true, 'a string track ID must not be inserted as a malformed favorite item')
    assert.deepEqual(library.favorites[0], track, 'the favorite should be reloaded with its canonical display fields')
  } finally {
    harness.cleanup()
  }
})

test('callbacks from a replaced account session cannot issue writes', async () => {
  let submitted = false
  const harness = createHarness({
    api: {
      getPlaylists: async () => ({ playlists: [] }),
      getFavorites: async () => ({ favorites: [] }),
      getHistory: async () => ({ history: [] }),
      getLibrary: async () => ({ tracks: [] }),
      addTrackToPlaylist: async () => { submitted = true },
    },
  })
  try {
    const original = harness.render()
    harness.replaceSession()
    harness.render()
    await assert.rejects(original.addToPlaylist('playlist-id', 'track-id'), { name: 'AbortError' })
    assert.equal(submitted, false)
  } finally {
    harness.cleanup()
  }
})

test('recorded plays refresh history and clearing history cancels stale updates', async () => {
  const track = { id: 'recent', title: 'Recent' }
  const pending = Promise.withResolvers()
  let historyCalls = 0
  const harness = createHarness({ api: {
    getPlaylists: async () => ({ playlists: [] }),
    getFavorites: async () => ({ favorites: [] }),
    getLibrary: async () => ({ tracks: [] }),
    getHistory: async () => {
      historyCalls += 1
      if (historyCalls === 1) return { history: [] }
      if (historyCalls === 2) return { history: [track] }
      return pending.promise
    },
    recordPlay: async () => ({ recorded: true }),
    clearHistory: async () => ({}),
  } })
  try {
    harness.render()
    await flushPromises()
    await harness.render().recordPlay(track)
    assert.deepEqual(harness.render().history, [track])
    const inFlight = harness.render().recordPlay(track)
    await flushPromises()
    await harness.render().clearHistory()
    pending.resolve({ history: [track] })
    await inFlight
    assert.deepEqual(harness.render().history, [])
  } finally {
    harness.cleanup()
  }
})
