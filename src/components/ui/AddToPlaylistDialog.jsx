import { Form } from '@base-ui/react/form'
import { Input } from '@base-ui/react/input'
import { Button as BaseButton } from '@base-ui/react/button'
import { useEffect, useRef, useState } from 'react'
import Modal from './Modal.jsx'
import { Dialog } from '@base-ui/react/dialog'
import { ListPlus } from 'lucide-react'
import { useLibrary } from '../../context/LibraryContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import Button from './Button.jsx'

// Parçayı çalma listesine ekleme diyaloğu
export default function AddToPlaylistDialog({ open, track, onClose }) {
  const { playlists, addToPlaylist, createPlaylist } = useLibrary()
  const { toast } = useUI()
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const inputRef = useRef(null)
  const pending = useRef(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (open) {
      setName('')
      setError('')
    }
  }, [open, track?.id])

  if (!open || !track) return null

  const add = async (playlistId, playlistName) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    let id = playlistId
    try {
      if (!id) {
        const created = await createPlaylist(playlistName)
        id = created?.playlist?.id || created?.id
        if (!id) throw new Error('Yeni liste bulunamadı. Kitaplığını kontrol et.')
        setName('')
      }
      await addToPlaylist(id, track)
      toast(`“${track.title}” parçası “${playlistName}” listesine eklendi.`, 'success')
      onClose()
    } catch (error) {
      if (error?.name === 'AbortError') return
      const message = !playlistId && id
        ? 'Liste oluşturuldu. Şarkıyı eklemek için yukarıdaki listeden tekrar seç.'
        : error?.message || 'Şarkı eklenemedi. Tekrar dene.'
      setError(message)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const createAndAdd = (event) => {
    event.preventDefault()
    const clean = name.trim()
    if (clean) void add(null, clean)
  }

  return (
    <Modal open={open} onClose={() => { if (!pending.current) onClose() }} initialFocus={inputRef}>
      <Dialog.Title className="dialog__title">
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <ListPlus size={18} style={{ color: 'var(--accent)' }} />
          Çalma listesine ekle
        </span>
      </Dialog.Title>
      <Dialog.Description className="dialog__text" style={{ marginBottom: 14 }}>"{track.title}" — {track.artist}</Dialog.Description>

      {playlists.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, maxHeight: 220, overflowY: 'auto', marginBottom: 16 }}>
          {playlists.map((playlist) => (
            <BaseButton
              key={playlist.id}
              type="button"
              className="context-menu__item"
              disabled={busy}
              onClick={() => add(playlist.id, playlist.name)}
            >
              {playlist.name}
            </BaseButton>
          ))}
        </div>
      )}

      <Form onSubmit={createAndAdd}>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="new-playlist-name">Yeni liste oluştur</label>
          <Input
            id="new-playlist-name"
            ref={inputRef}
            disabled={busy}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={120}
            placeholder="Liste adı yaz…"
          />
        </div>
        {error && <p className="auth-error" role="alert">{error}</p>}
        <div className="dialog__actions">
          <Button variant="ghost" type="button" disabled={busy} onClick={onClose}>Kapat</Button>
          <Button type="submit" disabled={busy || !name.trim()}>Oluştur ve ekle</Button>
        </div>
      </Form>
    </Modal>
  )
}