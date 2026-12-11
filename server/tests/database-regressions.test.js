import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'
import Database from 'better-sqlite3'

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dbModuleUrl = pathToFileURL(path.join(serverDir, 'src', 'db.js')).href

test('legacy playlist schema migrates idempotently when updated_at is missing', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'wavebox-db-regression-'))
  const dbPath = path.join(tempDir, 'legacy.sqlite')

  try {
    const legacyDb = new Database(dbPath)
    legacyDb.exec(`
      CREATE TABLE tracks (
        id TEXT PRIMARY KEY, spotify_id TEXT, title TEXT NOT NULL, artist TEXT NOT NULL,
        album TEXT, duration INTEGER DEFAULT 0, cover_url TEXT, file_path TEXT,
        file_name TEXT, file_size INTEGER DEFAULT 0, is_downloaded INTEGER DEFAULT 0,
        play_count INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        last_played_at TEXT
      );
      CREATE TABLE favorites (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL UNIQUE,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL,
        played_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        cover_url TEXT DEFAULT '',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE playlist_tracks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        playlist_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        UNIQUE(playlist_id, track_id)
      );
      INSERT INTO tracks(id,title,artist) VALUES('legacy-track','Legacy track','Legacy artist');
      INSERT INTO favorites(track_id) VALUES('legacy-track');
      INSERT INTO history(track_id,played_at) VALUES('legacy-track','2020-01-02 03:04:05');
      INSERT INTO playlists(id,name,created_at) VALUES('legacy-playlist','Legacy playlist','2020-01-02 03:04:05');
      INSERT INTO playlist_tracks(playlist_id,track_id,position) VALUES('legacy-playlist','legacy-track',0);
    `)
    legacyDb.close()

    const childScript = `
      const { default: db, initDb } = await import(${JSON.stringify(dbModuleUrl)});
      const { ensureUserRecord, createPlaylist } = await import(${JSON.stringify(dbModuleUrl)});
      initDb();
      const playlistColumns = db.prepare('PRAGMA table_info(playlists)').all().map(({ name }) => name);
      const playlist = db.prepare('SELECT * FROM playlists WHERE id = ?').get('legacy-playlist');
      const archivedFavorite = db.prepare('SELECT * FROM favorites_legacy WHERE track_id = ?').get('legacy-track');
      const archivedFavoriteCount = db.prepare('SELECT COUNT(*) AS count FROM favorites_legacy').get().count;
      ensureUserRecord({ id: 'test-user', email: 'test@example.invalid', display_name: 'Test User' });
      const newPlaylist = createPlaylist({ userId: 'test-user', name: 'New playlist' });
      initDb();
      const secondRunArchivedFavoriteCount = db.prepare('SELECT COUNT(*) AS count FROM favorites_legacy').get().count;
      db.close();
      console.log(JSON.stringify({ playlistColumns, playlist, newPlaylist, archivedFavorite, archivedFavoriteCount, secondRunArchivedFavoriteCount }));
    `

    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: serverDir,
      env: { ...process.env, DB_PATH: dbPath },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const migrated = JSON.parse(stdout.trim().split(/\r?\n/).at(-1))

    assert.ok(migrated.playlistColumns.includes('user_id'))
    assert.ok(migrated.playlistColumns.includes('updated_at'))
    assert.equal(migrated.playlist.id, 'legacy-playlist')
    assert.equal(migrated.playlist.created_at, '2020-01-02 03:04:05')
    assert.equal(migrated.playlist.updated_at, migrated.playlist.created_at)
    assert.ok(Date.parse(migrated.newPlaylist.updated_at) > Date.parse(migrated.playlist.updated_at))
    assert.equal(migrated.archivedFavorite.track_id, 'legacy-track')
    assert.equal(migrated.archivedFavoriteCount, 1)
    assert.equal(migrated.secondRunArchivedFavoriteCount, 1)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

test('expired login sessions are pruned when the database initializes', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'wavebox-session-pruning-'))
  const dbPath = path.join(tempDir, 'sessions.sqlite')

  try {
    const childScript = `
      const { default: db, initDb, ensureUserRecord, createSession, getUserBySession } = await import(${JSON.stringify(dbModuleUrl)});
      ensureUserRecord({ id: 'session-user', email: 'session@example.invalid', display_name: 'Session User' });
      const validSession = createSession('session-user');
      createSession('session-user', -60_000);
      const before = db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count;
      initDb();
      const after = db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count;
      const validUser = getUserBySession(validSession.token);
      db.close();
      console.log(JSON.stringify({ before, after, validUserId: validUser?.id }));
    `

    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: serverDir,
      env: { ...process.env, DB_PATH: dbPath },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1))

    assert.equal(result.before, 2)
    assert.equal(result.after, 1, 'expired sessions should be removed while a valid session is preserved')
    assert.equal(result.validUserId, 'session-user')
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})
