import { Slider } from '@base-ui/react/slider'
import { useState } from 'react'
import { usePlayer } from '../../context/PlayerContext.jsx'
import { formatTime } from '../../data/catalog.js'

export default function PulseRail({ disabled = false }) {
  const player = usePlayer()
  const [preview, setPreview] = useState(null)
  const duration = Math.max(0, Number(player.duration) || 0)
  const position = preview && preview.track === player.current?.id ? preview.position : player.progress
  const progress = Math.min(duration, Math.max(0, position || 0))

  if (disabled || !player.current) return null

  return (
    <Slider.Root
      className="pulse-rail"
      value={progress}
      max={duration || 1}
      step={0.01}
      largeStep={Math.max(5, duration / 20)}
      disabled={duration === 0}
      onValueChange={(value) => setPreview({ track: player.current.id, position: value })}
      onValueCommitted={(value) => { setPreview(null); player.seek(value) }}
    >
      <span className="pulse-rail__time">{formatTime(progress)}</span>
      <Slider.Control className="pulse-rail__track-area" onPointerCancel={() => setPreview(null)}>
        <Slider.Track className="pulse-rail__track-bg">
          <Slider.Indicator className="pulse-rail__fill" />
          <Slider.Thumb
            className="pulse-rail__thumb"
            getAriaLabel={() => 'Parça ilerleme çubuğu'}
            getAriaValueText={(_, value) => `${formatTime(value)} / ${formatTime(duration)}`}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
              event.preventDefault()
              const step = Math.max(5, duration / 20) * (event.key === 'ArrowLeft' ? -1 : 1)
              player.seek(Math.max(0, Math.min(duration, progress + step)))
            }}
          />
        </Slider.Track>
      </Slider.Control>
      <span className="pulse-rail__time pulse-rail__time--end">{formatTime(duration)}</span>
    </Slider.Root>
  )
}
