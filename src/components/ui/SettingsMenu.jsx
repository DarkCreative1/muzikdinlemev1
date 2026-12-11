import { Menu } from '@base-ui/react/menu'
import { Check, Moon, Settings, Sun } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTheme } from '../../context/ThemeContext.jsx'
import IconButton from './IconButton.jsx'

export default function SettingsMenu() {
  const { theme, setTheme, themes } = useTheme()

  return (
    <Menu.Root modal={false}>
      <Menu.Trigger render={<IconButton label="Tema ve görünüm ayarları"><Settings size={20} strokeWidth={2.5} /></IconButton>} />
      <Menu.Portal>
        <Menu.Positioner align="end" sideOffset={8} collisionPadding={12} className="header-menu-positioner">
          <Menu.Popup className="header-menu settings-menu" aria-label="Görünüm">
            <div className="header-menu__title" aria-hidden="true">Görünüm</div>
            <Menu.RadioGroup value={theme} onValueChange={(next) => setTheme(next)} aria-label="Renk modu">
              {themes.map(({ id, name, colorScheme }) => (
                <Menu.RadioItem key={id} value={id} label={name} className="header-menu__row" closeOnClick>
                  {colorScheme === 'dark' ? <Moon size={19} aria-hidden="true" /> : <Sun size={19} aria-hidden="true" />}
                  <span>{name}</span>
                  <Menu.RadioItemIndicator className="settings-menu__indicator">
                    <Check size={18} aria-hidden="true" />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
            <Menu.LinkItem className="header-menu__row" render={<Link to="/settings" />} closeOnClick>
              <Settings size={19} aria-hidden="true" />
              <span>Tüm ayarlar</span>
            </Menu.LinkItem>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}
