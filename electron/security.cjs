function trustedServer(value, development = false) {
  const url = new URL(value)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(development && local && url.protocol === 'http:')) {
    throw new Error('Uzak sunucu adresi HTTPS kullanmalı.')
  }
  if (url.username || url.password) throw new Error('Sunucu adresinde kullanıcı bilgisi bulunamaz.')
  return url.href
}

function secureWindow(contents, destination) {
  const origin = new URL(destination).origin
  function trusted(value) {
    try {
      const url = new URL(value)
      return ['https:', 'http:'].includes(url.protocol) && url.origin === origin && !url.username && !url.password
    } catch {
      return false
    }
  }

  function guard(event) {
    if (!trusted(event.url)) event.preventDefault()
  }
  contents.on('will-frame-navigate', guard)
  contents.on('will-redirect', guard)

  // Wavebox only needs write access for the copy link button.
  function canWrite(sender, permission, source) {
    return sender === contents && permission === 'clipboard-sanitized-write' && trusted(source)
  }
  contents.session.setPermissionCheckHandler(canWrite)
  contents.session.setPermissionRequestHandler((sender, permission, respond, details) => {
    respond(details.isMainFrame && canWrite(sender, permission, details.requestingUrl))
  })
}

module.exports = { secureWindow, trustedServer }
