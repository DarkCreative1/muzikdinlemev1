import { useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import Modal from './Modal.jsx'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { useUI } from '../../context/UIContext.jsx'
import { getReturnRoute } from '../../lib/navigationState.js'
import Button from './Button.jsx'

const MESSAGE = 'Hesabına giriş yaptıktan sonra kaldığın yere döneceksin.'

export default function AuthRequiredDialog() {
  const { authPromptOpen, closeAuthPrompt } = useUI()
  const navigate = useNavigate()
  const location = useLocation()
  const dismiss = useRef(null)

  const goToLogin = () => {
    closeAuthPrompt()
    navigate('/auth', { state: { from: getReturnRoute(location) } })
  }

  return (
    <Modal alert open={authPromptOpen} onClose={closeAuthPrompt} title="Giriş yapman gerekiyor" className="auth-required-dialog" initialFocus={dismiss}>
      <AlertDialog.Description className="dialog__text">{MESSAGE}</AlertDialog.Description>
      <div className="dialog__actions">
        <Button variant="ghost" onClick={closeAuthPrompt} ref={dismiss}>Şimdi değil</Button>
        <Button variant="primary" onClick={goToLogin}>Giriş Yap</Button>
      </div>
    </Modal>
  )
}
