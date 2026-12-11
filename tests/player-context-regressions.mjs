import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { transform } from 'esbuild'
import { clearBookmark, readBookmark, saveBookmark } from '../src/lib/playbackBookmark.js'
import { createInitialPlayerState, playerReducer } from '../src/store/playerReducer.js'
import { STREAM_READY_TIMEOUT_MS, waitForDownloadReady } from '../src/lib/streamAvailability.js'
import { effectiveQuality, EQ_BANDS, normalizeListeningSettings } from '../src/lib/listeningSettings.js'

const source = fs.readFileSync(new URL('../src/context/PlayerContext.jsx', import.meta.url), 'utf8')
const componentSource = source
  .replace(/^import .+\r?\n/gmu, '')
  .replace('export function PlayerProvider(', 'function PlayerProvider(')
  .replace('export function usePlayer()', 'function usePlayer()')
const { code } = await transform(componentSource, {
  loader: 'jsx',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
})

function createHarness({ api, AudioClass, auth = { loading: false, user: { id: 'user-1' } }, settings = normalizeListeningSettings() }) {
  const hookValues = []
  const effects = []
  let hookIndex = 0
  let contextValue

  const React = {
    createElement(type, props, ...children) { return { type, props: { ...(props || {}), children } } },
  }
  const useState = (initial) => {
    const index = hookIndex++
    if (!(index in hookValues)) hookValues[index] = initial
    return [hookValues[index], (next) => {
      hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next
    }]
  }
  const useRef = (initial) => {
    const index = hookIndex++
    if (!(index in hookValues)) hookValues[index] = { current: initial }
    return hookValues[index]
  }
  const useReducer = (reducer, initial, initialize) => {
    const index = hookIndex++
    if (!(index in hookValues)) hookValues[index] = initialize ? initialize(initial) : initial
    return [hookValues[index], (action) => { hookValues[index] = reducer(hookValues[index], action) }]
  }
  const useMemo = (factory) => { hookIndex += 1; return factory() }
  const useCallback = (callback, dependencies) => {
    const index = hookIndex++
    const previous = hookValues[index]
    if (previous && dependencies.length === previous.dependencies.length
      && dependencies.every((value, i) => Object.is(value, previous.dependencies[i]))) return previous.callback
    hookValues[index] = { callback, dependencies }
    return callback
  }
  const useEffect = (effect, dependencies) => {
    const index = hookIndex++
    const previous = effects[index]
    if (previous && dependencies?.every((value, i) => Object.is(value, previous.dependencies[i]))) return
    previous?.cleanup?.()
    effects[index] = { dependencies, cleanup: effect() || null }
  }
  const context = { Provider: 'PlayerProvider' }
  const ui = { toast() {}, openAuthPrompt() {} }
  const makeProvider = new Function(
    'React', 'createContext', 'useCallback', 'useContext', 'useEffect', 'useLayoutEffect', 'useMemo', 'useReducer', 'useRef', 'useState',
    'api', 'createInitialPlayerState', 'playerReducer', 'useAuth', 'useUI', 'waitForDownloadReady', 'STREAM_READY_TIMEOUT_MS',
    'useListeningSettings', 'effectiveQuality', 'EQ_BANDS', 'useLibrary',
    `${code}\nreturn PlayerProvider;`,
  )
  const PlayerProvider = makeProvider(
    React, () => context, useCallback, () => null, useEffect, useEffect, useMemo, useReducer, useRef, useState,
    api, createInitialPlayerState, playerReducer, () => auth, () => ui, waitForDownloadReady, STREAM_READY_TIMEOUT_MS,
    () => ({ settings }), effectiveQuality, EQ_BANDS,
    () => ({ recordPlay: async (track) => api.recordPlay?.(track.id) }),
  )

  return {
    render() {
      hookIndex = 0
      const tree = PlayerProvider({ children: null })
      contextValue = tree.props.value
      return contextValue
    },
    get audio() { return AudioClass.instance },
    cleanup() { effects.forEach((effect) => effect?.cleanup?.()) },
  }
}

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

test('data saver skips upcoming downloads and a failed low-quality stream falls back once', async () => {
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
    }
    load() {}
    removeAttribute() { this.src = '' }
    play() { this.paused = false; return Promise.resolve() }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  globalThis.Audio = FakeAudio
  const downloads = []
  const resolutions = []
  const settings = normalizeListeningSettings({ dataSaver: true, quality: 'high', playbackRate: 1.25 })
  const harness = createHarness({ AudioClass: FakeAudio, settings, api: {
    resolveStream: async (track) => { resolutions.push(track.id); return { url: `/api/stream/${track.id}` } },
    streamUrl: (id, quality) => `/api/stream/${id}?quality=${quality}`,
    downloadTrack: async (track) => { downloads.push(track.id) },
    getDownloadStatus: async () => ({ is_downloaded: true }),
  } })

  try {
    harness.render().playContext([{ id: 'track-1' }, { id: 'track-2' }])
    harness.render()
    await flushPromises()
    assert.equal(harness.audio.src, '/api/stream/track-1?quality=low')
    assert.equal(harness.audio.preload, 'none')
    assert.equal(harness.audio.defaultPlaybackRate, 1.25)
    assert.equal(harness.audio.playbackRate, 1.25)
    assert.deepEqual(downloads, [])

    harness.audio.dispatchEvent(new Event('error'))
    harness.render()
    await flushPromises()
    assert.equal(harness.audio.src, '/api/stream/track-1')
    assert.deepEqual(resolutions, ['track-1'])

    settings.dataSaver = false
    settings.playbackRate = 0.75
    harness.render().next()
    harness.render()
    await flushPromises()
    assert.equal(harness.audio.src, '/api/stream/track-2?quality=high')
    assert.equal(harness.audio.playbackRate, 0.75)
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
  }
})

test('external audio loads anonymously and falls back to the local stream after a media error', async () => {
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
      this.loaded = []
    }
    load() { if (this.src) this.loaded.push({ url: this.src, crossOrigin: this.crossOrigin }) }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() { this.paused = false; return Promise.resolve() }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  const originalLocation = globalThis.location
  globalThis.Audio = FakeAudio
  globalThis.location = { href: 'https://wavebox.example.test/' }
  const harness = createHarness({ AudioClass: FakeAudio, api: {
    resolveStream: async () => ({ url: 'https://audio.example.test/stream' }),
    streamUrl: (id) => '/api/stream/' + id,
    getDownloadStatus: async () => ({ status: 'completed' }),
  } })
  try {
    harness.render().playContext([{ id: 'track-1', duration: 120, playback_start_url: 'https://untrusted.example.test/stream' }])
    harness.render()
    await flushPromises()
    assert.deepEqual(harness.audio.loaded, [{ url: 'https://audio.example.test/stream', crossOrigin: 'anonymous' }])
    harness.audio.dispatchEvent(new Event('error'))
    harness.render()
    await flushPromises()
    assert.deepEqual(harness.audio.loaded.at(-1), { url: '/api/stream/track-1', crossOrigin: null })
    assert.equal(harness.render().error, null)
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
    if (originalLocation === undefined) delete globalThis.location
    else globalThis.location = originalLocation
  }
})

test('an opted-in track loads locally before prefetch and resolves normally on retry', async () => {
  const calls = []
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
    }
    load() { if (this.src) calls.push(this.src) }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() { this.paused = false; return Promise.resolve() }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  globalThis.Audio = FakeAudio
  const harness = createHarness({ AudioClass: FakeAudio, api: {
    downloadTrack: async (track) => { calls.push(`prefetch ${track.id}`) },
    resolveStream: async () => { calls.push('resolve'); return { url: '/api/stream/track-1' } },
    streamUrl: (id) => `/api/stream/${id}`,
  } })
  try {
    harness.render().playContext([
      { id: 'track-1', playback_start_url: '/api/stream/track-1?start=1' },
      { id: 'track-2' },
    ])
    harness.render()
    await flushPromises()
    assert.deepEqual(calls, ['/api/stream/track-1?start=1', 'prefetch track-2'])

    harness.audio.dispatchEvent(new Event('error'))
    harness.render()
    await flushPromises()
    assert.deepEqual(calls, ['/api/stream/track-1?start=1', 'prefetch track-2', 'resolve', '/api/stream/track-1'])
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
  }
})

test('seeking from a growing stream reopens the ready file at the latest requested time', async () => {
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
      this.currentTime = 3
      this.duration = 90
    }
    load() {}
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() { this.paused = false; return Promise.resolve() }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  globalThis.Audio = FakeAudio
  const harness = createHarness({ AudioClass: FakeAudio, api: {
    streamUrl: (id) => '/api/stream/' + id,
    getDownloadStatus: async () => ({ status: 'completed', is_downloaded: true }),
  } })
  try {
    harness.render().playContext([{ id: 'track-1', duration: 90, playback_start_url: '/api/stream/track-1?start=1' }])
    harness.render()
    await flushPromises()
    harness.audio.duration = 12
    harness.audio.dispatchEvent(new Event('loadedmetadata'))
    assert.equal(harness.render().mediaDuration, 0, 'a growing stream must not replace the lyric lookup duration')
    harness.render().seek(20)
    harness.render().seek(25)
    await flushPromises()
    assert.equal(harness.audio.src, '/api/stream/track-1')
    harness.audio.duration = 86.75
    harness.audio.dispatchEvent(new Event('loadedmetadata'))
    assert.equal(harness.audio.currentTime, 25)
    assert.equal(harness.render().progress, 25)
    assert.equal(harness.render().mediaDuration, 87, 'use the complete recording duration even when it is shorter than the catalog entry')
    assert.equal(harness.audio.paused, false)
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
  }
})

test('account changes discard the old queue and abort pending radio requests', async () => {
  const originalAudio = globalThis.Audio
  globalThis.Audio = undefined
  const auth = { loading: false, user: { id: 'owner-1' }, sessionRevision: 1 }
  const request = deferred()
  let signal
  const harness = createHarness({
    auth,
    api: {
      getRadio: (_id, _exclude, _count, options) => { signal = options.signal; return request.promise },
      getDownloadStatus: async () => ({ status: 'completed' }),
    },
  })
  try {
    const player = harness.render()
    player.playRadio({ id: 'seed', title: 'Seed', artist: 'Fixture' })
    assert.equal(harness.render().current?.id, 'seed')
    auth.user = { id: 'owner-2' }
    auth.sessionRevision += 1
    harness.render()
    assert.ok(signal?.aborted)
    request.resolve({ tracks: [{ id: 'old-recommendation' }] })
    await flushPromises()
    assert.equal(harness.render().queue.length, 0)
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
  }
})

test('a rejected initial audio play does not leave the player reporting active playback', async () => {
  const blocked = Object.assign(new Error('Playback was blocked'), { name: 'NotAllowedError' })
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
      this.volume = 1
    }
    load() {}
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() { this.paused = true; return Promise.reject(blocked) }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  const originalLocalStorage = globalThis.localStorage
  globalThis.Audio = FakeAudio
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  const harness = createHarness({
    AudioClass: FakeAudio,
    api: {
      resolveStream: async () => ({ url: 'https://audio.test/track' }),
      getDownloadStatus: async () => ({ status: 'idle' }),
      downloadTrack: async () => ({}),
    },
  })

  try {
    const player = harness.render()
    player.playContext([{ id: 'track-1', title: 'Track', artist: 'Artist', duration: 90 }])
    harness.render()
    await flushPromises()
    const afterRejectedPlay = harness.render()

    assert.equal(harness.audio.paused, true)
    assert.equal(afterRejectedPlay.playing, false, 'blocked audio must not keep the UI in the playing state')
    assert.ok(afterRejectedPlay.error, 'the blocked start should be recoverable through the player error state')
    harness.audio.play = async () => {
      harness.audio.paused = false
      harness.audio.dispatchEvent(new Event('playing'))
    }
    afterRejectedPlay.toggle()
    harness.render()
    await flushPromises()
    const resumed = harness.render()
    assert.equal(resumed.playing, true)
    assert.equal(resumed.error, null)
    assert.equal(resumed.current.id, 'track-1')
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
    if (originalLocalStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = originalLocalStorage
  }
})

test('a late play rejection from the old track cannot stop the newly selected track', async () => {
  const initialStart = deferred()
  const oldTrackRetry = deferred()
  let playCalls = 0
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
      this.volume = 1
    }
    load() {}
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() {
      playCalls += 1
      this.paused = true
      if (playCalls === 1) return initialStart.promise
      if (playCalls === 2) return oldTrackRetry.promise
      throw new Error('unexpected extra play attempt')
    }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  const originalLocalStorage = globalThis.localStorage
  globalThis.Audio = FakeAudio
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  const harness = createHarness({
    AudioClass: FakeAudio,
    api: {
      resolveStream: (track) => track.id === 'track-2'
        ? new Promise(() => {})
        : Promise.resolve({ url: `https://audio.test/${track.id}` }),
      getDownloadStatus: async () => ({ status: 'idle' }),
      downloadTrack: async () => ({}),
    },
  })

  try {
    let player = harness.render()
    player.playContext([{ id: 'track-1', title: 'First', artist: 'Artist', duration: 90 }])
    player = harness.render()
    await flushPromises()
    initialStart.reject(Object.assign(new Error('interrupted'), { name: 'AbortError' }))
    await flushPromises()

    player = harness.render()
    player.toggle()
    harness.render()
    player = harness.render()
    player.toggle()
    player = harness.render()
    assert.equal(playCalls, 2, 'resuming should create a pending play attempt for the first track')

    player.playContext([{ id: 'track-2', title: 'Second', artist: 'Artist', duration: 120 }])
    player = harness.render()
    assert.equal(player.current.id, 'track-2')

    oldTrackRetry.reject(Object.assign(new Error('late rejection'), { name: 'NotAllowedError' }))
    await flushPromises()
    player = harness.render()

    assert.equal(player.current.id, 'track-2')
    assert.equal(player.playing, true, 'the old play rejection must not stop a newer track')
    assert.equal(player.error, null, 'the old play rejection must not report an error for the new track')
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
    if (originalLocalStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = originalLocalStorage
  }
})

test('a premature media end waits for the completed fallback then resumes the same track', async () => {
  let status = 'downloading'
  let statusCalls = 0
  let markFirstStatusCall
  const firstStatusCall = new Promise((resolve) => { markFirstStatusCall = resolve })
  let playCalls = 0
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
      this.ended = false
      this.currentTime = 0
      this.duration = 90
      this.volume = 1
    }
    load() {
      this.currentTime = 0
      if (this.src) queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')))
    }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() { playCalls += 1; this.paused = false; this.ended = false; return Promise.resolve() }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  const originalLocalStorage = globalThis.localStorage
  globalThis.Audio = FakeAudio
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  const harness = createHarness({
    AudioClass: FakeAudio,
    api: {
      resolveStream: async (track) => ({ url: `https://partial.test/${track.id}` }),
      getDownloadStatus: async () => {
        statusCalls += 1
        markFirstStatusCall()
        return status === 'completed'
          ? { status, is_downloaded: true, file_url: '/api/stream/track-1' }
          : { status }
      },
      downloadTrack: async () => ({}),
      streamUrl: (id) => `/api/stream/${encodeURIComponent(id)}`,
    },
  })

  try {
    const first = { id: 'track-1', title: 'First', artist: 'Artist', duration: 90 }
    const second = { id: 'track-2', title: 'Second', artist: 'Artist', duration: 120 }
    let player = harness.render()
    player.playContext([first, second], 0, 'fixture', 'fixture-context')
    player = harness.render()
    await flushPromises()
    assert.equal(harness.audio.src, 'https://partial.test/track-1')

    harness.audio.currentTime = 19
    harness.audio.ended = true
    harness.audio.dispatchEvent(new Event('ended'))
    player = harness.render()
    assert.equal(player.current?.id, first.id, 'the queue must stay on the interrupted track while fallback is pending')

    await firstStatusCall
    await flushPromises()
    assert.equal(harness.audio.src, 'https://partial.test/track-1', 'do not restart until the fallback is cached')
    status = 'completed'
    for (let attempt = 0; attempt < 60 && harness.audio.src !== '/api/stream/track-1'; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    player = harness.render()

    assert.equal(player.current?.id, first.id)
    assert.equal(harness.audio.src, '/api/stream/track-1', 'retry from the completed same-origin cache')
    assert.equal(harness.audio.currentTime, 19, 'resume at the position reached before the partial stream ended')
    assert.ok(playCalls >= 2, 'the cached retry should resume playback')
    assert.ok(statusCalls >= 2, 'the client should wait until backend fallback is completed')

    const completedStatusCalls = statusCalls
    harness.audio.ended = true
    harness.audio.dispatchEvent(new Event('ended'))
    player = harness.render()
    assert.equal(player.current?.id, first.id, 'a second short end should stop with an error instead of skipping silently')
    assert.ok(player.error)
    assert.equal(statusCalls, completedStatusCalls, 'the completed-cache retry must happen at most once')
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
    if (originalLocalStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = originalLocalStorage
  }
})

test('changing tracks during cached retry metadata wait cancels its timer and listeners', async () => {
  let notifyCachedRetryLoad
  const cachedRetryLoaded = new Promise((resolve) => { notifyCachedRetryLoad = resolve })
  let metadataTimer
  let metadataTimerCleared = false
  let playCalls = 0
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
      this.ended = false
      this.currentTime = 0
      this.duration = 90
      this.volume = 1
      this.onceMetadataListeners = new Set()
    }
    addEventListener(type, listener, options) {
      super.addEventListener(type, listener, options)
      if (type === 'loadedmetadata' && options?.once) this.onceMetadataListeners.add(listener)
    }
    removeEventListener(type, listener, options) {
      super.removeEventListener(type, listener, options)
      if (type === 'loadedmetadata') this.onceMetadataListeners.delete(listener)
    }
    load() {
      this.currentTime = 0
      if (this.src === '/api/stream/track-1') {
        notifyCachedRetryLoad()
        return
      }
      if (this.src) queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')))
    }
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() { playCalls += 1; this.paused = false; this.ended = false; return Promise.resolve() }
    pause() { this.paused = true }
  }

  const originalAudio = globalThis.Audio
  const originalLocalStorage = globalThis.localStorage
  const originalSetTimeout = globalThis.setTimeout
  const originalClearTimeout = globalThis.clearTimeout
  globalThis.Audio = FakeAudio
  globalThis.localStorage = { getItem: () => null, setItem() {} }
  globalThis.setTimeout = (callback, delay, ...args) => {
    const timer = originalSetTimeout(callback, delay, ...args)
    if (delay === 8_000) metadataTimer = timer
    return timer
  }
  globalThis.clearTimeout = (timer) => {
    if (timer === metadataTimer) metadataTimerCleared = true
    return originalClearTimeout(timer)
  }

  const harness = createHarness({
    AudioClass: FakeAudio,
    api: {
      resolveStream: async (track) => ({ url: `https://partial.test/${track.id}` }),
      getDownloadStatus: async () => ({ status: 'completed', is_downloaded: true }),
      downloadTrack: async () => ({}),
      streamUrl: (id) => `/api/stream/${encodeURIComponent(id)}`,
    },
  })

  try {
    const first = { id: 'track-1', title: 'First', artist: 'Artist', duration: 90 }
    const second = { id: 'track-2', title: 'Second', artist: 'Artist', duration: 120 }
    let player = harness.render()
    player.playContext([first, second], 0, 'fixture', 'fixture-context')
    player = harness.render()
    await flushPromises()

    harness.audio.currentTime = 19
    harness.audio.ended = true
    harness.audio.dispatchEvent(new Event('ended'))
    await cachedRetryLoaded
    await flushPromises()
    assert.equal(harness.audio.onceMetadataListeners.size, 1, 'the cached retry should wait for metadata')
    assert.ok(metadataTimer)

    player = harness.render()
    player.next()
    player = harness.render()
    await flushPromises()

    assert.equal(player.current?.id, second.id)
    assert.equal(metadataTimerCleared, true, 'track changes must clear the retry metadata timeout immediately')
    assert.equal(harness.audio.onceMetadataListeners.size, 0, 'track changes must remove the pending retry metadata listener')
    assert.ok(playCalls >= 2)
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
    if (originalLocalStorage === undefined) delete globalThis.localStorage
    else globalThis.localStorage = originalLocalStorage
    globalThis.setTimeout = originalSetTimeout
    globalThis.clearTimeout = originalClearTimeout
  }
})
test('playback completion and early skip feed personalization for the signed-in listener', async () => {
  class FakeAudio extends EventTarget {
    static instance
    constructor() {
      super()
      FakeAudio.instance = this
      this.src = ''
      this.paused = true
      this.currentTime = 0
      this.duration = 200
    }
    load() {}
    removeAttribute(name) { if (name === 'src') this.src = '' }
    play() { this.paused = false; return Promise.resolve() }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  globalThis.Audio = FakeAudio
  const activities = []
  const plays = []
  const harness = createHarness({
    AudioClass: FakeAudio,
    settings: normalizeListeningSettings({ radioAutoplay: false }),
    api: {
      recordPlay: async (trackId) => { plays.push(trackId); return {} },
      recordActivity: async (payload) => { activities.push(payload); return { recorded: true } },
      resolveStream: async () => ({ url: 'https://audio.test/stream' }),
      streamUrl: (id) => '/api/stream/' + id,
      getDownloadStatus: async () => ({ status: 'completed' }),
      downloadTrack: async () => ({}),
    },
  })
  try {
    const player = harness.render()
    player.playContext([
      { id: 'track-1', title: 'One', artist: 'Artist A', duration: 200 },
      { id: 'track-2', title: 'Two', artist: 'Artist B', duration: 200 },
    ])
    harness.render()
    await flushPromises()

    harness.audio.dispatchEvent(new Event('playing'))
    harness.render()
    harness.audio.currentTime = 190
    harness.audio.dispatchEvent(new Event('timeupdate'))
    harness.render()
    harness.audio.dispatchEvent(new Event('ended'))
    const afterEnd = harness.render()
    assert.equal(afterEnd.current?.id, 'track-2')
    await flushPromises()
    assert.deepEqual(activities[0], { kind: 'complete', trackId: 'track-1', progress: 190, duration: 200 })

    harness.render()
    await flushPromises()
    harness.audio.dispatchEvent(new Event('playing'))
    harness.render()
    assert.deepEqual(plays, ['track-1', 'track-2'])
    harness.audio.currentTime = 4
    harness.audio.dispatchEvent(new Event('timeupdate'))
    harness.render()
    harness.render().playContext([{ id: 'track-3', title: 'Three', artist: 'Artist C', duration: 200 }])
    const afterSwitch = harness.render()
    assert.equal(afterSwitch.current?.id, 'track-3')
    await flushPromises()
    assert.deepEqual(activities[1], { kind: 'skip', trackId: 'track-2', progress: 4, duration: 200 })
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
  }
})

test('resume data is limited to the listener and excludes temporary URLs and completed songs', () => {
  let data
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: () => data,
    setItem: (_, value) => { data = value },
    removeItem: () => { data = null },
  } })
  try {
    const tracks = Array.from({ length: 70 }, (_, index) => ({
      id: String(index), title: 'Example', duration: 120, url: 'secret',
      cover_url: 'https://test.test/picture?token=secret', playback_start_url: 'secret',
    }))
    saveBookmark('alice', tracks, 4, 27.5, true)
    assert.equal(data.includes('secret'), false)
    assert.equal(readBookmark(null), null)
    assert.equal(readBookmark('bob'), null)
    const saved = readBookmark('alice')
    assert.equal(saved.tracks.length, 51)
    assert.equal(saved.tracks[0].id, '4')
    assert.equal(saved.position, 27.5)
    assert.equal(saved.stopAtEnd, true)
    saveBookmark('alice', tracks, 4, 119)
    assert.equal(readBookmark('alice'), null)
    saveBookmark(null, tracks, 0, 0.2)
    assert.equal(readBookmark(null), null)
    data = 'bad json'
    assert.equal(readBookmark(null), null)
    clearBookmark()
    assert.equal(data, null)
  } finally {
    if (storage) Object.defineProperty(globalThis, 'sessionStorage', storage)
    else delete globalThis.sessionStorage
  }
})

test('resume seeks before play, sleep stops on time and takes priority over automatic repeat', async () => {
  class AudioStub extends EventTarget {
    constructor() {
      super()
      AudioStub.instance = this
      this.paused = true
      this.currentTime = 0
      this.duration = 100
    }
    load() {}
    removeAttribute() { this.src = '' }
    play() { this.startedAt = this.currentTime; this.paused = false; return Promise.resolve() }
    pause() { this.paused = true }
  }
  const originalAudio = globalThis.Audio
  globalThis.Audio = AudioStub
  const harness = createHarness({ AudioClass: AudioStub, auth: { loading: false, user: null }, api: {
    resolveStream: async () => ({ url: '/api/stream/example' }),
    downloadTrack: async () => ({}),
    getDownloadStatus: async () => ({ is_downloaded: true }),
  } })
  try {
    harness.render().resumePlayback({ tracks: [{ id: 'a', duration: 100 }, { id: 'b', duration: 100 }], position: 32 })
    harness.render()
    await flushPromises()
    assert.equal(harness.audio.startedAt, 32)
    harness.render().scheduleSleep(0.0001)
    harness.render()
    await new Promise((resolve) => setTimeout(resolve, 30))
    assert.equal(harness.render().playing, false)
    assert.equal(harness.audio.paused, true)
    assert.equal(harness.render().sleepTimer, null)
    harness.render().toggle()
    harness.render().cycleRepeat()
    harness.render().cycleRepeat()
    harness.render().scheduleSleep('track')
    assert.equal(harness.render().repeat, 'track')
    harness.audio.currentTime = 100
    harness.audio.dispatchEvent(new Event('ended'))
    const afterEnd = harness.render()
    assert.equal(afterEnd.playing, false)
    assert.equal(afterEnd.current.id, 'a')
    assert.equal(afterEnd.sleepTimer, null)
  } finally {
    harness.cleanup()
    globalThis.Audio = originalAudio
  }
})
