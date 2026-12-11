import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Form } from '@base-ui/react/form'
import { Input } from '@base-ui/react/input'
import { Button as BaseButton } from '@base-ui/react/button'
import { ArrowRight, Clock3, Disc, Loader2, Mic2, Play, Search, X } from 'lucide-react'
import { loadSearchPage } from '../../pages/loadSearchPage.js'
import { getRecommendations, search as searchCatalog } from '../../lib/api.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { buildSuggestionGroups, compact, matchesSuggestionQuery, suggestionKey, variantLabel } from '../../lib/searchSuggestions.js'
import Artwork from '../music/Artwork.jsx'

const RECENT_SEARCHES_KEY = 'wavebox-recent-searches'
const SOURCE_LABELS = { spotify: 'Spotify', youtube: 'YouTube', soundcloud: 'SoundCloud' }

function readRecentSearches() {
  if (typeof window === 'undefined') return []
  try {
    const stored = JSON.parse(window.localStorage.getItem(RECENT_SEARCHES_KEY) || '[]')
    return Array.isArray(stored)
      ? stored.filter((item) => typeof item === 'string' && item.trim()).slice(0, 5)
      : []
  } catch {
    return []
  }
}

function rememberSearch(term, current) {
  const clean = String(term || '').trim()
  if (!clean) return current
  const next = [clean, ...current.filter((item) => item.toLocaleLowerCase('tr-TR') !== clean.toLocaleLowerCase('tr-TR'))].slice(0, 5)
  try { window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next)) } catch { /* Depolama kapalıysa arama yine çalışır. */ }
  return next
}

export default function CatalogSearch({
  value,
  onChange,
  onSubmit,
  placeholder = 'Şarkı, sanatçı veya albüm ara…',
  label = 'Müzik kataloğunda ara',
  className = '',
  suggest = false,
  onSelectSuggestion,
  onViewAll,
}) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [open, setOpen] = useState(false)
  const [suggestions, setSuggestions] = useState([])
  const [personalSuggestions, setPersonalSuggestions] = useState([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retryTick, setRetryTick] = useState(0)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [recent, setRecent] = useState(readRecentSearches)
  const rootRef = useRef(null)
  const inputRef = useRef(null)
  const requestIdRef = useRef(0)
  const clean = String(value || '').trim()

  const matchingPersonal = clean
    ? personalSuggestions.filter((track) => matchesSuggestionQuery(`${track.title} ${track.artist}`, clean))
    : personalSuggestions
  const personalOptions = matchingPersonal.slice(0, clean ? 3 : 4)
  const personalKeys = new Set(personalOptions.map((track) => suggestionKey(track)))
  const searchSuggestions = personalKeys.size
    ? suggestions.filter((track) => !personalKeys.has(suggestionKey(track)))
    : suggestions
  const suggestionGroups = buildSuggestionGroups(searchSuggestions, clean)
  const visibleSuggestions = suggestionGroups.tracks
  const artistSuggestions = suggestionGroups.artists
  const albumSuggestions = suggestionGroups.albums
  const resultCount = artistSuggestions.length + albumSuggestions.length + visibleSuggestions.length
  const showRecent = suggest && open && !clean && recent.length > 0
  const showPersonal = suggest && open && personalOptions.length > 0
  const showResults = suggest && open && clean.length >= 2
  const showShortHint = suggest && open && clean.length === 1
  const showResultList = showResults && resultCount > 0
  const panelOpen = showPersonal || showRecent || showResults || showShortHint
  const showLoading = showResults && loading && resultCount === 0
  const showFailed = showResults && !loading && !resultCount && failed
  const personalCount = showPersonal ? personalOptions.length : 0
  const recentCount = showRecent ? recent.length : 0
  const resultOptionCount = showResultList ? resultCount + 1 : 0
  const optionCount = personalCount + (showResults ? resultOptionCount : recentCount)
  const allOptionIndex = showResultList ? personalCount + resultCount : -1
  const highlightedIndex = activeIndex >= 0 && activeIndex < optionCount ? activeIndex : -1
  const resultOptionIds = [
    ...artistSuggestions.map((_artist, index) => `catalog-search-artist-${index}`),
    ...albumSuggestions.map((_album, index) => `catalog-search-album-${index}`),
    ...visibleSuggestions.map((_track, index) => `catalog-search-option-${index}`),
    ...(showResultList ? ['catalog-search-all'] : []),
  ]
  const activeOptionId = highlightedIndex < 0
    ? undefined
    : highlightedIndex < personalCount
      ? `catalog-search-personal-${highlightedIndex}`
      : showResults
        ? resultOptionIds[highlightedIndex - personalCount]
        : `catalog-search-recent-${highlightedIndex - personalCount}`

  useEffect(() => {
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    if (!suggest || !open || clean.length < 2) {
      setSuggestions([])
      setLoading(false)
      setFailed(false)
      setActiveIndex(-1)
      return undefined
    }
    setSuggestions([])
    setLoading(true)
    setFailed(false)
    setActiveIndex(-1)
    const controller = new AbortController()
    let fullTimer = 0
    let receivedPreview = false
    const applyRows = (rows) => {
      setFailed(false)
      if (!rows.length) return
      setSuggestions(rows.filter((track) => track?.id && track?.title).slice(0, 6))
      setActiveIndex(-1)
    }
    const finishLoading = () => {
      if (requestIdRef.current === requestId && !controller.signal.aborted) setLoading(false)
    }
    const timer = window.setTimeout(() => {
      if (requestIdRef.current !== requestId) return
      searchCatalog(clean, 6, { quick: true, signal: controller.signal })
        .then((data) => {
          if (requestIdRef.current !== requestId) return
          const rows = Array.isArray(data?.results) ? data.results : []
          receivedPreview = rows.length > 0
          applyRows(rows)
          // Hızlı önizleme yalnızca ilk gelen kaynakları içerir. Kalan
          // kaynaklar geldiğinde listeyi sessizce tam sonuçlarla güncelle.
          if (!data?.partial) {
            finishLoading()
            return
          }
          fullTimer = window.setTimeout(() => {
            if (requestIdRef.current !== requestId) return
            searchCatalog(clean, 6, { signal: controller.signal })
              .then((full) => {
                if (requestIdRef.current !== requestId) return
                applyRows(Array.isArray(full?.results) ? full.results : [])
              })
              .catch((error) => {
                if (error?.name === 'AbortError') return
                // Önizleme elimizde kaldı; tam istek başarısızsa onu silme.
                if (requestIdRef.current === requestId && !receivedPreview) setFailed(true)
              })
              .finally(finishLoading)
          }, 0)
        })
        .catch((error) => {
          if (requestIdRef.current === requestId && error?.name !== 'AbortError') {
            setSuggestions([])
            setFailed(true)
          }
          finishLoading()
        })
    }, 260)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(fullTimer)
      controller.abort()
    }
  }, [clean, open, suggest, retryTick])

  useEffect(() => {
    if (!suggest || !open) return undefined
    if (typeof getRecommendations !== 'function' || !user?.id) {
      setPersonalSuggestions([])
      return undefined
    }
    setPersonalSuggestions([])
    const controller = new AbortController()
    // Panel açıldığında önerileri bir kez yükle; kullanıcı yazmaya başlarsa
    // aynı havuzdan eşleşenleri öne çıkar, her tuşta yeniden istek atma.
    getRecommendations(12, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return
        const rows = Array.isArray(data?.tracks) ? data.tracks : []
        setPersonalSuggestions(rows.filter((track) => track?.id && track?.title).slice(0, 12))
        setActiveIndex(-1)
      })
      .catch(() => {
        if (!controller.signal.aborted) setPersonalSuggestions([])
      })
    return () => controller.abort()
  }, [open, suggest, user?.id])

  const handleSubmit = (event) => {
    event.preventDefault()
    if (!clean) return
    setRecent((current) => rememberSearch(clean, current))
    setOpen(false)
    setActiveIndex(-1)
    onSubmit?.(event)
  }

  const handleClear = () => {
    onChange('')
    setSuggestions([])
    setOpen(true)
    setActiveIndex(-1)
    inputRef.current?.focus()
  }

  const chooseTrack = (track, list = visibleSuggestions) => {
    if (!track) return
    setRecent((current) => rememberSearch(clean, current))
    setOpen(false)
    setActiveIndex(-1)
    if (onSelectSuggestion) {
      onSelectSuggestion(track, list)
    } else {
      onChange(`${track.artist} - ${track.title}`)
    }
  }

  const chooseArtist = (artist) => {
    if (!artist?.name) return
    setRecent((current) => rememberSearch(clean, current))
    setOpen(false)
    setActiveIndex(-1)
    navigate(`/artist/${encodeURIComponent(artist.name)}`)
  }

  const chooseAlbum = (album) => {
    if (!album?.title) return
    setRecent((current) => rememberSearch(clean, current))
    setOpen(false)
    setActiveIndex(-1)
    const artist = album.artist ? `?artist=${encodeURIComponent(album.artist)}` : ''
    navigate(`/album/${encodeURIComponent(album.title)}${artist}`)
  }

  const openAllResults = (term = clean) => {
    const searchTerm = String(term || '').trim()
    if (!searchTerm) return
    setRecent((current) => rememberSearch(searchTerm, current))
    setOpen(false)
    setActiveIndex(-1)
    if (onViewAll) onViewAll(searchTerm)
    else navigate(`/search?q=${encodeURIComponent(searchTerm)}`)
  }

  const activateOption = (index) => {
    if (index < 0 || index >= optionCount) return
    if (index < personalCount) {
      chooseTrack(personalOptions[index], personalOptions)
      return
    }
    if (!showResults) {
      if (showRecent) openAllResults(recent[index - personalCount])
      return
    }
    if (index === allOptionIndex) {
      openAllResults()
      return
    }
    if (!showResultList) return
    let cursor = index - personalCount
    if (cursor < artistSuggestions.length) {
      chooseArtist(artistSuggestions[cursor])
      return
    }
    cursor -= artistSuggestions.length
    if (cursor < albumSuggestions.length) {
      chooseAlbum(albumSuggestions[cursor])
      return
    }
    cursor -= albumSuggestions.length
    chooseTrack(visibleSuggestions[cursor])
  }

  useEffect(() => {
    if (!activeOptionId) return
    document.getElementById(activeOptionId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeOptionId])

  const handleKeyDown = (event) => {
    if (event.nativeEvent.isComposing) return
    if (!suggest) return
    if (event.key === 'ArrowDown' && !open) {
      setOpen(true)
      return
    }
    if (event.key === 'Escape') {
      setOpen(false)
      setActiveIndex(-1)
      return
    }
    if (!optionCount) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActiveIndex((index) => (index + 1) % optionCount)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActiveIndex((index) => (index <= 0 ? optionCount - 1 : index - 1))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      setActiveIndex(optionCount - 1)
    } else if (event.key === 'Enter' && highlightedIndex >= 0) {
      event.preventDefault()
      activateOption(highlightedIndex)
    }
  }

  return (
    <Form
      ref={rootRef}
      className={`global-search catalog-search ${className}`.trim()}
      role="search"
      autoComplete="off"
      onSubmit={handleSubmit}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
    >
      <Search size={19} strokeWidth={2} aria-hidden="true" />
      <Input
        ref={inputRef}
        name="catalog-query"
        aria-keyshortcuts="Control+k Meta+k"
        autoComplete="off"
        value={value}
        role="combobox"
        aria-expanded={panelOpen}
        aria-controls={panelOpen ? 'catalog-search-suggestions' : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeOptionId}
        onFocus={() => { void loadSearchPage().catch(() => {}); setOpen(true); setActiveIndex(-1) }}
        onChange={(event) => { onChange(event.target.value); setOpen(true); setActiveIndex(-1) }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        aria-label={label}
      />
      {!value && <kbd aria-hidden="true" className="catalog-search__shortcut">Ctrl K</kbd>}
      {value && (
        <BaseButton type="button" className="catalog-search__clear" onClick={handleClear} aria-label="Aramayı temizle">
          <X size={18} strokeWidth={2} />
        </BaseButton>
      )}
      {panelOpen && (
        <div id="catalog-search-suggestions" className="catalog-search__panel" role="listbox" aria-label="Arama önerileri">
          {showPersonal && (
            <>
              <div className="catalog-search__panel-head">
                <span>Senin için</span>
                <span className="catalog-search__panel-note">Dinlediklerine göre</span>
              </div>
              {personalOptions.map((track, index) => (
                <BaseButton
                  key={`personal:${track.source || 'track'}:${track.id}`}
                  id={`catalog-search-personal-${index}`}
                  type="button"
                  role="option"
                  aria-selected={highlightedIndex === index}
                  className={`catalog-search__item${highlightedIndex === index ? ' is-active' : ''}`}
                  onClick={() => chooseTrack(track, personalOptions)}
                  onMouseEnter={() => setActiveIndex(index)}
                >
                  <span className="catalog-search__art" aria-hidden="true">
                    <Artwork src={track.cover_url} alt="" seed={track.id} />
                  </span>
                  <span className="catalog-search__copy">
                    <strong>{track.title}</strong>
                    <span>
                      {track.artist}
                      {track.recommendation_reason ? ` · ${track.recommendation_reason}` : ''}
                    </span>
                  </span>
                  <Play className="catalog-search__play" size={16} strokeWidth={2} aria-hidden="true" />
                </BaseButton>
              ))}
            </>
          )}
          {showRecent && (
            <>
              <div className="catalog-search__panel-head">
                <span>Son aramalar</span>
                <BaseButton type="button" className="catalog-search__panel-clear" onClick={() => { setRecent([]); try { window.localStorage.removeItem(RECENT_SEARCHES_KEY) } catch { /* yoksay */ } }}>
                  Temizle
                </BaseButton>
              </div>
              {recent.map((term, index) => {
                const optionIndex = personalCount + index
                return (
                  <BaseButton
                    key={term}
                    id={`catalog-search-recent-${index}`}
                    type="button"
                    className={`catalog-search__recent${highlightedIndex === optionIndex ? ' is-active' : ''}`}
                    role="option"
                    aria-selected={highlightedIndex === optionIndex}
                    onClick={() => openAllResults(term)}
                    onMouseEnter={() => setActiveIndex(optionIndex)}
                  >
                    <Clock3 size={16} strokeWidth={2} aria-hidden="true" />
                    <span>{term}</span>
                    <ArrowRight size={15} strokeWidth={2} aria-hidden="true" />
                  </BaseButton>
                )
              })}
            </>
          )}
          {showShortHint && (
            <p className="catalog-search__hint" role="status">Bir harf daha yazın…</p>
          )}
          {showResults && (
            <>
              {showLoading ? (
                <p className="catalog-search__hint" role="status"><Loader2 size={16} className="catalog-search__spinner" aria-hidden="true" /> Aranıyor…</p>
              ) : showResultList ? (
                <>
                  {artistSuggestions.length > 0 && (
                    <>
                      <div className="catalog-search__panel-head"><span>Sanatçılar</span></div>
                      {artistSuggestions.map((artist, index) => {
                        const optionIndex = personalCount + index
                        return (
                        <BaseButton
                          key={`artist:${compact(artist.name)}`}
                          id={`catalog-search-artist-${index}`}
                          type="button"
                          role="option"
                          aria-selected={highlightedIndex === optionIndex}
                          className={`catalog-search__item${highlightedIndex === optionIndex ? ' is-active' : ''}`}
                          onClick={() => chooseArtist(artist)}
                          onMouseEnter={() => setActiveIndex(optionIndex)}
                        >
                          <span className="catalog-search__art catalog-search__art--round" aria-hidden="true">
                            <Artwork src={artist.tracks[0]?.cover_url} alt="" seed={artist.name} />
                          </span>
                          <span className="catalog-search__copy">
                            <strong>{artist.name}</strong>
                            <span>Sanatçı · {artist.tracks.length} sonuç</span>
                          </span>
                          <Mic2 className="catalog-search__play" size={16} strokeWidth={2} aria-hidden="true" />
                        </BaseButton>
                        )
                      })}
                    </>
                  )}
                  {albumSuggestions.length > 0 && (
                    <>
                      <div className="catalog-search__panel-head"><span>Albümler</span></div>
                      {albumSuggestions.map((album, index) => {
                        const optionIndex = personalCount + artistSuggestions.length + index
                        return (
                          <BaseButton
                            key={`album:${compact(album.title)}:${compact(album.artist)}`}
                            id={`catalog-search-album-${index}`}
                            type="button"
                            role="option"
                            aria-selected={highlightedIndex === optionIndex}
                            className={`catalog-search__item${highlightedIndex === optionIndex ? ' is-active' : ''}`}
                            onClick={() => chooseAlbum(album)}
                            onMouseEnter={() => setActiveIndex(optionIndex)}
                          >
                            <span className="catalog-search__art" aria-hidden="true">
                              <Artwork src={album.cover_url} alt="" seed={album.id || album.title} />
                            </span>
                            <span className="catalog-search__copy">
                              <strong>{album.title}</strong>
                              <span>{album.artist || 'Bilinmeyen sanatçı'} · Albüm · {album.tracks.length} sonuç</span>
                            </span>
                            <Disc className="catalog-search__play" size={16} strokeWidth={2} aria-hidden="true" />
                          </BaseButton>
                        )
                      })}
                    </>
                  )}
                  {visibleSuggestions.length > 0 && (
                    <>
                      <div className="catalog-search__panel-head"><span>Şarkılar</span></div>
                      {visibleSuggestions.map((track, index) => {
                        const optionIndex = personalCount + artistSuggestions.length + albumSuggestions.length + index
                        const variant = variantLabel(track.title)
                        return (
                          <BaseButton
                            key={`${track.source || 'track'}:${track.id}`}
                            id={`catalog-search-option-${index}`}
                            type="button"
                            role="option"
                            aria-selected={highlightedIndex === optionIndex}
                            className={`catalog-search__item${highlightedIndex === optionIndex ? ' is-active' : ''}`}
                            onClick={() => chooseTrack(track)}
                            onMouseEnter={() => setActiveIndex(optionIndex)}
                          >
                            <span className="catalog-search__art" aria-hidden="true">
                              <Artwork src={track.cover_url} alt="" seed={track.id} />
                            </span>
                            <span className="catalog-search__copy">
                              <strong>{track.title}</strong>
                              <span>
                                {track.artist}
                                {variant ? <> · <em className="catalog-search__variant">{variant}</em></> : null}
                                {SOURCE_LABELS[track.source] ? ` · ${SOURCE_LABELS[track.source]}` : ''}
                              </span>
                            </span>
                            <Play className="catalog-search__play" size={16} strokeWidth={2} aria-hidden="true" />
                          </BaseButton>
                        )
                      })}
                    </>
                  )}
                  <BaseButton
                    id="catalog-search-all"
                    type="button"
                    role="option"
                    aria-selected={highlightedIndex === allOptionIndex}
                    className={`catalog-search__all${highlightedIndex === allOptionIndex ? ' is-active' : ''}`}
                    onClick={() => openAllResults()}
                    onMouseEnter={() => setActiveIndex(allOptionIndex)}
                  >
                    <span>Tüm sonuçları gör</span>
                    <ArrowRight size={16} strokeWidth={2} aria-hidden="true" />
                  </BaseButton>
                </>
              ) : showFailed ? (
                <div className="catalog-search__hint catalog-search__hint--error" role="alert">
                  <span>Öneriler yüklenemedi.</span>
                  <BaseButton
                    type="button"
                    className="catalog-search__retry"
                    onClick={() => { setRetryTick((tick) => tick + 1); inputRef.current?.focus() }}
                  >
                    Yeniden dene
                  </BaseButton>
                </div>
              ) : (
                <p className="catalog-search__hint" role="status">Eşleşen sonuç yok. Enter ile tüm kataloğu deneyin.</p>
              )}
            </>
          )}
        </div>
      )}
    </Form>
  )
}