import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { transform } from 'esbuild'

const source = fs.readFileSync(new URL('../src/components/player/PulseRail.jsx', import.meta.url), 'utf8')
  .replace(/^import .+\r?\n/gmu, '')
  .replace('export default function PulseRail(', 'function PulseRail(')
const { code } = await transform(source, { loader: 'jsx', jsxFactory: 'React.createElement' })

test('timeline previews slider changes and seeks only when the value is committed', () => {
  let preview = null
  const seeks = []
  const React = { createElement: (type, props, ...children) => ({ type, props, children }) }
  const Slider = { Root: 'root', Control: 'control', Track: 'track', Indicator: 'indicator', Thumb: 'thumb' }
  const useState = () => [preview, (next) => { preview = next }]
  const player = { current: { id: 'track-1' }, duration: 100, progress: 5, seek: (value) => seeks.push(value) }
  const PulseRail = new Function('React', 'Slider', 'useState', 'usePlayer', 'formatTime', `${code}\nreturn PulseRail;`)(
    React, Slider, useState, () => player, String,
  )

  const getSlider = () => PulseRail({}).props
  assert.equal(getSlider().value, 5)
  getSlider().onValueChange(10)
  assert.equal(getSlider().value, 10)
  getSlider().onValueChange(40)
  assert.equal(getSlider().value, 40, 'pointer movement updates the displayed position')
  assert.deepEqual(seeks, [], 'preview movement does not cause multiple stream seeks')
  getSlider().onValueCommitted(40)
  assert.deepEqual(seeks, [40])
  assert.equal(preview, null)
  getSlider().onValueChange(50)
  player.current = { id: 'track-2' }
  assert.equal(getSlider().value, 5, 'a previous track cannot leave a preview on the current track')
})
