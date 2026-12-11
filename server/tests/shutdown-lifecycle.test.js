import assert from 'node:assert/strict'
import test from 'node:test'
import { EventEmitter } from 'node:events'
import { createShutdownOnce, registerShutdownHandlers } from '../src/shutdownOnce.js'

test('overlapping shutdown signals await one shared cleanup operation', async () => {
  let finishCleanup
  let cleanupCalls = 0
  const cleanup = new Promise((resolve) => { finishCleanup = resolve })
  const shutdown = createShutdownOnce((signal) => {
    cleanupCalls += 1
    assert.equal(signal, 'SIGTERM', 'the first signal owns the cleanup operation')
    return cleanup
  })

  const first = shutdown('SIGTERM')
  const second = shutdown('SIGINT')
  assert.equal(second, first, 'later signals must wait on the existing cleanup promise')
  await Promise.resolve()
  assert.equal(cleanupCalls, 1)

  let secondCompleted = false
  second.then(() => { secondCompleted = true })
  await Promise.resolve()
  assert.equal(secondCompleted, false, 'a later signal must not exit before cleanup completes')
  finishCleanup()
  await Promise.all([first, second])
  assert.equal(secondCompleted, true)
})

test('repeated identical signals stay handled until cleanup finishes', async () => {
  const signalSource = new EventEmitter()
  const exitCodes = []
  signalSource.exit = (code) => exitCodes.push(code)
  let finishCleanup
  let cleanupCalls = 0
  const cleanup = new Promise((resolve) => { finishCleanup = resolve })
  const shutdown = createShutdownOnce(() => {
    cleanupCalls += 1
    return cleanup
  })
  const unregister = registerShutdownHandlers({ processObject: signalSource, shutdown })

  signalSource.emit('SIGTERM')
  signalSource.emit('SIGTERM')
  signalSource.emit('SIGINT')
  await Promise.resolve()

  assert.equal(signalSource.listenerCount('SIGTERM'), 1, 'the termination handler must remain installed')
  assert.equal(signalSource.listenerCount('SIGINT'), 1, 'the interrupt handler must remain installed')
  assert.equal(cleanupCalls, 1, 'all signals must share one cleanup operation')
  assert.deepEqual(exitCodes, [], 'no signal may exit while cleanup is pending')

  finishCleanup()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(exitCodes, [0])
  unregister()
})

test('a rejected shutdown cleanup exits with failure after logging', async () => {
  const signalSource = new EventEmitter()
  const exitCodes = []
  const logged = []
  const failure = new Error('cleanup failed')
  signalSource.exit = (code) => exitCodes.push(code)
  const unregister = registerShutdownHandlers({
    processObject: signalSource,
    shutdown: async () => { throw failure },
    onFailure: (error) => logged.push(error),
  })

  signalSource.emit('SIGTERM')
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(exitCodes, [1])
  assert.deepEqual(logged, [failure])
  unregister()
})
