import { Popover } from '@base-ui/react/popover'
import { History, Library, LogOut, Settings } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import Button from './Button.jsx'

export default function AccountPopover({ user, trigger, onLogout }) {
  const [open, setOpen] = useState(false)
  const name = user.display_name || 'Wavebox hesabı'
  const initial = Array.from((user.display_name || user.email || 'W').trim())[0]?.toLocaleUpperCase('tr-TR') || 'W'

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={trigger} />
      <Popover.Portal>
        <Popover.Positioner align="end" sideOffset={8} collisionPadding={12} className="header-menu-positioner">
          <Popover.Popup className="header-menu account-popover">
            <Popover.Title className="header-menu__title">Hesabım</Popover.Title>
            <div className="account-popover__identity">
              <span className="account-popover__avatar" aria-hidden="true">{initial}</span>
              <div>
                <strong>{name}</strong>
                {user.email && <p>{user.email}</p>}
              </div>
            </div>
            <div className="account-popover__links">
              <Link to="/library" className="header-menu__row" onClick={() => setOpen(false)}>
                <Library size={19} aria-hidden="true" />
                <span>Kitaplığım</span>
              </Link>
              <Link to="/library?tab=history" className="header-menu__row" onClick={() => setOpen(false)}>
                <History size={19} aria-hidden="true" />
                <span>Son dinlenenler</span>
              </Link>
              <Link to="/settings" className="header-menu__row" onClick={() => setOpen(false)}>
                <Settings size={19} aria-hidden="true" />
                <span>Ayarlar</span>
              </Link>
            </div>
            <Button variant="ghost" className="header-menu__row account-popover__logout" onClick={onLogout}>
              <LogOut size={19} aria-hidden="true" />
              <span>Çıkış yap</span>
            </Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
