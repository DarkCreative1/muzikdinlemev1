import { Button as BaseButton } from '@base-ui/react/button'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import { Toggle } from '@base-ui/react/toggle'
import { Dialog } from '@base-ui/react/dialog'
import { ChevronDown, Heart, ListPlus, Pause, Play, Radio, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import Artwork from '../music/Artwork.jsx'
import IconButton from '../ui/IconButton.jsx'
import SleepTimer from './SleepTimer.jsx'
import PulseRail from './PulseRail.jsx'
import LyricsView from './LyricsView.jsx'
import AddToPlaylistDialog from '../ui/AddToPlaylistDialog.jsx'
import { readFavoriteState } from '../../lib/uiState.js'

const QueueList = lazy(() => import('./QueueList.jsx'))

// Mobilde Tam Ekran "Şu An Çalıyor" — Çoklu Temaya Uyumlu Modal Görünümü
export default function MobileNowPlaying({ open, onClose }) {
  const player = usePlayer()
  const { toggleFavorite, isFavorite, canEditLibrary } = useLibrary()
  const { toast } = useUI()
  const [tab, setTab] = useState('player') // 'player' | 'lyrics' | 'queue'
  const [lyricsFocus, setLyricsFocus] = useState(false)
  const [dialogTrack, setDialogTrack] = useState(null)

  const track = player.current
  const nextTrack = player.repeat === 'track' ? track
    : player.queue[player.index + 1] ?? (player.repeat === 'context' && !player.radio?.active ? player.queue[0] : null)

  useEffect(() => {
    if (!open || tab !== 'lyrics' || !player.playing) {
      setLyricsFocus(false)
      return undefined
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
  }, [open, tab, player.playing])

  if (!track) return null

  const fav = isFavorite(track.id)

  const handleFavorite = async () => {
    try {
      if (!canEditLibrary()) return
      const data = await toggleFavorite(track)
      toast(readFavoriteState(data) ? 'Favorilere eklendi.' : 'Favorilerden çıkarıldı.', 'success')
    } catch (error) {
      toast(`Favoriler güncellenemedi: ${error.message}`, 'error')
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose?.() }}>
      <Dialog.Portal>
        <Dialog.Popup className={`mobile-now-playing${tab === 'lyrics' ? ' mobile-now-playing--lyrics' : ''}${lyricsFocus ? ' mobile-now-playing--lyrics-focus' : ''}`} aria-label={`${track.title} tam ekran oynatıcı`}>
          {tab === 'player' && track.cover_url && (
            <div className="mobile-now-playing__ambience" aria-hidden="true">
              <img src={track.cover_url} alt="" />
            </div>
          )}
          {/* Üst Kapatma ve Sekme Başlığı */}
          <div className="mobile-now-playing__header">
            <IconButton label="Oynatıcıyı küçült" onClick={onClose}>
              <ChevronDown size={24} strokeWidth={2.5} />
            </IconButton>

            <ToggleGroup className="mobile-player-tabs" aria-label="Oynatıcı görünümleri" value={[tab]} onValueChange={([next]) => { if (next) setTab(next) }}>
              <Toggle
                className="mobile-player-tabs__button"
                value="player"
              >
                Şimdi
              </Toggle>
              <Toggle
                className="mobile-player-tabs__button"
                value="lyrics"
              >
                Sözler
              </Toggle>
              <Toggle
                className="mobile-player-tabs__button"
                value="queue"
              >
                Sıra
              </Toggle>
            </ToggleGroup>

            <IconButton label="Radyo başlat" onClick={() => player.playRadio(track)}>
              <Radio size={20} strokeWidth={2.5} />
            </IconButton>
          </div>

          {/* Tab: Player */}
          {tab === 'player' && (
            <div className="mobile-now-playing__body">
              {/* Büyük Kapak Görseli */}
              <div className="mobile-now-playing__art">
                <Artwork src={track.cover_url} alt={`${track.title} kapağı`} seed={track.id} />
              </div>

              {/* Parça ve Sanatçı Bilgisi + Favori / Ekle */}
              <div className="mobile-now-playing__details">
                <div className="mobile-now-playing__meta">
                  <h2 className="mobile-now-playing__title">{track.title}</h2>
                  <p className="mobile-now-playing__artist">{player.error || track.artist}</p>
                </div>
                <div className="mobile-now-playing__track-actions">
                  <IconButton
                    label={fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                    active={fav}
                    aria-pressed={fav}
                    onClick={handleFavorite}
                  >
                    <Heart size={22} strokeWidth={2.5} fill={fav ? 'currentColor' : 'none'} />
                  </IconButton>
                  <IconButton label="Çalma listesine ekle" onClick={() => canEditLibrary() && setDialogTrack(track)}>
                    <ListPlus size={22} strokeWidth={2.5} />
                  </IconButton>
                </div>
              </div>

              {/* Seeker / PulseRail */}
              <div className="mobile-now-playing__seek">
                <PulseRail />
              </div>

              {/* Oynatma Kontrolleri */}
              <div className="mobile-now-playing__transport">
                <IconButton label="Karıştır" active={player.shuffle} onClick={player.toggleShuffle}>
                  <Shuffle size={20} strokeWidth={2.5} />
                </IconButton>
                <IconButton label="Önceki parça" onClick={player.prev}>
                  <SkipBack size={26} strokeWidth={2.5} fill="currentColor" />
                </IconButton>
                <BaseButton
                  type="button"
                  className="btn btn--primary mobile-now-playing__toggle"
                  onClick={player.toggle}
                  aria-label={player.playing ? 'Duraklat' : player.error ? 'Yeniden dene' : 'Çal'}
                >
                  {player.playing ? <Pause size={28} strokeWidth={2.5} fill="currentColor" /> : <Play size={28} strokeWidth={2.5} fill="currentColor" />}
                </BaseButton>
                <IconButton label="Sonraki parça" onClick={player.next}>
                  <SkipForward size={26} strokeWidth={2.5} fill="currentColor" />
                </IconButton>
                <IconButton
                  label={player.repeat === 'off' ? 'Tekrar: kapalı' : player.repeat === 'context' ? 'Tekrar: liste' : 'Tekrar: parça'}
                  active={player.repeat !== 'off'}
                  onClick={player.cycleRepeat}
                >
                  {player.repeat === 'track' ? <Repeat1 size={20} strokeWidth={2.5} /> : <Repeat size={20} strokeWidth={2.5} />}
                </IconButton>
              </div>
              <div className="mobile-upcoming">
                <button type="button" onClick={() => setTab('queue')}>
                  {nextTrack && <span className="queue-item__art"><Artwork src={nextTrack.cover_url} seed={nextTrack.id} /></span>}
                  <span className="queue-copy">
                    <small>{nextTrack ? 'Sıradaki' : 'Çalma sırası'}</small>
                    <strong>{nextTrack ? nextTrack.title : 'Sırayı aç'}</strong>
                  </span>
                </button>
                <SleepTimer />
              </div>
            </div>
          )}

          {/* Tab: Lyrics */}
          {tab === 'lyrics' && <LyricsView key={track.id} track={track} mobile focusMode={lyricsFocus} />}

          {/* Tab: Queue */}
          {tab === 'queue' && (
            <div className="mobile-now-playing__tab-content">
              <h3 style={{ fontSize: '1.2rem', fontWeight: 800, margin: '0 0 16px', color: 'var(--text-primary)' }}>
                Çalma sırası
              </h3>
              <Suspense fallback={<p role="status">Sıra yükleniyor…</p>}>
                <QueueList />
              </Suspense>
            </div>
          )}

          <AddToPlaylistDialog
            open={Boolean(dialogTrack)}
            track={dialogTrack}
            onClose={() => setDialogTrack(null)}
          />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
