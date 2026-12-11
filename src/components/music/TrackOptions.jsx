import { Button } from '@base-ui/react/button'
import { Heart, Info, ListEnd, ListPlus, ListStart, MoreHorizontal, Pause, Play, Radio, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import { readFavoriteState } from '../../lib/uiState.js'
import ConfirmDialog from '../ui/ConfirmDialog.jsx'
import AddToPlaylistDialog from '../ui/AddToPlaylistDialog.jsx'

export default function TrackOptions({ track, onPlay, onRemove, className = '' }) {
  const player = usePlayer()
  const { isFavorite, toggleFavorite, canEditLibrary } = useLibrary()
  const { menu, openMenu, closeMenu, toast } = useUI()
  const navigate = useNavigate()
  const [dialog, setDialog] = useState(null)
  const trigger = useRef(null)
  const active = player.current?.id === track.id
  const playing = active && player.playing

  const showOptions = (event) => {
    if (menu?.trigger === event.currentTarget) return closeMenu()
    const fav = isFavorite(track.id)
    const items = [{
      label: playing ? 'Duraklat' : 'Çal',
      icon: playing ? <Pause size={17} /> : <Play size={17} />,
      onClick: active ? player.toggle : onPlay,
    }]
    if (!active) {
      if (player.current) items.push({
        label: 'Sıradaki yap', icon: <ListStart size={17} />, onClick: () => player.enqueue(track, true),
      })
      items.push({
        label: player.current ? 'Sıranın sonuna ekle' : 'Sıraya ekle',
        icon: <ListEnd size={17} />, onClick: () => player.enqueue(track),
      })
    }
    items.push(
      { separator: true },
      {
        label: fav ? 'Favorilerden çıkar' : 'Favorilere ekle',
        icon: <Heart size={17} fill={fav ? 'currentColor' : 'none'} />,
        onClick: async () => {
          if (!canEditLibrary()) return
          try {
            const result = await toggleFavorite(track)
            toast(readFavoriteState(result) ? 'Favorilere eklendi.' : 'Favorilerden çıkarıldı.', 'success')
          } catch (error) {
            if (error.name !== 'AbortError') toast(`Favoriler güncellenemedi. ${error.message}`, 'error')
          }
        },
      },
      { label: 'Çalma listesine ekle', icon: <ListPlus size={17} />, onClick: () => canEditLibrary() && setDialog('add') },
      { label: 'Radyo başlat', icon: <Radio size={17} />, onClick: () => player.playRadio(track) },
      { label: 'Parçayı göster', icon: <Info size={17} />, onClick: () => navigate(`/track/${encodeURIComponent(track.id)}`) },
    )
    if (onRemove) items.push({ separator: true }, {
      label: 'Listeden çıkar', icon: <Trash2 size={17} />, danger: true, onClick: () => setDialog('remove'),
    })
    openMenu(event.clientX, event.clientY, items, event.currentTarget)
  }

  return (
    <>
      <Button
        type="button"
        className={`icon-btn icon-btn--sm track-options ${className}`}
        aria-label={`${track.title} için seçenekler`}
        aria-haspopup="menu"
        ref={trigger}
        aria-expanded={Boolean(menu && menu.trigger === trigger.current)}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={showOptions}
      >
        <MoreHorizontal size={19} />
      </Button>
      {dialog === 'add' && <AddToPlaylistDialog open track={track} onClose={() => setDialog(null)} />}
      {dialog === 'remove' && onRemove && (
        <ConfirmDialog open danger title="Parça listeden çıkarılsın mı?"
          text={`“${track.title}” yalnızca bu çalma listesinden çıkarılacak.`}
          confirmLabel="Listeden çıkar"
          onCancel={() => setDialog(null)}
          onConfirm={() => { setDialog(null); onRemove(track) }}
        />
      )}
    </>
  )
}
