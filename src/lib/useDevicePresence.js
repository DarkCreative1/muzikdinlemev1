import { useEffect, useState } from 'react'
import { refreshDevicePresence } from './api.js'

const STORAGE_KEY = 'wavebox-device-id'
const HEARTBEAT_MS = 20_000

function getDevice() {
  const agent = navigator.userAgent
  const tv = /Android TV|Google TV|Smart[- ]?TV|HbbTV|BRAVIA/i.test(agent)
  const desktop = /Electron\//i.test(agent)
  const mobile = /Android|iPhone|iPad|Mobile/i.test(agent)
  let id
  try { id = localStorage.getItem(STORAGE_KEY) } catch { /* Use a temporary ID. */ }
  if (!/^web-[a-f0-9]{32}$/.test(id ?? '')) {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    id = `web-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
    try { localStorage.setItem(STORAGE_KEY, id) } catch { /* Use a temporary ID. */ }
  }
  return {
    id,
    name: tv ? 'Wavebox TV' : desktop ? 'Wavebox Masaüstü' : mobile ? 'Wavebox Mobil Web' : 'Wavebox Web',
    platform: tv ? 'tv' : desktop ? 'desktop' : 'web',
  }
}

export function useDevicePresence(userId, sessionRevision) {
  const [device] = useState(getDevice)

  useEffect(() => {
    if (!userId) return undefined
    const controller = new AbortController()
    let timer
    let sending = false
    async function refresh() {
      if (sending || controller.signal.aborted) return
      clearTimeout(timer)
      sending = true
      let delay = HEARTBEAT_MS
      try {
        const { heartbeat_seconds: seconds } = await refreshDevicePresence(device, { signal: controller.signal, timeout: 8000 })
        if (Number.isFinite(seconds) && seconds >= 10) delay = seconds * 1_000
      } catch (error) {
        if (Number.isFinite(error.retryAfterMs)) delay = Math.max(delay, error.retryAfterMs)
      } finally {
        sending = false
        if (!controller.signal.aborted) timer = setTimeout(refresh, delay)
      }
    }
    const refreshVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener('visibilitychange', refreshVisible)
    window.addEventListener('online', refreshVisible)
    void refresh()
    return () => {
      controller.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refreshVisible)
      window.removeEventListener('online', refreshVisible)
    }
  }, [device, userId, sessionRevision])

  return device
}
