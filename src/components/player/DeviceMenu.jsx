import { Popover } from '@base-ui/react/popover'
import { Laptop, Monitor, RadioTower, Smartphone, Tv } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import { useUI } from '../../context/UIContext.jsx'
import { getDevices } from '../../lib/api.js'
import IconButton from '../ui/IconButton.jsx'

const icons = { desktop: Laptop, web: Monitor, ios: Smartphone, android: Smartphone, tv: Tv }

function DeviceRow({ device, current = false }) {
  const Icon = icons[device.platform] || Monitor
  return (
    <li className="device-menu__device" data-current={current || undefined}>
      <Icon size={20} aria-hidden="true" />
      <div><strong>{device.name}</strong><small>{current ? 'Bu cihaz' : 'Çevrimiçi'}</small></div>
    </li>
  )
}

export default function DeviceMenu({ device, className, side = 'bottom' }) {
  const { user } = useAuth()
  const { openAuthPrompt } = useUI()
  const [open, setOpen] = useState(false)
  const [devices, setDevices] = useState(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!open || !user) return undefined
    const controller = new AbortController()
    let timer
    async function refresh() {
      let delay = 5000
      try {
        const result = await getDevices({ signal: controller.signal, timeout: 8000 })
        if (controller.signal.aborted) return
        if (!Array.isArray(result?.devices)) throw new Error('Invalid devices response')
        setDevices(result.devices)
        setFailed(false)
      } catch (error) {
        if (controller.signal.aborted) return
        setFailed(true)
        if (Number.isFinite(error.retryAfterMs)) delay = Math.max(delay, error.retryAfterMs)
      }
      timer = setTimeout(refresh, delay)
    }
    void refresh()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [open, user])

  const otherDevices = devices?.filter(({ id }) => id !== device.id) ?? []

  return (
    <Popover.Root open={open} onOpenChange={(next) => {
      if (next) { setDevices(null); setFailed(false) }
      setOpen(next)
    }}>
      <Popover.Trigger render={<IconButton className={className} active={open} label="Cihazlar"><RadioTower size={19} /></IconButton>} />
      <Popover.Portal>
        <Popover.Positioner side={side} align="end" sideOffset={8} collisionPadding={12} className="header-menu-positioner">
          <Popover.Popup className="header-menu device-menu">
            <Popover.Title className="device-menu__title">Wavebox cihazları</Popover.Title>
            {user ? (
              <>
                <ul className="device-menu__list" aria-label="Bu cihaz"><DeviceRow device={device} current /></ul>
                <h3>Diğer cihazlar</h3>
                {failed ? <p role="status">Cihaz listesine ulaşılamadı. Tekrar bağlanmayı deniyoruz.</p>
                  : !devices ? <p role="status">Cihazlar aranıyor…</p>
                    : otherDevices.length ? (
                      <ul className="device-menu__list" aria-label="Diğer çevrimiçi cihazlar">
                        {otherDevices.map((item) => <DeviceRow key={item.id} device={item} />)}
                      </ul>
                    ) : <p role="status">Başka bir cihaz görünmüyor. Diğer cihazda Wavebox’ı aynı hesapla aç.</p>}
              </>
            ) : (
              <>
                <p>Çevrimiçi cihazlarını görmek için giriş yap.</p>
                <button type="button" className="btn btn--primary btn--sm" onClick={() => { setOpen(false); openAuthPrompt() }}>Giriş yap</button>
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
