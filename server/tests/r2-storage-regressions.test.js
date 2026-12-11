import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import Database from 'better-sqlite3'

const testDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wavebox-r2-storage-regressions-'))
const usageFile = path.join(testDir, 'usage.json')
const uploadFilePath = path.join(testDir, 'track.mp3')
fs.writeFileSync(uploadFilePath, Buffer.alloc(128))

const previousEnv = {
  R2_ENABLED: process.env.R2_ENABLED,
  R2_WORKER_URL: process.env.R2_WORKER_URL,
  R2_PROXY_KEY: process.env.R2_PROXY_KEY,
  R2_USAGE_FILE: process.env.R2_USAGE_FILE,
}
process.env.R2_ENABLED = 'true'
process.env.R2_WORKER_URL = 'https://r2-fixture.example'
process.env.R2_PROXY_KEY = 'fixture-key'
process.env.R2_USAGE_FILE = usageFile

const { fetchR2ToFile, getObject, uploadFile } = await import('../src/r2Storage.js')
after(() => {
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  fs.rmSync(testDir, { recursive: true, force: true })
})

test('invalid track IDs do not reserve R2 upload quota', async () => {
  await assert.rejects(uploadFile('invalid/track-id', uploadFilePath), /Geçersiz R2 medya anahtarı/u)
  const state = fs.existsSync(usageFile)
    ? JSON.parse(fs.readFileSync(usageFile, 'utf8'))
    : { classA: 0, storedBytes: 0 }
  assert.equal(state.classA, 0)
  assert.equal(state.storedBytes, 0)
})

test('an unreadable usage ledger blocks uploads without replacing the saved file', async (t) => {
  const previous = process.env.R2_USAGE_FILE
  const ledger = path.join(testDir, 'invalid-usage.json')
  fs.writeFileSync(ledger, '{"month":')
  process.env.R2_USAGE_FILE = ledger
  t.after(() => { process.env.R2_USAGE_FILE = previous })
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response())
  await assert.rejects(uploadFile('invalid-usage-fixture', uploadFilePath), /kota kaydı/u)
  assert.equal(fetchMock.mock.callCount(), 0)
  assert.equal(fs.readFileSync(ledger, 'utf8'), '{"month":')
})

test('R2 upload preserves the ledger while another connection holds the quota lock', async (t) => {
  const previous = process.env.R2_USAGE_FILE
  const ledger = path.join(testDir, 'lock-usage.json')
  process.env.R2_USAGE_FILE = ledger
  const lock = new Database(ledger + '.lock.db')
  t.after(() => {
    lock.close()
    process.env.R2_USAGE_FILE = previous
  })
  lock.exec('BEGIN IMMEDIATE')
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response())
  await assert.rejects(uploadFile('locked-usage-fixture', uploadFilePath), (error) => error.code?.startsWith('SQLITE_BUSY'))
  assert.equal(fetchMock.mock.callCount(), 0)
  assert.equal(fs.existsSync(ledger), false)
  lock.exec('ROLLBACK')
})

test('a failed reservation from a prior month preserves the new operation count', async (t) => {
  const previous = process.env.R2_USAGE_FILE
  const ledger = path.join(testDir, 'rollover-usage.json')
  process.env.R2_USAGE_FILE = ledger
  t.after(() => { process.env.R2_USAGE_FILE = previous })
  const nextMonth = new Date()
  nextMonth.setUTCDate(1)
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1)
  const month = nextMonth.toISOString().slice(0, 7)
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    body.destroy()
    fs.writeFileSync(ledger, JSON.stringify({ month, classA: 3, storedBytes: 1000 + 128 }))
    return new Response(null, { status: 403 })
  })
  await assert.rejects(uploadFile('rollover-usage-fixture', uploadFilePath), /403/u)
  assert.deepEqual(JSON.parse(fs.readFileSync(ledger, 'utf8')), { month, classA: 3, storedBytes: 1000 })
})

test('R2 upload releases response bodies on both success and failure', async (t) => {
  const cancelled = []
  let status = 201
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    init.body.destroy()
    const resultStatus = status
    return new Response(new ReadableStream({
      cancel() { cancelled.push(resultStatus) },
    }), { status: resultStatus })
  })

  await uploadFile('body-cleanup-success', uploadFilePath)
  status = 503
  await assert.rejects(uploadFile('body-cleanup-error', uploadFilePath), /503/u)
  status = 408
  await assert.rejects(uploadFile('body-cleanup-timeout', uploadFilePath), /408/u)
  assert.deepEqual(cancelled, [201, 503, 408])
  const state = JSON.parse(fs.readFileSync(usageFile, 'utf8'))
  assert.equal(state.classA, 3)
  assert.equal(state.storedBytes, 384)
})

test('R2 reads require a body and a status matching the requested range mode', async (t) => {
  const key = 'audio/range-status-fixture.mp3'
  let response
  t.mock.method(globalThis, 'fetch', async () => response)

  response = new Response(null, { status: 204 })
  await assert.rejects(getObject(key), /204/u)

  response = new Response(null, { status: 200 })
  await assert.rejects(getObject(key), /200/u)

  response = new Response('fragment', { status: 206 })
  await assert.rejects(getObject(key), /206/u)

  response = new Response('fragment', { status: 206 })
  assert.equal(await getObject(key, 'bytes=0-0'), response)
  await response.body.cancel()

  response = new Response('complete', { status: 200 })
  assert.equal(await getObject(key, 'bytes=0-0'), response)
  await response.body.cancel()

  response = new Response(null, { status: 416 })
  await assert.rejects(getObject(key, '', undefined, { allowUnsatisfiable: true }), /416/u)
  assert.equal(await getObject(key, 'bytes=0-0', undefined, { allowUnsatisfiable: true }), response)
})

test('R2 refuses to send its proxy key over remote cleartext HTTP', async (t) => {
  const previous = process.env.R2_WORKER_URL
  process.env.R2_WORKER_URL = 'http://r2-fixture.example'
  t.after(() => { process.env.R2_WORKER_URL = previous })
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response('unexpected'))
  await assert.rejects(getObject('audio/transport-fixture.mp3'), /HTTPS/u)
  await assert.rejects(uploadFile('transport-fixture', uploadFilePath), /HTTPS/u)
  assert.equal(fetchMock.mock.callCount(), 0)
})

test('R2 reads reject transformed media bodies before forwarding byte metadata', async (t) => {
  let canceled = false
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(new Headers(options.headers).get('Accept-Encoding'), 'identity')
    return new Response(new ReadableStream({ cancel() { canceled = true } }), {
      status: 200, headers: { 'Content-Encoding': 'gzip' },
    })
  })
  await assert.rejects(getObject('audio/compressed-fixture.mp3'), /R2 nesnesi okunamadı/u)
  assert.equal(canceled, true)
})

test('stalled R2 download bodies abort and remove their partial file', async (t) => {
  let bodyAborted = false
  let bodyController
  t.mock.method(globalThis, 'fetch', async (_input, init) => new Response(new ReadableStream({
    start(controller) {
      bodyController = controller
      init.signal.addEventListener('abort', () => {
        bodyAborted = true
        controller.error(init.signal.reason || new Error('download aborted'))
      }, { once: true })
    },
  }), { status: 200 }))

  const pending = fetchR2ToFile('r2-stalled-body', testDir, 1024 * 1024, '.mp3', 20)
  const result = await Promise.race([
    pending.then(() => 'resolved', (error) => error.name),
    new Promise((resolve) => setTimeout(() => resolve('stalled'), 100)),
  ])
  if (result === 'stalled') bodyController?.error(new Error('test cleanup'))
  await pending.catch(() => {})
  assert.equal(result, 'TimeoutError', 'the body read should fail at its download deadline')
  assert.equal(bodyAborted, true, 'the body stream should be aborted at its deadline')
  assert.equal(fs.existsSync(path.join(testDir, 'r2-stalled-body.r2part')), false)
})

test('R2 container sniffing accumulates magic bytes across small network chunks', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    const bytes = Buffer.alloc(16_384, 3)
    bytes.set([0x1A, 0x45, 0xDF, 0xA3])
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.subarray(0, 2))
        controller.enqueue(bytes.subarray(2, 4))
        controller.enqueue(bytes.subarray(4))
        controller.close()
      },
    })
    return new Response(body, { status: 200 })
  })

  const result = await fetchR2ToFile('r2-split-header', testDir, 1024 * 1024, '.mp3', 1_000)
  assert.equal(result, path.join(testDir, 'r2-split-header.webm'))
})
