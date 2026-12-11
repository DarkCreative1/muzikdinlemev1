import { Popover } from '@base-ui/react/popover'
import { Moon, TimerOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { formatDuration } from '../../lib/track.js'
import { usePlayer } from '../../context/PlayerContext.jsx'
import IconButton from '../ui/IconButton.jsx'

const durations = [10, 15, 20, 30, 45, 60]

export default function SleepTimer() {
  const { sleepTimer, scheduleSleep } = usePlayer()
  const [open, setOpen] = useState(false)
  const [now, setNow] = useState(Date.now)
  const deadline = sleepTimer?.deadline
  useEffect(() => {
    if (!deadline) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), open ? 1000 : 15000)
    return () => clearInterval(timer)
  }, [open, deadline])

  const seconds = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0
  const status = deadline
    ? `${formatDuration(seconds)} kaldı`
    : sleepTimer ? 'Bu parçanın sonunda duracak' : 'Müzik ne zaman dursun?'

  function choose(value) {
    scheduleSleep(value)
    setOpen(false)
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger render={
        <IconButton className="sleep-trigger" active={Boolean(sleepTimer)}
          label={sleepTimer ? `Uyku zamanlayıcısı · ${status}` : 'Uyku zamanlayıcısı'}>
          <Moon size={18} fill={sleepTimer ? 'currentColor' : 'none'} />
        </IconButton>
      } />
      <Popover.Portal>
        <Popover.Positioner className="sleep-positioner" side="top" align="end" sideOffset={10} collisionPadding={12}>
          <Popover.Popup className="header-menu sleep-menu">
            <Popover.Title>Uyku zamanlayıcısı</Popover.Title>
            <Popover.Description>{status}</Popover.Description>
            <div className="sleep-menu__times">
              {durations.map((minutes) => (
                <button type="button" key={minutes} onClick={() => choose(minutes)}>{minutes} dk</button>
              ))}
            </div>
            <button type="button" className="sleep-menu__end" onClick={() => choose('track')}>Bu parçanın sonunda</button>
            {sleepTimer && (
              <button type="button" className="sleep-menu__cancel" onClick={() => choose(null)}>
                <TimerOff size={16} /> Zamanlayıcıyı kapat
              </button>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
