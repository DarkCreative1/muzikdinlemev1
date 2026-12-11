import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import crypto from 'node:crypto'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import test from 'node:test'

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dbModuleUrl = pathToFileURL(path.join(serverDir, 'src', 'db.js')).href

test('external auth records do the same password-hash work as unknown emails', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'wavebox-auth-timing-'))
  const dbPath = path.join(tempDir, 'auth.sqlite')

  try {
    const childScript = `
      import crypto from 'node:crypto';
      let scryptCalls = 0;
      const originalScrypt = crypto.scrypt;
      crypto.scrypt = (...args) => { scryptCalls += 1; return originalScrypt(...args); };
      const { default: db, ensureUserRecord, verifyUser } = await import(${JSON.stringify(dbModuleUrl)});
      ensureUserRecord({ id: 'external-user', email: 'proxy-user@example.invalid', display_name: 'Proxy User' });
      const beforeExisting = scryptCalls;
      await verifyUser('proxy-user@example.invalid', 'incorrect-password');
      const existingHashWork = scryptCalls - beforeExisting;
      const beforeMissing = scryptCalls;
      await verifyUser('missing-user@example.invalid', 'incorrect-password');
      const missingHashWork = scryptCalls - beforeMissing;
      db.close();
      console.log(JSON.stringify({ existingHashWork, missingHashWork }));
    `

    const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: serverDir,
      env: { ...process.env, DB_PATH: dbPath },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const result = JSON.parse(stdout.trim().split(/\r?\n/).at(-1))

    assert.equal(result.existingHashWork, result.missingHashWork, 'bad-format stored hashes must still perform dummy scrypt work')
    assert.equal(result.missingHashWork, 1)
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

test('a session with an invalid stored expiration is revoked', () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'wavebox-auth-expiry-'))
  const dbPath = path.join(tempDir, 'auth.sqlite')

  try {
    const childScript = `
      import assert from 'node:assert/strict';
      import crypto from 'node:crypto';
      const { default: db, createSession, ensureUserRecord, getUserBySession } = await import(${JSON.stringify(dbModuleUrl)});
      const user = { id: 'expiry-fixture-user', email: 'expiry@example.invalid' };
      ensureUserRecord(user);
      const { token } = createSession(user.id);
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      assert.equal(getUserBySession(token)?.id, user.id);
      db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run('invalid date', tokenHash);
      assert.equal(getUserBySession(token), null);
      assert.equal(db.prepare('SELECT 1 FROM sessions WHERE token_hash = ?').get(tokenHash), undefined);
      db.close();
    `

    execFileSync(process.execPath, ['--input-type=module', '-e', childScript], {
      cwd: serverDir,
      env: { ...process.env, DB_PATH: dbPath },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
  } finally {
    rmSync(tempDir, { recursive: true, force: true })
  }
})
