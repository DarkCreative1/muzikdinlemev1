import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Button as BaseButton } from '@base-ui/react/button'
import { GripVertical, Pause, Play, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatTotalTime } from '../../lib/track.js'
import ConfirmDialog from '../ui/ConfirmDialog.jsx'
import { usePlayer } from '../../context/PlayerContext.jsx'
import Artwork from '../music/Artwork.jsx'
import IconButton from '../ui/IconButton.jsx'

export default function QueueList({ compact = false }) {
  const player = usePlayer()
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const [confirming, setConfirming] = useState(false)
  const offset = player.index + 1
  const { upcoming, upcomingIds, time } = useMemo(() => {
    const items = player.queue.slice(offset)
    // Klavye odağı, konumu değişen parçanın tutamacında kalsın.
    const counts = new Map()
    const ids = items.map(({ id }) => {
      const count = counts.get(id) || 0
      counts.set(id, count + 1)
      return `${id}:${count}`
    })
    const duration = items.every((item) => Number(item.duration) > 0) ? formatTotalTime(items) : null
    return { upcoming: items, upcomingIds: ids, time: duration }
  }, [player.queue, offset])

  if (!player.current || !player.queue.length) {
    return <p className="queue-list__empty">Sıra boş. Bir parça çalmaya başladığında burada görünecek.</p>
  }

  const titleOf = (id) => upcoming[upcomingIds.indexOf(id)]?.title || 'Parça'
  return (
    <div className={compact ? 'queue-list queue-list--compact' : 'queue-list'}>
      <h3 className="queue-list__heading">{player.playing ? 'Şimdi çalıyor' : 'Duraklatıldı'}</h3>
      <BaseButton type="button" className="queue-current" onClick={player.toggle}
        aria-label={player.playing ? 'Çalan parçayı duraklat' : 'Seçili parçayı çal'}>
        <span className="queue-item__art"><Artwork src={player.current.cover_url} seed={player.current.id} /></span>
        <span className="queue-copy"><strong>{player.current.title}</strong><small>{player.current.artist}</small></span>
        {player.playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </BaseButton>

      <div className="queue-list__header">
        <h3 className="queue-list__heading">Sıradakiler</h3>
        {upcoming.length > 0 && <button type="button" onClick={() => setConfirming(true)}>Temizle</button>}
      </div>
      {upcoming.length === 0 ? (
        <p className="queue-list__empty">Bir şarkının üç nokta menüsünden sıraya parça ekleyebilirsin.</p>
      ) : (
        <p className="queue-list__summary">{upcoming.length} parça{time && ` · ${time}`}</p>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active, over }) => {
        if (!over) return
        const from = upcomingIds.indexOf(active.id)
        const to = upcomingIds.indexOf(over.id)
        if (from >= 0 && to >= 0 && from !== to) player.moveQueueItem(offset + from, offset + to)
      }} accessibility={{
        screenReaderInstructions: {
          draggable: 'Boşluk tuşuyla seç, ok tuşlarıyla taşı. Bırakmak için boşluk, vazgeçmek için Escape tuşuna bas.',
        },
        announcements: {
          onDragStart: ({ active }) => `${titleOf(active.id)} seçildi.`,
          onDragOver: ({ over }) => over ? `Hedef sıra ${upcomingIds.indexOf(over.id) + 1}.` : 'Geçerli hedef yok.',
          onDragEnd: ({ active, over }) => over && active.id !== over.id ? 'Sıralama tamamlandı.' : 'Sıralama değişmedi.',
          onDragCancel: () => 'Sıralama iptal edildi.',
        },
      }}>
        <SortableContext items={upcomingIds} strategy={verticalListSortingStrategy}>
          {upcoming.map((track, index) => (
            <QueueItem key={upcomingIds[index]} id={upcomingIds[index]} track={track}
              onPlay={() => player.jump(offset + index)}
              onRemove={() => player.removeFromQueue(offset + index)}
            />
          ))}
        </SortableContext>
      </DndContext>
      {player.index > 0 && (
        <details className="queue-past">
          <summary>Önceki parçalar ({player.index})</summary>
          {player.queue.slice(0, player.index).map((track, index) => (
            <button key={index} type="button" onClick={() => player.jump(index)}>
              <Play size={14} /> <span>{track.title} · {track.artist}</span>
            </button>
          ))}
        </details>
      )}
      <ConfirmDialog open={confirming} title="Sıradaki parçalar kaldırılsın mı?"
        text="Geçerli parça ve çalma listelerin korunur. Bu parçadan sonra oynatma durur."
        confirmLabel="Sırayı temizle" danger onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); player.clearUpcoming() }} />
    </div>
  )
}

function QueueItem({ id, track, onPlay, onRemove }) {
  const { attributes, listeners, setActivatorNodeRef, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      className="queue-item"
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Transform.toString(transform), transition }}
    >
        <BaseButton
          ref={setActivatorNodeRef}
          type="button"
          className="queue-item__grip queue-item__grip--handle"
          {...attributes}
          {...listeners}
          aria-label={`${track.title} parçasını taşı`}
        >
          <GripVertical size={18} strokeWidth={2.5} />
        </BaseButton>
      <BaseButton type="button" className="queue-item__main" onClick={onPlay} aria-label={`${track.title} parçasına atla`}>
        <span className="queue-item__art">
          <Artwork src={track.cover_url} alt={`${track.title} kapağı`} seed={track.id} />
        </span>
        <span style={{ minWidth: 0 }}>
          <strong title={track.title}>{track.title}</strong>
          <small title={track.artist}>{track.artist}</small>
        </span>
      </BaseButton>
      <IconButton className="queue-item__remove" label={`${track.title} parçasını sıradan kaldır`} onClick={onRemove}>
        <X size={17} />
      </IconButton>
    </div>
  )
}
