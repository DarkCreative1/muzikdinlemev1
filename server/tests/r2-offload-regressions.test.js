import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

const testRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wavebox-r2-offload-'))
const downloadDir = path.join(testRoot, 'downloads')
fs.mkdirSync(downloadDir, { recursive: true })
process.env.DB_PATH = path.join(testRoot, 'isolated.sqlite')
process.env.DOWNLOADS_DIR = downloadDir
process.env.MAX_CACHE_BYTES = String(2 * 1024 * 1024)
process.env.R2_ENABLED = 'false'
process.env.R2_WORKER_URL = ''
process.env.R2_PROXY_KEY = ''
process.env.R2_USAGE_FILE = path.join(testRoot, 'r2-usage.json')

const [{ audioDownloader }, { default: db, getTrack, saveOrUpdateTrack }] = await Promise.all([
  import('../src/audioDownloader.js'),
  import('../src/db.js'),
])

after(() => {
  audioDownloader.shutdown()
  db.close()
  fs.rmSync(testRoot, { recursive: true, force: true })
})

function withR2Settings() {
  const previous = Object.fromEntries(['R2_ENABLED', 'R2_WORKER_URL', 'R2_PROXY_KEY'].map((key) => [key, process.env[key]]))
  process.env.R2_ENABLED = 'true'
  process.env.R2_WORKER_URL = 'https://r2-offload.fixture.invalid'
  process.env.R2_PROXY_KEY = 'fixture-proxy-key'
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

function createCachedTrack(id) {
  const bytes = Buffer.alloc(24_000, 0x5a)
  const file = path.join(downloadDir, `${id}.mp3`)
  fs.writeFileSync(file, bytes)
  saveOrUpdateTrack({
    id,
    title: 'R2 cache fixture',
    artist: 'Test artist',
    file_path: file,
    file_name: path.basename(file),
    file_size: bytes.length,
    is_downloaded: true,
  })
  assert.equal(audioDownloader.registerCachedFile(file, id), true)
  return { bytes, file }
}

test('concurrent lookups share one R2 cache discovery for the same track', async (t) => {
  const restoreEnv = withR2Settings()
  const id = 'r2-discovery-fixture'
  const { bytes, file } = createCachedTrack(id)
  t.after(() => {
    restoreEnv()
    audioDownloader.forgetCachedFile(file)
    fs.rmSync(file, { force: true })
  })
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => new Response(bytes.subarray(0, 1), {
    status: 206, headers: { 'Content-Range': 'bytes 0-0/' + bytes.length },
  }))
  assert.deepEqual(await Promise.all([audioDownloader.findR2Key(id), audioDownloader.findR2Key(id)]), [
    'audio/' + id + '.mp3', 'audio/' + id + '.mp3',
  ])
  assert.equal(fetchMock.mock.callCount(), 1)
})

test('a canceled R2 stream read releases the remote request and preserves the cache pointer', async (t) => {
  t.after(withR2Settings())
  const id = 'r2-canceled-read-fixture'
  const key = 'audio/' + id + '.mp3'
  saveOrUpdateTrack({ id, title: 'Fixture', artist: 'Fixture', r2_key: key, is_downloaded: true })
  const client = new AbortController()
  let transportAborted = false
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => {
      transportAborted = true
      reject(signal.reason)
    }, { once: true })
  }))
  const pending = audioDownloader.getR2Response(id, 'bytes=0-3', client.signal)
  client.abort()
  assert.equal(await pending, null)
  assert.equal(transportAborted, true)
  assert.equal(getTrack(id).r2_key, key)
})

test('a verified R2 offload records the remote key before deleting the local cache', async () => {
  const restoreEnv = withR2Settings()
  const originalFetch = globalThis.fetch
  const id = 'r2-offload-success-fixture'
  const { bytes, file } = createCachedTrack(id)
  let uploadedBytes = 0

  globalThis.fetch = async (_input, init = {}) => {
    if (init.method === 'PUT') {
      for await (const chunk of init.body) uploadedBytes += chunk.length
      return new Response(null, { status: 204 })
    }
    return new Response(new Uint8Array([bytes[0]]), {
      status: 206,
      headers: { 'content-range': `bytes 0-0/${bytes.length}`, 'content-length': '1' },
    })
  }

  try {
    const result = await audioDownloader.offloadCachedFileToR2(id, file)

    assert.equal(result?.key, `audio/${id}.mp3`)
    assert.equal(uploadedBytes, bytes.length)
    assert.equal(fs.existsSync(file), false)
    assert.equal(audioDownloader.getCachedFile(id), null)
    assert.deepEqual(
      { r2_key: getTrack(id).r2_key, file_path: getTrack(id).file_path, is_downloaded: getTrack(id).is_downloaded, file_size: getTrack(id).file_size },
      { r2_key: `audio/${id}.mp3`, file_path: '', is_downloaded: 1, file_size: bytes.length },
    )
  } finally {
    globalThis.fetch = originalFetch
    restoreEnv()
    audioDownloader.forgetCachedFile(file)
    fs.rmSync(file, { force: true })
  }
})

test('an R2 verification failure preserves the local cache and downloaded metadata', async () => {
  const restoreEnv = withR2Settings()
  const originalFetch = globalThis.fetch
  const id = 'r2-offload-unverified-fixture'
  const { file } = createCachedTrack(id)

  globalThis.fetch = async (_input, init = {}) => {
    if (init.method === 'PUT') {
      for await (const _chunk of init.body) {}
      return new Response(null, { status: 204 })
    }
    return new Response(null, { status: 404 })
  }

  try {
    const result = await audioDownloader.offloadCachedFileToR2(id, file)

    assert.equal(result, null)
    assert.equal(fs.existsSync(file), true)
    assert.equal(getTrack(id).r2_key, '')
    assert.equal(getTrack(id).is_downloaded, 1)
  } finally {
    globalThis.fetch = originalFetch
    restoreEnv()
    audioDownloader.forgetCachedFile(file)
    fs.rmSync(file, { force: true })
  }
})

test('a local cache file stays available until its active reader closes after offload', async () => {
  const restoreEnv = withR2Settings()
  const originalFetch = globalThis.fetch
  const id = 'r2-offload-reader-fixture'
  const { bytes, file } = createCachedTrack(id)
  const reader = audioDownloader.createCachedReadStream(id, file)
  const closed = new Promise((resolve) => reader.once('close', resolve))

  globalThis.fetch = async (_input, init = {}) => {
    if (init.method === 'PUT') {
      for await (const _chunk of init.body) {}
      return new Response(null, { status: 204 })
    }
    return new Response(new Uint8Array([bytes[0]]), {
      status: 206,
      headers: { 'content-range': `bytes 0-0/${bytes.length}`, 'content-length': '1' },
    })
  }

  try {
    const result = await audioDownloader.offloadCachedFileToR2(id, file)
    assert.equal(result?.size, bytes.length)
    assert.equal(fs.existsSync(file), true)
    reader.destroy()
    await closed
    assert.equal(fs.existsSync(file), false)
  } finally {
    reader.destroy()
    globalThis.fetch = originalFetch
    restoreEnv()
    audioDownloader.forgetCachedFile(file)
    fs.rmSync(file, { force: true })
  }
})

test('a failed idle offload sweep can retry and remove the cache after a verified upload', async () => {
  const restoreEnv = withR2Settings()
  const originalFetch = globalThis.fetch
  const id = 'r2-offload-retry-fixture'
  const { bytes, file } = createCachedTrack(id)
  let verifySucceeds = false
  globalThis.fetch = async (_input, init = {}) => {
    if (init.method === 'PUT') {
      for await (const _chunk of init.body) {}
      return new Response(null, { status: 204 })
    }
    return verifySucceeds
      ? new Response(new Uint8Array([bytes[0]]), {
          status: 206,
          headers: { 'content-range': `bytes 0-0/${bytes.length}`, 'content-length': '1' },
        })
      : new Response(null, { status: 503 })
  }

  try {
    const firstAttempt = await audioDownloader.offloadPendingCacheToR2()
    assert.equal(firstAttempt.failed, 1)
    assert.equal(fs.existsSync(file), true)
    assert.equal(getTrack(id).r2_key, '')

    verifySucceeds = true
    const retry = await audioDownloader.offloadPendingCacheToR2()
    assert.equal(retry.uploaded, 1)
    assert.equal(fs.existsSync(file), false)
    assert.equal(getTrack(id).r2_key, `audio/${id}.mp3`)
  } finally {
    globalThis.fetch = originalFetch
    restoreEnv()
    audioDownloader.forgetCachedFile(file)
    fs.rmSync(file, { force: true })
  }
})
