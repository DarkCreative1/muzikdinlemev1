import { Dialog } from '@base-ui/react/dialog'
import { Button as BaseButton } from '@base-ui/react/button'
import { ArrowLeft, ChevronRight, Download, Heart, ListPlus, Minimize2, PanelRightClose, PanelRightOpen, Pause, Play, Radio, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { catalogAlbumName } from '../../lib/catalogSelectors.js'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import * as api from '../../lib/api.js'
import { STREAM_READY_TIMEOUT_MS, waitForDownloadReady } from '../../lib/streamAvailability.js'
import Artwork from '../music/Artwork.jsx'
import IconButton from '../ui/IconButton.jsx'
import LyricsView from './LyricsView.jsx'
import AddToPlaylistDialog from '../ui/AddToPlaylistDialog.jsx'
import { readFavoriteState } from '../../lib/uiState.js'

const QueueList = lazy(() => import('./QueueList.jsx'))

// Sağ "Şu An Çalıyor" Paneli — Çoklu Temaya Uyumlu Panel, Sözler & Sıra
export default function NowPlayingPanel({ tab, setTab, drawer = false, compact = false, onToggleCompact }) {
  const player = usePlayer()
  const { sessionRevision } = useAuth()
  const { toggleFavorite, isFavorite, canEditLibrary } = useLibrary()
  const { toast } = useUI()
  const [lyricsFocus, setLyricsFocus] = useState(false)
  const [dialogTrack, setDialogTrack] = useState(null)
  const [downloading, setDownloading] = useState(false)
  const downloadCtrl = useRef(null)
  const panelBody = useRef(null)

  useLayoutEffect(() => {
    if (panelBody.current) panelBody.current.scrollTop = 0
  }, [tab])

  useLayoutEffect(() => {
    const shell = document.querySelector('.app-shell')
    shell?.classList.toggle('app-shell--lyrics-expanded', tab === 'lyrics')
    return () => shell?.classList.remove('app-shell--lyrics-expanded')
  }, [tab])

  useEffect(() => {
    if (tab !== 'lyrics' || !player.playing) {
      setLyricsFocus(false)
      return
    }

    let timer
    let hasAutoHidden = false
    const hideControls = () => {
      hasAutoHidden = true
      setLyricsFocus(true)
    }
    const showControls = () => {
      if (!hasAutoHidden) return
      setLyricsFocus(false)
      clearTimeout(timer)
      timer = window.setTimeout(hideControls, 3000)
    }
    timer = window.setTimeout(hideControls, 3000)
    window.addEventListener('pointermove', showControls, { passive: true })
    window.addEventListener('pointerdown', showControls, { passive: true })
    window.addEventListener('keydown', showControls)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointermove', showControls)
      window.removeEventListener('pointerdown', showControls)
      window.removeEventListener('keydown', showControls)
    }
  }, [tab, player.playing])

  useLayoutEffect(() => {
    const shell = document.querySelector('.app-shell')
    shell?.classList.toggle('app-shell--lyrics-focus', tab === 'lyrics' && player.playing && lyricsFocus)
    return () => shell?.classList.remove('app-shell--lyrics-focus')
  }, [tab, player.playing, lyricsFocus])

  useLayoutEffect(() => {
    setDownloading(false)
    return () => {
      downloadCtrl.current?.abort()
      downloadCtrl.current = null
    }
  }, [sessionRevision])

  const track = player.current

  if (!track) return null

  const fav = isFavorite(track.id)
  const albumName = catalogAlbumName(track)
  const nextTrack = player.repeat === 'track'
    ? track
    : player.queue[player.index + 1] ?? (player.repeat === 'context' && !player.radio?.active ? player.queue[0] : null)

  const handleFavoriteToggle = async () => {
    try {
      if (!canEditLibrary()) return
      const data = await toggleFavorite(track)
      toast(readFavoriteState(data) ? 'Favorilere eklendi.' : 'Favorilerden çıkarıldı.', 'success')
    } catch (error) {
      toast(`Favoriler güncellenemedi: ${error.message}`, 'error')
    }
  }

  const handleDownload = async () => {
    if (downloading || downloadCtrl.current) return
    const ctrl = new AbortController()
    downloadCtrl.current = ctrl
    setDownloading(true)
    try {
      // Start the attachment request inside the original click gesture. If the
      // browser waits for an async status poll first, it can discard activation
      // and silently block the later synthetic download click.
      const anchor = document.createElement('a')
      anchor.href = api.getDownloadFileUrl(track.id)
      anchor.download = ''
      document.body.appendChild(anchor)
      try { anchor.click() } finally { anchor.remove() }

      await waitForDownloadReady(api.getDownloadStatus, track.id, {
        signal: ctrl.signal,
        timeoutMs: STREAM_READY_TIMEOUT_MS,
        intervalMs: 1500,
      })
      if (ctrl.signal.aborted) return
      toast('Dosya tarayıcıya gönderiliyor.')
    } catch (error) {
      if (ctrl.signal.aborted || error?.name === 'AbortError') return
      toast(`İndirme başlatılamadı: ${error.message}`, 'error')
    } finally {
      if (downloadCtrl.current === ctrl) {
        downloadCtrl.current = null
        if (!ctrl.signal.aborted) setDownloading(false)
      }
    }
  }

  const content = (
    <>
      {tab !== 'now' && (
        <div className="now-playing__toolbar">
          <IconButton
            label={tab === 'lyrics' ? 'Sözleri küçült' : 'Çalan parçaya dön'}
            onClick={() => setTab('now')}
            className="icon-btn--sm"
          >
            {tab === 'lyrics' ? <Minimize2 size={16} /> : <ArrowLeft size={18} />}
          </IconButton>
          {tab === 'queue' && <h2 className="now-playing__queue-title">Çalma sırası</h2>}
          <IconButton label="Paneli kapat" onClick={player.closeNowPlaying} className="icon-btn--sm">
            <X size={18} strokeWidth={2.5} />
          </IconButton>
        </div>
      )}

      <div className="now-playing__body" ref={panelBody}>
        {/* Tab 1: Şimdi (Overview) */}
        {tab === 'now' && (
          <>
            <div className="now-playing__art">
              <Artwork
                src={track.cover_url}
                alt={`${track.title} kapağı`}
                seed={track.id}
              />
            </div>

            <div>
              <h2 className="now-playing__title">
                <Link className="text-link" to={`/track/${encodeURIComponent(track.id)}`}>
                  {track.title}
                </Link>
              </h2>
              <div className="now-playing__artist">
                <Link className="text-link" to={`/artist/${encodeURIComponent(track.artist)}`}>
                  {track.artist}
                </Link>
              </div>
              {track.album && (
                <div style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-muted)', marginTop: 4 }}>
                  {albumName ? (
                    <Link className="text-link" to={`/album/${encodeURIComponent(albumName)}?artist=${encodeURIComponent(track.artist || '')}`}>
                      {albumName}
                    </Link>
                  ) : track.album}
                </div>
              )}
            </div>

            {/* Aksiyon Butonları */}
            <div className="now-playing__actions">
              <IconButton
                label={fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                active={fav}
                onClick={handleFavoriteToggle}
                aria-pressed={fav}
              >
                <Heart size={18} strokeWidth={2.5} fill={fav ? 'currentColor' : 'none'} />
              </IconButton>
              <IconButton
                label="Çalma listesine ekle"
                onClick={() => canEditLibrary() && setDialogTrack(track)}
              >
                <ListPlus size={18} strokeWidth={2.5} />
              </IconButton>
              <IconButton
                label={downloading ? 'İndiriliyor…' : 'Parçayı indir'}
                onClick={handleDownload}
              >
                <Download size={18} strokeWidth={2.5} />
              </IconButton>
              <IconButton
                label="Radyo başlat"
                onClick={() => player.playRadio(track)}
              >
                <Radio size={18} strokeWidth={2.5} />
              </IconButton>
              <BaseButton
                type="button"
                className="btn btn--primary now-playing__toggle"
                onClick={player.toggle}
                aria-label={player.playing ? 'Duraklat' : player.error ? 'Yeniden dene' : 'Çal'}
              >
                {player.playing ? <Pause size={20} strokeWidth={2.5} fill="currentColor" /> : <Play size={20} strokeWidth={2.5} fill="currentColor" />}
              </BaseButton>
            </div>

            {(player.error || player.loadingNote) && (
              <p style={{ fontSize: '0.82rem', fontWeight: 600, margin: 0, textAlign: 'center', color: 'var(--text-muted)' }}>
                {player.error || player.loadingNote}
              </p>
            )}
          </>
        )}

        {tab !== 'queue' && (
          <LyricsView
            key={track.id}
            track={track}
            embedded={tab === 'now'}
            expanded={tab === 'lyrics'}
            focusMode={lyricsFocus}
            onToggleExpanded={() => setTab(tab === 'now' ? 'lyrics' : 'now')}
          />
        )}

        {tab === 'now' && (
          <>
            <Link className="now-playing__profile-link" to={`/artist/${encodeURIComponent(track.artist)}`}>
              <span>
                <span>Sanatçı Profili</span>
                <strong>{track.artist}</strong>
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </Link>
            <section className="now-playing__up-next" aria-label="Sıradaki">
              <div className="now-playing__up-next-header">
                <h3>Sıradaki</h3>
                <BaseButton type="button" onClick={() => setTab('queue')}>Sırayı aç</BaseButton>
              </div>
              {nextTrack ? (
                <div className="now-playing__up-next-track">
                  <div className="now-playing__up-next-art">
                    <Artwork src={nextTrack.cover_url} alt="" seed={nextTrack.id} />
                  </div>
                  <div className="now-playing__up-next-meta">
                    <strong title={nextTrack.title}>{nextTrack.title}</strong>
                    <span title={nextTrack.artist}>{nextTrack.artist}</span>
                  </div>
                </div>
              ) : <p>Sırada başka parça yok.</p>}
            </section>
          </>
        )}

        {/* Tab 3: Sıradaki Parçalar (Queue) */}
        {tab === 'queue' && (
          <Suspense fallback={<p role="status">Sıra yükleniyor…</p>}>
            <QueueList />
          </Suspense>
        )}
      </div>

      <AddToPlaylistDialog
        open={Boolean(dialogTrack)}
        track={dialogTrack}
        onClose={() => setDialogTrack(null)}
      />
    </>
  )

  const togglePanel = (
    <div className="now-playing__footer">
      <IconButton
        label={drawer ? 'Paneli gizle' : compact ? 'Sağ paneli genişlet' : 'Sağ paneli daralt'}
        onClick={drawer ? player.closeNowPlaying : onToggleCompact}
        className="now-playing__compact-toggle"
        aria-expanded={drawer ? undefined : !compact}
        aria-controls={drawer ? undefined : 'desktop-now-playing'}
      >
        {compact ? <PanelRightOpen size={20} /> : <PanelRightClose size={20} />}
      </IconButton>
    </div>
  )

  if (!drawer || tab === 'lyrics') {
    return (
      <aside
        id="desktop-now-playing"
        className={`now-playing${tab === 'lyrics' ? ' now-playing--lyrics-expanded' : ''}${compact ? ' now-playing--rail' : ''}`}
        aria-label="Şu An Çalıyor Paneli"
      >
        {!compact && content}
        {tab !== 'lyrics' && togglePanel}
      </aside>
    )
  }

  return (
    <Dialog.Root open modal={false} disablePointerDismissal onOpenChange={(open) => { if (!open) player.closeNowPlaying() }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="now-playing-backdrop now-playing-backdrop--above-player" onClick={player.closeNowPlaying} />
        <Dialog.Popup className={`now-playing now-playing--drawer${tab === 'lyrics' ? ' now-playing--lyrics-expanded' : ''}`} aria-label="Şu An Çalıyor Paneli">
          {content}
          {togglePanel}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
