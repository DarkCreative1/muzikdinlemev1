import { Input } from '@base-ui/react/input'
import { Button as BaseButton } from '@base-ui/react/button'
import { useState, useMemo, useRef } from 'react'
import { getReturnRoute } from '../lib/navigationState.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Clock, Download, Heart, ListMusic, Plus, Search, X } from 'lucide-react'
import { useLibrary } from '../context/LibraryContext.jsx'
import MediaShelf from '../components/music/MediaShelf.jsx'
import TrackTable from '../components/music/TrackTable.jsx'
import StateView from '../components/ui/StateView.jsx'
import Button from '../components/ui/Button.jsx'
import PlaylistDialog from '../components/ui/PlaylistDialog.jsx'

const TABS = [
  { id: 'playlists', label: 'Çalma Listeleri', shortLabel: 'Listeler', icon: ListMusic },
  { id: 'favorites', label: 'Beğenilen Şarkılar', shortLabel: 'Beğenilen', icon: Heart },
  { id: 'history', label: 'Son Dinlenenler', shortLabel: 'Geçmiş', icon: Clock },
  { id: 'library', label: 'İndirilenler', shortLabel: 'İndirilenler', icon: Download },
]

function normalizeLibrarySearch(value) {
  return (value || '').trim().toLocaleLowerCase('tr').replaceAll('ı', 'i')
}

export default function LibraryPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'playlists'
  const { playlists, favorites, history, library, errors, loading, refresh, createPlaylist } = useLibrary()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [searchFilter, setSearchFilter] = useState('')
  const filterInputRef = useRef(null)

  const activeCategory = TABS.find((item) => item.id === tab) || TABS[0]
  const activeTab = activeCategory.id
  const activeItemsCount = {
    playlists: playlists.length,
    favorites: favorites.length,
    history: history.length,
    library: library.length,
  }[activeTab]
  const filter = normalizeLibrarySearch(searchFilter)
  const setTab = (id) => {
    if (id === activeTab) return
    setSearchFilter('')
    setParams(id === 'playlists' ? {} : { tab: id }, { replace: true })
  }

  const handleCreatePlaylist = async ({ name, description }) => {
    await createPlaylist(name, description)
    setDialogOpen(false)
  }

  const filteredPlaylists = useMemo(() => {
    if (!filter) return playlists
    return playlists.filter((playlist) => normalizeLibrarySearch(playlist.name).includes(filter))
  }, [playlists, filter])

  const trackCollection = { favorites, history, library }[activeTab]
  const visibleTracks = useMemo(() => {
    if (!trackCollection || !filter) return trackCollection
    return trackCollection.filter((track) => [track.title, track.artist].some(
      (value) => normalizeLibrarySearch(value).includes(filter),
    ))
  }, [trackCollection, filter])

  const renderCollection = () => {
    if (loading) {
      return <MediaShelf title={activeCategory.label} showHeading={false} skeleton />
    }

    if (!user) {
      return (
        <StateView
          title="Kitaplığını görmek için giriş yap"
          text="Beğendiğin şarkılar, çalma listelerin ve dinleme geçmişin hesabında saklanır."
          actionLabel="Giriş yap"
          onAction={() => navigate('/auth', { state: { from: getReturnRoute(location) } })}
        />
      )
    }

    const loadError = (collection, items, label) => {
      if (!errors[collection] || items.length > 0) return null
      return (
        <StateView
          kind="error"
          title={`${label} yüklenemedi`}
          text={errors[collection]}
          actionLabel="Yeniden Dene"
          onAction={() => { void refresh() }}
        />
      )
    }

    if (filter && activeItemsCount > 0 && !(visibleTracks || filteredPlaylists).length) {
      return (
        <StateView
          kind="search"
          title="Sonuç bulunamadı"
          text="Bu koleksiyonda başka bir adla aramayı dene."
        />
      )
    }

    switch (activeTab) {
      case 'favorites': {
        const failure = loadError('favorites', favorites, 'Beğenilen şarkılar')
        if (failure) return failure
        return visibleTracks.length ? (
          <TrackTable
            tracks={visibleTracks}
            contextName="Beğenilen Şarkılar"
            contextId="library-favorites"
            emptyText="Henüz beğenilen şarkı yok."
          />
        ) : (
          <StateView
            kind="empty"
            icon={<Heart size={22} />}
            title="Henüz beğendiğin şarkı yok"
            text="Bir şarkıyı kaydetmek için kalp simgesini kullan."
          />
        )
      }

      case 'history': {
        const failure = loadError('history', history, 'Çalma geçmişi')
        if (failure) return failure
        return visibleTracks.length ? (
          <TrackTable
            tracks={visibleTracks}
            contextName="Son Dinlenenler"
            contextId="library-history"
            emptyText="Henüz çalma geçmişi yok."
          />
        ) : (
          <StateView
            kind="empty"
            icon={<Clock size={22} />}
            title="Dinleme geçmişin boş"
            text="Dinlediğin şarkılar burada görünür."
          />
        )
      }

      case 'library': {
        const failure = loadError('library', library, 'İndirilen parçalar')
        if (failure) return failure
        return visibleTracks.length ? (
          <TrackTable
            tracks={visibleTracks}
            contextName="İndirilenler"
            contextId="library-downloaded"
            emptyText="İndirilmiş yerel parça yok."
          />
        ) : (
          <StateView
            kind="empty"
            icon={<Download size={22} />}
            title="Henüz indirilen şarkı yok"
            text="Çevrimdışı dinlemek için bir şarkıyı indir."
          />
        )
      }

      default: {
        const failure = loadError('playlists', playlists, 'Çalma listeleri')
        if (failure) return failure
        return filteredPlaylists.length ? (
          <MediaShelf
            title={activeCategory.label}
            showHeading={false}
            items={filteredPlaylists}
            type="playlist"
            to={(item) => `/playlist/${item.id}`}
            tracks={(item) => item.tracks || []}
            contextName={(item) => item.name}
          />
        ) : (
          <StateView
            kind="empty"
            icon={<ListMusic size={22} />}
            title="Henüz çalma listen yok"
            text="Sevdiğin şarkıları bir araya getirmek için bir liste oluştur."
          />
        )
      }
    }
  }

  return (
    <div className="library-page page--library">
      <header className="library-page__head">
        <h1 className="display library-page__title">Kitaplığın</h1>

        {user && activeTab === 'playlists' && (
          <Button variant="primary" onClick={() => setDialogOpen(true)} aria-label="Yeni çalma listesi">
            <Plus size={18} aria-hidden="true" />
            <span className="library-create__label">Yeni çalma listesi</span>
            <span className="library-create__short-label">Yeni liste</span>
          </Button>
        )}
      </header>

      <div className="library-categories" role="group" aria-label="Kitaplık kategorileri">
        {TABS.map(({ id, label, shortLabel, icon: Icon }) => (
          <BaseButton
            key={id}
            type="button"
            className="library-category"
            onClick={() => setTab(id)}
            aria-pressed={activeTab === id}
            aria-label={label}
            aria-controls="library-collection"
          >
            <span className="library-category__icon" aria-hidden="true"><Icon size={17} /></span>
            <span className="library-category__label">{label}</span>
            <span className="library-category__short-label">{shortLabel}</span>
          </BaseButton>
        ))}
      </div>

      <section id="library-collection" className="library-collection" aria-labelledby="library-collection-title">
        <div className="library-collection__head">
          <h2 id="library-collection-title" className="section-title">{activeCategory.label}</h2>
          {activeItemsCount > 0 && !loading && (
            <div className="library-collection__tools">
              <div className="library-filter">
                <Search size={17} aria-hidden="true" />
                <Input
                  ref={filterInputRef}
                  aria-label={`${activeCategory.label} içinde ara`}
                  placeholder="Bu koleksiyonda ara"
                  value={searchFilter}
                  onChange={(event) => setSearchFilter(event.target.value)}
                />
                {searchFilter && (
                  <BaseButton
                    className="library-filter__clear"
                    aria-label="Filtreyi temizle"
                    onClick={() => {
                      setSearchFilter('')
                      filterInputRef.current?.focus()
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                  </BaseButton>
                )}
              </div>
            </div>
          )}
        </div>
        {renderCollection()}
      </section>

      <PlaylistDialog
        open={dialogOpen}
        mode="create"
        onClose={() => setDialogOpen(false)}
        onSubmit={handleCreatePlaylist}
      />

    </div>
  )
}
