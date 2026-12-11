import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkBudget } from '../src/workBudget.js'

test('work budget rejects excess work and returns capacity after errors', async () => {
  const run = createWorkBudget(1, 'FIXTURE_BUSY')
  const { promise, reject } = Promise.withResolvers()
  const pending = run(() => promise)
  let started = false
  await assert.rejects(run(() => { started = true }), { statusCode: 503, code: 'FIXTURE_BUSY' })
  assert.equal(started, false)
  const upstream = new Error('fixture upstream failed')
  reject(upstream)
  await assert.rejects(pending, upstream)
  assert.equal(await run(() => 'ready'), 'ready')
})
