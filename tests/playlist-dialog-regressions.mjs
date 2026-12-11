import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { transform } from 'esbuild'

const source = fs.readFileSync(new URL('../src/components/ui/PlaylistDialog.jsx', import.meta.url), 'utf8')
  .replace(/^import .+\r?\n/gmu, '')
  .replace('export default function PlaylistDialog(', 'function PlaylistDialog(')
const { code } = await transform(source, {
  loader: 'jsx',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
})

function deferred() {
  let resolve
  const promise = new Promise((resolvePromise) => { resolve = resolvePromise })
  return { promise, resolve }
}

function createHarness(onSubmit) {
  const hookValues = []
  const effects = []
  let hookIndex = 0
  const React = {
    Fragment: 'fragment',
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
  }
  const useRef = (initial) => {
    const index = hookIndex++
    if (!(index in hookValues)) hookValues[index] = { current: initial }
    return hookValues[index]
  }
  const useState = (initial) => {
    const index = hookIndex++
    if (!(index in hookValues)) hookValues[index] = initial
    return [hookValues[index], (next) => { hookValues[index] = typeof next === 'function' ? next(hookValues[index]) : next }]
  }
  const useEffect = (effect, dependencies) => {
    const index = hookIndex++
    const previous = effects[index]
    if (previous && dependencies?.every((value, position) => Object.is(value, previous.dependencies[position]))) return
    previous?.cleanup?.()
    effects[index] = { dependencies, cleanup: effect() || null }
  }
  const PlaylistDialog = new Function(
    'React', 'Modal', 'Form', 'Input', 'useEffect', 'useRef', 'useState', 'Button', 'canSubmitPlaylistName',
    `${code}\nreturn PlaylistDialog;`,
  )(
    React, 'modal', 'form', 'input', useEffect, useRef, useState, 'Button', (name) => Boolean(String(name || '').trim()),
  )
  const find = (node, predicate) => {
    if (Array.isArray(node)) {
      for (const child of node) {
        const match = find(child, predicate)
        if (match) return match
      }
      return null
    }
    if (!node || typeof node !== 'object') return null
    if (predicate(node)) return node
    return find(node.children, predicate)
  }
  const render = () => {
    hookIndex = 0
    const tree = PlaylistDialog({ open: true, onSubmit })
    find(tree, (node) => node.type === 'input' && node.props.id === 'playlist-name').props.ref.current = { value: 'Mix name', focus() {} }
    find(tree, (node) => node.type === 'input' && node.props.id === 'playlist-desc').props.ref.current = { value: 'Mix description' }
    return tree
  }
  return {
    render,
    find,
    submitForm() { return find(render(), (node) => node.type === 'form').props.onSubmit },
    cleanup() { effects.forEach((effect) => effect?.cleanup?.()) },
  }
}

test('playlist creation ignores duplicate submit while the first request is pending', async () => {
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.document = { body: {} }
  const request = deferred()
  let submissions = 0
  try {
    const harness = createHarness(async () => {
      submissions += 1
      await request.promise
    })
    const submitForm = harness.submitForm()
    const event = { preventDefault() {} }

    const first = submitForm(event)
    const second = submitForm(event)
    assert.equal(submissions, 1, 'one pending playlist save must not create duplicate playlists')
    request.resolve()
    await Promise.all([first, second])
    harness.cleanup()
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})

test('playlist creation failure stays in the dialog and shows a recoverable message', async () => {
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  globalThis.window = { addEventListener() {}, removeEventListener() {} }
  globalThis.document = { body: {} }
  try {
    const harness = createHarness(async () => { throw new Error('offline') })
    const submitForm = harness.submitForm()
    await assert.doesNotReject(submitForm({ preventDefault() {} }))
    const alert = harness.find(harness.render(), (node) => node.props?.role === 'alert')
    assert.ok(alert, 'the error should be visible beside the playlist form')
    harness.cleanup()
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})
