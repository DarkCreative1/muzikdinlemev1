import assert from 'node:assert/strict'
import { createInitialPlayerState, playerReducer } from '../src/store/playerReducer.js'

const tracks = [
  { id: 'track-a', title: 'A', duration: 100 },
  { id: 'track-b', title: 'B', duration: 200 },
  { id: 'track-c', title: 'C', duration: 300 },
]
let state = playerReducer(createInitialPlayerState(), { type: 'PLAY_CONTEXT', tracks, startIndex: 1 })
const cleared = playerReducer({ ...state, volume: 0.4, muted: true, repeat: 'track', shuffle: true }, { type: 'RESET' })
assert.equal(cleared.queue.length, 0)
assert.deepEqual([cleared.volume, cleared.muted, cleared.repeat, cleared.shuffle], [0.4, true, 'track', true])
assert.equal(state.currentId, 'track-b')
assert.equal(state.duration, 200)

state = playerReducer(state, { type: 'SET_PROGRESS', value: 500 })
assert.equal(state.progress, 200)
state = playerReducer(state, { type: 'MOVE_QUEUE_ITEM', from: 0, to: 2 })
assert.equal(state.currentId, 'track-b')
assert.equal(state.index, 0)

state = playerReducer({ ...state, repeat: 'context', index: 2, currentId: 'track-a' }, { type: 'NEXT' })
assert.equal(state.index, 0)
assert.equal(state.currentId, 'track-b')

let timeline = playerReducer(createInitialPlayerState(), { type: 'PLAY_CONTEXT', tracks, startIndex: 0 })
timeline = playerReducer(timeline, { type: 'NEXT' })
assert.equal(timeline.currentId, 'track-b')
assert.equal(timeline.duration, 200, 'next track selection should use the selected track duration')

timeline = playerReducer(createInitialPlayerState(), { type: 'PLAY_CONTEXT', tracks, startIndex: 2 })
timeline = playerReducer(timeline, { type: 'PREV' })
assert.equal(timeline.currentId, 'track-b')
assert.equal(timeline.duration, 200, 'previous track selection should use the selected track duration')
timeline = playerReducer(timeline, { type: 'PREV' })
assert.equal(timeline.currentId, 'track-a')
assert.equal(timeline.duration, 100, 'another previous selection should update the timeline duration')
timeline = playerReducer({ ...timeline, index: 2, currentId: 'track-c', duration: 300, repeat: 'context' }, { type: 'NEXT' })
assert.equal(timeline.currentId, 'track-a')
assert.equal(timeline.duration, 100, 'repeat-context wrap should use the first track duration')

timeline = playerReducer(createInitialPlayerState(), { type: 'PLAY_CONTEXT', tracks, startIndex: 1 })
timeline = { ...timeline, progress: 42 }
timeline = playerReducer(timeline, { type: 'REMOVE_FROM_QUEUE', index: 1 })
assert.equal(timeline.currentId, 'track-c')
assert.equal(timeline.duration, 300, 'removing the current track should update duration to the replacement')
assert.equal(timeline.progress, 0, 'removing the current track should start its replacement at zero')

timeline = playerReducer(createInitialPlayerState(), { type: 'PLAY_CONTEXT', tracks: [tracks[0]], startIndex: 0 })
timeline = { ...timeline, progress: 42 }
timeline = playerReducer(timeline, { type: 'REMOVE_FROM_QUEUE', index: 0 })
assert.equal(timeline.duration, 0, 'removing the only track should clear the duration')
assert.equal(timeline.progress, 0, 'removing the only track should clear progress')

timeline = playerReducer(createInitialPlayerState(), { type: 'PLAY_CONTEXT', tracks: [tracks[1]], startIndex: 0 })
timeline = playerReducer(timeline, { type: 'SET_PROGRESS', value: 75 })
timeline = playerReducer(timeline, { type: 'PLAY_CONTEXT', tracks: [] })
assert.equal(timeline.duration, 0, 'an empty playback context should clear the timeline duration')
assert.equal(timeline.progress, 0, 'an empty playback context should clear progress')
console.log('player-store: current item, duration bounds, queue moves, and repeat-context wrap passed')

const restored = createInitialPlayerState({ volume: 0, muted: false, shuffle: true, repeat: 'track' })
assert.equal(restored.shuffle, true)
assert.equal(restored.muted, true)
const audible = playerReducer(restored, { type: 'TOGGLE_MUTE' })
assert.equal(audible.muted, false)
assert.ok(audible.volume > 0 && audible.volume <= 1)
assert.equal(createInitialPlayerState({ volume: 2, repeat: 'invalid' }).volume, 1)
assert.equal(createInitialPlayerState({ repeat: 'invalid' }).repeat, 'off')

const original = playerReducer(createInitialPlayerState(), { type: 'PLAY_CONTEXT', tracks })
let mixed = playerReducer({ ...original, progress: 26 }, { type: 'TOGGLE_SHUFFLE' })
assert.equal(mixed.shuffle, true)
assert.equal(mixed.currentId, tracks[0].id)
assert.equal(mixed.progress, 26)
assert.deepEqual(new Set(mixed.queue), new Set(tracks))
mixed = playerReducer(mixed, { type: 'REMOVE_FROM_QUEUE', index: mixed.queue.indexOf(tracks[1]) })
mixed = playerReducer(mixed, { type: 'NEXT' })
const inOrder = playerReducer(mixed, { type: 'TOGGLE_SHUFFLE' })
assert.deepEqual(inOrder.queue, [tracks[0], tracks[2]])
assert.equal(inOrder.index, 1)
assert.equal(inOrder.currentId, tracks[2].id)
assert.equal(inOrder.shuffle, false)
const chosen = playerReducer(original, { type: 'PLAY_CONTEXT', tracks, startIndex: 2, shuffle: true })
assert.equal(chosen.shuffle, true)
assert.equal(chosen.queue[0], tracks[2])
assert.equal(playerReducer(chosen, { type: 'TOGGLE_SHUFFLE' }).index, 2)
console.log('player-store: shuffle, restoration, queue edits, and volume recovery passed')

const waiting = playerReducer(createInitialPlayerState(), { type: 'ENQUEUE', track: tracks[0] })
assert.equal(waiting.playing, false, 'adding the first item must not start playback')
assert.equal(waiting.currentId, tracks[0].id)
const listening = { ...playerReducer(waiting, { type: 'PLAY_CONTEXT', tracks }), progress: 37, repeat: 'track' }
assert.equal(playerReducer(listening, { type: 'NEXT' }).currentId, tracks[0].id)
assert.equal(playerReducer(listening, { type: 'NEXT', manual: true }).currentId, tracks[1].id)
const reordered = playerReducer(listening, { type: 'ENQUEUE', track: tracks[2], next: true })
assert.deepEqual(reordered.queue, [tracks[0], tracks[2], tracks[1]])
assert.equal(reordered.repeat, 'off')
assert.equal(reordered.progress, 37)
assert.equal(reordered.playing, true)
assert.deepEqual(playerReducer(reordered, { type: 'ENQUEUE', track: tracks[2] }).queue, tracks)
const trimmed = playerReducer({ ...listening, currentId: tracks[1].id, index: 1 }, { type: 'CLEAR_UPCOMING' })
assert.deepEqual(trimmed.queue, tracks.slice(0,2))
assert.deepEqual([trimmed.currentId, trimmed.progress, trimmed.playing, trimmed.stopAtEnd, trimmed.repeat], [tracks[1].id, 37, true, true, 'off'])
const resumedQueue = playerReducer({ ...trimmed, shuffle: true }, { type: 'PLAY_CONTEXT', tracks, preserveOrder: true })
assert.deepEqual(resumedQueue.queue, tracks)
assert.equal(resumedQueue.shuffle, true)
assert.equal(resumedQueue.stopAtEnd, false)
console.log('player-store: queue edits, manual skip, stop at end and resume order passed')
