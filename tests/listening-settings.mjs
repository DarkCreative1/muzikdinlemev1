import assert from 'node:assert/strict'
import test from 'node:test'
import { effectiveQuality, eqPresetFor, normalizeListeningSettings } from '../src/lib/listeningSettings.js'

test('data saver temporarily overrides the saved streaming quality', () => {
  const settings = normalizeListeningSettings({ quality: 'very-high', dataSaver: true })
  assert.equal(effectiveQuality(settings), 'low')
  assert.equal(effectiveQuality({ ...settings, dataSaver: false }), 'very-high')
  assert.equal(effectiveQuality(normalizeListeningSettings(null)), 'original')
})

test('playback speed and mono are restored only from valid saved values', () => {
  const saved = normalizeListeningSettings({ playbackRate: 1.25, monoAudio: true })
  assert.equal(saved.playbackRate, 1.25)
  assert.equal(saved.monoAudio, true)
  const invalid = normalizeListeningSettings({ playbackRate: 10, monoAudio: 'true' })
  assert.equal(invalid.playbackRate, 1)
  assert.equal(invalid.monoAudio, false)
})

test('invalid stored settings recover and equalizer gains stay within range', () => {
  const settings = normalizeListeningSettings({ quality: 'broken', eqGains: [100, -100, null, '3', 4, 8] })
  assert.equal(settings.quality, 'original')
  assert.deepEqual(settings.eqGains, [9, -9, 0, 0, 4])
  assert.equal(eqPresetFor([0, 0, 0, 0, 0]), 'flat')
  assert.equal(eqPresetFor(settings.eqGains), 'custom')
})

test('a saved custom preset survives independently of the current equalizer settings', () => {
  const settings = normalizeListeningSettings({ eqGains: [0, 0, 0, 0, 0], savedEqGains: [3, -2, 1, -1, 4] })
  assert.equal(eqPresetFor(settings.eqGains, settings.savedEqGains), 'flat')
  assert.equal(eqPresetFor([3, -2, 1, -1, 4], settings.savedEqGains), 'saved')
  assert.equal(eqPresetFor([3, -2, 1, -1, 5], settings.savedEqGains), 'custom')
  assert.equal(normalizeListeningSettings({ savedEqGains: [3, -2] }).savedEqGains, null)
})
