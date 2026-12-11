import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_START_TIMEOUT_MS = 25_000
const MAX_START_TIMEOUT_MS = 5 * 60_000
const HEALTH_RETRY_MS = 150
const STOP_TIMEOUT_MS = 3_000
const CHILD_ENV_NAMES = new Set([
  'PATH', 'PATHEXT', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'SYSTEMROOT', 'WINDIR', 'SYSTEMDRIVE',
  'TEMP', 'TMP', 'TMPDIR', 'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'LANG', 'LC_ALL',
  'ELECTRON_RUN_AS_NODE', 'YTDLM_JS_ENTRY', 'YTDLM_NODE_BIN',
  'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
  'YTDLM_API_KEY', 'YTDLM_CONFIG_DIR', 'YTDLM_TV_TOKEN', 'YTDLM_YOUTUBE_COOKIE_FILE', 'YTDLM_OAUTH_CLIENT_ID', 'YTDLM_OAUTH_CLIENT_SECRET',
  'YTDLM_FFMPEG', 'FFMPEG_PATH', 'RUST_LOG', 'RUST_BACKTRACE',
])

export function parseRustGatewayStartTimeout(value) {
  const raw = String(value ?? '').trim()
  if (!raw) return DEFAULT_START_TIMEOUT_MS
  const timeout = Number(raw)
  return Number.isSafeInteger(timeout) && timeout > 0 && timeout <= MAX_START_TIMEOUT_MS
    ? timeout
    : DEFAULT_START_TIMEOUT_MS
}

function normalizeBaseUrl(value) {
  try {
    const url = new URL(String(value || '').trim())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return ''
    return url.toString().replace(/\/$/u, '')
  } catch {
    return ''
  }
}

export function rustGatewayEndpointUrl(baseUrl, endpoint) {
  const url = new URL(baseUrl)
  const prefix = url.pathname.replace(/\/+$/u, '')
  url.pathname = `${prefix}/${String(endpoint).replace(/^\/+/, '')}`
  return url
}

async function findFreePort(host) {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, resolve)
  })
  const address = server.address()
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  if (!address || typeof address === 'string') throw new Error('Could not reserve a local port for the Rust audio service.')
  return address.port
}

function resolveBinary(env) {
  const configured = String(env.YTDLM_RUST_BIN || '').trim()
  if (configured) {
    if (!fs.existsSync(configured)) throw new Error(`Rust ytdlm binary was not found at YTDLM_RUST_BIN: ${configured}`)
    return configured
  }

  const executable = process.platform === 'win32' ? 'ytdlm.exe' : 'ytdlm'
  const candidates = [
    path.resolve(moduleDirectory, 'bin', executable),
    path.resolve(moduleDirectory, '../../ytdlm-rust/target/release', executable),
    path.resolve(moduleDirectory, '../../target/release', executable),
    path.resolve(moduleDirectory, '../../../ytdlm-rust/target/release', executable),
  ]
  const pathEntries = String(env.PATH || env.Path || '').split(path.delimiter)
    .map((directory) => directory.trim().replace(/^"|"$/g, ''))
    .filter((directory) => path.isAbsolute(directory))
  candidates.push(...pathEntries.map((directory) => path.join(directory, executable)))
  return candidates.find((candidate) => fs.existsSync(candidate))
}

function resolveCommand(env, binaryResolver) {
  const configuredEntry = String(env.YTDLM_JS_ENTRY || '').trim()
  const binary = configuredEntry ? undefined : binaryResolver(env)
  if (binary) return { executable: binary, argsPrefix: [] }

  const jsEntrypoint = configuredEntry || path.resolve(moduleDirectory, '../../ytdlm-rust/bin/ytdlm.js')
  if (!fs.existsSync(jsEntrypoint)) {
    if (configuredEntry) throw new Error(`ytdlm JavaScript entry point was not found: ${jsEntrypoint}`)
    throw new Error('ytdlm was not found. Build it with npm run ytdlm:build or configure YTDLM_RUST_BIN.')
  }
  return {
    executable: String(env.YTDLM_NODE_BIN || process.execPath).trim(),
    argsPrefix: [jsEntrypoint],
  }
}

function parsePort(value) {
  const raw = String(value || '').trim()
  if (!raw) return 0
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('YTDLM_RUST_PORT must be an integer between 1 and 65535.')
  return port
}

export function createRustYtdlmGateway({
  env = process.env,
  spawnProcess = spawn,
  fetchImpl = (...args) => fetch(...args),
  reservePort = findFreePort,
  binaryResolver = resolveBinary,
  startTimeoutMs = parseRustGatewayStartTimeout(env.YTDLM_RUST_START_TIMEOUT_MS),
  stopTimeoutMs = STOP_TIMEOUT_MS,
} = {}) {
  let baseUrl = ''
  let child = null
  let childExit = null
  let childError = null
  let childStderr = ''
  let starting = null
  let ownsChild = false
  let startGeneration = 0

  async function healthCheck(url) {
    const headers = env.YTDLM_API_KEY ? { 'x-api-key': env.YTDLM_API_KEY } : undefined
    const response = await fetchImpl(rustGatewayEndpointUrl(url, 'health'), { headers, redirect: 'error', signal: AbortSignal.timeout(1_000) })
    if (response.body) await response.body.cancel().catch(() => {})
    return response.ok
  }

  async function waitForHealth(url) {
    const deadline = Date.now() + startTimeoutMs
    let lastError = null
    while (Date.now() < deadline) {
      if (childError) throw childError
      if (childExit) {
        throw new Error(`Rust ytdlm serve exited before becoming ready (code ${childExit.code ?? 'unknown'}, signal ${childExit.signal ?? 'none'}).${childStderr ? ` ${childStderr.trim()}` : ''}`)
      }
      try {
        if (await healthCheck(url)) return
        lastError = new Error('Rust ytdlm health endpoint returned an unsuccessful status.')
      } catch (error) {
        lastError = error
      }
      await new Promise((resolve) => setTimeout(resolve, HEALTH_RETRY_MS))
    }
    throw new Error(`Rust ytdlm serve did not become healthy within ${startTimeoutMs} ms.${childStderr ? ` ${childStderr.trim()}` : ''}${lastError ? ` Last health error: ${lastError.message}` : ''}`)
  }

  async function startLocal(generation) {
    const host = String(env.YTDLM_RUST_HOST || '127.0.0.1').trim()
    const configuredPort = parsePort(env.YTDLM_RUST_PORT)
    const port = configuredPort || await reservePort(host)
    if (generation !== startGeneration) throw new Error('Rust ytdlm startup was cancelled.')
    const command = resolveCommand(env, binaryResolver)
    const url = `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${port}`
    childStderr = ''
    childError = null
    childExit = null

    const args = [...command.argsPrefix, 'serve', '--host', host, '--port', String(port)]
    if (env.YTDLM_RUST_AUTH !== '1') args.push('--guest')
    args.push('--quiet')

    child = spawnProcess(command.executable, args, {
      env: {
        ...Object.fromEntries(Object.entries(env).filter(([name]) => CHILD_ENV_NAMES.has(name.toUpperCase()))),
        YTDLM_HOST: host,
        YTDLM_PORT: String(port),
      },
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    })
    ownsChild = true
    child.once('error', (error) => { childError = error })
    child.once('exit', (code, signal) => { childExit = { code, signal } })
    child.stderr?.on('data', (chunk) => {
      childStderr = `${childStderr}${String(chunk)}`.slice(-8_000)
    })

    try {
      await waitForHealth(url)
      if (generation !== startGeneration) throw new Error('Rust ytdlm startup was cancelled.')
      baseUrl = url
      return baseUrl
    } catch (error) {
      await stop()
      throw new Error(`Unable to start ytdlm serve using "${command.executable}": ${error.message}`)
    }
  }

  async function start() {
    const configuredUrl = String(env.YTDLM_RUST_GATEWAY_URL || '').trim()
    if (configuredUrl) {
      const externalUrl = normalizeBaseUrl(configuredUrl)
      if (!externalUrl) throw new Error('YTDLM_RUST_GATEWAY_URL must be an http(s) URL without credentials, query, or fragment.')
      const endpoint = new URL(externalUrl)
      if (env.YTDLM_API_KEY && endpoint.protocol === 'http:' && !['127.0.0.1', '[::1]'].includes(endpoint.hostname)) {
        throw new Error('YTDLM_RUST_GATEWAY_URL must use HTTPS when sending an API key outside loopback.')
      }
      if (baseUrl !== externalUrl || ownsChild) {
        if (ownsChild) await stop()
        await waitForHealth(externalUrl)
        baseUrl = externalUrl
        ownsChild = false
      }
      return externalUrl
    }

    if (baseUrl && ownsChild && child && !childExit && !childError) return baseUrl
    if (starting) return starting
    starting = startLocal(startGeneration)
    try {
      return await starting
    } finally {
      starting = null
    }
  }

  async function stop() {
    startGeneration += 1
    const previousChild = child
    const shouldStop = ownsChild && previousChild
    ownsChild = false
    baseUrl = ''
    child = null
    if (!shouldStop || childExit) return

    const exited = new Promise((resolve) => previousChild.once('exit', resolve))
    try { previousChild.kill('SIGTERM') } catch {}
    const didExit = await Promise.race([
      exited.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), stopTimeoutMs)),
    ])
    if (!didExit) {
      try { previousChild.kill('SIGKILL') } catch {}
      await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 500))])
    }
  }

  return {
    start,
    stop,
    get url() { return baseUrl || normalizeBaseUrl(env.YTDLM_RUST_GATEWAY_URL) },
    get ownsProcess() { return ownsChild },
  }
}

export const rustYtdlmGateway = createRustYtdlmGateway()
