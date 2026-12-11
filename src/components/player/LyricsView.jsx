import { Card } from '../ui/Card.jsx'
import { Button as BaseButton } from '@base-ui/react/button'
import { Maximize2, Minimize2, Pause, Play } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { getLyrics } from '../../lib/api.js'
import { activeLyricIndex, readLyrics } from '../../lib/lyricsTimeline.js'
import { getArtworkPalette } from '../../lib/artworkPalette.js'
import Artwork from '../music/Artwork.jsx'
import IconButton from '../ui/IconButton.jsx'
import PulseRail from './PulseRail.jsx'

export default function LyricsView({ track, mobile = false, embedded = false, expanded = false, focusMode = false, onToggleExpanded }) {
  const { progress, playing, seek, toggle, getPlaybackPosition, mediaDuration } = usePlayer()
  const { id, title, artist, duration, source, source_id: sourceId, album: catalogAlbum } = track
  const album = ['spotify', 'deezer', 'youtube'].includes(track.source) && typeof catalogAlbum === 'string'
    && !['Spotify Track', 'YouTube'].includes(catalogAlbum) && catalogAlbum.length <= 200 ? catalogAlbum : undefined
  const recordingDuration = mediaDuration || Math.max(0, Math.round(Number(duration) || 0))
  const requestKey = JSON.stringify([id, title, artist, duration, recordingDuration, album, source, sourceId])
  const [loaded, setLoaded] = useState(null)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [following, setFollowing] = useState(true)
  const [artworkPalette, setArtworkPalette] = useState(null)
  const viewport = useRef(null)
  const activeLine = useRef(null)
  const resumeFollowing = useRef(null)
  const result = loaded?.key === requestKey ? loaded : null
  const { synced, lines } = useMemo(() => readLyrics(result?.data), [result])

  useEffect(() => {
    const controller = new AbortController()
    getLyrics(title, artist, recordingDuration, { album, source, sourceId, catalogDuration: duration, signal: controller.signal })
      .then((data) => {
        if (!controller.signal.aborted) setLoaded({ key: requestKey, data })
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ key: requestKey, failed: true })
      })
    return () => controller.abort()
  }, [title, artist, duration, recordingDuration, album, source, sourceId, requestKey])

  useEffect(() => {
    let active = true
    setArtworkPalette(null)
    getArtworkPalette(track.cover_url).then((palette) => {
      if (!active) return
      setArtworkPalette(palette)
      const panel = viewport.current?.closest('.now-playing, .mobile-now-playing')
      if (palette) {
        panel?.style.setProperty('--lyrics-artwork-hue', palette.hue)
        panel?.style.setProperty('--lyrics-artwork-saturation', `${palette.saturation}%`)
      } else {
        panel?.style.removeProperty('--lyrics-artwork-hue')
        panel?.style.removeProperty('--lyrics-artwork-saturation')
      }
    })
    return () => {
      active = false
      const panel = viewport.current?.closest('.now-playing, .mobile-now-playing')
      panel?.style.removeProperty('--lyrics-artwork-hue')
      panel?.style.removeProperty('--lyrics-artwork-saturation')
    }
  }, [track.cover_url])

  useEffect(() => {
    if (!synced) {
      setActiveIndex(-1)
      return undefined
    }
    let frame
    let previousIndex
    const update = () => {
      const nextIndex = activeLyricIndex(lines, getPlaybackPosition(id) ?? progress)
      if (nextIndex !== previousIndex) {
        previousIndex = nextIndex
        setActiveIndex(nextIndex)
      }
      if (playing) frame = window.requestAnimationFrame(update)
    }
    update()
    return () => window.cancelAnimationFrame(frame)
  }, [synced, lines, id, progress, playing, getPlaybackPosition])

  useEffect(() => () => window.clearTimeout(resumeFollowing.current), [])

  useEffect(() => {
    const container = viewport.current
    const line = activeLine.current
    if (!synced || !container || !following || (activeIndex >= 0 && !line)) return
    const align = (behavior) => {
      const anchor = expanded || mobile ? 0.5 : 0.4
      const bounds = line?.getBoundingClientRect()
      const top = bounds
        ? container.scrollTop + bounds.top - container.getBoundingClientRect().top - container.clientHeight * anchor + (embedded ? 0 : bounds.height / 2)
        : 0
      container.scrollTo({ top, behavior })
    }
    align(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')
    if (!line || (!expanded && !mobile)) return

    let previousHeight = container.clientHeight
    const observer = new ResizeObserver(() => {
      if (previousHeight === container.clientHeight) return
      previousHeight = container.clientHeight
      align('instant')
    })
    observer.observe(container)
    return () => observer.disconnect()
  }, [activeIndex, embedded, expanded, focusMode, following, mobile, synced, lines])

  const status = !result ? 'Sözler yükleniyor…' : result.failed ? 'Sözler şu an alınamıyor.' : 'Bu parça için söz bulunamadı.'
  const pauseFollowing = () => {
    const container = viewport.current
    if (!synced || !container) return
    if (following) container.scrollTo({ top: container.scrollTop, behavior: 'instant' })
    setFollowing(false)
    window.clearTimeout(resumeFollowing.current)
    resumeFollowing.current = window.setTimeout(() => setFollowing(true), 4000)
  }

  return (
    <section
      className={`lyrics-view${mobile ? ' lyrics-view--mobile' : ''}${embedded ? ' lyrics-view--embedded' : ''}`}
      style={artworkPalette === null ? undefined : {
        '--lyrics-artwork-hue': artworkPalette.hue,
        '--lyrics-artwork-saturation': `${artworkPalette.saturation}%`,
      }}
      aria-label="Şarkı sözleri"
    >
      {!embedded && (
        <header className="lyrics-view__track">
          <div className="lyrics-view__cover"><Artwork src={track.cover_url} alt="" seed={track.id} /></div>
          <div className="lyrics-view__identity">
            <h2>{title}</h2>
            <p>{artist}</p>
          </div>
          {mobile && (
            <IconButton label={playing ? 'Duraklat' : 'Çal'} onClick={toggle}>
              {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
            </IconButton>
          )}
        </header>
      )}

      <Card className="lyrics-view__sheet">
        <div className="lyrics-view__heading">
          <h3>Şarkı Sözleri</h3>
          <div className="lyrics-view__tools">
            {onToggleExpanded && (
              <IconButton
                className="lyrics-view__expand"
                label={embedded ? 'Sözleri genişlet' : 'Sözleri küçült'}
                aria-expanded={!embedded}
                onClick={onToggleExpanded}
              >
                {embedded ? <Maximize2 size={16} /> : <Minimize2 size={16} />}
              </IconButton>
            )}
          </div>
        </div>
        <div
          className={`lyrics-view__scroll${synced ? ' is-synced' : ''}`}
          ref={viewport}
          onWheel={pauseFollowing}
          onTouchMove={pauseFollowing}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget && event.pointerType === 'mouse') pauseFollowing()
          }}
          onKeyDown={(event) => {
            if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) pauseFollowing()
          }}
          onFocus={(event) => {
            if (event.target.matches('button:focus-visible')) pauseFollowing()
          }}
          tabIndex={0}
          role="region"
          aria-label="Söz satırları"
          aria-busy={!result}
        >
          {lines.length ? (
            <>
              {!synced && <p className="lyrics-view__status">Sözler düz metin olarak gösteriliyor.</p>}
              <ol className="lyrics-view__lines" role="list">
                {lines.map(({ at, text }, index) => {
                  const active = index === activeIndex
                  if (!text) return null
                  return (
                    <li key={index} className={`lyrics-view__line${index < activeIndex ? ' is-past' : ''}`}>
                      {synced ? (
                        <BaseButton
                          type="button"
                          ref={active ? activeLine : null}
                          aria-current={active ? 'true' : undefined}
                          onClick={() => {
                            window.clearTimeout(resumeFollowing.current)
                            setFollowing(true)
                            seek(at)
                          }}
                        >
                          {text}
                        </BaseButton>
                      ) : text}
                    </li>
                  )
                })}
              </ol>
            </>
          ) : (
            <p className="lyrics-view__status" role="status">{status}</p>
          )}
        </div>
      </Card>

      {mobile && <div className="lyrics-view__progress"><PulseRail /></div>}
    </section>
  )
}
