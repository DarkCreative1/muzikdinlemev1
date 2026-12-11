import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// Minimal .env yükleyici (dotenv bağımlılığı yok). Dosya yoksa sessizce geçer;
// zaten set edilmiş ortam değişkenleri asla ezilmez (test ortamı için kritik).
try {
  if (process.env.NODE_ENV !== 'test' && process.env.WAVEBOX_LOAD_ENV_FILE !== '0') {
    const defaultEnvPath = path.join(__dirname, '..', '.env')
    const configuredEnvPath = String(process.env.WAVEBOX_ENV_FILE || '').trim()
    const envPaths = configuredEnvPath
      ? [path.resolve(configuredEnvPath), defaultEnvPath]
      : [defaultEnvPath]

    for (const envPath of new Set(envPaths)) {
      if (!fs.existsSync(envPath)) continue
      for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
        const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
        if (m && !m[1].startsWith('#') && process.env[m[1]] === undefined) {
          process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
        }
      }
    }
  }
} catch {}

export const SERVER_DIR = path.resolve(__dirname, '..')
export const DB_PATH = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(SERVER_DIR, 'spotify_data.db')
export const DOWNLOADS_DIR = process.env.DOWNLOADS_DIR
  ? path.resolve(process.env.DOWNLOADS_DIR)
  : path.join(SERVER_DIR, 'downloads')
export const FRONTEND_DIST = path.resolve(SERVER_DIR, '..', 'dist')
// 8000 bazı yerel geliştirme araçları tarafından sık kullanılıyor; uygulama
// varsayılan olarak ayrı bir portta açılır. PORT ile canlı ortamda değiştirilebilir.
export const PORT = (() => {
  const raw = String(process.env.PORT || '8001').trim()
  const n = Number(raw)
  const allowEphemeralPort = process.env.WAVEBOX_DESKTOP === '1'
  if (!Number.isInteger(n) || n < (allowEphemeralPort ? 0 : 1) || n > 65535) {
    console.error(`[config] Geçersiz PORT="${raw}". ${allowEphemeralPort ? '0-65535' : '1-65535'} arasında tam sayı olmalı.`)
    process.exit(1)
  }
  return n
})()
// Ağ arayüzlerine istemeden açılmamak yerine IPv6 dahil tüm arayüzlerde
// dinlemek için '::' varsayılandır (dual-stack: IPv4 + IPv6).
// Sadece IPv4 loopback istenirse HOST=127.0.0.1, sadece IPv6 loopback için HOST=::1 verin.
export const HOST = process.env.HOST || '::'
export const MAX_SEARCH_LIMIT = 50
export const MAX_HISTORY_LIMIT = 100
export function parseBoundedInteger(value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const text = String(value ?? '').trim()
  if (!text) return fallback
  const parsed = Number(text)
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) return fallback
  return parsed
}

export const MAX_LIBRARY_LIMIT = parseBoundedInteger(process.env.MAX_LIBRARY_LIMIT, 500, { min: 1, max: 10_000 })
export const MAX_CONCURRENT_DOWNLOADS = parseBoundedInteger(process.env.MAX_CONCURRENT_DOWNLOADS, 3, { min: 1, max: 1000 })
const defaultPendingDownloads = Math.min(Math.max(20, MAX_CONCURRENT_DOWNLOADS * 20), 1000)
const parsedPendingDownloads = parseBoundedInteger(process.env.MAX_PENDING_DOWNLOADS, null, { min: 0 })
export const MAX_PENDING_DOWNLOADS = parsedPendingDownloads === null
  ? defaultPendingDownloads
  : Math.min(Math.max(parsedPendingDownloads, 1), 1000)
export const SEARCH_CACHE_TTL_MS = parseBoundedInteger(process.env.SEARCH_CACHE_TTL_MS, 60 * 1000)
export const TRENDING_CACHE_TTL_MS = parseBoundedInteger(process.env.TRENDING_CACHE_TTL_MS, 15 * 60 * 1000)
export const MAX_DOWNLOAD_BYTES = parseBoundedInteger(process.env.MAX_DOWNLOAD_BYTES, 100 * 1024 * 1024, { min: 1 })
export const MAX_CACHE_BYTES = parseBoundedInteger(process.env.MAX_CACHE_BYTES, 2 * 1024 * 1024 * 1024, { min: 1 })
export const SOUNDCLOUD_CLIENT_ID = process.env.SC_CLIENT_ID || ''
export const SOUNDCLOUD_COOKIE = process.env.SC_COOKIE || ''
const DEFAULT_SC_COOKIES_FILE = path.join(SERVER_DIR, 'soundcloud-cookies.txt')
export const SOUNDCLOUD_COOKIES_FILE = SOUNDCLOUD_COOKIE
  ? ''
  : (process.env.SC_COOKIES_FILE
      ? path.resolve(process.env.SC_COOKIES_FILE)
      : (fs.existsSync(DEFAULT_SC_COOKIES_FILE) ? DEFAULT_SC_COOKIES_FILE : ''))
export const DEEZER_ARL = process.env.DEEZER_ARL || ''
const DEFAULT_DZ_ARL_FILE = path.join(SERVER_DIR, 'deezer-arl.txt')
export const DEEZER_ARL_FILE = DEEZER_ARL
  ? ''
  : (process.env.DEEZER_ARL_FILE
      ? path.resolve(process.env.DEEZER_ARL_FILE)
      : (fs.existsSync(DEFAULT_DZ_ARL_FILE) ? DEFAULT_DZ_ARL_FILE : ''))

// Piped (üçüncü parti YouTube API'si): hesap/çerez gerektirmez, hızlı kaynak ve yedek.
// Varsayılan kapalıdır; güvenilir uç noktaları PIPED_API_URLS'e virgülle ayırarak
// verin. Eski PIPED_API_URL ayarı da geriye dönük desteklenir.
export const PIPED_API_URL = String(process.env.PIPED_API_URL || '').replace(/\/+$/u, '')
export const PIPED_API_URLS = [...new Set([
  ...String(process.env.PIPED_API_URLS || '').split(/[\s,;]+/u),
  PIPED_API_URL,
].map((url) => url.trim().replace(/\/+$/u, '')).filter(Boolean))]

try {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })
  fs.mkdirSync(DOWNLOADS_DIR, { recursive: true })
} catch (error) {
  console.error(`[config] Veri dizinleri oluşturulamadı: ${error?.message || error}`)
  console.error(`[config] DB_PATH=${DB_PATH} DOWNLOADS_DIR=${DOWNLOADS_DIR} — yazma iznini ve yolu kontrol edin.`)
  process.exit(1)
}
