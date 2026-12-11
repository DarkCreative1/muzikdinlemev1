const { app, BrowserWindow } = require('electron')
const { createServer } = require('node:http')
const assert = require('node:assert/strict')
const { secureWindow } = require('../electron/security.cjs')

app.setPath('userData', require('node:fs').mkdtempSync(require('node:path').join(app.getPath('temp'), 'wavebox-smoke-')))
setTimeout(() => app.exit(2), 15000)
app.whenReady().then(async () => {
  const server = createServer((req, res) => {
    if (req.url === '/redirect') res.writeHead(302, { Location: 'http://localhost:' + server.address().port + '/' })
    res.end('<title>Wavebox</title>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
  secureWindow(win.webContents, url)
  await win.loadURL(url)
  assert.equal(win.webContents.getTitle(), 'Wavebox')
  let blocked = false
  win.webContents.on('will-redirect', event => { blocked = event.defaultPrevented })
  await win.loadURL(url + '/redirect').catch(() => {})
  assert.equal(blocked, true)
  console.log('Sandboxed page loaded and cross-origin redirect blocked')
  app.exit(0)
}).catch(error => {
  console.error(error)
  app.exit(1)
})
