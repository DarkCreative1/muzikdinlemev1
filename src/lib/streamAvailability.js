const terminalStates = new Set(['completed', 'ready'])
const failedStates = new Set(['failed', 'error'])
export const STREAM_READY_TIMEOUT_MS = 120_000

const isRetryableStatusError = (error) => {
  const status = Number(error?.status ?? error?.statusCode ?? 0)
  return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500
}

const wait = (milliseconds, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(new DOMException('The operation was aborted.', 'AbortError'))
    return
  }
  let timer
  const cleanup = () => {
    clearTimeout(timer)
    signal?.removeEventListener?.('abort', onAbort)
  }
  const onAbort = () => {
    cleanup()
    reject(new DOMException('The operation was aborted.', 'AbortError'))
  }
  timer = setTimeout(() => {
    cleanup()
    resolve()
  }, milliseconds)
  signal?.addEventListener('abort', onAbort, { once: true })
})

export async function waitForDownloadReady(getStatus, trackId, {
  signal,
  timeoutMs = STREAM_READY_TIMEOUT_MS,
  intervalMs = 400,
} = {}) {
  const deadline = Date.now() + timeoutMs
  let lastStatus = null
  let lastError = null
  let retryDelayMs = intervalMs
  let backoffMs = intervalMs

  while (Date.now() <= deadline) {
    try {
      lastStatus = await getStatus(trackId, { signal, timeout: 5_000 })
      lastError = null
      retryDelayMs = intervalMs
      backoffMs = intervalMs
    } catch (error) {
      if (signal?.aborted || error?.name === 'AbortError' || !isRetryableStatusError(error)) throw error
      lastError = error
      retryDelayMs = Math.max(intervalMs, backoffMs, Number(error?.retryAfterMs) || 0)
      backoffMs = Math.min(Math.max(intervalMs, backoffMs * 2), 5_000)
    }
    if (lastStatus) {
      const status = String(lastStatus.status || '').toLowerCase()
      if (terminalStates.has(status) || lastStatus.is_downloaded) return lastStatus
      if (failedStates.has(status)) {
        throw new Error(lastStatus.error || lastStatus.message || 'Ses akışı hazırlanamadı.')
      }
    }
    await wait(Math.min(retryDelayMs, Math.max(0, deadline - Date.now())), signal)
  }

  const state = lastStatus?.status || (lastError ? 'status unavailable' : 'unknown')
  const detail = lastError?.message ? ` Son durum hatası: ${lastError.message}` : ''
  const error = new Error(`Ses akışı zamanında hazırlanamadı (${state}).${detail}`)
  error.code = 'STREAM_NOT_READY'
  if (lastError) error.cause = lastError
  throw error
}
