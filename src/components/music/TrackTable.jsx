import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../ui/Table.jsx'
import Skeleton from '../ui/Skeleton.jsx'
import { Button as BaseButton } from '@base-ui/react/button'
import { Heart, Play } from 'lucide-react'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import Artwork from './Artwork.jsx'
import TrackOptions from './TrackOptions.jsx'
import { formatTime } from '../../data/catalog.js'
import { mediaKey } from '../../lib/mediaKey.js'
import { readFavoriteState } from '../../lib/uiState.js'

// Parça Listesi Tablosu — Çoklu Temaya Uyumlu Veri Tablosu
export default function TrackTable({
  tracks = [],
  contextId,
  contextName,
  loading = false,
  emptyText = 'Henüz parça yok.',
  onRemoveTrack,
  startIndex = 1,
  queue = tracks,
}) {
  const player = usePlayer()
  const { toggleFavorite, isFavorite, canEditLibrary } = useLibrary()
  const { toast } = useUI()

  if (loading) {
    return (
      <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {Array.from({ length: 6 }).map((_, index) => (
          <div
            key={index}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
              padding: '12px 14px',
              border: 'var(--border-sub)',
              borderRadius: 'var(--radius-inner)',
              background: 'var(--surface)',
              boxShadow: 'var(--shadow-btn)',
            }}
          >
            <Skeleton style={{ width: 28, height: 16 }} />
            <Skeleton style={{ width: 42, height: 42 }} />
            <div style={{ flex: 1 }}>
              <Skeleton className="skeleton--title" style={{ width: '40%', marginBottom: 6 }} />
              <Skeleton className="skeleton--text" style={{ width: '25%' }} />
            </div>
            <Skeleton className="skeleton--text" style={{ width: 44 }} />
          </div>
        ))}
      </div>
    )
  }

  if (!tracks?.length) {
    return (
      <p style={{ padding: '36px 12px', textAlign: 'center', fontSize: '1rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        {emptyText}
      </p>
    )
  }

  const handleFavoriteToggle = async (track) => {
    try {
      if (!canEditLibrary()) return
      const data = await toggleFavorite(track)
      toast(readFavoriteState(data) ? 'Favorilere eklendi.' : 'Favorilerden çıkarıldı.', 'success')
    } catch (error) {
      toast(`Favoriler güncellenemedi: ${error.message}`, 'error')
    }
  }

  const playRow = (track, index) => {
    if (player.current?.id === track.id) player.toggle()
    else player.playContext(queue, queue === tracks ? index : startIndex - 1 + index, contextName, contextId)
  }

  return (
      <div className="track-table-surface">
          <Table className="track-table">
          <colgroup>
            <col className="track-table__play-col" />
            <col />
            <col className="track-table__duration-col" />
            <col className="track-table__actions-col" />
          </colgroup>
          <TableHeader>
            <TableRow>
              <TableHead className="track-table__play-col">#</TableHead>
              <TableHead>Başlık</TableHead>
              <TableHead className="track-table__duration-col">Süre</TableHead>
              <TableHead className="track-table__actions-col">İşlemler</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {tracks.map((track, index) => {
              const active = player.current?.id === track.id
              const fav = isFavorite(track.id)

              return (
                <TableRow
                  key={mediaKey(track, 'track', index)}
                  className={`track-row ${active ? 'is-active' : 'track-row--hover'}`}
                  onDoubleClick={(event) => {
                    if (!event.target.closest('button, a')) playRow(track, index)
                  }}
                >
                  {/* Sıra / Çal Butonu */}
                  <TableCell style={{ textAlign: 'center' }}>
                    <BaseButton
                      type="button"
                      className="track-row__play"
                      aria-label={active && player.playing ? `${track.title} duraklat` : `${track.title} çal`}
                      onClick={() => playRow(track, index)}
                    >
                      {active && player.playing ? (
                        <span className="equalizer" aria-hidden="true">
                          <span className="equalizer__bar" style={{ animationDelay: '0s' }} />
                          <span className="equalizer__bar" style={{ animationDelay: '0.2s' }} />
                          <span className="equalizer__bar" style={{ animationDelay: '0.4s' }} />
                        </span>
                      ) : (
                        <>
                          <span className="track-row__number">{startIndex + index}</span>
                          <Play className="track-row__mobile-play" size={16} fill="currentColor" aria-hidden="true" />
                        </>
                      )}
                    </BaseButton>
                  </TableCell>

                  {/* Parça Başlığı & Sanatçı */}
                  <TableCell>
                    <BaseButton type="button" className="track-row__cell" tabIndex={-1}
                      aria-label={`${track.title} · ${track.artist} ${active && player.playing ? 'duraklat' : 'çal'}`}
                      onClick={(event) => { if (event.detail < 2) playRow(track, index) }}
                      style={{ textAlign: 'start', width: '100%' }}
                    >
                      <span className="track-row__art">
                        <Artwork src={track.cover_url} alt={`${track.title} kapağı`} seed={track.id} />
                      </span>
                      <span style={{ minWidth: 0 }}>
                        <span className="track-row__title" style={{ display: 'block' }}>
                          {track.title}
                        </span>
                        <span className="track-row__sub" style={{ display: 'block' }}>
                          {track.artist}
                        </span>
                      </span>
                    </BaseButton>
                  </TableCell>

                  {/* Süre */}
                  <TableCell className="track-table__duration-col">
                    <span className="track-row__duration">
                      {formatTime(track.duration)}
                    </span>
                  </TableCell>

                  {/* Butonlar & Menü */}
                  <TableCell className="track-table__actions-col">
                    <div className="track-row__actions">
                      <BaseButton
                        type="button"
                        className="icon-btn icon-btn--sm track-row__favorite"
                        aria-label={fav ? 'Favorilerden çıkar' : 'Favorilere ekle'}
                        onClick={() => handleFavoriteToggle(track)}
                        style={{ background: fav ? 'var(--accent)' : 'var(--surface)', color: fav ? 'var(--on-accent)' : 'var(--text-primary)' }}
                      >
                        <Heart size={15} strokeWidth={2.5} fill={fav ? 'currentColor' : 'none'} />
                      </BaseButton>
                      <TrackOptions track={track} onPlay={() => playRow(track, index)} onRemove={onRemoveTrack} />
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
          </Table>
      </div>
  )
}
