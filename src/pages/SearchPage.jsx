import { Form } from '@base-ui/react/form'
import Skeleton from '../components/ui/Skeleton.jsx'
import { Input } from '@base-ui/react/input'
import { Button as BaseButton } from '@base-ui/react/button'
import { Collapsible } from '@base-ui/react/collapsible'
import { Disc, Mic2, Music, Radio } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import * as api from '../lib/api.js'
import { dedupeTracks, groupSearchResults } from '../lib/catalogSelectors.js'
import { usePlayer } from '../context/PlayerContext.jsx'
import MediaShelf from '../components/music/MediaShelf.jsx'
import TrackOptions from '../components/music/TrackOptions.jsx'
import TrackTable from '../components/music/TrackTable.jsx'
import Artwork from '../components/music/Artwork.jsx'
import StateView from '../components/ui/StateView.jsx'
import CatalogSearch from '../components/layout/CatalogSearch.jsx'

const GENRE_PILLS = [
  { label: 'Trend', q: 'trend' },
  { label: 'Pop', q: 'pop' },
  { label: 'Rock', q: 'rock' },
  { label: 'Hip-Hop / Rap', q: 'rap' },
  { label: 'Elektronik', q: 'electronic' },
  { label: 'Alternatif', q: 'alternatif' },
  { label: 'Akustik', q: 'akustik' },
  { label: 'R&B', q: 'r&b' },
]

const MAX_SEARCH_SHELF_ITEMS = 12
const SPOTIFY_LINK = /^https:\/\/(?:www\.)?open\.spotify\.com\//i

// Arama sayfası, tür rozetleri ve gruplu sonuçlar
export default function SearchPage() {
  const [params, setParams] = useSearchParams()
  const player = usePlayer()
  const query = params.get('q') || ''
  const cleanQuery = query.trim()
  const [searchDraft, setSearchDraft] = useState(query)
  const [searchAttempt, setSearchAttempt] = useState(0)
  const [results, setResults] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [spotifyError, setSpotifyError] = useState('')
  const isSpotifyLink = SPOTIFY_LINK.test(cleanQuery)
  const spotifyLoading = isSpotifyLink && loading
  const contextName = isSpotifyLink ? 'Spotify' : `Arama · ${cleanQuery}`
  const [resultFilter, setResultFilter] = useState('all')
  const spotifyInputRef = useRef(null)
  const searchRequestRef = useRef(null)
  const currentQueryRef = useRef(cleanQuery)
  currentQueryRef.current = cleanQuery

  useEffect(() => setSearchDraft(query), [query])
  useEffect(() => setResultFilter('all'), [cleanQuery])

  const handleCatalogSearch = (event) => {
    event.preventDefault()
    const next = searchDraft.trim()
    setParams(next ? { q: next } : {})
  }

  useEffect(() => {
    if (!cleanQuery) {
      setResults(null)
      setLoading(false)
      setError('')
      return undefined
    }

    const ctrl = new AbortController()
    searchRequestRef.current = ctrl
    setLoading(true)
    setResults(null)
    setError('')
    setSpotifyError('')

    const isCurrent = () => !ctrl.signal.aborted && searchRequestRef.current === ctrl && currentQueryRef.current === cleanQuery
    const isTrending = cleanQuery.toLocaleLowerCase('tr-TR') === 'trend'
    const options = { signal: ctrl.signal }
    const getTracks = (data) => dedupeTracks(data.track ? [data.track] : data.trending_tracks || data.results || data.tracks || [])
    let showingPreview = false
    const request = isSpotifyLink
      ? api.getSpotifyLink(cleanQuery, options)
      : isTrending
        ? api.getTrending(50, options)
        : api.search(cleanQuery, 50, { ...options, quick: true })

    request
      .then(async (data) => {
        if (!isCurrent()) return
        const tracks = getTracks(data)
        if (isSpotifyLink || isTrending || data.partial !== true) {
          setResults(groupSearchResults(tracks))
          return
        }
        if (tracks.length) {
          showingPreview = true
          setResults(groupSearchResults(tracks))
          setLoading(false)
        }
        const full = await api.search(cleanQuery, 50, options)
        if (!isCurrent()) return
        const fullTracks = getTracks(full)
        if (fullTracks.length || !showingPreview) setResults(groupSearchResults(fullTracks))
      })
      .catch((err) => {
        if (isCurrent() && !showingPreview) {
          setError(err.message || 'Arama sırasında hata oluştu.')
        }
      })
      .finally(() => {
        if (isCurrent()) {
          searchRequestRef.current = null
          setLoading(false)
        }
      })

    return () => {
      ctrl.abort()
      if (searchRequestRef.current === ctrl) searchRequestRef.current = null
    }
  }, [cleanQuery, searchAttempt, isSpotifyLink])

  const handleSuggestionSelect = (track, tracks) => {
    const index = tracks.findIndex((item) => item.id === track.id)
    const clean = searchDraft.trim()
    player.playContext(tracks, index >= 0 ? index : 0, `Arama · ${clean}`, `search-${clean}`)
  }

  const handleSpotifyImport = (event) => {
    event.preventDefault()
    const url = spotifyInputRef.current?.value.trim()
    if (!SPOTIFY_LINK.test(url || '')) {
      setSpotifyError('Geçerli bir open.spotify.com bağlantısı yapıştır.')
      return
    }
    setSpotifyError('')
    if (url === cleanQuery) setSearchAttempt((attempt) => attempt + 1)
    else setParams({ q: url })
  }

  const topTrack = results?.tracks?.[0]
  const playTopTrack = () => {
    if (player.current?.id === topTrack.id) player.toggle()
    else player.playContext(results.tracks, 0, contextName, `search-${query}`)
  }
  const selectedFilter = resultFilter !== 'all' && !results?.[resultFilter]?.length ? 'all' : resultFilter
  const filters = [
    { id: 'all', label: 'Tümü' },
    { id: 'tracks', label: 'Şarkılar', count: results?.tracks?.length || 0 },
    { id: 'artists', label: 'Sanatçılar', count: results?.artists?.length || 0 },
    { id: 'albums', label: 'Albümler', count: results?.albums?.length || 0 },
  ]

  const renderGenrePills = () => (
    <div className="search-genres">
      {GENRE_PILLS.map((pill) => (
        <BaseButton
          key={pill.label}
          type="button"
          className="search-genre-btn"
          onClick={() => setParams({ q: pill.q })}
        >
          {pill.label}
        </BaseButton>
      ))}
    </div>
  )

  return (
    <div className="search-page">
      <h1 className="display search-page__title">
        Ara
      </h1>
      <p className="search-page__intro">
        Kataloğu şarkı, sanatçı veya albüm adına göre ara.
      </p>

      <CatalogSearch
        className="catalog-search--page"
        value={searchDraft}
        onChange={setSearchDraft}
        onSubmit={handleCatalogSearch}
        suggest
        onSelectSuggestion={handleSuggestionSelect}
        onViewAll={(term) => setParams(term ? { q: term } : {})}
        placeholder="Katalogda ara…"
        label="Katalogda şarkı, sanatçı veya albüm ara"
      />

      {!query && !results && !loading && (
        <section className="search-discovery" aria-labelledby="search-discovery-heading">
          <h2 id="search-discovery-heading" className="section-title">Kategorilere göz at</h2>
          {renderGenrePills()}
        </section>
      )}

      <Collapsible.Root className="spotify-import">
        <Collapsible.Trigger className="spotify-import__trigger"><Music size={16} strokeWidth={2} /> Spotify bağlantısı kullan</Collapsible.Trigger>
        <Collapsible.Panel>
          <Form onSubmit={handleSpotifyImport} className="spotify-import__form">
            <Input
              ref={spotifyInputRef}
              className="spotify-import__input"
              placeholder="Parça, albüm veya çalma listesi bağlantısı"
              aria-label="Spotify URL"
            />
            <BaseButton type="submit" className="btn btn--soft" disabled={spotifyLoading}>
              {spotifyLoading ? 'Aktarılıyor…' : 'İçe Aktar'}
            </BaseButton>
          </Form>
          {spotifyError && <p className="spotify-import__error" role="status" aria-live="polite">{spotifyError}</p>}
        </Collapsible.Panel>
      </Collapsible.Root>

      {/* Yükleniyor İskeleti */}
      {loading && (
        <div aria-busy="true">
          <div className="shelf__grid">
            {Array.from({ length: 6 }).map((_, index) => (
              <div key={index} className="media-card"><Skeleton className="skeleton--square" /></div>
            ))}
          </div>
        </div>
      )}

      {/* Hata Durumu */}
      {error && !loading && (
        <StateView
          kind="error"
          title={isSpotifyLink ? 'Spotify bağlantısı açılamadı' : 'Arama yapılamadı'}
          text={error}
          actionLabel="Tekrar Dene"
          onAction={() => setSearchAttempt((attempt) => attempt + 1)}
        />
      )}

      {/* Arama Sonuçları */}
      {results && !loading && (
        <>
          {results.tracks.length === 0 && results.artists.length === 0 && results.albums.length === 0 ? (
            <div className="search-empty-state">
              <StateView
                kind="search"
                title="Sonuç Bulunamadı"
                text={`"${query}" aramasıyla eşleşen şarkı veya sanatçı bulunamadı. Lütfen farklı anahtar kelimeler deneyin.`}
              />
              <section className="search-discovery search-discovery--compact" aria-labelledby="search-empty-heading">
                <h2 id="search-empty-heading" className="section-title">Bunun yerine keşfet</h2>
                {renderGenrePills()}
              </section>
            </div>
          ) : (
            <div id="search-results-panel" style={{ display: 'flex', flexDirection: 'column', gap: 32 }}>
              <div className="search-result-tabs" role="group" aria-label="Arama sonuçlarını filtrele">
                {filters.map((tab) => {
                  const disabled = tab.id !== 'all' && !tab.count
                  return (
                    <BaseButton
                      key={tab.id}
                      type="button"
                      className={`search-result-tab${selectedFilter === tab.id ? ' is-active' : ''}`}
                      aria-pressed={selectedFilter === tab.id}
                      disabled={disabled}
                      onClick={() => setResultFilter(tab.id)}
                    >
                      <span>{tab.label}</span>
                      {tab.id !== 'all' && <span className="search-result-tab__count">{tab.count}</span>}
                    </BaseButton>
                  )
                })}
              </div>

              {/* En İyi Sonuç & Öne Çıkan Parçalar */}
              {topTrack && (selectedFilter === 'all' || selectedFilter === 'tracks') && (
                <div className="search-result-layout">
                  {/* En İyi Sonuç Kartı */}
                  <div>
                    <h2 className="section-title" style={{ marginBottom: 14 }}>
                      En İyi Sonuç
                    </h2>
                    <div
                      className="media-card search-best-result-card"
                    >
                      <span className="search-best-result__art">
                        <Artwork src={topTrack.cover_url} alt={`${topTrack.title} kapağı`} seed={topTrack.id} />
                      </span>
                      <div className="search-best-result__copy">
                        <h3>
                          {topTrack.title}
                        </h3>
                        <p>
                          {topTrack.artist}
                        </p>
                      </div>
                      <div className="search-best-result__play">
                        <BaseButton type="button" className="btn btn--primary" onClick={playTopTrack}>
                          {player.current?.id === topTrack.id && player.playing ? 'Duraklat' : 'Hemen çal'}
                        </BaseButton>
                        <TrackOptions track={topTrack} onPlay={playTopTrack} />
                      </div>
                    </div>
                  </div>

                  {/* Öne Çıkan İlk 5 Parça Tablosu */}
                  <div style={{ minWidth: 0 }}>
                    <h2 className="section-title" style={{ marginBottom: 14 }}>
                      Şarkılar
                    </h2>
                    <TrackTable
                      tracks={results.tracks.length > 1 ? results.tracks.slice(1, 6) : results.tracks}
                      contextName={contextName}
                      contextId={`search-${query}`}
                      queue={results.tracks}
                      startIndex={results.tracks.length > 1 ? 2 : 1}
                    />
                  </div>
                </div>
              )}

              {/* Sanatçılar */}
              {results.artists.length > 0 && (selectedFilter === 'all' || selectedFilter === 'artists') && (
                <MediaShelf
                  title="Sanatçılar"
                  subtitle={`Eşleşen sanatçı profilleri${results.artists.length > MAX_SEARCH_SHELF_ITEMS ? ` · İlk ${MAX_SEARCH_SHELF_ITEMS} gösteriliyor` : ''}`}
                  items={results.artists.slice(0, MAX_SEARCH_SHELF_ITEMS).map((artist) => ({
                    name: artist.name,
                    cover_url: artist.tracks[0]?.cover_url,
                    id: artist.name,
                    tracks: artist.tracks,
                  }))}
                  type="artist"
                  horizontal
                  to={(item) => `/artist/${encodeURIComponent(item.name)}`}
                />
              )}

              {/* Albümler */}
              {results.albums.length > 0 && (selectedFilter === 'all' || selectedFilter === 'albums') && (
                <MediaShelf
                  title="Albümler"
                  subtitle={`Eşleşen albüm kayıtları${results.albums.length > MAX_SEARCH_SHELF_ITEMS ? ` · İlk ${MAX_SEARCH_SHELF_ITEMS} gösteriliyor` : ''}`}
                  items={results.albums.slice(0, MAX_SEARCH_SHELF_ITEMS)}
                  type="album"
                  horizontal
                  tracks={(item) => item.tracks}
                  to={(item) => `/album/${encodeURIComponent(item.title)}?artist=${encodeURIComponent(item.artist || '')}`}
                />
              )}

              {/* En iyi sonuç kartı ve ilk tablodan sonraki parçalar. */}
              {results.tracks.length > 6 && (selectedFilter === 'all' || selectedFilter === 'tracks') && (
                <div>
                  <h2 className="section-title" style={{ marginBottom: 14 }}>
                    Daha Fazla Şarkı ({results.tracks.length - 6})
                  </h2>
                  <TrackTable
                    tracks={results.tracks.slice(6)}
                    contextName={contextName}
                    contextId={`search-${query}`}
                    queue={results.tracks}
                    startIndex={7}
                  />
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  )
}
