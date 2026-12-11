import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext.jsx'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import { useDevicePresence } from '../../lib/useDevicePresence.js'
import { clearBookmark, readBookmark, saveBookmark } from '../../lib/playbackBookmark.js'
import Sidebar from './Sidebar.jsx'
import Topbar from './Topbar.jsx'
import MobileNavigation from './MobileNavigation.jsx'
import GlobalPlayer from '../player/GlobalPlayer.jsx'
import NowPlayingPanel from '../player/NowPlayingPanel.jsx'
import ContextMenu from '../ui/ContextMenu.jsx'
import Toasts from '../ui/Toasts.jsx'
import AuthRequiredDialog from '../ui/AuthRequiredDialog.jsx'

function useMediaQuery(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const media = window.matchMedia(query)
    const sync = () => setMatches(media.matches)
    media.addEventListener('change', sync)
    sync()
    return () => media.removeEventListener('change', sync)
  }, [query])
  return matches
}

// Ana Uygulama İskeleti — Sol Sidebar + Üstbar + Ana İçerik + Sağ Panel + Alt Oynatıcı
export default function AppShell() {
  const player = usePlayer()
  const { user, loading, sessionRevision, logout } = useAuth()
  const owner = user?.id ?? null
  const { current, queue, index, getPlaybackPosition, stopAtEnd } = player

  useEffect(() => {
    if (loading) return
    if (!readBookmark(owner)) clearBookmark()
  }, [loading, owner])

  useEffect(() => {
    if (loading || !current) return
    clearBookmark()
    const save = () => saveBookmark(owner, queue, index, getPlaybackPosition(current.id), stopAtEnd)
    const onVisibility = () => { if (document.hidden) save() }
    window.addEventListener('pagehide', save)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', save)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [current, queue, index, owner, loading, getPlaybackPosition, stopAtEnd])
  const device = useDevicePresence(user?.id, sessionRevision)
  const { toast, clearToasts, closeMenu, closeAuthPrompt } = useUI()
  const accountKey = JSON.stringify([user?.id, sessionRevision])
  const previousAccountKey = useRef(accountKey)
  const logoutRequested = useRef(false)
  const location = useLocation()
  const [compact, setCompact] = useState(null)
  const [panelTab, setPanelTab] = useState('now')
  const [rightPanelCompact, setRightPanelCompact] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const tablet = useMediaQuery('(768px <= width < 1024px)')
  const supportsRightPanel = useMediaQuery('(min-width: 768px)')
  const narrowDesktop = useMediaQuery('(1024px <= width <= 1180px)')
  const playerPanelOpen = Boolean(supportsRightPanel && player.current && player.nowPlayingPanel)
  const sidebarCompact = tablet || (compact ?? (narrowDesktop && playerPanelOpen && !rightPanelCompact))
  const queueOpen = playerPanelOpen && panelTab === 'queue' && (tablet || !rightPanelCompact)
  const toggleQueue = () => {
    setRightPanelCompact(false)
    setPanelTab(queueOpen ? 'now' : 'queue')
    player.openNowPlaying()
  }
  useEffect(() => {
    if (!playerPanelOpen) setPanelTab('now')
  }, [playerPanelOpen])

  const playerDrawerOpen = tablet && playerPanelOpen
  const rightPanelRail = playerPanelOpen && !tablet && rightPanelCompact

  const { toggle, prev, next } = player
  useEffect(() => {
    if (!supportsRightPanel) return
    const onKey = (event) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || !(event.target instanceof Element)) return
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return
      const target = event.target
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
        if (target.isContentEditable || target.closest('input:not([name="catalog-query"]), textarea, select')) return
        const input = document.querySelector('.catalog-search input:not([disabled])')
        if (!input?.offsetWidth || input.closest('[inert]')) return
        event.preventDefault()
        input.focus()
        input.select()
        return
      }
      if (!current || event.ctrlKey || event.metaKey || target.isContentEditable) return
      if (target.closest('input, textarea, select, button, a, summary, [role="slider"], [role="button"], [role="tab"]')) return
      const action = event.shiftKey
        ? (event.key === 'ArrowLeft' ? prev : event.key === 'ArrowRight' ? next : null)
        : event.code === 'Space' ? toggle : null
      if (!action) return
      event.preventDefault()
      action()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [current, supportsRightPanel, toggle, prev, next])

  // Sayfa / rota değişince ana içeriği en üste kaydır
  useEffect(() => {
    const main = document.getElementById('main-content')
    if (main) main.scrollTop = 0
    setMobileMenuOpen(false)
  }, [location.pathname, location.search, accountKey])

  useLayoutEffect(() => {
    if (previousAccountKey.current === accountKey) return
    previousAccountKey.current = accountKey
    clearToasts()
    closeMenu()
    closeAuthPrompt()
    if (logoutRequested.current) {
      logoutRequested.current = false
      if (!user) toast('Oturum kapatıldı.', 'success')
    }
  }, [accountKey, user, toast, clearToasts, closeMenu, closeAuthPrompt])

  const handleLogout = () => {
    logoutRequested.current = true
    void logout()
  }

  const shellClass = [
    'app-shell',
    playerPanelOpen ? 'app-shell--panel' : '',
    rightPanelRail ? 'app-shell--panel-rail' : '',
    player.current ? 'app-shell--has-player' : '',
    sidebarCompact ? 'app-shell--rail' : '',
  ].filter(Boolean).join(' ')

  return (
    <div key={accountKey} className={shellClass}>
      <Sidebar
        compact={sidebarCompact && !tablet && supportsRightPanel}
        autoExpand={tablet}
        onToggleCompact={tablet ? undefined : () => setCompact(!sidebarCompact)}
        mobileOpen={mobileMenuOpen}
        onCloseMobileMenu={() => setMobileMenuOpen(false)}
      />
      <Topbar
        device={device}
        mobileMenuOpen={mobileMenuOpen}
        onOpenMenu={() => setMobileMenuOpen((value) => !value)}
        onLogout={handleLogout}
      />
      <main className="app-main" id="main-content" tabIndex={-1} inert={playerDrawerOpen ? '' : undefined}>
        <div className="app-main__inner">
          <Outlet />
        </div>
      </main>
      {playerPanelOpen && (
        <NowPlayingPanel
          tab={panelTab}
          setTab={setPanelTab}
          drawer={tablet}
          compact={rightPanelRail}
          onToggleCompact={() => setRightPanelCompact((value) => !value)}
        />
      )}
      <GlobalPlayer device={device} queueOpen={queueOpen} toggleQueue={toggleQueue} />
      <MobileNavigation />
      <ContextMenu />
      <Toasts />
      <AuthRequiredDialog />
    </div>
  )
}
