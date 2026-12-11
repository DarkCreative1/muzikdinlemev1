import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const R2_MAX_STORAGE_BYTES = 8 * 1024 * 1024 * 1024
const R2_MAX_CLASS_A = 800_000
const R2_PROBE_TIMEOUT_MS = 5_000
const R2_STREAM_HEADER_TIMEOUT_MS = 10_000
const R2_STREAM_BODY_TIMEOUT_MS = 5 * 60_000
const R2_UPLOAD_TIMEOUT_MS = 30_000
const R2_DOWNLOAD_TIMEOUT_MS = 30_000
const R2_REJECTED_UPLOAD_STATUSES = new Set([400, 401, 403, 404, 405, 413, 415, 422, 429])

const enabled = () => process.env.R2_ENABLED === 'true' && Boolean(process.env.R2_WORKER_URL && process.env.R2_PROXY_KEY)
function workerObjectUrl(key) {
  const url = new URL(process.env.R2_WORKER_URL)
  const loopback = url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))
    || url.username || url.password || url.search || url.hash) {
    throw new Error('R2_WORKER_URL geçerli bir HTTPS servis adresi olmalı.')
  }
  url.pathname = url.pathname.replace(/\/+$/u, '') + '/internal/audio/' + encodeURIComponent(key)
  return url.href
}
const R2_KEY_EXTS = ['mp3', 'm4a', 'webm', 'opus', 'mp4', 'aac', 'wav']
const R2_KEY_RE = new RegExp(`^audio\\/[A-Za-z0-9_-]{1,128}\\.(${R2_KEY_EXTS.join('|')})$`, 'u')
const CONTENT_TYPE_BY_EXT = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
  webm: 'audio/webm', opus: 'audio/opus', wav: 'audio/wav',
}
const TRACK_ID_RE = /^[A-Za-z0-9_-]{1,128}$/u
const keyFor = (trackId, ext = 'mp3') => {
  const id = String(trackId || '')
  if (!TRACK_ID_RE.test(id) || !/^[a-z0-9]{1,8}$/iu.test(String(ext))) throw new Error('Geçersiz R2 medya anahtarı.')
  return `audio/${id}.${String(ext).toLowerCase()}`
}
const statePath = () => process.env.R2_USAGE_FILE
  ? path.resolve(process.env.R2_USAGE_FILE)
  : path.join(SERVER_DIR, 'r2-usage.json')

const currentUsageMonth = () => new Date().toISOString().slice(0, 7)

function readState(target) {
  let state
  try {
    state = JSON.parse(fs.readFileSync(target, 'utf8'))
  } catch (error) {
    if (error.code === 'ENOENT') return { month: currentUsageMonth(), classA: 0, storedBytes: 0 }
    throw new Error('R2 kota kaydı okunamadı.', { cause: error })
  }
  if (typeof state?.month !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/u.test(state.month)
    || !Number.isSafeInteger(state.classA) || state.classA < 0
    || !Number.isSafeInteger(state.storedBytes) || state.storedBytes < 0) {
    throw new Error('R2 kota kaydı geçersiz.')
  }
  return state
}
// Rename keeps readers from seeing an incomplete JSON document.
function writeState(target, state) {
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
  const fd = fs.openSync(tmp, 'wx', 0o600)
  try {
    try { fs.writeFileSync(fd, JSON.stringify(state, null, 2)) } finally { fs.closeSync(fd) }
    fs.renameSync(tmp, target)
  } finally {
    try { fs.unlinkSync(tmp) } catch {}
  }
}

function updateUsage(update) {
  const target = statePath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  // All local processes sharing this quota file acquire the same write lock.
  const lock = new Database(target + '.lock.db', { timeout: 250 })
  try {
    return lock.transaction(() => {
      const state = readState(target)
      const result = update(state)
      if (!result) return result
      writeState(target, state)
      return result
    }).immediate()
  } finally {
    lock.close()
  }
}

function refundUpload(bytes, reservationMonth) {
  try {
    updateUsage((state) => {
      if (state.month === reservationMonth) state.classA = Math.max(0, state.classA - 1)
      state.storedBytes = Math.max(0, state.storedBytes - bytes)
      return true
    })
  } catch { /* kota iadesi en iyi eforludur */ }
}

function reserveUpload(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return null
  return updateUsage((state) => {
    const month = currentUsageMonth()
    if (state.month > month) throw new Error('R2 kota kaydının ayı sistem saatinden ileride.')
    if (state.month < month) { state.month = month; state.classA = 0 }
    if (state.classA >= R2_MAX_CLASS_A || state.storedBytes + bytes > R2_MAX_STORAGE_BYTES) return null
    state.classA += 1
    state.storedBytes += bytes
    return month
  })
}

export async function uploadFile(trackId, filePath, contentType = '', keyExt = '', timeoutMs = R2_UPLOAD_TIMEOUT_MS) {
  if (!enabled()) return { enabled: false }
  const size = fs.statSync(filePath).size
  const ext = String(keyExt || path.extname(filePath).replace(/^\./u, '') || 'mp3').toLowerCase()
  const key = keyFor(trackId, R2_KEY_EXTS.includes(ext) ? ext : 'mp3')
  const url = workerObjectUrl(key)
  const reservationMonth = reserveUpload(size)
  if (!reservationMonth) throw new Error('R2 ücretsiz güvenlik bütçesi dolmak üzere; yeni yükleme durduruldu.')
  const type = contentType || CONTENT_TYPE_BY_EXT[ext] || 'application/octet-stream'
  // An interrupted request or gateway failure can occur after the remote object was written.
  const response = await fetch(url, {
    redirect: 'error',
    method: 'PUT', headers: { 'X-Wavebox-Proxy-Key': process.env.R2_PROXY_KEY, 'Content-Type': type, 'Content-Length': String(size) }, body: fs.createReadStream(filePath), duplex: 'half', signal: AbortSignal.timeout(Math.max(1, Number(timeoutMs) || R2_UPLOAD_TIMEOUT_MS)),
  })
  response.body?.cancel().catch(() => {})
  if (!response.ok) {
    if (R2_REJECTED_UPLOAD_STATUSES.has(response.status)) refundUpload(size, reservationMonth)
    throw new Error(`R2 yükleme hatası: ${response.status}`)
  }
  return { enabled: true, key, size }
}

export async function getObject(key, range = '', signal, { allowUnsatisfiable = false } = {}) {
  if (!enabled()) return null
  if (!R2_KEY_RE.test(String(key))) return null
  const url = workerObjectUrl(key)
  const headers = { 'X-Wavebox-Proxy-Key': process.env.R2_PROXY_KEY, 'Accept-Encoding': 'identity' }
  if (range) headers.Range = range
  const headerController = new AbortController()
  const timer = setTimeout(() => headerController.abort(), R2_STREAM_HEADER_TIMEOUT_MS)
  let response
  try {
    const signals = [headerController.signal, AbortSignal.timeout(R2_STREAM_BODY_TIMEOUT_MS)]
    if (signal) signals.push(signal)
    const requestSignal = AbortSignal.any(signals)
    response = await fetch(url, { headers, signal: requestSignal, redirect: 'error' })
  } finally {
    clearTimeout(timer)
  }
  const encoding = response.headers.get('content-encoding')?.trim().toLowerCase()
  if ((!encoding || encoding === 'identity') && response.body) {
    if (response.status === 200 || (range && response.status === 206)) return response
    if (response.status === 206) {
      // Some Worker versions send 206 even when they return the entire object.
      const fullRange = /^bytes 0-(\d+)\/(\d+)$/iu.exec(response.headers.get('content-range') || '')
      const size = Number(fullRange?.[2])
      const length = response.headers.get('content-length')
      if (Number.isSafeInteger(size) && size > 0 && Number(fullRange[1]) === size - 1
        && (length === null || length === String(size))) {
        const fullHeaders = new Headers(response.headers)
        fullHeaders.delete('content-range')
        fullHeaders.set('content-length', String(size))
        return new Response(response.body, { status: 200, headers: fullHeaders })
      }
    }
  }
  if (range && allowUnsatisfiable && response.status === 416) return response
  response.body?.cancel().catch(() => {})
  if (response.status === 404) return null
  throw new Error(`R2 nesnesi okunamadı (${response.status}).`)
}

// R2'de bu parçanın anahtarı var mı? Uzantılar paralel yoklanır (bytes=0-0),
// ilk bulunan kazanır, diğerleri iptal edilir. Yoksa null.
export async function probeR2(trackId, { timeoutMs = R2_PROBE_TIMEOUT_MS, excludeExt = '' } = {}) {
  if (!enabled()) return null
  let id = ''
  try { id = String(trackId || ''); keyFor(id) } catch { return null }
  const probeTimeoutMs = Number.isFinite(timeoutMs) ? Math.max(1, timeoutMs) : R2_PROBE_TIMEOUT_MS
  const skippedExt = String(excludeExt || '').replace(/^\./u, '').toLowerCase()
  const extensions = R2_KEY_EXTS.filter((ext) => ext !== skippedExt)
  if (!extensions.length) return null
  const controllers = extensions.map(() => new AbortController())
  const timers = new Set()
  const dispose = () => {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    for (const controller of controllers) try { controller.abort() } catch {}
  }
  const probe = (ext, index) => {
    let timer
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controllers[index].abort()
        reject(new Error('R2 extension probe timed out.'))
      }, probeTimeoutMs)
      timers.add(timer)
    })
    return Promise.race([
      getObject(keyFor(id, ext), 'bytes=0-0', controllers[index].signal),
      deadline,
    ]).then((response) => {
      if (!response) throw new Error('R2 object not found.')
      try { Promise.resolve(response.body?.cancel?.()).catch(() => {}) } catch {}
      dispose()
      return { ext, key: keyFor(id, ext) }
    }).finally(() => {
      if (timer) {
        clearTimeout(timer)
        timers.delete(timer)
      }
    })
  }
  try {
    return await Promise.any(extensions.map(probe))
  } catch {
    return null
  } finally {
    dispose()
  }
}

// Sihirli baytlardan gerçek kapsayıcıyı bulur (R2 anahtarındaki uzantı
// eski dosyalarda yanlış olabilir; yerel dosya adı doğru olur).
function sniffExt(head, fallbackExt) {
  const h = head || Buffer.alloc(0)
  if (h.length >= 4 && h[0] === 0x1A && h[1] === 0x45 && h[2] === 0xDF && h[3] === 0xA3) return 'webm'
  if (h.length >= 3 && h[0] === 0x49 && h[1] === 0x44 && h[2] === 0x33) return 'mp3'
  if (h.length >= 2 && h[0] === 0xFF && (h[1] & 0xE0) === 0xE0) return 'mp3'
  if (h.length >= 8 && h[4] === 0x66 && h[5] === 0x74 && h[6] === 0x79 && h[7] === 0x70) return 'm4a'
  if (h.length >= 4 && h[0] === 0x4F && h[1] === 0x67 && h[2] === 0x67 && h[3] === 0x53) return 'opus'
  if (h.length >= 4 && h[0] === 0x52 && h[1] === 0x49 && h[2] === 0x46 && h[3] === 0x46) return 'wav'
  return fallbackExt
}

// R2'deki parçayı yerel önbelleğe indirir. Yoksa null, sınır aşımında throw.
async function getObjectWithHeaderTimeout(key) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), R2_PROBE_TIMEOUT_MS)
  try { return { response: await getObject(key, '', controller.signal), controller } }
  finally { clearTimeout(timer) }
}

export async function fetchR2ToFile(trackId, destDir, maxBytes, preferredExtension = '', timeoutMs = R2_DOWNLOAD_TIMEOUT_MS) {
  let id = ''
  try { id = String(trackId || ''); keyFor(id) } catch { return null }
  const requestedExt = String(preferredExtension || '').replace(/^\./u, '').toLowerCase()
  const preferredExt = R2_KEY_EXTS.includes(requestedExt) ? requestedExt : ''
  let hit = null
  let full = null
  let bodyController = null
  if (preferredExt && enabled()) {
    const key = keyFor(id, preferredExt)
    try {
      const result = await getObjectWithHeaderTimeout(key)
      full = result.response
      bodyController = result.controller
    } catch { full = null }
    if (full?.ok && full.body) hit = { ext: preferredExt, key }
  }
  if (!hit) {
    hit = await probeR2(id, { excludeExt: preferredExt })
    if (!hit) return null
    const result = await getObjectWithHeaderTimeout(hit.key)
    full = result.response
    bodyController = result.controller
  }
  if (!full?.ok || !full.body) return null
  fs.mkdirSync(destDir, { recursive: true })
  const tmpPath = path.join(destDir, `${id}.r2part`)
  let received = 0
  let head = null
  const fd = fs.openSync(tmpPath, 'w')
  let reader
  const bodyTimer = setTimeout(() => {
    bodyController?.abort(new DOMException('R2 download body timed out.', 'TimeoutError'))
  }, Math.max(1, Number(timeoutMs) || R2_DOWNLOAD_TIMEOUT_MS))
  try {
    reader = full.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value?.length && (head?.length || 0) < 12) {
        const needed = 12 - (head?.length || 0)
        const prefix = Buffer.from(value.subarray(0, needed))
        head = head ? Buffer.concat([head, prefix]) : prefix
      }
      received += value.length
      if (received > maxBytes) {
        try { await reader.cancel() } catch {}
        throw new Error('Dosya izin verilen boyutu aşıyor.')
      }
      fs.writeSync(fd, value)
    }
  } catch (error) {
    try { await reader?.cancel() } catch {}
    try { fs.closeSync(fd) } catch {}
    fs.rmSync(tmpPath, { force: true })
    throw error
  } finally {
    clearTimeout(bodyTimer)
  }
  try { fs.closeSync(fd) } catch {}
  if (received <= 10_000) { fs.rmSync(tmpPath, { force: true }); return null }
  const ext = `.${sniffExt(head, hit.ext)}`
  const finalPath = path.join(destDir, `${id}${ext}`)
  try { fs.rmSync(finalPath, { force: true }) } catch {}
  fs.renameSync(tmpPath, finalPath)
  return finalPath
}

export { enabled as isR2Enabled, keyFor, R2_MAX_STORAGE_BYTES, R2_MAX_CLASS_A }
