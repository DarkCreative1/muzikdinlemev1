import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function prepareBackendFixture({ maxConcurrent = 1, maxPending = 1 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wavebox-root-tests-'))
  const downloadDir = path.join(root, 'downloads')
  fs.mkdirSync(downloadDir, { recursive: true })
  const emptyPath = (name) => path.join(root, name)
  Object.assign(process.env, {
    DB_PATH: path.join(root, 'isolated.sqlite'),
    DOWNLOADS_DIR: downloadDir,
    HOST: '127.0.0.1',
    PORT: '18081',
    NODE_ENV: 'test',
    USERPROFILE: root,
    HOME: root,
    TMP: root,
    TEMP: root,
    MAX_CACHE_BYTES: '20000000',
    MAX_DOWNLOAD_BYTES: '5000000',
    MAX_CONCURRENT_DOWNLOADS: String(maxConcurrent),
    MAX_PENDING_DOWNLOADS: String(maxPending),
    SC_CLIENT_ID: '',
    SC_COOKIE: '',
    SC_COOKIES_FILE: emptyPath('missing-soundcloud-cookies.txt'),
    DEEZER_ARL: '',
    DEEZER_ARL_FILE: emptyPath('missing-deezer-arl.txt'),
    YT_COOKIES_FILE: emptyPath('missing-youtube-cookies.txt'),
    YT_COOKIES_B64: 'bm90LWNvb2tpZXM=',
    YT_PROXY: '',
    PIPED_API_URL: '',
    PIPED_API_URLS: '',
    RAPIDAPI_KEY: '',
    SPOTIFY_CLIENT_ID: '',
    SPOTIFY_CLIENT_SECRET: '',
    D1_AUTH_API_URL: '',
    D1_AUTH_PROXY_KEY: '',
    R2_ENABLED: 'false',
    R2_WORKER_URL: '',
    R2_PROXY_KEY: '',
    R2_USAGE_FILE: path.join(root, 'r2-usage.json'),
    YT_DISABLE: '1',
    DZ_DISABLE: '1',
  })

  return {
    root,
    downloadDir,
    dbPath: process.env.DB_PATH,
    cleanup({ audioDownloader, db } = {}) {
      try { audioDownloader?.shutdown() } catch {}
      try { if (db?.open) db.close() } catch {}
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}
