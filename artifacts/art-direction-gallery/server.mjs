import http from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const galleryRoot = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(galleryRoot, '../..')
const port = Number(process.env.WAVEBOX_PREVIEW_PORT || 8765)
const catalogOrigin = 'http://127.0.0.1:8001'
const catalogRoutes = new Set(['/api/trending', '/api/search'])
const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
}

http.createServer(async (request, response) => {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' }).end()
    return
  }

  const url = new URL(request.url, 'http://127.0.0.1')
  if (catalogRoutes.has(url.pathname)) {
    try {
      const upstream = await fetch(catalogOrigin + url.pathname + url.search, { signal: AbortSignal.timeout(25_000) })
      const body = await upstream.text()
      response.writeHead(upstream.status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(request.method === 'HEAD' ? undefined : body)
    } catch {
      response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ detail: 'Katalog bağlantısı kurulamadı.' }))
    }
    return
  }
  const pathname = decodeURIComponent(url.pathname)
  const isFont = pathname.startsWith('/dist/assets/') && pathname.endsWith('.woff2')
  const relativePath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  const base = isFont ? path.resolve(projectRoot, 'dist/assets') : galleryRoot
  const target = path.resolve(base, isFont ? path.basename(relativePath) : relativePath)

  if (!target.startsWith(`${base}${path.sep}`) && target !== base) {
    response.writeHead(403).end('Forbidden')
    return
  }

  try {
    const body = await readFile(target)
    response.writeHead(200, {
      'Content-Type': contentTypes[path.extname(target)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    if (request.method === 'HEAD') response.end()
    else response.end(body)
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found')
  }
}).listen(port, '127.0.0.1', () => {
  process.stdout.write(`Wavebox direction gallery at http://127.0.0.1:${port}/\n`)
})
