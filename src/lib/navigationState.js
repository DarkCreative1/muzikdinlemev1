const LIBRARY_TABS = new Set(['playlists', 'favorites', 'history', 'library'])

export function getMobileLibrarySelection(pathname, search = '') {
  if (pathname !== '/library') return null
  const requestedTab = new URLSearchParams(search).get('tab') || 'playlists'
  const tab = LIBRARY_TABS.has(requestedTab) ? requestedTab : 'playlists'
  return tab === 'playlists' ? 'playlists' : 'library'
}

export function shouldOpenMobileMiniPlayer(key, target, currentTarget) {
  return target === currentTarget && (key === 'Enter' || key === ' ')
}

export function getReturnRoute(location) {
  return safeReturnRoute(`${location?.pathname || '/'}${location?.search || ''}${location?.hash || ''}`)
}

export function safeReturnRoute(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return '/'
  const base = 'https://wavebox.invalid'
  try {
    const url = new URL(value, base)
    if (url.origin !== base || url.pathname.startsWith('//') || /^\/auth\/*$/iu.test(decodeURI(url.pathname))) return '/'
    return url.pathname + url.search + url.hash
  } catch {
    return '/'
  }
}
