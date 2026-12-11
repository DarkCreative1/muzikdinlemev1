import { Button as BaseButton } from '@base-ui/react/button'
import { Clock, Download, Flame, Heart, Pause, Play, Radio } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import * as api from '../lib/api.js'
import { dedupeTracks, groupSearchResults } from '../lib/catalogSelectors.js'
import { useLibrary } from '../context/LibraryContext.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { usePlayer } from '../context/PlayerContext.jsx'
import MediaShelf from '../components/music/MediaShelf.jsx'
import ResumeListening from '../components/player/ResumeListening.jsx'
import TrackOptions from '../components/music/TrackOptions.jsx'
import Artwork from '../components/music/Artwork.jsx'
import StateView from '../components/ui/StateView.jsx'

// Ana Sayfa — Müzik Akışı, Bento Grid & Raflar
export default function HomePage() {
  const { user, loading: authLoading } = useAuth()
  const { favorites, history, library } = useLibrary()
  const player = usePlayer()
  const [trending, setTrending] = useState([])
  const [artistPortraits, setArtistPortraits] = useState({})
  const [featured, setFeatured] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [personal, setPersonal] = useState(null)
  const [personalLoading, setPersonalLoading] = useState(false)
  const [requestKey, setRequestKey] = useState(0)
  const [activeHomeSection, setActiveHomeSection] = useState('all')

  useEffect(() => {
    const ctrl = new AbortController()
    const loadHome = async () => {
      try {
        setLoading(true)
        setError('')
        const data = await api.getTrending(50, { signal: ctrl.signal })
        if (ctrl.signal.aborted) return
        const tracks = dedupeTracks(data.trending_tracks || data.tracks || [])
        if (!tracks.length) setError('Trend listesi şu anda boş. Biraz sonra tekrar deneyebilirsin.')
        setTrending(tracks)
        setArtistPortraits(data.artist_portraits || {})
        setFeatured(data.featured_playlists || [])
      } catch {
        if (!ctrl.signal.aborted) {
          setError('Spotify Türkiye Top 50 listesi şu anda yüklenemiyor.')
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false)
      }
    }
    void loadHome()
    return () => ctrl.abort()
  }, [requestKey])

  useEffect(() => {
    if (!user?.id || typeof api.getRecommendations !== 'function') {
      setPersonal(null)
      setPersonalLoading(false)
      return undefined
    }
    const ctrl = new AbortController()
    setPersonalLoading(true)
    api.getRecommendations(12, { signal: ctrl.signal })
      .then((data) => {
        if (!ctrl.signal.aborted) setPersonal(data)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setPersonal(null)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setPersonalLoading(false)
      })
    return () => ctrl.abort()
  }, [user?.id])

  const greeting = (() => {
    const hour = new Date().getHours()
    if (hour < 6) return 'İyi Geceler'
    if (hour < 12) return 'Günaydın'
    if (hour < 18) return 'İyi Günler'
    return 'İyi Akşamlar'
  })()

  const recent = dedupeTracks(history.slice(0, 10))
  const groupedTrending = groupSearchResults(trending)
  const personalTracks = personal?.tracks || []
  const personalSubtitle = personal?.profile?.top_artists?.length
    ? `${personal.profile.top_artists.slice(0, 2).map((artist) => artist.name).join(' · ')} · dinlediklerine göre`
    : 'Dinlediklerine ve atlamalarına göre'
  const homeSections = [
    { key: 'all', label: 'Tümü', target: 'home-top' },
    ...(personalTracks.length ? [{ key: 'personal', label: 'Senin için', target: 'home-personal' }] : []),
    ...(recent.length ? [{ key: 'recent', label: 'Son dinlenenler', target: 'home-recent' }] : []),
    ...(trending.length ? [{ key: 'trending', label: 'Popüler', target: 'home-trending' }] : []),
    ...(groupedTrending.artists.length ? [{ key: 'artists', label: 'Sanatçılar', target: 'home-artists' }] : []),
    ...(featured.length ? [{ key: 'featured', label: 'Çalma listeleri', target: 'home-featured' }] : []),
    ...(groupedTrending.albums.length ? [{ key: 'albums', label: 'Albümler', target: 'home-albums' }] : []),
  ]

  const handleHomeSectionClick = (event, section) => {
    event.preventDefault()
    setActiveHomeSection(section.key)
    const target = document.getElementById(section.target)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' })
  }

  const quickTiles = [
    {
      label: 'Beğenilen Şarkılar',
      mobileLabel: 'Beğenilen',
      to: '/library?tab=favorites',
      icon: <Heart size={22} strokeWidth={2.5} fill="currentColor" />,
      tracks: favorites,
    },
    {
      label: 'Son Dinlenenler',
      mobileLabel: 'Geçmiş',
      to: '/library?tab=history',
      icon: <Clock size={22} strokeWidth={2.5} />,
      tracks: dedupeTracks(history),
    },
    {
      label: 'İndirilenler',
      mobileLabel: 'İndirilen',
      to: '/library?tab=library',
      icon: <Download size={22} strokeWidth={2.5} />,
      tracks: library,
    },
    {
      label: 'Türkiye Trendleri',
      mobileLabel: 'Trendler',
      to: '/search?q=trend',
      icon: <Flame size={22} strokeWidth={2.5} />,
      tracks: trending,
    },
  ]

  return (
    <div className="home-page page--home" id="home-top">
      <header className="home-page__intro">
        <h1 className="display home-page__title">
          {greeting}{user?.display_name ? `, ${user.display_name}` : ''}
        </h1>
      </header>

      {!authLoading && <ResumeListening key={user?.id ?? 'guest'} owner={user?.id ?? null} />}

      <nav className="home-page__filters" aria-label="Ana sayfa bölümleri">
        {homeSections.map((section) => (
          <a
            key={section.key}
            href={'#' + section.target}
            className="home-page__filter"
            aria-current={activeHomeSection === section.key ? 'location' : undefined}
            onClick={(event) => handleHomeSectionClick(event, section)}
          >
            {section.label}
          </a>
        ))}
      </nav>

      <div className="quick-grid home-page__shortcuts" role="group" aria-label="Hızlı erişim">
        {quickTiles.map((tile) => (
          <div key={tile.label} className="quick-tile">
            <Link to={tile.to} className="quick-tile__link" aria-label={tile.label}>
              <span className="quick-tile__art" aria-hidden="true">{tile.icon}</span>
              <span className="quick-tile__title">
                <span className="quick-tile__title-desktop">{tile.label}</span>
                <span className="quick-tile__title-mobile">{tile.mobileLabel}</span>
              </span>
            </Link>
            {tile.tracks?.length > 0 && (
              <BaseButton
                type="button"
                className="quick-tile__play"
                onClick={() => player.playContext(tile.tracks, 0, tile.label, `quick-${tile.label}`)}
                aria-label={`${tile.label} listesini çal`}
              >
                <Play size={17} strokeWidth={2.5} fill="currentColor" />
              </BaseButton>
            )}
          </div>
        ))}
      </div>

      {user && personalLoading && personalTracks.length === 0 && (
        <MediaShelf
          title="Senin için"
          className="home-page__personal"
          subtitle="Dinlediklerinden ve favorilerinden hazırlanıyor…"
          horizontal
          skeleton
        />
      )}

      {personalTracks.length > 0 && (
        <MediaShelf
          title="Senin için"
          subtitle={personalSubtitle}
          items={personalTracks}
          type="track"
          horizontal
          id="home-personal"
          className="home-page__personal"
          contextName="Senin için"
          contextId="home-personal"
          to={(item) => `/track/${encodeURIComponent(item.id)}`}
          action={(
            <div className="shelf__actions">
              <BaseButton
                type="button"
                className="btn btn--soft btn--sm"
                onClick={() => player.playContext(personalTracks, 0, 'Senin için', 'home-personal')}
              >
                <Play size={15} strokeWidth={2.5} fill="currentColor" /> Tümünü çal
              </BaseButton>
              {personal?.seed?.id && (
                <BaseButton
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => player.playRadio(personal.seed)}
                >
                  <Radio size={15} strokeWidth={2.5} /> Radyo
                </BaseButton>
              )}
            </div>
          )}
        />
      )}

      {/* Son dinlenenler */}
      {recent.length > 0 && (
        <section className="shelf home-page__recent" id="home-recent">
          <div className="shelf__header">
            <h2 className="section-title">
              <Clock size={20} strokeWidth={2.5} />
              Son dinlenenler
            </h2>
            <Link to="/library?tab=history" className="text-link" style={{ fontSize: '0.88rem' }}>
              Tümünü Gör
            </Link>
          </div>
          <div className="shelf__grid">
            {recent.slice(0, 6).map((track, index) => {
              const active = player.current?.id === track.id
              return (
                <article key={track.id} className="media-card">
                  <TrackOptions
                    track={track}
                    className="track-options--cover"
                    onPlay={() => player.playContext(recent, index, 'Son dinlenenler', 'home-recent')}
                  />
                  <Link
                    className="media-card__link"
                    to={`/track/${encodeURIComponent(track.id)}`}
                    aria-label={`${track.title} (${track.artist}) ayrıntıları`}
                  >
                    <span className="media-card__art-shell">
                       <Artwork src={track.cover_url} alt={`${track.title} kapağı`} seed={track.id} />
                    </span>
                    <span className="home-page__recent-copy">
                      <span className="media-card__title" title={track.title}>{track.title}</span>
                      <span className="media-card__subtitle">{track.artist}</span>
                    </span>
                  </Link>
                  <BaseButton
                    type="button"
                    className={`media-card__play ${active ? 'is-visible' : ''}`}
                    onClick={() => {
                      if (active) player.toggle()
                      else player.playContext(recent, index, 'Son dinlenenler', 'home-recent')
                    }}
                    aria-label={active && player.playing ? `${track.title} duraklat` : `${track.title} çal`}
                  >
                    {active && player.playing
                      ? <Pause size={20} fill="currentColor" />
                      : <Play size={20} fill="currentColor" />}
                  </BaseButton>
                </article>
              )
            })}
          </div>
        </section>
      )}

      {error && (
        <div className="home-page__chart-error">
          <StateView
            kind="error"
            title="Türkiye Trendleri"
            text={error}
            actionLabel="Tekrar Dene"
            onAction={() => setRequestKey((key) => key + 1)}
          >
            <Link to="/search" className="text-link">Müzik ara</Link>
          </StateView>
        </div>
      )}
      <MediaShelf
        title="Türkiye'de Trend"
        subtitle="Spotify • Türkiye Top 50"
        items={trending}
        skeleton={loading}
        ranked
        action={(
          <BaseButton
            type="button"
            className="btn btn--soft btn--sm chart-play"
            onClick={() => player.playContext(trending, 0, "Türkiye'de Trend", 'home-trending')}
          >
            <Play size={15} fill="currentColor" /> Tümünü çal
          </BaseButton>
        )}
        type="track"
        horizontal
        id="home-trending"
        className="home-page__trending"
        contextName="Türkiye'de Trend"
        contextId="home-trending"
        to={(item) => `/track/${encodeURIComponent(item.id)}`}
      />

      {groupedTrending.artists.length > 0 && (
        <MediaShelf
          title="Trend Listesindeki Sanatçılar"
          items={groupedTrending.artists.slice(0, 8).map((artist) => ({
            name: artist.name,
            id: artist.name,
            cover_url: Object.hasOwn(artistPortraits, artist.name) ? artistPortraits[artist.name] : '',
            subtitle: `${artist.tracks.length} trend parça`,
            tracks: artist.tracks,
          }))}
          type="artist"
          horizontal
          id="home-artists"
          className="home-page__artists"
          contextName="Trend Listesindeki Sanatçılar"
          contextId="home-artists"
          to={(item) => `/artist/${encodeURIComponent(item.name)}`}
        />
      )}

      {featured.length > 0 && (
        <MediaShelf
          title="Öne Çıkan Çalma Listeleri"
          items={featured}
          type="playlist"
          horizontal
          id="home-featured"
          className="home-page__featured"
          contextName="Öne Çıkan Çalma Listeleri"
          contextId="home-featured"
          to={(item) => `/search?q=${encodeURIComponent(item.spotify_url)}`}
        />
      )}

      {groupedTrending.albums.length > 0 && (
        <MediaShelf
          title="Öne Çıkan Albümler"
          items={groupedTrending.albums}
          type="album"
          horizontal
          id="home-albums"
          className="home-page__albums"
          contextName="Öne Çıkan Albümler"
          contextId="home-albums"
          tracks={(item) => item.tracks}
          to={(item) => `/album/${encodeURIComponent(item.title)}?artist=${encodeURIComponent(item.artist || '')}`}
        />
      )}
    </div>
  )
}
