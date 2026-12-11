import { useRef } from 'react'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import Button from './Button.jsx'
import Modal from './Modal.jsx'

export default function ConfirmDialog({ open, title, text, confirmLabel = 'Onayla', cancelLabel = 'Vazgeç', danger = false, onConfirm, onCancel }) {
  const cancel = useRef(null)
  return (
    <Modal alert open={open} onClose={onCancel} title={title} initialFocus={cancel}>
      {text && <AlertDialog.Description className="dialog__text">{text}</AlertDialog.Description>}
      <div className="dialog__actions">
        <Button variant="ghost" ref={cancel} onClick={onCancel}>{cancelLabel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm}>{confirmLabel}</Button>
      </div>
    </Modal>
  )
}
