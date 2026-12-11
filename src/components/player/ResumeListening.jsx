import { Play, X } from 'lucide-react'
import { useState } from 'react'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { clearBookmark, readBookmark } from '../../lib/playbackBookmark.js'
import { formatDuration } from '../../lib/track.js'
import Artwork from '../music/Artwork.jsx'
import Button from '../ui/Button.jsx'
import IconButton from '../ui/IconButton.jsx'

export default function ResumeListening({ owner }) {
  const player = usePlayer()
  const [bookmark, setBookmark] = useState(() => readBookmark(owner))
  if (player.current || !bookmark || bookmark.owner !== owner) return null
  const { tracks, position } = bookmark
  const track = tracks[0]
  const dismiss = () => {
    clearBookmark()
    setBookmark(null)
  }
  return (
    <section className="resume-listening" aria-label="Dinlemeye devam et">
      <span className="queue-item__art"><Artwork src={track.cover_url} seed={track.id} /></span>
      <span className="queue-copy">
        <small>Kaldığın yer · {formatDuration(position)}{track.duration > 0 && ` / ${formatDuration(track.duration)}`}</small>
        <strong title={track.title}>{track.title}</strong>
        <small>{track.artist}</small>
      </span>
      <Button icon={<Play size={16} fill="currentColor" />} onClick={() => player.resumePlayback(bookmark)}>Devam et</Button>
      <IconButton label="Kaldığım yeri unut" onClick={dismiss}><X size={18} /></IconButton>
    </section>
  )
}
