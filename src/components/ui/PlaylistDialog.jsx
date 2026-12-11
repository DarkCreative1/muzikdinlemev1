import { Form } from '@base-ui/react/form'
import { Input } from '@base-ui/react/input'
import { useEffect, useRef, useState } from 'react'
import Modal from './Modal.jsx'
import Button from './Button.jsx'
import { canSubmitPlaylistName } from '../../lib/uiState.js'

// Playlist oluşturma / yeniden adlandırma diyaloğu
export default function PlaylistDialog({ open, mode = 'create', initialName = '', initialDescription = '', onClose, onSubmit }) {
  const nameRef = useRef(null)
  const descriptionRef = useRef(null)
  const submittingRef = useRef(false)
  const [name, setName] = useState(initialName)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  useEffect(() => {
    if (open) {
      setName(initialName)
      setSubmitError('')
    }
  }, [open, initialName])

  if (!open) return null

  const submit = async (event) => {
    event.preventDefault()
    if (submittingRef.current) return
    const cleanName = nameRef.current?.value.trim()
    if (!canSubmitPlaylistName(cleanName)) {
      nameRef.current?.focus()
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    setSubmitError('')
    try {
      await onSubmit({ name: cleanName, description: descriptionRef.current?.value.trim() || '' })
    } catch (error) {
      setSubmitError(error?.message || 'Çalma listesi kaydedilemedi.')
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} initialFocus={nameRef} title={mode === 'create' ? 'Yeni çalma listesi' : 'Çalma listesini düzenle'}>
      <Form onSubmit={submit} className="dialog__form">
        <div className="field">
          <label htmlFor="playlist-name">Ad</label>
          <Input
            id="playlist-name"
            ref={nameRef}
            value={name}
            onChange={(event) => { setName(event.target.value); setSubmitError('') }}
            maxLength={120}
            placeholder="Çalma listesi adı"
            required
          />
        </div>
        <div className="field">
          <label htmlFor="playlist-desc">Açıklama</label>
          <Input id="playlist-desc" ref={descriptionRef} defaultValue={initialDescription} maxLength={400} placeholder="Ne içeriyor?" />
        </div>
        {submitError && <p role="alert" className="auth-error">{submitError}</p>}
        <div className="dialog__actions">
          <Button variant="ghost" type="button" onClick={onClose}>Vazgeç</Button>
          <Button type="submit" disabled={submitting || !canSubmitPlaylistName(name)}>{mode === 'create' ? 'Oluştur' : 'Kaydet'}</Button>
        </div>
      </Form>
    </Modal>
  )
}
