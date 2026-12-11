import assert from 'node:assert/strict'
import { prepareBackendFixture } from './helpers/backend-fixture.mjs'

const fixture = prepareBackendFixture({ maxConcurrent: 1, maxPending: 1 })
const [{ audioDownloader, activeDownloads }, { default: db }, { setDownloadState }] = await Promise.all([
  import('../server/src/audioDownloader.js'),
  import('../server/src/db.js'),
  import('../server/src/downloadState.js'),
])

const calls = []
const resolvers = new Map()
const capturedErrors = []
const originalDownload = audioDownloader.downloadTrackSync
audioDownloader.downloadTrackSync = (track) => {
  calls.push(track.id)
  setDownloadState(track.id, { status: 'downloading', progress: 0 })
  if (track.id === 'queue-secret-redaction') {
    return Promise.reject(new Error('fixture fetch failed https://media.invalid/audio?token=secret-value'))
  }
  return new Promise((resolve) => resolvers.set(track.id, resolve))
}
const waitFor = async (condition) => {
  const deadline = Date.now() + 3_000
  while (Date.now() < deadline) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.fail('download queue did not reach the expected state')
}

try {
  const active = audioDownloader.startBackgroundDownload({ id: 'queue-active', title: 'Active', artist: 'Test' })
  assert.equal(active.started, true)
  assert.deepEqual(calls, ['queue-active'])
  const activeDuplicate = audioDownloader.startBackgroundDownload({ id: 'queue-active', title: 'Active duplicate', artist: 'Test' })
  assert.equal(activeDuplicate.started, false)
  assert.equal(activeDuplicate.state.status, 'downloading')

  const queued = audioDownloader.startBackgroundDownload({ id: 'queue-pending', title: 'Pending', artist: 'Test' })
  assert.equal(queued.started, true)
  assert.equal(queued.state.status, 'queued')
  const duplicate = audioDownloader.startBackgroundDownload({ id: 'queue-pending', title: 'Pending duplicate', artist: 'Test' })
  assert.equal(duplicate.started, false)
  assert.equal(duplicate.state.status, 'queued')

  const overflow = audioDownloader.startBackgroundDownload({ id: 'queue-overflow', title: 'Overflow', artist: 'Test' })
  assert.equal(overflow.started, false)
  assert.equal(overflow.state.code, 'DOWNLOAD_QUEUE_FULL')
  assert.equal(audioDownloader.activeDownloadCount, 1)
  assert.equal(audioDownloader.queuedDownloadCount, 1)

  resolvers.get('queue-active')('fixture-complete')
  await waitFor(() => calls.includes('queue-pending'))
  resolvers.get('queue-pending')('fixture-complete')
  await waitFor(() => audioDownloader.activeDownloadCount === 0)
  assert.deepEqual(calls, ['queue-active', 'queue-pending'])

  const originalConsoleError = console.error
  console.error = (...args) => capturedErrors.push(args.join(' '))
  try {
    audioDownloader.startBackgroundDownload({ id: 'queue-secret-redaction', title: 'Log fixture', artist: 'Test' }, { priority: true })
    await waitFor(() => capturedErrors.length > 0 && audioDownloader.activeDownloadCount === 0)
  } finally {
    console.error = originalConsoleError
  }
  assert.equal(capturedErrors.length, 1)
  assert.equal(capturedErrors.join('\n').includes('secret-value'), false, 'Download errors must not log signed URL query tokens')
  console.log('queue-security: same-track deduplication, bounded queue, and signed-URL log redaction passed')
} finally {
  audioDownloader.downloadTrackSync = originalDownload
  audioDownloader.shutdown()
  for (const id of ['queue-active', 'queue-pending', 'queue-overflow', 'queue-secret-redaction']) activeDownloads.delete(id)
  fixture.cleanup({ audioDownloader, db })
}
