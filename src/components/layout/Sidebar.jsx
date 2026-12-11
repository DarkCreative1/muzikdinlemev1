import { Input } from '@base-ui/react/input'
import { Home, Library, PanelLeftClose, PanelLeftOpen, Plus, Search, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import Brand from './Brand.jsx'
import IconButton from '../ui/IconButton.jsx'
import PlaylistDialog from '../ui/PlaylistDialog.jsx'

const MobileSidebarDrawer = lazy(() => import('./MobileSidebarDrawer.jsx'))

// Sol kenar çubuğu — Ana Gezinme, Kitaplık, Playlist Yönetimi ve Ayarlar
export default function Sidebar({ compact = false, autoExpand = false, onToggleCompact, mobileOpen = false, onCloseMobileMenu }) {
  const { playlists, createPlaylist, canEditLibrary } = useLibrary()
  const { toast } = useUI()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [filterQuery, setFilterQuery] = useState('')
  const [isMobile, setIsMobile] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const media = window.matchMedia('(max-width: 767px)')
    const update = () => setIsMobile(media.matches)
    update()
    if (media.addEventListener) media.addEventListener('change', update)
    else media.addListener(update)
    return () => {
      if (media.removeEventListener) media.removeEventListener('change', update)
      else media.removeListener(update)
    }
  }, [])

  const submit = async ({ name, description }) => {
    const data = await createPlaylist(name, description)
    const id = data?.playlist?.id || data?.id
    setDialogOpen(false)
    toast(`“${name}” oluşturuldu.`, 'success')
    if (id) navigate(`/playlist/${id}`)
  }

  const filteredPlaylists = playlists.filter((item) =>
    (item.name || '').toLowerCase().includes(filterQuery.toLowerCase()),
  )

  const navLinkClass = ({ isActive }) =>
    `sidebar__link ${isActive ? 'is-active' : ''}`

  const sidebarClass = `sidebar${compact ? ' sidebar--rail' : ''}${autoExpand ? ' sidebar--auto-expand' : ''}`
  const content = (
    <>
      <div className="sidebar__header">
        <Brand compact={compact} />
        {isMobile && (
          <IconButton
            label="Menüyü kapat"
            onClick={onCloseMobileMenu}
            className="icon-btn--sm"
          >
            <X size={18} strokeWidth={2.5} />
          </IconButton>
        )}
      </div>

      {/* Ana Navigasyon */}
      <nav className="sidebar__nav" aria-label="Ana Bölümler">
        <NavLink to="/" end className={navLinkClass} aria-label="Ana sayfa" title={compact ? 'Ana sayfa' : undefined}>
          <Home size={20} strokeWidth={2.5} />
          <span>Ana sayfa</span>
        </NavLink>
        <NavLink to="/search" className={navLinkClass} aria-label="Ara" title={compact ? 'Ara' : undefined}>
          <Search size={20} strokeWidth={2.5} />
          <span>Ara</span>
        </NavLink>
        <NavLink to="/library" end className={navLinkClass} aria-label="Kitaplık" title={compact ? 'Kitaplık' : undefined}>
          <Library size={20} strokeWidth={2.5} />
          <span>Kitaplık</span>
        </NavLink>
      </nav>

      {/* Çalma Listeleri Bölümü */}
      <div className="sidebar__library">
        <div className="sidebar__library-head">
          {!compact && (
            <span className="eyebrow" style={{ margin: 0, fontSize: '0.68rem' }}>
              Listeler
            </span>
          )}
          <IconButton
            label="Yeni çalma listesi oluştur"
            onClick={() => canEditLibrary() && setDialogOpen(true)}
            className="icon-btn--sm sidebar__create"
          >
            <Plus size={18} strokeWidth={2.5} />
          </IconButton>
        </div>

        {!compact && playlists.length > 5 && (
          <div className="sidebar__library-filter" style={{ padding: '0 2px', marginBottom: 4 }}>
            <Input
              type="text"
              placeholder="Listelerde filtrele…"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              style={{
                width: '100%',
                height: 32,
                fontSize: '0.82rem',
                fontWeight: 700,
                padding: '0 8px',
                background: 'var(--surface)',
                border: 'var(--border-thin)',
                borderRadius: 'var(--radius-inner)',
                color: 'var(--text-primary)',
              }}
              aria-label="Çalma listelerini filtrele"
            />
          </div>
        )}

        <div className="sidebar__library-list">
          {playlists.length === 0 ? (
            !compact && (
              <p style={{ padding: '8px', fontSize: 12, fontWeight: 600, lineHeight: 1.4, color: 'var(--text-muted)' }}>
                Çalma listelerin burada görünecek.
              </p>
            )
          ) : (
            filteredPlaylists.map((playlist) => (
              <NavLink
                key={playlist.id}
                to={`/playlist/${playlist.id}`}
                className={({ isActive }) => `sidebar__playlist ${isActive ? 'is-active' : ''}`}
                aria-label={playlist.name}
                title={playlist.name}
              >
                {compact ? (
                  <span className="sidebar__playlist-initial" aria-hidden="true">
                    {Array.from((playlist.name || '').trim())[0]?.toLocaleUpperCase('tr-TR')}
                  </span>
                ) : (
                  <>
                    <span className="sidebar__playlist-title">{playlist.name}</span>
                    <span style={{ fontSize: 11, fontWeight: 800, background: 'var(--surface)', border: 'var(--border-thin)', borderRadius: 'var(--radius-inner)', padding: '0 5px', flexShrink: 0 }}>
                      {playlist.track_count ?? playlist.tracks?.length ?? 0}
                    </span>
                  </>
                )}
              </NavLink>
            ))
          )}
        </div>
      </div>

      {!isMobile && onToggleCompact && (
        <div className="sidebar__footer">
          <IconButton
            label={compact ? 'Kenar çubuğunu genişlet' : 'Kenar çubuğunu daralt'}
            onClick={onToggleCompact}
            className="sidebar__toggle"
            aria-expanded={!compact}
            aria-controls="desktop-sidebar"
          >
            {compact ? <PanelLeftOpen size={20} /> : <PanelLeftClose size={20} />}
          </IconButton>
        </div>
      )}

      <PlaylistDialog
        open={dialogOpen}
        mode="create"
        onClose={() => setDialogOpen(false)}
        onSubmit={submit}
      />
    </>
  )

  if (!isMobile) {
    return <aside id="desktop-sidebar" className={sidebarClass} aria-label="Ana Gezinme ve Kitaplık">{content}</aside>
  }

  if (!mobileOpen) return null

  return (
    <Suspense fallback={null}>
      <MobileSidebarDrawer open={mobileOpen} onClose={onCloseMobileMenu} className={`${sidebarClass} sidebar--mobile-open`}>
        {content}
      </MobileSidebarDrawer>
    </Suspense>
  )
}
