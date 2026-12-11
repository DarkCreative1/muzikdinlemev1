import { Button as BaseButton } from '@base-ui/react/button'
import { Heart, ListMusic, ListPlus, Pause, Play, Radio, Repeat, Repeat1, Shuffle, SkipBack, SkipForward, Volume1, Volume2, VolumeX } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Link } from 'react-router-dom'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import Artwork from '../music/Artwork.jsx'
import IconButton from '../ui/IconButton.jsx'
import RangeSlider from '../ui/RangeSlider.jsx'
import SleepTimer from './SleepTimer.jsx'
import PulseRail from './PulseRail.jsx'
import AddToPlaylistDialog from '../ui/AddToPlaylistDialog.jsx'
import { readFavoriteState } from '../../lib/uiState.js'

const DeviceMenu = lazy(() => import('./DeviceMenu.jsx'))

// Alt Sabit Oynatıcı Çubuğu (Global Player) — Çoklu Temaya Uyumlu Ses Konsolu
export default function GlobalPlayer({ device, queueOpen, toggleQueue }) {
  const player = usePlayer()
  const { toggleFavorite, isFavorite, canEditLibrary } = useLibrary()
  const { toast } = useUI()
  const [dialogTrack, setDialogTrack] = useState(null)

  if (!player.current) return null

  const track = player.current
  const fav = isFavorite(track.id)

  const handleFavoriteToggle = async () => {
    try {
      if (!canEditLibrary()) return
      const data = await toggleFavorite(track)
      toast(readFavoriteState(data) ? 'Favorilere eklendi.' : 'Favorilerden çıkarıldı.', 'success')
    } catch (error) {
      toast(`Favoriler güncellenemedi: ${error.message}`, 'error')
    }
  }

  const volumeIcon = () => {
    if (player.muted || player.volume === 0) return <VolumeX size={19} strokeWidth={2.5} />
    if (player.volume < 0.5) return <Volume1 size={19} strokeWidth={2.5} />
    return <Volume2 size={19} strokeWidth={2.5} />
  }

  return (
    <footer className="player-bar player-bar--desktop" aria-label="Ses Oynatıcısı">
      {/* Sol: Aktif Parça Bilgisi */}
      <div className="player-bar__now">
        <span className="player-bar__art">
          <Artwork src={track.cover_url} alt={`${track.title} kapağı`} seed={track.id} />
        </span>
        <div className="player-bar__meta">
          <Link to={`/track/${encodeURIComponent(track.id)}`} className="player-bar__title text-link" title={track.title}>
            {track.title}
          </Link>
          {player.error ? (
            <button type="button" className="player-bar__artist text-link" onClick={player.toggle}>
              Oynatılamadı · Yeniden dene
            </button>
          ) : (
            <Link to={`/artist/${encodeURIComponent(track.artist)}`} className="player-bar__artist text-link" title={track.artist}>
              {track.artist}
            </Link>
          )}
        </div>
        <div className="player-bar__track-actions">
          <IconButton
            label={fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
            active={fav}
            aria-pressed={fav}
            onClick={handleFavoriteToggle}
          >
            <Heart size={18} strokeWidth={2} fill={fav ? 'currentColor' : 'none'} />
          </IconButton>
          <IconButton label="Çalma listesine ekle" onClick={() => canEditLibrary() && setDialogTrack(track)}>
            <ListPlus size={18} strokeWidth={2} />
          </IconButton>
        </div>
      </div>

      {/* Orta: Kontroller & PulseRail Dalga Biçimi */}
      <div className="player-bar__center">
        <div className="player-bar__controls">
          <IconButton
            label={player.shuffle ? 'Karıştırmayı kapat' : 'Karıştırmayı aç'}
            active={player.shuffle}
            onClick={player.toggleShuffle}
          >
            <Shuffle size={17} strokeWidth={2.5} />
          </IconButton>

          <IconButton
            label="Önceki parça"
            title="Önceki parça (Shift + ←)"
            aria-keyshortcuts="Shift+ArrowLeft"
            onClick={player.prev}
          >
            <SkipBack size={20} strokeWidth={2.5} fill="currentColor" />
          </IconButton>

          <BaseButton
            type="button"
            className="btn btn--primary player-bar__toggle"
            aria-keyshortcuts="Space"
            title={player.playing ? 'Duraklat (Boşluk)' : 'Çal (Boşluk)'}
            onClick={player.toggle}
            aria-label={player.playing ? 'Duraklat' : player.error ? 'Yeniden dene' : 'Çal'}
          >
            {player.playing ? (
              <Pause size={22} strokeWidth={2.5} fill="currentColor" />
            ) : (
              <Play size={22} strokeWidth={2} fill="currentColor" />
            )}
          </BaseButton>

          <IconButton
            label="Sonraki parça"
            title="Sonraki parça (Shift + →)"
            aria-keyshortcuts="Shift+ArrowRight"
            onClick={player.next}
          >
            <SkipForward size={20} strokeWidth={2.5} fill="currentColor" />
          </IconButton>

          <IconButton
            label={
              player.repeat === 'off' ? 'Tekrar: kapalı'
              : player.repeat === 'context' ? 'Tekrar: liste'
              : 'Tekrar: parça'
            }
            active={player.repeat !== 'off'}
            onClick={player.cycleRepeat}
          >
            {player.repeat === 'track' ? (
              <Repeat1 size={17} strokeWidth={2.5} />
            ) : (
              <Repeat size={17} strokeWidth={2.5} />
            )}
          </IconButton>
        </div>

        <PulseRail />
      </div>

      {/* Sağ: Radyo, Sıra / Panel, Ses Kontrolleri */}
      <div className="player-bar__side">
        <SleepTimer />
        <IconButton
          className="player-bar__radio"
          label="Benzer parçalar radyosu başlat"
          onClick={() => player.playRadio(track)}
        >
          <Radio size={18} strokeWidth={2.5} />
        </IconButton>

        <IconButton
          label={queueOpen ? 'Çalan parçaya dön' : 'Çalma sırasını aç'}
          active={queueOpen}
          aria-pressed={queueOpen}
          onClick={toggleQueue}
        >
          <ListMusic size={19} strokeWidth={2.5} />
        </IconButton>

        <Suspense fallback={null}><DeviceMenu device={device} side="top" /></Suspense>

        <div className="player-bar__volume">
          <IconButton
            label={player.muted ? 'Sesi aç' : 'Sesi kapat'}
            onClick={player.toggleMute}
            className="icon-btn--sm"
          >
            {volumeIcon()}
          </IconButton>

          <RangeSlider
            value={player.muted ? 0 : player.volume}
            max={1}
            step={0.01}
            label="Ses seviyesi"
            onChange={player.setVolume}
          />
        </div>
      </div>

      <AddToPlaylistDialog
        open={Boolean(dialogTrack)}
        track={dialogTrack}
        onClose={() => setDialogTrack(null)}
      />
    </footer>
  )
}
