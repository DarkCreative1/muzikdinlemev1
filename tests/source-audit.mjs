import assert from 'node:assert/strict'
import { prepareBackendFixture } from './helpers/backend-fixture.mjs'

const fixture = prepareBackendFixture()
const { default: db, createUser, createPlaylist, getPlaylist } = await import('../server/src/db.js')

try {
  assert.equal(process.env.YT_DISABLE, '1', 'backend fixtures must disable YouTube downloads using the downloader flag contract')
  assert.equal(process.env.DZ_DISABLE, '1', 'backend fixtures must disable Deezer downloads using the downloader flag contract')
  assert.equal(String(db.pragma('journal_mode', { simple: true })).toLowerCase(), 'wal')
  assert.equal(db.pragma('foreign_keys', { simple: true }), 1)
  assert.equal(db.pragma('busy_timeout', { simple: true }), 5000)

  const user = await createUser({ email: 'audit@example.test', password: 'safe-test-password', displayName: 'Audit' })
  const hostileName = "Playlist'); DROP TABLE users; --"
  const playlist = createPlaylist({ userId: user.id, name: hostileName })
  assert.equal(getPlaylist(playlist.id, user.id).name, hostileName)
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM users').get().count, 1)
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type='table' AND name='users'").get().count, 1)

  console.log('source-audit: SQLite pragmas, foreign keys, and parameterized playlist input passed')
} finally {
  fixture.cleanup({ db })
}
