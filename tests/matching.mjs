import assert from 'node:assert/strict'
import { prepareBackendFixture } from './helpers/backend-fixture.mjs'

const fixture = prepareBackendFixture()
const [{ audioDownloader, sanitizeFilename, pickBestCandidate }, { default: db }] = await Promise.all([
  import('../server/src/audioDownloader.js'),
  import('../server/src/db.js'),
])

try {
  const candidates = [
    { id: 'wrong-title', title: 'Sezen Aksu - Hadi Bakalım', duration: 180 },
    { id: 'wrong-version', title: 'Sezen Aksu - Gülümse Remix', duration: 180 },
    { id: 'exact', title: 'Sezen Aksu - Gülümse (Official Audio)', duration: 181 },
  ]
  assert.equal(pickBestCandidate(candidates, 'Sezen Aksu', 'Gülümse', 180, 'youtube')?.id, 'exact')
  const blockedVersion = pickBestCandidate([{ title: 'Sezen Aksu - Gülümse Remix', duration: 180 }], 'Sezen Aksu', 'Gülümse', 180, 'youtube')
  assert.equal(blockedVersion?._score, -999)

  const safeName = sanitizeFilename('../Artist: \u0000Song?.mp3')
  assert.equal(/[\\/:*?\u0000]/u.test(safeName), false)
  assert.ok(safeName.length <= 120)
  console.log('matching: exact track selection rejects wrong versions; filenames are sanitized')
} finally {
  fixture.cleanup({ audioDownloader, db })
}
