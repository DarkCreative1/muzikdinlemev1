const MAX_DOWNLOAD_STATES = 10_000
const TERMINAL_STATE_TTL_MS = 15 * 60_000
const terminalTimers = new Map()

export const activeDownloads = new Map()

function clearTerminalTimer(trackId) {
  const timer = terminalTimers.get(trackId)
  if (!timer) return
  clearTimeout(timer)
  terminalTimers.delete(trackId)
}

function deleteDownloadState(trackId) {
  activeDownloads.delete(trackId)
  clearTerminalTimer(trackId)
}

export function setDownloadState(trackId, state) {
  clearTerminalTimer(trackId)
  const updated = { ...state, updated_at: Date.now() }
  activeDownloads.set(trackId, updated)

  if (activeDownloads.size > MAX_DOWNLOAD_STATES) {
    const removable = [...activeDownloads.entries()]
      .filter(([id, value]) => id !== trackId && !['queued', 'downloading'].includes(value.status))
      .sort((a, b) => (a[1].updated_at || 0) - (b[1].updated_at || 0))
    while (activeDownloads.size > MAX_DOWNLOAD_STATES && removable.length) {
      deleteDownloadState(removable.shift()[0])
    }
    if (activeDownloads.size > MAX_DOWNLOAD_STATES) {
      const oldest = [...activeDownloads.entries()]
        .filter(([id]) => id !== trackId)
        .sort((a, b) => (a[1].updated_at || 0) - (b[1].updated_at || 0))[0]
      if (oldest) deleteDownloadState(oldest[0])
    }
  }

  return updated
}

export function setTerminalState(trackId, state) {
  const updated = setDownloadState(trackId, state)
  const timer = setTimeout(() => {
    if (terminalTimers.get(trackId) !== timer) return
    terminalTimers.delete(trackId)
    if (activeDownloads.get(trackId) === updated) activeDownloads.delete(trackId)
  }, TERMINAL_STATE_TTL_MS)
  timer.unref?.()
  terminalTimers.set(trackId, timer)
  return updated
}
