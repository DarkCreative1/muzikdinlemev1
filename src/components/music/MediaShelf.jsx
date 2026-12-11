import Skeleton from '../ui/Skeleton.jsx'
import MediaCard from './MediaCard.jsx'
import IconButton from '../ui/IconButton.jsx'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'

// Medya Rafı — Neo-brutalist Izgara ve Yatay Kaydırma
export default function MediaShelf({
  title,
  subtitle,
  items = [],
  type = 'track',
  to,
  tracks,
  contextName,
  contextId,
  horizontal = false,
  ranked = false,
  skeleton = false,
  showHeading = true,
  id,
  className = '',
  action,
}) {
  const rowRef = useRef(null)
  const rowId = useId()
  const [canGoBack, setCanGoBack] = useState(false)
  const [canGoForward, setCanGoForward] = useState(false)

  useEffect(() => {
    const row = rowRef.current
    if (!row) return undefined
    const update = () => {
      setCanGoBack(row.scrollLeft > 2)
      setCanGoForward(row.scrollLeft + row.clientWidth < row.scrollWidth - 2)
    }
    const observer = new ResizeObserver(update)
    observer.observe(row)
    row.addEventListener('scroll', update, { passive: true })
    update()
    return () => {
      observer.disconnect()
      row.removeEventListener('scroll', update)
    }
  }, [horizontal, skeleton, items.length])

  const scrollByPage = (direction) => {
    const row = rowRef.current
    if (!row) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    row.scrollBy({ left: direction * row.clientWidth, behavior: reduceMotion ? 'instant' : 'smooth' })
  }

  if (skeleton) {
    return (
      <section id={id} className={'shelf ' + className} aria-busy="true">
        {showHeading && (
          <div className="shelf__header">
            <div>
              <h2 className="section-title">{title}</h2>
              {subtitle && <p className="shelf__subtitle">{subtitle}</p>}
            </div>
          </div>
        )}
        <div className={horizontal ? 'shelf__row' : 'shelf__grid'}>
          {Array.from({ length: horizontal ? 8 : 6 }).map((_, index) => (
            <div key={index} className="media-card" aria-hidden="true">
              <div className="media-card__link">
                <span className="media-card__art-shell">
                  <Skeleton className="skeleton--square" />
                </span>
                <Skeleton className="skeleton--title" style={{ width: '80%', marginBottom: 6 }} />
                <Skeleton className="skeleton--text" style={{ width: '50%' }} />
              </div>
            </div>
          ))}
        </div>
      </section>
    )
  }

  if (!items?.length) return null

  return (
    <section id={id} className={'shelf ' + className}>
      {(showHeading || horizontal) && <div className="shelf__header">
        {showHeading && <div>
          <h2 className="section-title">{title}</h2>
          {subtitle && <p className="shelf__subtitle">{subtitle}</p>}
        </div>}
        {(action || (horizontal && (canGoBack || canGoForward))) && (
          <div className="shelf__aside">
            {action}
            {horizontal && (canGoBack || canGoForward) && (
              <div className="shelf__controls">
                <IconButton label={`${title}: önceki`} aria-controls={rowId} disabled={!canGoBack} onClick={() => scrollByPage(-1)}>
                  <ChevronLeft size={19} />
                </IconButton>
                <IconButton label={`${title}: sonraki`} aria-controls={rowId} disabled={!canGoForward} onClick={() => scrollByPage(1)}>
                  <ChevronRight size={19} />
                </IconButton>
              </div>
            )}
          </div>
        )}
      </div>}

      <div
        className={horizontal ? 'shelf__row' : 'shelf__grid'}
        id={horizontal ? rowId : undefined}
        ref={horizontal ? rowRef : undefined}
      >
        {items.map((item, index) => (
          <MediaCard
            // Kararlı anahtar: index kuyruğa alınırsa her satır remount olur
            // (kapaklar yeniden yüklenir). Kimlik yoksa son çare index.
            key={`${type}:${String(item.id ?? item.uri ?? item.name ?? item.title ?? index)}`}
            item={item}
            rank={ranked ? index + 1 : undefined}
            type={type}
            to={to?.(item) || (type === 'artist'
              ? `/artist/${encodeURIComponent(item.name || '')}`
              : `/album/${encodeURIComponent(item.album || item.title || '')}?artist=${encodeURIComponent(item.artist || '')}`)}
            tracks={type === 'track' ? items : tracks?.(item)}
            startIndex={type === 'track' ? index : 0}
            contextName={(typeof contextName === 'function' ? contextName(item) : contextName) || title}
            contextId={contextId || `shelf-${title}`}
          />
        ))}
      </div>
    </section>
  )
}
