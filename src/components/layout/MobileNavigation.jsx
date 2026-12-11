import { Button as BaseButton } from '@base-ui/react/button'
import { Home, Library, Pause, Play, Search, SkipBack, SkipForward } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { getMobileLibrarySelection } from '../../lib/navigationState.js'
import Artwork from '../music/Artwork.jsx'
const MobileNowPlaying = lazy(() => import('../player/MobileNowPlaying.jsx'))

// Mobil alt gezinme çubuğu + Dokunulabilir Mini Oynatıcı (Neo-brutalist)
export default function MobileNavigation() {
  const player = usePlayer()
  const location = useLocation()
  const [fullscreen, setFullscreen] = useState(null)
  const fullscreenOpen = fullscreen === 'open'
  const libraryActive = Boolean(getMobileLibrarySelection(location.pathname, location.search)) || location.pathname.startsWith('/playlist/')
  const progress = player.duration > 0 ? Math.min(100, Math.max(0, (player.progress || 0) / player.duration * 100)) : 0

  const linkClass = ({ isActive }) =>
    `mobile-nav__link ${isActive ? 'is-active' : ''}`

  return (
    <>
      {/* Floating Mini Player on Mobile */}
      {player.current && (
        <div
          className="mobile-mini-player"
        >
          <BaseButton
            type="button"
            className="mobile-mini-player__open"
            onClick={() => setFullscreen('open')}
            aria-label={`Şu an çalan: ${player.current.title} — Tam ekran aç`}
          >
            <span className="mobile-mini-player__art">
              <Artwork src={player.current.cover_url} alt={`${player.current.title} kapağı`} seed={player.current.id} />
            </span>
            <div className="mobile-mini-player__meta">
              <span className="mobile-mini-player__title">
                {player.current.title}
              </span>
              <span className="mobile-mini-player__artist">
                {player.error ? 'Oynatılamadı · Yeniden dene' : player.current.artist}
              </span>
            </div>
          </BaseButton>

          <div className="mobile-mini-player__transport">
            <BaseButton type="button" className="mobile-mini-player__skip" onClick={player.prev} aria-label="Önceki parça">
              <SkipBack size={19} fill="currentColor" />
            </BaseButton>
            <BaseButton
              type="button"
              className="btn btn--primary mobile-mini-player__toggle"
              onClick={player.toggle}
              aria-label={player.playing ? 'Duraklat' : player.error ? 'Yeniden dene' : 'Çal'}
            >
              {player.playing ? <Pause size={20} strokeWidth={3} fill="currentColor" /> : <Play size={20} strokeWidth={3} fill="currentColor" />}
            </BaseButton>
            <BaseButton type="button" className="mobile-mini-player__skip" onClick={player.next} aria-label="Sonraki parça">
              <SkipForward size={19} fill="currentColor" />
            </BaseButton>
          </div>
          <div className="mobile-mini-player__progress" aria-hidden="true" style={{ '--played': `${progress}%` }} />
        </div>
      )}

      {/* Mobil Alt Menü */}
      <nav className="mobile-nav" aria-label="Mobil Ana Gezinme">
        <NavLink to="/" end className={linkClass}>
          <Home size={20} strokeWidth={2.5} />
          <span>Ana sayfa</span>
        </NavLink>
        <NavLink to="/search" className={linkClass}>
          <Search size={20} strokeWidth={2.5} />
          <span>Ara</span>
        </NavLink>
        <Link to="/library" className={linkClass({ isActive: libraryActive })} aria-current={libraryActive ? 'page' : undefined}>
          <Library size={20} strokeWidth={2} />
          <span>Kitaplık</span>
        </Link>
      </nav>

      {/* Tam Ekran Mobil Oynatıcı Modalı */}
      {fullscreen && (
        <Suspense fallback={null}>
          <MobileNowPlaying open={fullscreenOpen} onClose={() => setFullscreen('closed')} />
        </Suspense>
      )}
    </>
  )
}
