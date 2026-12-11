import assert from 'node:assert/strict'
import { createInitialPlayerState, playerReducer } from '../src/store/playerReducer.js'

const seed = { id: 'seed', artist: 'Şebnem Ferah', title: 'Seed' }
let state = playerReducer(createInitialPlayerState(), { type: 'START_RADIO', seed })
assert.equal(state.radio.active, true)
assert.deepEqual(state.radio.seenIds, ['seed'])

state = playerReducer(state, {
  type: 'RADIO_APPEND',
  autoAdvance: true,
  tracks: [
    { id: 'next-1', artist: 'Duman', title: 'One', duration: 160 },
    { id: 'next-1', artist: 'Duman', title: 'Duplicate' },
    { id: 'next-2', artist: 'Duman', title: 'Two' },
    { id: 'next-3', artist: 'Mor ve Ötesi', title: 'Three' },
  ],
})
assert.equal(state.currentId, 'next-1')
assert.equal(state.playing, true)
assert.equal(state.queue.length, 4)
assert.equal(new Set(state.queue.map((track) => track.id)).size, state.queue.length)

for (let i = 0; i < 4; i += 1) state = playerReducer(state, { type: 'RADIO_FEEDBACK', kind: 'early', artist: 'Duman' })
const guarded = playerReducer(state, { type: 'RADIO_APPEND', tracks: [{ id: 'blocked', artist: 'DUMAN', title: 'Blocked' }] })
assert.equal(guarded.queue.some((track) => track.id === 'blocked'), false)
console.log('radio-recommender: radio activation, de-duplication, auto-advance, and early-skip blocking passed')
