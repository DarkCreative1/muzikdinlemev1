import { Dialog } from '@base-ui/react/dialog'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { cn } from '../../lib/utils.js'

export default function Modal({ open, onClose, title, children, className, initialFocus, alert = false }) {
  const Primitive = alert ? AlertDialog : Dialog
  return (
    <Primitive.Root open={Boolean(open)} onOpenChange={(nextOpen) => { if (!nextOpen) onClose?.() }}>
      <Primitive.Portal>
        <Primitive.Backdrop className="dialog-backdrop" />
        <Primitive.Viewport className="dialog-viewport">
          <Primitive.Popup className={cn('dialog', className)} initialFocus={initialFocus}>
            {title && <Primitive.Title className="dialog__title">{title}</Primitive.Title>}
            {children}
          </Primitive.Popup>
        </Primitive.Viewport>
      </Primitive.Portal>
    </Primitive.Root>
  )
}
