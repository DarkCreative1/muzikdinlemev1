import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const serverRoot = path.join(repoRoot, 'server')
const requireServer = createRequire(path.join(serverRoot, 'package.json'))
const SECRET_AND_UPSTREAM_ENV = [
  'D1_AUTH_API_URL', 'D1_AUTH_PROXY_KEY', 'DEEZER_ARL', 'DEEZER_ARL_FILE', 'PIPED_API_URL',
  'R2_ENABLED', 'R2_PROXY_KEY', 'R2_WORKER_URL', 'RAPIDAPI_KEY', 'SC_CLIENT_ID', 'SC_COOKIE',
  'SC_COOKIES_FILE', 'SPOTIFY_CLIENT_ID', 'SPOTIFY_CLIENT_SECRET', 'PIPED_API_URLS', 'YT_COOKIES_B64',
  'YT_COOKIES_FILE', 'YT_EXTRACTOR_ARGS', 'YT_PROXY',
]

async function reservePort() {
  const probe = net.createServer()
  await new Promise((resolve, reject) => {
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', resolve)
  })
  const { port } = probe.address()
  await new Promise((resolve, reject) => probe.close((error) => error ? reject(error) : resolve()))
  return port
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function stopChild(child) {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGTERM')
  const timedOut = await Promise.race([exited.then(() => false), wait(5_000).then(() => true)])
  if (timedOut && child.exitCode === null) {
    child.kill('SIGKILL')
    await Promise.race([exited, wait(1_000)])
  }
}

export async function startIsolatedServer({ extraEnv = {}, preloadFiles = [], ipc = false, captureOutput = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wavebox-api-tests-'))
  const downloadsDir = path.join(root, 'downloads')
  fs.mkdirSync(downloadsDir, { recursive: true })
  const port = await reservePort()
  const env = {
    PATH: process.env.PATH || '',
    SystemRoot: process.env.SystemRoot || '',
    ComSpec: process.env.ComSpec || '',
    NODE_ENV: 'test',
    WAVEBOX_LOAD_ENV_FILE: '0',
    HOME: root,
    USERPROFILE: root,
    TMP: root,
    TEMP: root,
    DB_PATH: path.join(root, 'isolated.sqlite'),
    DOWNLOADS_DIR: downloadsDir,
    R2_USAGE_FILE: path.join(root, 'r2-usage.json'),
    HOST: '127.0.0.1',
    PORT: String(port),
    MAX_CACHE_BYTES: String(64 * 1024 * 1024),
    MAX_DOWNLOAD_BYTES: String(2 * 1024 * 1024),
    MAX_CONCURRENT_DOWNLOADS: '1',
    MAX_PENDING_DOWNLOADS: '4',
    CORS_ORIGINS: '',
    YT_DISABLE: '1',
    DZ_DISABLE: '1',
    YT_COOKIES_B64: 'bm90LWNvb2tpZXM=',
    ...Object.fromEntries(SECRET_AND_UPSTREAM_ENV.map((key) => [key, ''])),
    SC_COOKIES_FILE: path.join(root, 'missing-soundcloud-cookies.txt'),
    DEEZER_ARL_FILE: path.join(root, 'missing-deezer-arl.txt'),
    ...extraEnv,
  }
  const args = [...preloadFiles.flatMap((file) => ['--import', pathToFileURL(file).href]), 'src/server.js']
  const stdio = ipc
    ? ['ignore', captureOutput ? 'pipe' : 'ignore', captureOutput ? 'pipe' : 'ignore', 'ipc']
    : ['ignore', captureOutput ? 'pipe' : 'ignore', captureOutput ? 'pipe' : 'ignore']
  const child = spawn(process.execPath, args, { cwd: serverRoot, env, stdio, windowsHide: true })
  let startupError = null
  let childOutput = ''
  if (captureOutput) {
    child.stdout.setEncoding('utf8').on('data', (chunk) => { childOutput += chunk })
    child.stderr.setEncoding('utf8').on('data', (chunk) => { childOutput += chunk })
  }
  child.once('error', (error) => { startupError = error })
  const baseUrl = `http://127.0.0.1:${port}`

  try {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      if (startupError) throw startupError
      if (child.exitCode !== null) throw new Error(`Isolated server exited with code ${child.exitCode}${childOutput ? `\n${childOutput}` : ''}`)
      try {
        const response = await fetch(`${baseUrl}/api/health`, { signal: AbortSignal.timeout(500) })
        if (response.status === 200) {
          await response.arrayBuffer()
          return {
            root,
            dbPath: env.DB_PATH,
            downloadsDir,
            baseUrl,
            child,
            getOutput: () => childOutput,
            async close() {
              await stopChild(child)
              fs.rmSync(root, { recursive: true, force: true })
            },
          }
        }
      } catch (error) {
        if (error?.name === 'TimeoutError') throw error
      }
      await wait(40)
    }
    throw new Error('Isolated Fastify server did not become healthy within 10 seconds')
  } catch (error) {
    await stopChild(child)
    fs.rmSync(root, { recursive: true, force: true })
    throw error
  }
}

export function openIsolatedDatabase(dbPath) {
  const Database = requireServer('better-sqlite3')
  const db = new Database(dbPath)
  db.pragma('busy_timeout = 5000')
  db.pragma('foreign_keys = ON')
  return db
}

export async function postJson(baseUrl, route, body, token = '') {
  const response = await fetch(`${baseUrl}${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  return { response, payload: await response.json().catch(() => ({})) }
}

export async function getJson(baseUrl, route, token = '') {
  const response = await fetch(`${baseUrl}${route}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  return { response, payload: await response.json().catch(() => ({})) }
}
