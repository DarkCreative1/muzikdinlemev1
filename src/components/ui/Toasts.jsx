import { Check, CircleAlert, Info, TriangleAlert, X } from 'lucide-react'
import { Toaster } from 'sonner'

const bottomOffset = 'var(--toast-bottom, 16px)'
const icons = {
  success: <Check size={19} strokeWidth={2.5} aria-hidden="true" />,
  error: <TriangleAlert size={19} aria-hidden="true" />,
  warning: <CircleAlert size={19} aria-hidden="true" />,
  info: <Info size={19} aria-hidden="true" />,
  close: <X size={17} aria-hidden="true" />,
}

export default function Toasts() {
  return (
    <Toaster
      className="wavebox-toaster"
      position="bottom-center"
      offset={{ bottom: bottomOffset }}
      mobileOffset={{ bottom: bottomOffset, left: 12, right: 12 }}
      duration={3500}
      visibleToasts={4}
      closeButton
      icons={icons}
      containerAriaLabel="Bildirimler"
      toastOptions={{ className: 'wavebox-toast', closeButtonAriaLabel: 'Bildirimi kapat' }}
    />
  )
}
