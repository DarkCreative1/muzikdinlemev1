import { Slider } from '@base-ui/react/slider'

export default function RangeSlider({ value, min = 0, max = 1, step = 0.01, label, onChange, onCommit, disabled = false }) {
  const safeMax = Math.max(min + step, Number(max) || 1)
  const safeValue = Math.min(safeMax, Math.max(min, Number(value) || 0))

  return (
    <Slider.Root className="range-slider" min={min} max={safeMax} step={step} value={safeValue} disabled={disabled}
      onValueChange={onChange} onValueCommitted={onCommit}>
      <Slider.Control className="range-slider__control">
        <Slider.Track className="range-slider__track">
          <Slider.Indicator className="range-slider__indicator" />
          <Slider.Thumb className="range-slider__thumb" getAriaLabel={() => label} />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  )
}
