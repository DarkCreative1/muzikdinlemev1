import { Card } from '../ui/Card.jsx'
import { Button as BaseButton } from '@base-ui/react/button'
import { Pause, Play } from 'lucide-react'
import { Link } from 'react-router-dom'
import { usePlayer } from '../../context/PlayerContext.jsx'
import TrackOptions from './TrackOptions.jsx'
import Artwork from './Artwork.jsx'

// Neo-brutalist Medya Kartı — Şarkı / Albüm / Sanatçı / Playlist
export default function MediaCard({
  item,
  type = 'track',
  to,
  tracks,
  startIndex = 0,
  rank,
  contextId,
  contextName,
  onMenu,
}) {
  const player = usePlayer()
  const title = item.title || item.name || 'Adsız'
  const subtitle =
    type === 'artist' ? (item.subtitle || 'SANATÇI')
    : type === 'album' ? (item.artist || 'ALBÜM')
    : type === 'playlist' ? (item.owner || item.description || 'ÇALMA LİSTESİ')
    : (item.artist || 'PARÇA')

  const active = type === 'track' && player.current?.id === item.id
  const collectionTracks = tracks?.length ? tracks : item.tracks
  const trackList = collectionTracks?.length ? collectionTracks : (type === 'track' ? [item] : [])

  const handlePlay = () => {
    if (active) {
      player.toggle()
    } else {
      player.playContext(
        trackList,
        startIndex,
        contextName || title,
        contextId || `${type}-${item.id || title}`,
      )
    }
  }

  return (
    <Card as="article" className="media-card media-card--art-action" onContextMenu={onMenu}>
      <div className="media-card__visual">
        <span className={`media-card__art-shell${type === 'artist' ? ' media-card__art-shell--artist' : ''}`}>
          <Artwork
            src={item.cover_url}
            alt={type === 'artist' ? title : `${title} kapağı`}
            seed={item.id || title}
            shape={type === 'artist' ? 'circle' : 'square'}
          />
        </span>
        {type === 'track' && <TrackOptions track={item} onPlay={handlePlay} className="track-options--cover" />}
        {trackList.length > 0 && (
          <BaseButton
            type="button"
            className={`media-card__play ${active ? 'is-visible' : ''}`}
            onClick={handlePlay}
            aria-label={active && player.playing ? `${title} duraklat` : `${title} çal`}
          >
            {active && player.playing
              ? <Pause size={22} strokeWidth={3} fill="currentColor" />
              : <Play size={22} strokeWidth={3} fill="currentColor" />}
          </BaseButton>
        )}
      </div>
      <Link
        className={rank ? 'media-card__link media-card__link--ranked' : 'media-card__link'}
        to={to}
        aria-label={`${rank ? rank + '. ' : ''}${title} (${subtitle}) ayrıntılarını aç`}
      >
        {rank && <span className="media-card__rank" aria-hidden="true">{rank}</span>}
        <span className="media-card__title" title={title}>
          {title}
        </span>
        <span className="media-card__subtitle">
          {subtitle}
        </span>
        {type === 'track' && item.recommendation_reason && (
          <span className="media-card__reason">{item.recommendation_reason}</span>
        )}
      </Link>
    </Card>
  )
}
