import { Button as BaseButton } from '@base-ui/react/button'
import { ArrowLeft, ArrowRight, CircleUserRound, Menu, PanelRight, Settings, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { getReturnRoute } from '../../lib/navigationState.js'
import Brand from './Brand.jsx'
import CatalogSearch from './CatalogSearch.jsx'
import IconButton from '../ui/IconButton.jsx'

const AccountPopover = lazy(() => import('../ui/AccountPopover.jsx'))
const SettingsMenu = lazy(() => import('../ui/SettingsMenu.jsx'))
const DeviceMenu = lazy(() => import('../player/DeviceMenu.jsx'))

// Üst bar — Geçmiş Gezinme, Arama, Tema Ayarları, Panel ve Profil
export default function Topbar({ device, mobileMenuOpen = false, onOpenMenu, onLogout }) {
  const navigate = useNavigate()
  const location = useLocation()
  const { user } = useAuth()
  const player = usePlayer()

  const currentQuery = location.pathname === '/search'
    ? new URLSearchParams(location.search).get('q') || ''
    : ''
  const [query, setQuery] = useState('')

  useEffect(() => {
    setQuery('')
  }, [currentQuery, location.pathname])

  const primaryRoute = ['/', '/search', '/library'].includes(location.pathname)
  const goBack = () => {
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate(location.pathname.startsWith('/playlist/') ? '/library' : '/', { replace: true })
  }

  const handleSearchSubmit = (event) => {
    event.preventDefault()
    const clean = query.trim()
    navigate(`/search${clean ? `?q=${encodeURIComponent(clean)}` : ''}`)
  }

  const handleSearchSuggestion = (track, tracks) => {
    const clean = query.trim()
    const index = tracks.findIndex((item) => item.id === track.id)
    player.playContext(tracks, index >= 0 ? index : 0, `Arama · ${clean}`, `search-${clean}`)
  }

  const handleViewAllResults = (term) => {
    const clean = String(term || '').trim()
    setQuery('')
    navigate(`/search${clean ? `?q=${encodeURIComponent(clean)}` : ''}`)
  }

  const accountButton = (
    <BaseButton
      type="button"
      className={user ? 'account-chip' : 'account-chip account-chip--guest'}
      onClick={user ? undefined : () => navigate('/auth', { state: { from: getReturnRoute(location) } })}
      aria-label={user ? (user.display_name ? `${user.display_name} profili` : 'Hesabım') : 'Giriş yap veya kayıt ol'}
    >
      <span className="account-chip__avatar" aria-hidden="true">
        {user ? (user.display_name || user.email || 'U').slice(0, 1).toUpperCase() : <CircleUserRound size={19} strokeWidth={2.5} />}
      </span>
      <strong style={{ fontSize: '0.88rem', fontWeight: 800 }}>
        {user ? (user.display_name || 'Hesabım') : 'Giriş Yap'}
      </strong>
    </BaseButton>
  )

  return (
    <>
      <header className="topbar" aria-label="Üst Başlık Çubuğu">
        <div className="topbar__history">
          {onOpenMenu && primaryRoute && (
            <IconButton
              label={mobileMenuOpen ? 'Menüyü kapat' : 'Menüyü aç'}
              className="topbar__mobile-menu md:hidden"
              aria-expanded={mobileMenuOpen}
              aria-controls={mobileMenuOpen ? 'mobile-sidebar' : undefined}
              onClick={onOpenMenu}
            >
              {mobileMenuOpen
                ? <X size={20} strokeWidth={2.5} />
                : <Menu size={20} strokeWidth={2.5} />}
            </IconButton>
          )}
          {!primaryRoute && (
            <IconButton label="Geri dön" className="topbar__mobile-back" onClick={goBack}>
              <ArrowLeft size={22} />
            </IconButton>
          )}
          <IconButton
            className="topbar__desktop-history"
            label="Geri git"
            onClick={() => navigate(-1)}
          >
            <ArrowLeft size={19} strokeWidth={2.5} />
          </IconButton>
          <IconButton
            className="topbar__desktop-history"
            label="İleri git"
            onClick={() => navigate(1)}
          >
            <ArrowRight size={19} strokeWidth={2.5} />
          </IconButton>
        </div>

        <div className="topbar__mobile-brand"><Brand /></div>

        {location.pathname !== '/search' && (
          <CatalogSearch
            value={query}
            onChange={setQuery}
            onSubmit={handleSearchSubmit}
            suggest
            onSelectSuggestion={handleSearchSuggestion}
            onViewAll={handleViewAllResults}
            placeholder="Müzik ara…"
          />
        )}

        <div className="topbar__actions">
          <Suspense fallback={null}>
            <DeviceMenu device={device} className={player.current ? 'topbar__device-menu--mobile' : undefined} />
          </Suspense>
          <Suspense fallback={<IconButton label="Tema ve görünüm ayarları" disabled><Settings size={20} /></IconButton>}>
            <SettingsMenu />
          </Suspense>

          {player.current && (
            <IconButton
              className="topbar__panel-toggle"
              label={player.nowPlayingPanel ? 'Şu An Çalıyor panelini gizle' : 'Şu An Çalıyor panelini aç'}
              active={player.nowPlayingPanel}
              onClick={player.toggleNowPlaying}
            >
              <PanelRight size={20} strokeWidth={2.5} />
            </IconButton>
          )}

          {user ? (
            <Suspense fallback={null}>
              <AccountPopover user={user} trigger={accountButton} onLogout={onLogout} />
            </Suspense>
          ) : accountButton}
        </div>
      </header>

    </>
  )
}
