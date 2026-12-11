import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as api from '../lib/api.js'
import { readFavoriteState } from '../lib/uiState.js'
import { useAuth } from './AuthContext.jsx'
import { useUI } from './UIContext.jsx'

const LibraryContext = createContext(null)
const EMPTY_LIBRARY = {
  userId: null,
  sessionRevision: null,
  signal: null,
  playlists: [],
  favorites: [],
  history: [],
  library: [],
  errors: {},
  loading: false,
}

export function mapLibraryRefreshResults(results) {
  const updates = { loading: false, errors: {} }
  const collections = [
    ['playlists', 'playlists'],
    ['favorites', 'favorites'],
    ['history', 'history'],
    ['library', 'tracks'],
  ]

  collections.forEach(([name, key], index) => {
    const result = results[index]
    if (result?.status === 'fulfilled') {
      updates[name] = result.value?.[key] || []
    } else {
      updates.errors[name] = result?.reason?.message || 'Kitaplık verisi yüklenemedi.'
    }
  })

  return updates
}

// Kitaplık verisinin tek sağlayıcısı: playlistler, favoriler, geçmiş, kitaplık parçaları
export function LibraryProvider({ children }) {
  const { user, loading: authLoading, sessionRevision } = useAuth()
  const { toast, openAuthPrompt } = useUI()
  const historyRevision = useRef(0)
  const userId = user?.id
  const activeUserId = authLoading ? null : userId ?? null
  const activeAccount = useRef(null)
  const [data, setData] = useState(EMPTY_LIBRARY)
  const ownsData = activeUserId !== null && data.userId === activeUserId && data.sessionRevision === sessionRevision
  const { playlists, favorites, history, library, errors } = ownsData ? data : EMPTY_LIBRARY
  const loading = authLoading || (activeUserId !== null && (!ownsData || data.loading))

  // Invalidate the previous account as soon as the identity change commits.
  useLayoutEffect(() => {
    if (activeUserId === null) {
      setData(EMPTY_LIBRARY)
      return
    }

    const controller = new AbortController()
    activeAccount.current = { userId: activeUserId, sessionRevision, signal: controller.signal }
    setData({ ...EMPTY_LIBRARY, ...activeAccount.current, loading: true })
    return () => {
      controller.abort()
      activeAccount.current = null
    }
  }, [activeUserId, sessionRevision])

  const canEditLibrary = useCallback(() => {
    if (activeUserId !== null) return true
    if (!authLoading) openAuthPrompt()
    return false
  }, [activeUserId, authLoading, openAuthPrompt])

  const getAccountSignal = useCallback(() => {
    const account = activeAccount.current
    if (account?.userId === activeUserId && account.sessionRevision === sessionRevision) return account.signal
    return undefined
  }, [activeUserId, sessionRevision])

  const requireAccountSignal = useCallback(() => {
    const signal = getAccountSignal()
    if (signal && !signal.aborted) return signal
    if (activeUserId !== null || activeAccount.current) throw new DOMException('Oturum değişti.', 'AbortError')
    throw new api.ApiError('Oturum açmanız gerekiyor.', 401, 'AUTH_REQUIRED')
  }, [activeUserId, getAccountSignal])

  const refresh = useCallback(async (signal) => {
    const accountSignal = getAccountSignal()
    if (!accountSignal || accountSignal.aborted || signal?.aborted) return

    const controller = new AbortController()
    const abort = () => controller.abort()
    accountSignal.addEventListener('abort', abort, { once: true })
    if (signal !== accountSignal) signal?.addEventListener('abort', abort, { once: true })

    const revision = historyRevision.current
    let updates = { loading: false, errors: {} }
    try {
      const opts = { timeout: 8000, signal: controller.signal }
      const results = await Promise.allSettled([
        api.getPlaylists(opts),
        api.getFavorites(50, 0, opts),
        api.getHistory(50, 0, opts),
        api.getLibrary(50, 0, opts),
      ])
      updates = mapLibraryRefreshResults(results)
      if (revision !== historyRevision.current) {
        delete updates.history
        delete updates.errors.history
      }
    } catch {
      // ayrıntılar yukarıda zaten yakalandı
    } finally {
      accountSignal.removeEventListener('abort', abort)
      if (signal !== accountSignal) signal?.removeEventListener('abort', abort)
    }

    if (!controller.signal.aborted) {
      setData((current) => current.signal === accountSignal ? { ...current, ...updates } : current)
    }
  }, [getAccountSignal])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const createPlaylist = useCallback(async (name, description = '') => {
    const signal = requireAccountSignal()
    const data = await api.createPlaylist({ name, description }, { signal })
    await refresh(signal)
    signal.throwIfAborted()
    return data
  }, [requireAccountSignal, refresh])

  const deletePlaylist = useCallback(async (id) => {
    const signal = requireAccountSignal()
    const data = await api.deletePlaylist(id, { signal })
    await refresh(signal)
    signal.throwIfAborted()
    return data
  }, [requireAccountSignal, refresh])

  const addToPlaylist = useCallback(async (playlistId, track) => {
    const trackId = typeof track === 'string' ? track : track?.id
    if (!trackId) return
    const signal = requireAccountSignal()
    const data = await api.addTrackToPlaylist(playlistId, trackId, { signal })
    await refresh(signal)
    signal.throwIfAborted()
    return data
  }, [requireAccountSignal, refresh])

  const removeFromPlaylist = useCallback(async (playlistId, trackId) => {
    const signal = requireAccountSignal()
    const data = await api.removeTrackFromPlaylist(playlistId, trackId, { signal })
    await refresh(signal)
    signal.throwIfAborted()
    return data
  }, [requireAccountSignal, refresh])

  const toggleFavorite = useCallback(async (track) => {
    const trackId = typeof track === 'string' ? track : track?.id
    if (!trackId) return
    const signal = requireAccountSignal()
    const data = await api.toggleFavorite(track, { signal })
    signal.throwIfAborted()
    const nowFav = Boolean(readFavoriteState(data))
    if (nowFav && typeof track === 'string') {
      // An ID alone cannot supply the title/artist/cover fields expected by the
      // favorites list. Reload canonical track metadata instead of storing a string.
      await refresh(signal)
      signal.throwIfAborted()
      return { ...data, favorite: nowFav }
    }
    setData((current) => {
      if (current.signal !== signal) return current
      if (nowFav && current.favorites.some((item) => item.id === trackId)) return current
      const favorites = nowFav
        ? [track, ...current.favorites]
        : current.favorites.filter((item) => item.id !== trackId)
      return { ...current, favorites }
    })
    return { ...data, favorite: nowFav }
  }, [requireAccountSignal, refresh])

  const isFavorite = useCallback((trackId) => favorites.some((item) => item.id === trackId), [favorites])

  const recordPlay = useCallback(async (track) => {
    const signal = getAccountSignal()
    if (!signal || signal.aborted) return
    const result = await api.recordPlay(track.id, { signal })
    if (!result?.recorded || signal.aborted) return
    const revision = ++historyRevision.current
    const { history } = await api.getHistory(50, 0, { signal, timeout: 8000 })
    if (signal.aborted || revision !== historyRevision.current || !Array.isArray(history)) return
    setData((current) => {
      if (current.signal !== signal) return current
      const errors = { ...current.errors }
      delete errors.history
      return { ...current, errors, history }
    })
  }, [getAccountSignal])

  const clearHistory = useCallback(async () => {
    try {
      const signal = requireAccountSignal()
      await api.clearHistory({ signal })
      if (signal.aborted) return
      historyRevision.current += 1
      setData((current) => current.signal === signal ? { ...current, history: [] } : current)
      toast('Çalma geçmişi temizlendi.', 'success')
    } catch (error) {
      if (error?.name !== 'AbortError') toast(`Geçmiş temizlenemedi: ${error.message}`, 'error')
    }
  }, [requireAccountSignal, toast])

  const value = useMemo(
    () => ({
      playlists,
      favorites,
      history,
      library,
      errors,
      loading,
      refresh,
      createPlaylist,
      deletePlaylist,
      addToPlaylist,
      removeFromPlaylist,
      toggleFavorite,
      isFavorite,
      canEditLibrary,
      recordPlay,
      clearHistory,
    }),
    [playlists, favorites, history, library, errors, loading, refresh, createPlaylist, deletePlaylist, addToPlaylist, removeFromPlaylist, toggleFavorite, isFavorite, canEditLibrary, recordPlay, clearHistory],
  )

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
}

export function useLibrary() {
  const value = useContext(LibraryContext)
  if (!value) throw new Error('useLibrary must be used inside LibraryProvider')
  return value
}
