import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { openIsolatedDatabase, startIsolatedServer } from './helpers/isolated-server.mjs'

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'

test('audio quality streams use different bitrates and support byte ranges', async (t) => {
  if (spawnSync(ffmpeg, ['-version'], { windowsHide: true }).status !== 0) return t.skip('FFmpeg is unavailable')
  const server = await startIsolatedServer({ extraEnv: { FFMPEG_PATH: ffmpeg }, captureOutput: true })
  t.after(() => server.close())

  const db = openIsolatedDatabase(server.dbPath)
  try {
    db.prepare('INSERT INTO tracks(id, title, artist) VALUES (?, ?, ?)').run('quality-test', 'Tone', 'Fixture')
  } finally {
    db.close()
  }
  const fixture = path.join(server.downloadsDir, 'quality-test.wav')
  const generated = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=3', fixture], { encoding: 'utf8', windowsHide: true })
  assert.equal(generated.status, 0, generated.stderr)

  const url = `${server.baseUrl}/api/stream/quality-test`
  const [low, standard, original] = await Promise.all([
    fetch(`${url}?quality=low`), fetch(`${url}?quality=standard`), fetch(url),
  ])
  assert.equal(low.status, 200, server.getOutput())
  assert.equal(standard.status, 200, server.getOutput())
  assert.equal(low.headers.get('content-type'), 'audio/mpeg')
  assert.equal(original.headers.get('content-type'), 'audio/wav')
  const [lowBytes, standardBytes] = await Promise.all([low.arrayBuffer(), standard.arrayBuffer(), original.arrayBuffer()])
  assert.ok(lowBytes.byteLength >= 24_000 && lowBytes.byteLength < 26_000)
  assert.ok(standardBytes.byteLength >= 48_000 && standardBytes.byteLength < 51_000)

  const highVariants = await Promise.all([fetch(`${url}?quality=high`), fetch(`${url}?quality=very-high`)])
  for (const response of highVariants) assert.equal(response.status, 200, server.getOutput())
  const [highBytes, veryHighBytes] = await Promise.all(highVariants.map((response) => response.arrayBuffer()))
  assert.ok(highBytes.byteLength >= 72_000 && highBytes.byteLength < 76_000)
  assert.ok(veryHighBytes.byteLength >= 120_000 && veryHighBytes.byteLength < 125_000)

  const ranged = await fetch(`${url}?quality=low`, { headers: { Range: 'bytes=20-49' } })
  assert.equal(ranged.status, 206)
  assert.equal(ranged.headers.get('content-range'), `bytes 20-49/${lowBytes.byteLength}`)
  assert.deepEqual(await ranged.arrayBuffer(), lowBytes.slice(20, 50))
  const invalid = await fetch(`${url}?quality=invalid`)
  assert.equal(invalid.status, 400)
  await invalid.arrayBuffer()
})
