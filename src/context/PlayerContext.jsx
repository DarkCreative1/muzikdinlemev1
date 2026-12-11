import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import * as api from '../lib/api.js'
import { effectiveQuality, EQ_BANDS } from '../lib/listeningSettings.js'
import { STREAM_READY_TIMEOUT_MS, waitForDownloadReady } from '../lib/streamAvailability.js'
import { createInitialPlayerState, playerReducer } from '../store/playerReducer.js'
import { useLibrary } from './LibraryContext.jsx'
import { useAuth } from './AuthContext.jsx'
import { useListeningSettings } from './ListeningSettingsContext.jsx'
import { useUI } from './UIContext.jsx'

const PlayerContext = createContext(null)

const loadPrefs = () => {
  try { return JSON.parse(localStorage.getItem('wavebox-player-prefs') || '{}') ?? {} } catch { return {} }
}

const classifyRadioSkip = (progress, duration) => {
  const played = Math.max(0, Number(progress) || 0)
  const total = Math.max(0, Number(duration) || 0)
  if (!total || played <= 0) return null
  if (total - played <= 20) return 'late'
  if (played <= 20 || played / total <= 0.2) return 'early'
  return null
}

export function PlayerProvider({ children }) {
  const { settings } = useListeningSettings()
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const [state, dispatch] = useReducer(playerReducer, undefined, () => createInitialPlayerState(loadPrefs()))
  const [resolveNonce, setResolveNonce] = useState(0)
  const [loadingNote, setLoadingNote] = useState('')
  const [sleepTimer, setSleepTimer] = useState(null)
  const [nowPlayingPanel, setNowPlayingPanel] = useState(true)
  const [mediaMetadata, setMediaMetadata] = useState(null)
  const audioRef = useRef(null)
  const requestRef = useRef(0)
  const activeAudioTrackRef = useRef(null)
  const localOnlyTrackRef = useRef(null)
  const playbackQualityRef = useRef(null)
  const currentTrackIdRef = useRef(null)
  const earlyEndRetryKeyRef = useRef('')
  const earlyEndRecoveryRef = useRef(null)
  const partialStreamRef = useRef(false)
  const updateMediaDuration = useCallback((trackId, audio) => {
    if (partialStreamRef.current || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    const duration = Math.round(audio.duration)
    setMediaMetadata((previous) => previous?.trackId === trackId && previous.duration === duration ? previous : { trackId, duration })
  }, [])
  const internalPauseEventsRef = useRef(0)
  // resolve effect [current?.id] ile çalışır; playing kapanış değeri bayatlar —
  // hızlı parça değiştirmede yanlış play/pause senkronunu önlemek için ref aynası.
  const playingRef = useRef(false)
  playingRef.current = state.playing
  const retryRef = useRef({ trackId: null, attempts: 0 })
  const playedRef = useRef('')
  const playSessionRef = useRef(null)
  const tickSecRef = useRef(-1)
  const audioContextRef = useRef(null)
  const analyserRef = useRef(null)
  const equalizerRef = useRef(null)
  const authUserIdRef = useRef('')
  const radioRequestRef = useRef(null)
  const mediaControlsRef = useRef(null)
  const resumeRef = useRef(null)
  const auth = useAuth()
  const { recordPlay } = useLibrary()
  authUserIdRef.current = auth.user?.id || ''
  const { toast, openAuthPrompt, closeMenu } = useUI()
  const accountScope = auth.user ? JSON.stringify([auth.user.id, auth.sessionRevision]) : ''
  const previousAccount = useRef(accountScope)
  const cancelRadio = useCallback(() => {
    radioRequestRef.current?.abort()
    radioRequestRef.current = null
  }, [])
  const fallBackFromQuality = useCallback((trackId) => {
    const playback = playbackQualityRef.current
    if (!playback || playback.trackId !== trackId || playback.quality === 'original' || playback.fellBack) return false
    playback.fellBack = true
    activeAudioTrackRef.current = null
    requestRef.current += 1
    setResolveNonce((value) => value + 1)
    toast('Seçilen kalite açılamadı. Parça orijinal kalitede oynatılıyor.')
    return true
  }, [toast])
  const fallBackToLocalStream = useCallback((audio, trackId) => {
    if (audio.crossOrigin !== 'anonymous' || !trackId || activeAudioTrackRef.current !== trackId) return false
    localOnlyTrackRef.current = trackId
    activeAudioTrackRef.current = null
    requestRef.current += 1
    setResolveNonce((value) => value + 1)
    return true
  }, [])
  const retryPlayback = useCallback((trackId) => {
    if (!trackId || activeAudioTrackRef.current !== trackId || retryRef.current.attempts >= 1) return false
    retryRef.current.attempts += 1
    activeAudioTrackRef.current = null
    requestRef.current += 1
    setResolveNonce((value) => value + 1)
    return true
  }, [])

  const current = state.index >= 0 && state.index < state.queue.length ? state.queue[state.index] : null
  currentTrackIdRef.current = current?.id ?? null

  const reportPlaybackFailure = useCallback((trackId, phase, errorName, mediaCode = 0, errorCode = '') => {
    if (!authUserIdRef.current || !trackId || typeof api.reportPlaybackError !== 'function') return
    try {
      const pending = api.reportPlaybackError({ trackId, phase, errorName, mediaCode, errorCode })
      if (pending?.catch) pending.catch(() => {})
    } catch { /* Tanılama isteği oynatmayı etkilemez. */ }
  }, [])

  const finalizePlaySession = useCallback((session, ended = false) => {
    if (!session || session.reported) return
    session.reported = true
    const duration = Math.max(0, Number(session.duration) || 0)
    const progress = Math.max(0, Number(session.maxProgress) || 0)
    const completed = ended || (duration > 0 && progress / duration >= 0.9)
    const kind = completed ? 'complete' : 'skip'
    if (!session.userId || auth.user?.id !== session.userId || typeof api.recordActivity !== 'function') return
    try {
      const pending = api.recordActivity({
        kind,
        trackId: session.trackId,
        progress: Math.round(progress),
        duration: Math.round(duration),
      })
      if (pending?.catch) pending.catch(() => {})
    } catch { /* öneri sinyali oynatmayı engellemez */ }
  }, [auth.user?.id])

  const beginPlaySession = useCallback((track) => {
    if (!track?.id) return
    const previous = playSessionRef.current
    if (previous?.trackId === track.id) return
    if (previous) finalizePlaySession(previous, false)
    playSessionRef.current = {
      trackId: track.id,
      userId: auth.user?.id || '',
      duration: Number(track.duration) || 0,
      maxProgress: 0,
      reported: false,
    }
  }, [auth.user?.id, finalizePlaySession])

  useEffect(() => {
    const session = playSessionRef.current
    if (session && session.trackId !== current?.id) {
      finalizePlaySession(session, false)
      playSessionRef.current = null
    }
  }, [current?.id, finalizePlaySession])

  if (!audioRef.current && typeof Audio !== 'undefined') {
    audioRef.current = new Audio()
  }

  useLayoutEffect(() => {
    if (audioRef.current) audioRef.current.preload = settings.dataSaver ? 'none' : 'auto'
  }, [settings.dataSaver])

  useLayoutEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    audio.defaultPlaybackRate = settings.playbackRate
    audio.playbackRate = settings.playbackRate
  }, [settings.playbackRate])

  useLayoutEffect(() => {
    const previous = previousAccount.current
    previousAccount.current = accountScope
    if (!previous || previous === accountScope) return
    cancelRadio()
    playSessionRef.current = null
    activeAudioTrackRef.current = null
    const audio = audioRef.current
    if (audio) {
      audio.pause()
      audio.removeAttribute('src')
      audio.load()
    }
    closeMenu?.()
    setNowPlayingPanel(true)
    setSleepTimer(null)
    dispatch({ type: 'RESET' })
  }, [accountScope, cancelRadio, closeMenu])
  useEffect(() => cancelRadio, [cancelRadio])

  const scheduleSleep = useCallback((minutes) => {
    if (minutes === 'track' && current?.id) setSleepTimer({ trackId: current.id })
    else if (Number.isFinite(minutes) && minutes > 0 && minutes <= 120) {
      setSleepTimer({ deadline: Date.now() + minutes * 60_000 })
    } else setSleepTimer(null)
  }, [current?.id])

  const finishSleep = useCallback(() => {
    cancelRadio()
    playingRef.current = false
    audioRef.current?.pause()
    dispatch({ type: 'SET_PLAYING', value: false })
    setSleepTimer(null)
    toast('Uyku zamanlayıcısı oynatmayı durdurdu.')
  }, [cancelRadio, toast])

  useEffect(() => {
    if (!sleepTimer) return
    if (!current || (sleepTimer.trackId && sleepTimer.trackId !== current.id)) {
      setSleepTimer(null)
      return
    }
    if (!sleepTimer.deadline) return
    const timer = setTimeout(finishSleep, Math.max(0, sleepTimer.deadline - Date.now()))
    return () => clearTimeout(timer)
  }, [current?.id, sleepTimer, finishSleep])

  const blockedPlayback = useCallback((trackId, audio, error, phase = 'play') => {
    const message = 'Tarayıcı oynatmayı engelledi. Yeniden denemek için Çal düğmesine bas.'
    reportPlaybackFailure(trackId, phase, error.name, audio.error?.code, error.code)
    dispatch({ type: 'SET_ERROR', message })
    toast(message, 'error')
  }, [reportPlaybackFailure, toast])

  // Tercihleri sakla
  useEffect(() => {
    try {
      localStorage.setItem('wavebox-player-prefs', JSON.stringify({
        volume: state.volume,
        muted: state.muted,
        repeat: state.repeat,
        shuffle: state.shuffle,
      }))
    } catch { /* gizlilik modunda sessiz */ }
  }, [state.volume, state.muted, state.repeat, state.shuffle])

  // Parça değişince akışı çöz ve yükle
  useEffect(() => {
    setMediaMetadata(null)
    if (resumeRef.current?.trackId !== current?.id) resumeRef.current = null
    const audio = audioRef.current
    if (!audio || !current) {
      activeAudioTrackRef.current = null
      localOnlyTrackRef.current = null
      playbackQualityRef.current = null
      retryRef.current = { trackId: null, attempts: 0 }
      if (audio) {
        if (!audio.paused) {
          internalPauseEventsRef.current += 1
          audio.pause()
        }
        audio.removeAttribute('src')
        audio.load()
      }
      return undefined
    }
    const ctrl = new AbortController()
    const requestId = ++requestRef.current
    if (playbackQualityRef.current?.trackId !== current.id) {
      playbackQualityRef.current = { trackId: current.id, quality: effectiveQuality(settingsRef.current), fellBack: false }
    }
    const playback = playbackQualityRef.current
    const useQualityStream = !playback.fellBack && playback.quality !== 'original'
    activeAudioTrackRef.current = null
    partialStreamRef.current = false
    if (localOnlyTrackRef.current !== current.id) localOnlyTrackRef.current = null
    if (retryRef.current.trackId !== current.id) retryRef.current = { trackId: current.id, attempts: 0 }
    if (!audio.paused) {
      internalPauseEventsRef.current += 1
      audio.pause()
    }
    audio.removeAttribute('src')
    audio.load()
    dispatch({ type: 'CLEAR_ERROR' })
    playedRef.current = ''
    tickSecRef.current = -1

    const startUrl = current.playback_start_url && `/api/stream/${encodeURIComponent(current.id)}?start=1`
    const canStartDirectly = startUrl && current.playback_start_url === startUrl
      && localOnlyTrackRef.current !== current.id && retryRef.current.attempts === 0
    const isCurrent = () => requestId === requestRef.current && !ctrl.signal.aborted && currentTrackIdRef.current === current.id
    const loadStream = (source, partial = false) => {
      if (typeof source !== 'string' || !source) throw new Error('Ses akışı adresi geçersiz.')
      const pageUrl = globalThis.location?.href
      const page = pageUrl ? new URL(pageUrl) : null
      const url = page ? new URL(source, page) : null
      const crossOrigin = url && url.origin !== page.origin
      if (url && (url.username || url.password || !['http:', 'https:'].includes(url.protocol) || (crossOrigin && url.protocol !== 'https:'))) {
        throw new Error('Dış ses akışı güvenli bir HTTPS adresi gerektiriyor.')
      }
      audio.crossOrigin = crossOrigin ? 'anonymous' : null
      audio.src = source
      activeAudioTrackRef.current = current.id
      partialStreamRef.current = partial
      audio.load()
      if (isCurrent() && resumeRef.current?.trackId === current.id) {
        const { position } = resumeRef.current
        resumeRef.current = null
        mediaControlsRef.current.seek(position)
        if (partial) return
      }
      if (!isCurrent() || !playingRef.current) return
      audio.play().catch((error) => {
        if (!isCurrent() || !playingRef.current || error?.name === 'AbortError') return
        if (error?.name === 'NotAllowedError') {
          blockedPlayback(current.id, audio, error)
          return
        }
        if (fallBackFromQuality(current.id) || fallBackToLocalStream(audio, current.id) || retryPlayback(current.id)) return
        reportPlaybackFailure(current.id, 'play', error?.name, audio.error?.code, error?.code)
        dispatch({ type: 'SET_PLAYING', value: false })
        dispatch({ type: 'SET_ERROR', message: error?.message || 'Oynatma başlatılamadı.' })
        toast(error?.name === 'NotSupportedError'
          ? 'Ses akışı bu biçimde açılamadı.'
          : 'Ses akışı başlatılamadı. Tekrar deneyin.', 'error')
      })
    }
    const immediateStream = useQualityStream ? { url: api.streamUrl(current.id, playback.quality) }
      : canStartDirectly ? { url: startUrl, partial: true } : null
    const stream = immediateStream ? Promise.resolve(immediateStream) : api.resolveStream(current, { signal: ctrl.signal })
    stream
      .then((result) => {
        if (!isCurrent()) return
        loadStream(localOnlyTrackRef.current === current.id ? api.streamUrl(current.id) : result.url, result.partial === true)
      })
      .catch((error) => {
        if (!isCurrent()) return
        // Son çare: çözümleyici başarısız olursa doğrudan akış ucunu dene
        try {
          loadStream(api.streamUrl(current.id))
          dispatch({ type: 'CLEAR_ERROR' })
          return
        } catch { /* fallback de başarısız — aşağıda raporla */ }
        reportPlaybackFailure(current.id, 'resolve', error?.name, audio.error?.code, error?.code)
        dispatch({ type: 'SET_ERROR', message: error.message })
        toast(`Oynatma bağlantısı alınamadı: ${error.message}`, 'error')
      })
    return () => {
      ctrl.abort()
      if (earlyEndRecoveryRef.current?.trackId === current.id) {
        earlyEndRecoveryRef.current.controller.abort()
        earlyEndRecoveryRef.current = null
      }
    }
  }, [current?.id, resolveNonce, fallBackFromQuality, fallBackToLocalStream, retryPlayback, reportPlaybackFailure, blockedPlayback]) // eslint-disable-line react-hooks/exhaustive-deps

  // O an seçilen akışın isteğini gönderdikten sonra sıradaki parçaları hazırla.
  useEffect(() => {
    if (!state.playing || settings.dataSaver) return undefined
    const upcoming = state.queue.slice(state.index + 1, state.index + 3)
    let canceled = false
    queueMicrotask(() => {
      if (canceled) return
      for (const track of upcoming) api.downloadTrack(track).catch(() => {})
    })
    return () => { canceled = true }
  }, [state.playing, state.queue, state.index, settings.dataSaver])

  // Oynat/duraklat senkronu
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    if (!state.playing) {
      if (!audio.paused) audio.pause()
      return
    }
    if (!audio.src) return
    if (audio.paused) {
      const requestId = requestRef.current
      const trackId = activeAudioTrackRef.current
      audio.play().catch((error) => {
        if (requestId !== requestRef.current || trackId !== activeAudioTrackRef.current || !playingRef.current || error?.name === 'AbortError') return
        if (error?.name === 'NotAllowedError') {
          blockedPlayback(trackId, audio, error)
          return
        }
        if (fallBackFromQuality(trackId) || fallBackToLocalStream(audio, trackId) || retryPlayback(trackId)) return
        reportPlaybackFailure(trackId, 'play', error?.name, audio.error?.code, error?.code)
        dispatch({ type: 'SET_PLAYING', value: false })
        dispatch({ type: 'SET_ERROR', message: error.message || 'Oynatma başlatılamadı.' })
        toast(error?.name === 'NotSupportedError'
          ? 'Ses akışı bu biçimde açılamadı.'
          : 'Ses akışı başlatılamadı. Tekrar deneyin.', 'error')
      })
    }
  }, [state.playing, toast, fallBackFromQuality, fallBackToLocalStream, retryPlayback, reportPlaybackFailure, blockedPlayback])

  const openCompletedStream = useCallback((audio, track, position, seeking = false) => {
    const requestId = requestRef.current
    earlyEndRecoveryRef.current?.controller.abort()
    const controller = new AbortController()
    const recovery = { trackId: track.id, controller, position, target: null, applyPosition: null }
    earlyEndRecoveryRef.current = recovery
    setLoadingNote('Tam parça hazırlanıyor…')
    let switched = false

    const isCurrent = () => !controller.signal.aborted
      && requestId === requestRef.current
      && currentTrackIdRef.current === track.id
    const clearRecovery = () => {
      if (earlyEndRecoveryRef.current === recovery) earlyEndRecoveryRef.current = null
    }
    const failRecovery = (error) => {
      if (!isCurrent()) return
      clearRecovery()
      setLoadingNote('')
      dispatch({ type: 'SET_PLAYING', value: false })
      const edgeDenied = Number(error?.status) === 403 || error?.code === 'EDGE_CHALLENGE'
      reportPlaybackFailure(track.id, 'recovery', error?.name, audio.error?.code, error?.code)
      const message = edgeDenied && error?.message ? error.message
        : seeking ? 'İleri sarma için tam ses dosyası açılamadı.'
        : error?.code === 'STREAM_NOT_READY' ? 'Tam parça zamanında hazırlanamadı.'
          : 'Parça erken sona erdi ve tam akış yeniden başlatılamadı.'
      if (!seeking || switched) dispatch({ type: 'SET_ERROR', message })
      toast(message, 'error')
    }

    void waitForDownloadReady(api.getDownloadStatus, track.id, {
      signal: controller.signal,
      timeoutMs: STREAM_READY_TIMEOUT_MS,
      intervalMs: seeking ? 1000 : 500,
    }).then(() => {
      if (!isCurrent()) return

      let metadataTimer
      let onRecoveryAbort
      const cleanupListeners = () => {
        clearTimeout(metadataTimer)
        audio.removeEventListener('loadedmetadata', onMetadata)
        audio.removeEventListener('seeked', onSeeked)
        audio.removeEventListener('error', onRetryError)
        if (onRecoveryAbort) controller.signal.removeEventListener('abort', onRecoveryAbort)
      }
      onRecoveryAbort = () => {
        cleanupListeners()
        clearRecovery()
        if (currentTrackIdRef.current !== track.id) setLoadingNote('')
      }
      const onRetryError = () => {
        cleanupListeners()
        failRecovery(new Error('Önbellekteki tam ses akışı açılamadı.'))
      }
      const finishRecovery = () => {
        if (!isCurrent()) return
        if (!Number.isFinite(recovery.target)) return
        if (Math.abs(Number(audio.currentTime) - recovery.target) > 0.75) {
          recovery.applyPosition?.()
          return
        }
        cleanupListeners()
        tickSecRef.current = -1
        dispatch({ type: 'SET_PROGRESS', value: audio.currentTime })
        clearRecovery()
        setLoadingNote('')
        if (playingRef.current) {
          audio.play().catch((error) => {
            if (!isCurrent() || error?.name === 'AbortError') return
            if (error?.name === 'NotAllowedError') {
              blockedPlayback(track.id, audio, error, 'recovery')
              return
            }
            const message = error?.name === 'NotSupportedError'
              ? 'Ses akışının biçimi tarayıcı tarafından desteklenmiyor.'
              : 'Tam ses akışı yeniden başlatılamadı. Tekrar deneyin.'
            reportPlaybackFailure(track.id, 'recovery', error?.name, audio.error?.code, error?.code)
            dispatch({ type: 'SET_ERROR', message })
            toast(message, 'error')
          })
        }
      }
      const applyRecoveryPosition = () => {
        if (!isCurrent()) return
        const duration = Number(audio.duration)
        const target = Number.isFinite(duration) && duration > 0
          ? Math.min(recovery.position, Math.max(0, duration - (seeking ? 0 : 0.5)))
          : recovery.position
        recovery.target = target
        try {
          audio.currentTime = target
          tickSecRef.current = -1
          dispatch({ type: 'SET_PROGRESS', value: audio.currentTime })
        } catch (error) {
          cleanupListeners()
          failRecovery(error)
        }
      }
      recovery.applyPosition = applyRecoveryPosition
      const onSeeked = () => {
        if (!isCurrent() || !Number.isFinite(recovery.target)) return
        finishRecovery()
      }
      const onMetadata = () => {
        if (!isCurrent()) return
        activeAudioTrackRef.current = track.id
        partialStreamRef.current = false
        updateMediaDuration(track.id, audio)
        applyRecoveryPosition()
        if (!audio.seeking && Number.isFinite(recovery.target)
          && Math.abs(Number(audio.currentTime) - recovery.target) <= 0.75) finishRecovery()
      }

      metadataTimer = setTimeout(() => {
        cleanupListeners()
        failRecovery(new Error('Önbellekteki tam ses akışının üst verisi gelmedi.'))
      }, 8_000)
      controller.signal.addEventListener('abort', onRecoveryAbort, { once: true })
      audio.addEventListener('loadedmetadata', onMetadata, { once: true })
      audio.addEventListener('seeked', onSeeked)
      audio.addEventListener('error', onRetryError, { once: true })
      activeAudioTrackRef.current = null
      switched = true
      try {
        audio.crossOrigin = null
        audio.src = api.streamUrl(track.id)
        audio.load()
      } catch (error) {
        cleanupListeners()
        failRecovery(error)
      }
    }).catch(failRecovery)

  }, [toast, updateMediaDuration, reportPlaybackFailure, blockedPlayback])

  const recoverPrematureEnd = useCallback((audio, track) => {
    if (earlyEndRecoveryRef.current?.trackId === track?.id) return true
    const expectedDuration = Number(track?.duration) || 0
    const resumeAt = Number(audio.currentTime) || 0
    const tolerance = Math.max(5, expectedDuration * 0.1)
    if (expectedDuration < 30 || resumeAt >= expectedDuration - tolerance) return false

    const retryKey = `${track.id}:${requestRef.current}`
    if (earlyEndRetryKeyRef.current === retryKey) {
      const message = 'Parça tam süreye ulaşmadan tekrar sona erdi; oynatma durduruldu.'
      setLoadingNote('')
      dispatch({ type: 'SET_ERROR', message })
      toast(message, 'error')
      return true
    }
    earlyEndRetryKeyRef.current = retryKey
    openCompletedStream(audio, track, resumeAt)
    return true
  }, [openCompletedStream, toast])

  useEffect(() => {
    const audio = audioRef.current
    if (audio) audio.volume = state.muted ? 0 : state.volume
  }, [state.volume, state.muted])

  // İndirme durumu bildirimi — "neden başlamıyor" hissi olmasın
  useEffect(() => {
    if (!current || state.error) { setLoadingNote(''); return }
    const controller = new AbortController()
    let timer
    const tick = async () => {
      let nextDelay = 1500
      try {
        const st = await api.getDownloadStatus(current.id, { timeout: 5000, signal: controller.signal })
        if (controller.signal.aborted) return
        if (st.status === 'downloading' && Number.isFinite(st.progress)) setLoadingNote(`İndiriliyor · %${Math.min(99, Math.round(st.progress))}`)
        else if (st.status === 'queued') setLoadingNote('Sırada bekliyor…')
        else if (st.status === 'idle') setLoadingNote('Kaynak aranıyor…')
        else setLoadingNote('')
        if (st.is_downloaded || ['completed', 'error'].includes(st.status)) return
      } catch (error) {
        if ([400, 401, 403, 404].includes(error?.status)) {
          if (!controller.signal.aborted) {
            setLoadingNote(error?.status === 403 ? error.message : '')
          }
          return
        }
        nextDelay = Math.max(nextDelay, Number(error?.retryAfterMs) || 0)
      }
      if (!controller.signal.aborted) timer = setTimeout(tick, nextDelay)
    }
    void tick()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [current?.id, resolveNonce, state.error])

  const applyEqualizer = useCallback(({ eqEnabled, eqGains }) => {
    const equalizer = equalizerRef.current
    if (!equalizer) return
    const gains = eqEnabled ? eqGains : eqGains.map(() => 0)
    const time = audioContextRef.current.currentTime
    gains.forEach((gain, index) => equalizer.filters[index].gain.setTargetAtTime(gain, time, 0.02))
    const headroom = 10 ** (-Math.max(0, ...gains) / 20)
    equalizer.input.gain.setTargetAtTime(headroom, time, 0.02)
  }, [])

  useEffect(() => { applyEqualizer(settings) }, [settings.eqEnabled, settings.eqGains, applyEqualizer])

  useEffect(() => {
    if (equalizerRef.current) equalizerRef.current.input.channelCountMode = settings.monoAudio ? 'explicit' : 'max'
  }, [settings.monoAudio])

  // PulseRail measures the signal after equalization.
  const ensureAnalyser = useCallback(() => {
    try {
      const audio = audioRef.current
      if (!audio || typeof AudioContext === 'undefined') return null
      if (analyserRef.current) {
        // Autoplay politikasında askıda kalmış context'i uyandır.
        if (audioContextRef.current?.state === 'suspended') void audioContextRef.current.resume().catch(() => {})
        return analyserRef.current
      }
      // Aynı elemente ikinci kez kaynak bağlamak exception atar — bayrakla korunur.
      if (audio._waveboxSource) return null
      const context = new AudioContext()
      const input = context.createGain()
      input.channelCount = 1
      input.channelCountMode = settingsRef.current.monoAudio ? 'explicit' : 'max'
      const filters = EQ_BANDS.map(({ frequency }) => {
        const filter = context.createBiquadFilter()
        filter.type = 'peaking'
        filter.frequency.value = Math.min(frequency, context.sampleRate * 0.49)
        filter.Q.value = 1
        return filter
      })
      const analyser = context.createAnalyser()
      const source = context.createMediaElementSource(audio)
      audio._waveboxSource = true
      analyser.fftSize = 256
      analyser.smoothingTimeConstant = 0.82
      source.connect(input)
      let output = input
      for (const filter of filters) {
        output.connect(filter)
        output = filter
      }
      output.connect(analyser)
      analyser.connect(context.destination)
      audioContextRef.current = context
      analyserRef.current = analyser
      equalizerRef.current = { input, filters }
      applyEqualizer(settingsRef.current)
      if (context.state === 'suspended') void context.resume().catch(() => {})
      return analyser
    } catch {
      return null
    }
  }, [applyEqualizer])

  // Analyser varsa zaman-alanı (dalga) verisi döndür, yoksa null
  const getWaveData = useCallback(() => {
    const analyser = analyserRef.current
    if (!analyser) return null
    try {
      const buffer = new Uint8Array(analyser.fftSize)
      analyser.getByteTimeDomainData(buffer)
      return buffer
    } catch { return null }
  }, [])

  const getFrequencyData = useCallback(() => {
    const analyser = analyserRef.current
    if (!analyser) return null
    try {
      const buffer = new Uint8Array(analyser.frequencyBinCount)
      analyser.getByteFrequencyData(buffer)
      return buffer
    } catch { return null }
  }, [])

  // Radyo: kişisel sinyallere göre yeni bir öneri paketi getir ve mevcut sıranın arkasına ekle.
  const extendRadio = useCallback(async (track, { autoAdvance = false, initial = false } = {}) => {
    if (auth.loading || !auth.user) {
      if (autoAdvance) dispatch({ type: 'NEXT' })
      return
    }
    cancelRadio()
    const controller = new AbortController()
    radioRequestRef.current = controller
    try {
      const exclude = [
        ...(state.radio?.seenIds || []),
        ...state.queue.map((item) => item.id),
        track?.id,
      ].reverse()
      const data = await api.getRadio(track.id, exclude, 24, { timeout: 15000, signal: controller.signal })
      if (controller.signal.aborted) return
      const tracks = (data.tracks || []).filter((item) => item
        && item.is_playable !== false
        && (item.source === 'spotify'
          || item.source === 'soundcloud'
          || (item.source === 'youtube' && item.is_music_track === true)))
      if (!tracks.length) {
        if (autoAdvance) dispatch({ type: 'NEXT' })
        return
      }
      dispatch({ type: 'RADIO_APPEND', tracks, autoAdvance })
      toast(`${initial ? 'Kişisel radyo başladı' : 'Radyo devam ediyor'} · ${Math.min(12, tracks.length)} öneri sıraya eklendi`)
    } catch {
      if (!controller.signal.aborted && autoAdvance) dispatch({ type: 'NEXT' })
    } finally {
      if (radioRequestRef.current === controller) radioRequestRef.current = null
    }
  }, [auth.loading, auth.user, cancelRadio, state.queue, state.radio?.seenIds, toast])

  // Audio olayları
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return undefined
    const onTime = () => {
      if (activeAudioTrackRef.current !== state.queue[state.index]?.id) return
      const session = playSessionRef.current
      if (session?.trackId === state.queue[state.index]?.id) {
        session.maxProgress = Math.max(session.maxProgress, audio.currentTime)
        if (Number.isFinite(audio.duration)) session.duration = Math.max(session.duration, audio.duration)
      }
      const second = Math.floor(audio.currentTime)
      if (second !== tickSecRef.current) {
        tickSecRef.current = second
        dispatch({ type: 'SET_PROGRESS', value: audio.currentTime })
      }
    }
    const onMeta = () => {
      const track = state.queue[state.index]
      if (!track || activeAudioTrackRef.current !== track.id) return
      if (Number.isFinite(audio.duration)) {
        updateMediaDuration(track.id, audio)
        // WebM akışlarında tarayıcı, dosyanın tamamı gelmeden yalnızca yüklenen
        // bölümün süresini bildirebilir. Bilinen katalog süresini bu tahminle
        // kısaltma; gerçek medya daha uzunsa onu kullan.
        const trackDuration = Number(track.duration) || 0
        dispatch({ type: 'SET_DURATION', value: Math.max(trackDuration, audio.duration) })
      }
    }
    const onPlay = () => {
      if (activeAudioTrackRef.current !== state.queue[state.index]?.id) return
      dispatch({ type: 'SET_PLAYING', value: true })
    }
    const onPause = () => {
      if (internalPauseEventsRef.current > 0) {
        internalPauseEventsRef.current -= 1
        return
      }
      if (audio.ended) return
      if (activeAudioTrackRef.current !== state.queue[state.index]?.id) return
      dispatch({ type: 'SET_PLAYING', value: false })
    }
    const onEnded = () => {
      if (activeAudioTrackRef.current !== state.queue[state.index]?.id) return
      if (recoverPrematureEnd(audio, state.queue[state.index])) return
      if (sleepTimer && (sleepTimer.trackId === activeAudioTrackRef.current || sleepTimer.deadline <= Date.now())) {
        finalizePlaySession(playSessionRef.current, true)
        playSessionRef.current = null
        finishSleep()
        return
      }
      const loopsSameTrack = state.repeat === 'track' || (state.repeat === 'context' && state.queue.length <= 1)
      if (loopsSameTrack) {
        // Tek parça döngüsü: başa sar ve çalmaya devam et.
        // NEXT dispatch edilmez — reducer zaten repeat==='track' durumunu korur.
        try { audio.currentTime = 0 } catch { /* sessiz */ }
        tickSecRef.current = 0
        dispatch({ type: 'SET_PROGRESS', value: 0 })
        audio.play().catch((error) => {
          const trackId = activeAudioTrackRef.current
          if (error?.name === 'AbortError' || trackId !== state.queue[state.index]?.id) return
          if (error?.name === 'NotAllowedError') {
            blockedPlayback(trackId, audio, error)
            return
          }
          if (fallBackFromQuality(trackId) || fallBackToLocalStream(audio, trackId) || retryPlayback(trackId)) return
          reportPlaybackFailure(trackId, 'play', error?.name, audio.error?.code, error?.code)
          dispatch({ type: 'SET_PLAYING', value: false })
          const message = error?.name === 'NotSupportedError'
            ? 'Ses akışının biçimi tarayıcı tarafından desteklenmiyor.'
            : 'Ses akışı tekrar başlatılamadı. Tekrar deneyin.'
          dispatch({ type: 'SET_ERROR', message })
          toast(message, 'error')
        })
        return
      }
      finalizePlaySession(playSessionRef.current, true)
      playSessionRef.current = null
      const atLastTrack = state.index >= state.queue.length - 1
      if (state.repeat === 'off' && atLastTrack && state.queue[state.index]) {
        if (state.stopAtEnd || auth.loading || !auth.user || !settingsRef.current.radioAutoplay) {
          dispatch({ type: 'SET_PLAYING', value: false })
          return
        }
        if (!state.radio?.active) dispatch({ type: 'START_RADIO', seed: state.queue[state.index] })
        dispatch({ type: 'SET_PLAYING', value: false })
        void extendRadio(state.queue[state.index], { autoAdvance: true, initial: !state.radio?.active })
        return
      }
      dispatch({ type: 'NEXT' })
    }
    const onPlaying = () => {
      const track = state.queue[state.index]
      if (!track || activeAudioTrackRef.current !== track.id) return
      beginPlaySession(track)
      const key = `${track.id}:${requestRef.current}`
      if (playedRef.current !== key) {
        playedRef.current = key
        recordPlay(track).catch(() => {})
      }
      retryRef.current.attempts = 0
      dispatch({ type: 'CLEAR_ERROR' })
      dispatch({ type: 'SET_PLAYING', value: true })
      if (!analyserRef.current) ensureAnalyser()
    }
    const onError = () => {
      if (activeAudioTrackRef.current !== state.queue[state.index]?.id) return
      if (fallBackFromQuality(activeAudioTrackRef.current)) return
      if (fallBackToLocalStream(audio, activeAudioTrackRef.current)) return
      if (retryPlayback(activeAudioTrackRef.current)) return
      dispatch({ type: 'SET_PLAYING', value: false })
      reportPlaybackFailure(activeAudioTrackRef.current, 'media', 'MediaError', audio.error?.code)
      const message = audio.error?.code === 4
        ? 'Bu parçanın ses kaynağı tarayıcıda açılamadı.'
        : audio.error?.code === 2
          ? 'Ses akışı ağ üzerinden tamamlanamadı. Tekrar dene.'
          : 'Ses akışı yüklenemedi. Tekrar dene.'
      dispatch({ type: 'SET_ERROR', message })
      toast(message, 'error')
    }
    audio.addEventListener('timeupdate', onTime)
    audio.addEventListener('loadedmetadata', onMeta)
    audio.addEventListener('durationchange', onMeta)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('playing', onPlaying)
    audio.addEventListener('error', onError)
    return () => {
      audio.removeEventListener('timeupdate', onTime)
      audio.removeEventListener('loadedmetadata', onMeta)
      audio.removeEventListener('durationchange', onMeta)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('playing', onPlaying)
      audio.removeEventListener('error', onError)
    }
  }, [state.queue, state.index, state.repeat, state.stopAtEnd, sleepTimer, finishSleep, recordPlay, extendRadio, ensureAnalyser, toast, recoverPrematureEnd, fallBackFromQuality, fallBackToLocalStream, retryPlayback, beginPlaySession, finalizePlaySession, updateMediaDuration, reportPlaybackFailure, blockedPlayback])

  // Media Session — sistem medya tuşları, kilit ekranı, bildirimler
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return undefined
    // Kuyruk boşaldıysa eski şarkı kilit ekranında kalmasın.
    if (!current) {
      try {
        navigator.mediaSession.metadata = null
        for (const action of ['play', 'pause', 'previoustrack', 'nexttrack', 'seekto']) {
          navigator.mediaSession.setActionHandler(action, null)
        }
      } catch { /* media session desteklenmiyorsa sessiz */ }
      return undefined
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: current.title,
        artist: current.artist,
        album: current.album || '',
        artwork: current.cover_url ? [{ src: current.cover_url, sizes: '512x512', type: 'image/jpeg' }] : [],
      })
      navigator.mediaSession.setActionHandler('play', () => dispatch({ type: 'SET_PLAYING', value: true }))
      navigator.mediaSession.setActionHandler('pause', () => dispatch({ type: 'SET_PLAYING', value: false }))
      navigator.mediaSession.setActionHandler('previoustrack', () => mediaControlsRef.current?.prev())
      navigator.mediaSession.setActionHandler('nexttrack', () => mediaControlsRef.current?.next())
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (Number.isFinite(details.seekTime)) mediaControlsRef.current?.seek(details.seekTime)
      })
    } catch { /* media session desteklenmiyorsa sessiz */ }
    return undefined
  }, [current])

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return
    try { navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused' } catch { /* sessiz */ }
  }, [state.playing])

  // ---- Kontroller ----
  const getPlaybackPosition = useCallback((trackId) => (
    activeAudioTrackRef.current === trackId ? audioRef.current?.currentTime : undefined
  ), [])

  const seek = useCallback((value) => {
    const audio = audioRef.current
    const position = Number(value)
    if (!audio || !current || !Number.isFinite(position)) return
    const pending = earlyEndRecoveryRef.current
    if (pending?.trackId === current.id) {
      pending.position = Math.max(0, position)
      pending.applyPosition?.()
      return
    }
    if (activeAudioTrackRef.current !== current.id) return
    if (partialStreamRef.current && position > 0) {
      openCompletedStream(audio, current, position, true)
      return
    }
    try {
      audio.currentTime = position
      dispatch({ type: 'SEEK', value: audio.currentTime })
    } catch { /* akış henüz seek kabul etmiyor */ }
  }, [current, openCompletedStream])

  const playContext = useCallback((tracks, startIndex = 0, contextName = '', contextId = null, shuffle = state.shuffle) => {
    cancelRadio()
    ensureAnalyser()
    if (current && tracks?.[startIndex]?.id === current.id) seek(0)
    dispatch({ type: 'PLAY_CONTEXT', tracks, startIndex, contextName, contextId, shuffle })
  }, [cancelRadio, current, ensureAnalyser, seek, state.shuffle])

  const resumePlayback = useCallback(({ tracks, position, stopAtEnd }) => {
    if (current || !tracks?.[0]?.id || !Number.isFinite(position)) return
    cancelRadio()
    ensureAnalyser()
    resumeRef.current = { trackId: tracks[0].id, position }
    dispatch({ type: 'PLAY_CONTEXT', tracks, preserveOrder: true, stopAtEnd, contextName: 'Kaldığın yer' })
  }, [cancelRadio, current, ensureAnalyser])

  const playShuffled = useCallback((tracks, contextName = '', contextId = null) => {
    const startIndex = Math.floor(Math.random() * (tracks?.length || 0))
    playContext(tracks, startIndex, contextName, contextId, true)
  }, [playContext])

  const recordRadioSkip = useCallback((track = current) => {
    if (!state.radio?.active || !track) return
    const kind = classifyRadioSkip(state.progress, state.duration)
    if (kind) dispatch({ type: 'RADIO_FEEDBACK', kind, artist: track.artist })
  }, [current, state.duration, state.progress, state.radio?.active])

  const jump = useCallback((index) => {
    if (Number(index) !== state.index) recordRadioSkip()
    if (current && state.queue[index]?.id === current.id) seek(0)
    dispatch({ type: 'SET_CURRENT', index, playing: true })
  }, [current, recordRadioSkip, seek, state.index, state.queue])

  const next = useCallback(() => {
    if (!current) return
    recordRadioSkip()
    if ((state.repeat === 'track' && state.index === state.queue.length - 1) || (state.repeat === 'context' && state.queue.length === 1)) {
      seek(0)
      dispatch({ type: 'SET_PLAYING', value: true })
      return
    }
    const atLastTrack = state.index >= 0 && state.index >= state.queue.length - 1
    if (state.radio?.active && atLastTrack) {
      dispatch({ type: 'SET_PLAYING', value: false })
      void extendRadio(current, { autoAdvance: true })
      return
    }
    if (atLastTrack && state.repeat === 'off') seek(0)
    dispatch({ type: 'NEXT', manual: true })
  }, [current, extendRadio, recordRadioSkip, seek, state.index, state.queue.length, state.radio?.active, state.repeat])
  const prev = useCallback(() => {
    if (!current) return
    if (state.progress > 3 || (state.index === 0 && (state.repeat !== 'context' || state.queue.length === 1))) seek(0)
    else dispatch({ type: 'PREV' })
  }, [current, seek, state.index, state.progress, state.queue.length, state.repeat])
  const toggle = useCallback(() => {
    const audio = audioRef.current
    if (state.error && current && (audio?.error || !audio?.src)) {
      retryRef.current = { trackId: current.id, attempts: 0 }
      setResolveNonce((value) => value + 1)
    }
    dispatch({ type: 'TOGGLE_PLAY' })
  }, [current, state.error])
  useLayoutEffect(() => { mediaControlsRef.current = { next, prev, seek } }, [next, prev, seek])
  const setVolume = useCallback((value) => {
    dispatch({ type: 'VOLUME', value })
  }, [])
  const toggleMute = useCallback(() => dispatch({ type: 'TOGGLE_MUTE' }), [])
  const cycleRepeat = useCallback(() => dispatch({ type: 'CYCLE_REPEAT' }), [])
  const toggleShuffle = useCallback(() => dispatch({ type: 'TOGGLE_SHUFFLE' }), [])
  const moveQueueItem = useCallback((from, to) => dispatch({ type: 'MOVE_QUEUE_ITEM', from, to }), [])
  const removeFromQueue = useCallback((index) => dispatch({ type: 'REMOVE_FROM_QUEUE', index }), [])
  const enqueue = useCallback((track, next = false) => {
    if (!track?.id || track.id === current?.id) return
    dispatch({ type: 'ENQUEUE', track, next })
    const note = !current ? 'çalma sırasına eklendi' : next ? 'sıradaki parça oldu' : 'sıranın sonuna eklendi'
    toast(`“${track.title}” ${note}.`, 'success')
  }, [current, toast])
  const clearUpcoming = useCallback(() => {
    cancelRadio()
    dispatch({ type: 'CLEAR_UPCOMING' })
  }, [cancelRadio])
  const clearQueue = useCallback(() => {
    cancelRadio()
    dispatch({ type: 'RESET' })
  }, [cancelRadio])
  const toggleNowPlaying = useCallback(() => setNowPlayingPanel((open) => !open), [])
  const openNowPlaying = useCallback(() => setNowPlayingPanel(true), [])
  const closeNowPlaying = useCallback(() => setNowPlayingPanel(false), [])

  const playRadio = useCallback((track) => {
    if (auth.loading) return
    if (!auth.user) {
      openAuthPrompt()
      return
    }
    ensureAnalyser()
    if (!track) return
    dispatch({ type: 'START_RADIO', seed: track })
    void extendRadio(track, { initial: true })
  }, [auth.loading, auth.user, ensureAnalyser, extendRadio, openAuthPrompt])

  const value = useMemo(() => ({
    ...state,
    current,
    mediaDuration: mediaMetadata && mediaMetadata.trackId === current?.id ? mediaMetadata.duration : 0,
    loading: Boolean(current && !state.error && loadingNote),
    loadingNote,
    sleepTimer,
    scheduleSleep,
    nowPlayingPanel,
    playContext,
    resumePlayback,
    playShuffled,
    jump,
    next,
    prev,
    toggle,
    seek,
    getPlaybackPosition,
    setVolume,
    toggleMute,
    cycleRepeat,
    toggleShuffle,
    moveQueueItem,
    removeFromQueue,
    enqueue,
    clearUpcoming,
    clearQueue,
    toggleNowPlaying,
    openNowPlaying,
    closeNowPlaying,
    playRadio,
    getWaveData,
    getFrequencyData,
  }), [state, current, mediaMetadata, loadingNote, sleepTimer, scheduleSleep, nowPlayingPanel, playContext, resumePlayback, playShuffled, jump, next, prev, toggle, seek, getPlaybackPosition, setVolume, toggleMute, cycleRepeat, toggleShuffle, moveQueueItem, removeFromQueue, enqueue, clearUpcoming, clearQueue, toggleNowPlaying, openNowPlaying, closeNowPlaying, playRadio, getWaveData, getFrequencyData])

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>
}

export function usePlayer() {
  const value = useContext(PlayerContext)
  if (!value) throw new Error('usePlayer must be used inside PlayerProvider')
  return value
}
