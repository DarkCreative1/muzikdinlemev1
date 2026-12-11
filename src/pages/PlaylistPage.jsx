import Skeleton from '../components/ui/Skeleton.jsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import * as api from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useLibrary } from '../context/LibraryContext.jsx'
import { useUI } from '../context/UIContext.jsx'
import CollectionHero from '../components/music/CollectionHero.jsx'
import TrackTable from '../components/music/TrackTable.jsx'
import StateView from '../components/ui/StateView.jsx'

// Çalma Listesi Detay Sayfası — Çoklu Temaya Uyumlu Hero, Parça Tablosu ve Yönetim
export default function PlaylistPage() {
  const { playlistId } = useParams()
  const navigate = useNavigate()
  const { user, loading: authLoading, sessionRevision } = useAuth()
  const { deletePlaylist, removeFromPlaylist } = useLibrary()
  const { toast, openAuthPrompt } = useUI()
  const viewKey = !authLoading && user?.id && playlistId ? JSON.stringify([user.id, sessionRevision, playlistId]) : null
  const [detail, setDetail] = useState(null)
  const activeView = useRef(null)
  const currentDetail = viewKey && detail?.key === viewKey ? detail : null
  const playlist = currentDetail?.playlist
  const error = currentDetail?.error
  const loading = authLoading || Boolean(viewKey && !currentDetail)

  useLayoutEffect(() => {
    if (!viewKey) {
      setDetail(null)
      return undefined
    }
    const ctrl = new AbortController()
    activeView.current = { key: viewKey, signal: ctrl.signal }
    setDetail(null)
    return () => {
      ctrl.abort()
      activeView.current = null
    }
  }, [viewKey])

  useEffect(() => {
    const view = activeView.current
    if (!view || view.key !== viewKey) return
    api.getPlaylist(playlistId, { signal: view.signal })
      .then((data) => {
        if (!view.signal.aborted) setDetail({ key: viewKey, playlist: data })
      })
      .catch((err) => {
        if (!view.signal.aborted) {
          setDetail({ key: viewKey, error: err.message || 'Çalma listesi bulunamadı.' })
        }
      })
  }, [playlistId, viewKey])

  const handleDelete = async () => {
    const view = activeView.current
    if (!view || view.key !== viewKey) return
    try {
      await deletePlaylist(playlistId)
      if (view.signal.aborted) return
      toast('Çalma listesi silindi.', 'success')
      navigate('/library', { replace: true })
    } catch (err) {
      if (!view.signal.aborted && err?.name !== 'AbortError') toast(`Silinemedi: ${err.message}`, 'error')
    }
  }

  const handleRemoveTrack = async (track) => {
    const view = activeView.current
    if (!view || view.key !== viewKey) return
    try {
      await removeFromPlaylist(playlistId, track.id)
      if (view.signal.aborted) return
      setDetail((current) => current?.key === viewKey && current.playlist
        ? { ...current, playlist: { ...current.playlist, tracks: (current.playlist.tracks || []).filter((item) => item.id !== track.id) } }
        : current)
      toast(`"${track.title}" listeden çıkarıldı.`, 'success')
    } catch (err) {
      if (!view.signal.aborted && err?.name !== 'AbortError') toast(`Parça çıkarılamadı: ${err.message}`, 'error')
    }
  }

  if (loading) {
    return (
      <div aria-busy="true">
        <div className="hero">
          <Skeleton style={{ width: 220, height: 220 }} />
          <div className="hero__body">
            <Skeleton className="skeleton--title" style={{ width: '40%', height: 36 }} />
            <Skeleton className="skeleton--text" style={{ width: '60%' }} />
          </div>
        </div>
        <div style={{ marginTop: 24 }}>
          {Array.from({ length: 5 }).map((_, index) => (
            <div key={index} style={{ display: 'flex', gap: 12, padding: '10px 0' }}>
              <Skeleton style={{ width: 40, height: 40 }} />
              <div style={{ flex: 1 }}>
                <Skeleton className="skeleton--title" style={{ width: '40%' }} />
              </div>
            </div>
          ))}
        </div>
      </div>
    )
  }

  if (!user?.id) {
    return (
      <StateView
        kind="error"
        title="Oturum Açın"
        text="Bu çalma listesini görmek için oturum açın."
        actionLabel="Oturum Aç"
        onAction={openAuthPrompt}
      />
    )
  }

  if (error || !playlist) {
    return (
      <StateView
        kind="error"
        title="Çalma Listesi Bulunamadı"
        text={error || 'Bu çalma listesi silinmiş veya taşınmış olabilir.'}
        actionLabel="Kitaplığa Dön"
        onAction={() => navigate('/library')}
      />
    )
  }

  return (
    <div className="detail-page detail-page--playlist">
      <CollectionHero
        type="playlist"
        title={playlist.name || 'Adsız Liste'}
        subtitle={playlist.description || 'Özel Çalma Listesi'}
        meta={playlist.created_at ? `Oluşturulma: ${new Date(playlist.created_at).toLocaleDateString('tr-TR')}` : undefined}
        coverUrl={playlist.tracks?.[0]?.cover_url}
        seed={playlist.id}
        tracks={playlist.tracks || []}
        onDelete={handleDelete}
      />

      <div style={{ marginTop: 28 }}>
        <TrackTable
          tracks={playlist.tracks || []}
          contextName={playlist.name}
          contextId={`playlist-${playlist.id}`}
          emptyText="Bu listede henüz parça yok. Parçaların yanındaki menüden ekleyebilirsiniz."
          onRemoveTrack={handleRemoveTrack}
        />
      </div>
    </div>
  )
}
