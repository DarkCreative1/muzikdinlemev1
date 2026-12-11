const { app, BrowserWindow, dialog, shell } = require('electron')
const { fork } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { secureWindow, trustedServer } = require('./security.cjs')

const API_START_TIMEOUT_MS = 45_000
const API_SHUTDOWN_TIMEOUT_MS = 5_000
const APP_ORIGIN_HOST = '127.0.0.1'
const DEFAULT_SERVER_URL = 'https://darkcreative.xyz'

app.setName('Wavebox')
const userDataPath = app.getPath('userData')
fs.mkdirSync(userDataPath, { recursive: true })

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  let mainWindow = null
  let backendProcess = null
  let backendUrl = ''
  let isStopping = false
  let shutdownPromise = null
  const recentBackendOutput = []

  function writeStartupLog(event, details = {}) {
    try {
      fs.appendFileSync(
        path.join(userDataPath, 'startup.log'),
        `${new Date().toISOString()} ${event} ${JSON.stringify(details)}\n`,
        'utf8',
      )
    } catch {}
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  async function waitForBackend(destination) {
    const healthUrl = new URL('/api/health', destination)
    const deadline = Date.now() + 5_000
    let lastError

    while (Date.now() < deadline) {
      try {
        const response = await fetch(healthUrl, { signal: AbortSignal.timeout(1_000) })
        if (response.ok) {
          if (response.body) await response.body.cancel().catch(() => {})
          return
        }
        lastError = new Error(`Health endpoint returned HTTP ${response.status}.`)
        if (response.body) await response.body.cancel().catch(() => {})
      } catch (error) {
        lastError = error
      }
      await delay(100)
    }

    throw new Error(`Backend health check failed: ${lastError instanceof Error ? lastError.message : String(lastError)}`)
  }

  function rememberBackendOutput(chunk) {
    recentBackendOutput.push(String(chunk).trim())
    while (recentBackendOutput.length > 12) recentBackendOutput.shift()
    if (!app.isPackaged) process.stdout.write(String(chunk))
  }

  function backendErrorDetails() {
    return recentBackendOutput.filter(Boolean).join('\n').slice(-3000)
  }

  function getResourceRoot() {
    return app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..')
  }

  function getBackendEnvironment() {
    const resourceRoot = getResourceRoot()
    const serverHost = app.isPackaged ? APP_ORIGIN_HOST : '::1'
    const defaultPort = app.isPackaged ? '0' : (process.env.PORT || '8001')
    const environment = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      WAVEBOX_DESKTOP: '1',
      HOST: serverHost,
      PORT: defaultPort,
      DB_PATH: path.join(userDataPath, 'spotify_data.db'),
      DOWNLOADS_DIR: path.join(userDataPath, 'downloads'),
      R2_USAGE_FILE: path.join(userDataPath, 'r2-usage.json'),
      YTDLM_CONFIG_DIR: path.join(userDataPath, 'ytdlm'),
    }

    if (app.isPackaged) {
      environment.NODE_ENV = 'production'
      environment.WAVEBOX_ENV_FILE = path.join(userDataPath, '.env')
      environment.YTDLM_JS_ENTRY = path.join(resourceRoot, 'ytdlm-rust', 'bin', 'ytdlm.js')
      environment.YTDLM_NODE_BIN = process.execPath
      environment.FFMPEG_PATH = path.join(resourceRoot, 'ffmpeg', 'bin', 'ffmpeg.exe')
    } else {
      environment.YTDLM_JS_ENTRY = path.join(resourceRoot, 'ytdlm-rust', 'bin', 'ytdlm.js')
      environment.YTDLM_NODE_BIN = process.execPath
      const userConfigPath = path.join(userDataPath, '.env')
      if (fs.existsSync(userConfigPath)) environment.WAVEBOX_ENV_FILE = userConfigPath
      const localFfmpegPath = path.join(resourceRoot, 'desktop-resources', 'ffmpeg', 'bin', 'ffmpeg.exe')
      if (fs.existsSync(localFfmpegPath)) environment.FFMPEG_PATH = localFfmpegPath
    }

    return environment
  }

  function startBackend() {
    const resourceRoot = getResourceRoot()
    const entrypoint = path.join(resourceRoot, 'server', 'src', 'server.js')

    return new Promise((resolve, reject) => {
      let ready = false
      const child = fork(entrypoint, [], {
        cwd: resourceRoot,
        env: getBackendEnvironment(),
        execArgv: [],
        silent: true,
        windowsHide: true,
      })
      backendProcess = child

      const timeout = setTimeout(() => {
        if (ready) return
        ready = true
        reject(new Error(`Yerel müzik servisi ${API_START_TIMEOUT_MS / 1000} saniyede hazır olmadı.${backendErrorDetails() ? `\n\n${backendErrorDetails()}` : ''}`))
      }, API_START_TIMEOUT_MS)

      child.stdout?.on('data', rememberBackendOutput)
      child.stderr?.on('data', rememberBackendOutput)
      child.on('message', (message) => {
        if (message?.type === 'startup-error') {
          if (ready) return
          ready = true
          clearTimeout(timeout)
          reject(new Error(message.message || 'Yerel müzik servisi başlatılamadı.'))
          return
        }
        if (message?.type !== 'ready' || !Number.isInteger(message.port) || message.port < 1 || message.port > 65_535) return

        if (!ready) {
          ready = true
          clearTimeout(timeout)
          const host = String(message.host || APP_ORIGIN_HOST)
          const displayHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
          backendUrl = `http://${displayHost}:${message.port}`
          writeStartupLog('backend-ready', { pid: child.pid, url: backendUrl })
          resolve(backendUrl)
        }
      })
      child.once('error', (error) => {
        if (ready) return
        ready = true
        clearTimeout(timeout)
        reject(error)
      })
      child.once('exit', (code, signal) => {
        if (!ready) {
          ready = true
          clearTimeout(timeout)
          reject(new Error(`Yerel müzik servisi başlatılamadı (kod ${code ?? 'yok'}, sinyal ${signal ?? 'yok'}).${backendErrorDetails() ? `\n\n${backendErrorDetails()}` : ''}`))
          return
        }
        if (!isStopping) {
          dialog.showErrorBox('Wavebox servisi durdu', 'Yerel müzik servisi beklenmedik şekilde kapandı. Wavebox yeniden başlatılmalı.')
          app.quit()
        }
      })
    })
  }

  function stopBackend() {
    if (shutdownPromise) return shutdownPromise
    shutdownPromise = (async () => {
      const child = backendProcess
      if (!child || child.exitCode !== null || child.signalCode !== null) return

      const exited = new Promise((resolve) => child.once('exit', resolve))
      if (child.connected) child.send({ type: 'shutdown' })

      const stoppedGracefully = await Promise.race([
        exited.then(() => true),
        new Promise((resolve) => setTimeout(() => resolve(false), API_SHUTDOWN_TIMEOUT_MS)),
      ])
      if (stoppedGracefully || child.exitCode !== null || child.signalCode !== null) return

      child.kill()
      await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ])
    })()
    return shutdownPromise
  }

  function createMainWindow() {
    mainWindow = new BrowserWindow({
      width: 1440,
      height: 920,
      minWidth: 920,
      minHeight: 640,
      backgroundColor: '#111318',
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    const destination = app.isPackaged
      ? remoteServerUrl()
      : trustedServer(process.env.WAVEBOX_DEV_URL || 'http://localhost:5173', true)
    secureWindow(mainWindow.webContents, destination)

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      try {
        const parsed = new URL(url)
        if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
          void shell.openExternal(parsed.href).catch(() => writeStartupLog('external-open-failed'))
        }
      } catch {}
      return { action: 'deny' }
    })
    mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
      writeStartupLog('did-fail-load', { errorCode, errorDescription, validatedUrl, isMainFrame })
    })
    mainWindow.webContents.on('did-finish-load', () => writeStartupLog('did-finish-load', { url: mainWindow?.webContents.getURL() }))
    mainWindow.webContents.on('render-process-gone', (_event, details) => writeStartupLog('render-process-gone', details))
    mainWindow.once('ready-to-show', () => mainWindow?.show())
    mainWindow.on('closed', () => { mainWindow = null })
    const retryDelays = [0, 250, 750, 1_500]
    void (async () => {
      let lastError
      for (let index = 0; index < retryDelays.length; index += 1) {
        if (retryDelays[index]) await delay(retryDelays[index])
        try {
          if (app.isPackaged) await waitForBackend(destination)
          writeStartupLog('frontend-load-attempt', { attempt: index + 1, url: destination })
          await mainWindow.loadURL(destination)
          writeStartupLog('frontend-loaded', { attempt: index + 1, url: destination })
          return
        } catch (error) {
          lastError = error
          writeStartupLog('frontend-load-failed', {
            attempt: index + 1,
            url: destination,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
      throw lastError
    })().catch((error) => {
      dialog.showErrorBox('Wavebox açılamadı', error instanceof Error ? error.message : String(error))
      app.quit()
    })
  }

  function remoteServerUrl() {
    const configuredUrl = String(process.env.WAVEBOX_SERVER_URL || DEFAULT_SERVER_URL).trim()
    return new URL(trustedServer(configuredUrl)).origin
  }

  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    writeStartupLog('app-ready', { packaged: app.isPackaged, resources: process.resourcesPath })
    try {
      if (app.isPackaged) {
        backendUrl = remoteServerUrl()
        await waitForBackend(backendUrl)
        writeStartupLog('remote-server-ready', { url: backendUrl })
      } else {
        await startBackend()
      }
      createMainWindow()
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error)
      dialog.showErrorBox('Wavebox açılamadı', details)
      app.quit()
    }
  })

  app.on('before-quit', (event) => {
    if (isStopping) return
    event.preventDefault()
    isStopping = true
    void stopBackend().finally(() => app.quit())
  })

  app.on('window-all-closed', () => app.quit())
}
