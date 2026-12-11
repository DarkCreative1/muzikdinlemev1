import { useState } from 'react'
import { Heart, ListPlus, Play, Shuffle, Trash2 } from 'lucide-react'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { readFavoriteState } from '../../lib/uiState.js'
import { useUI } from '../../context/UIContext.jsx'
import Artwork from './Artwork.jsx'
import Button from '../ui/Button.jsx'
import ConfirmDialog from '../ui/ConfirmDialog.jsx'
import AddToPlaylistDialog from '../ui/AddToPlaylistDialog.jsx'

// Koleksiyon Başlığı (Hero) — Albüm, Playlist ve Sanatçı Hero
export default function CollectionHero({
  type = 'album',
  title,
  subtitle,
  meta,
  coverUrl,
  seed,
  tracks = [],
  onDelete,
  onMenu,
}) {
  const player = usePlayer()
  const { toggleFavorite, isFavorite, canEditLibrary } = useLibrary()
  const { toast, openMenu } = useUI()
  const [dialogTrack, setDialogTrack] = useState(null)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const totalDuration = tracks.reduce((sum, track) => sum + Math.max(0, Number(track?.duration) || 0), 0)
  const hours = Math.floor(totalDuration / 3600)
  const minutes = Math.floor((totalDuration % 3600) / 60)

  const handlePlay = () => {
    if (!tracks.length) return
    player.playContext(tracks, 0, title, `${type}-${seed || title}`)
  }

  const handleShuffle = () => {
    if (!tracks.length) return
    player.playShuffled(tracks, title, `${type}-${seed || title}`)
  }

  const handleFavoriteCollection = async () => {
    if (!tracks.length) return
    const track = tracks[0]
    try {
      if (!canEditLibrary()) return
      const data = await toggleFavorite(track)
      toast(readFavoriteState(data) ? 'Favorilere eklendi.' : 'Favorilerden çıkarıldı.', 'success')
    } catch (error) {
      toast(`Favoriler güncellenemedi: ${error.message}`, 'error')
    }
  }

  const hasFav = tracks.length === 1 && isFavorite(tracks[0].id)

  const typeLabel =
    type === 'album' ? 'Albüm'
    : type === 'playlist' ? 'Çalma Listesi'
    : type === 'artist' ? 'Sanatçı'
    : 'Parça'

  return (
    <>
      <div className={`hero hero--collection hero--${type}`}>
        <div className="hero__art">
          <Artwork
            src={coverUrl}
            alt={`${title} kapağı`}
            seed={seed || title}
            shape={type === 'artist' ? 'circle' : 'square'}
          />
        </div>

        <div className="hero__body">
          <span className="hero__type">{typeLabel}</span>
          <h1 className="hero__title">{title}</h1>
          {subtitle && <div className="hero__subtitle">{subtitle}</div>}

          <div className="hero__meta">
            {meta && (
              <span className="hero__meta-item">
                {meta}
              </span>
            )}
            {type !== 'track' && tracks.length > 0 && (
              <span className="hero__meta-item hero__meta-item--count">
                {tracks.length} Parça · {hours ? `${hours} sa ${minutes} dk` : `${minutes} dk`}
              </span>
            )}
          </div>
        </div>
        <div className="hero__actions">
          <Button
            variant="primary"
            size="lg"
            onClick={handlePlay}
            disabled={!tracks.length}
            aria-label={`${title} çal`}
          >
            <Play size={20} strokeWidth={2.5} fill="currentColor" />
            Çal
          </Button>

          <Button
            variant="soft"
            size="sm"
            className="hero__secondary-action hero__shuffle"
            onClick={handleShuffle}
            disabled={!tracks.length}
            aria-label={`${title} karıştırarak çal`}
          >
            <Shuffle size={20} strokeWidth={2.5} />
            <span>Karıştır</span>
          </Button>

          {tracks.length === 1 && (
            <>
              <Button
                variant="ghost"
                size="sm"
                className="hero__secondary-action"
                onClick={handleFavoriteCollection}
                aria-pressed={hasFav}
                aria-label={hasFav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                style={{ background: hasFav ? 'var(--accent)' : 'var(--surface)', color: hasFav ? 'var(--on-accent)' : undefined }}
              >
                <Heart size={18} strokeWidth={2.5} fill={hasFav ? 'currentColor' : 'none'} />
                <span>{hasFav ? 'Favorilerde' : 'Favori'}</span>
              </Button>

              <Button
                variant="ghost"
                size="sm"
                className="hero__secondary-action"
                onClick={() => canEditLibrary() && setDialogTrack(tracks[0])}
                disabled={!tracks.length}
                aria-label="Listeye ekle"
              >
                <ListPlus size={18} strokeWidth={2.5} />
                <span>Listeye Ekle</span>
              </Button>
            </>
          )}

          {onDelete && (
            <Button
              variant="danger"
              size="sm"
              className="hero__secondary-action"
              onClick={() => setConfirmOpen(true)}
              aria-label="Listeyi sil"
            >
              <Trash2 size={16} strokeWidth={2.5} />
              <span>Sil</span>
            </Button>
          )}

          {onMenu && (
            <Button
              variant="ghost"
              size="sm"
              onClick={(event) =>
                openMenu(event.clientX, event.clientY, [{ label: 'Diğer seçenekler', onClick: onMenu }], event.currentTarget)
              }
              aria-label="Daha fazla seçenek"
            >
              •••
            </Button>
          )}
        </div>
      </div>

      <AddToPlaylistDialog
        open={Boolean(dialogTrack)}
        track={dialogTrack}
        onClose={() => setDialogTrack(null)}
      />

      <ConfirmDialog
        open={confirmOpen}
        title="Bu listeyi sil?"
        text={`"${title}" kalıcı olarak silinecektir. Bu işlem geri alınamaz.`}
        confirmLabel="Listeyi Sil"
        danger
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          setConfirmOpen(false)
          onDelete?.()
        }}
      />
    </>
  )
}
