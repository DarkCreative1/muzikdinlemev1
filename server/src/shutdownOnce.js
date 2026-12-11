export function createShutdownOnce(cleanup) {
  let pending
  return (...args) => {
    if (!pending) pending = Promise.resolve().then(() => cleanup(...args))
    return pending
  }
}

export function registerShutdownHandlers({ processObject = process, shutdown, onFailure = () => {} }) {
  let exitAfterShutdown = null
  const stopOnSignal = (signal) => {
    if (!exitAfterShutdown) {
      exitAfterShutdown = shutdown(signal).then(
        () => processObject.exit(0),
        (error) => {
          try { onFailure(error) } finally { processObject.exit(1) }
        },
      )
    }
    return exitAfterShutdown
  }
  const onInterrupt = () => { void stopOnSignal('SIGINT') }
  const onTerminate = () => { void stopOnSignal('SIGTERM') }
  processObject.on('SIGINT', onInterrupt)
  processObject.on('SIGTERM', onTerminate)
  return () => {
    processObject.off('SIGINT', onInterrupt)
    processObject.off('SIGTERM', onTerminate)
  }
}
