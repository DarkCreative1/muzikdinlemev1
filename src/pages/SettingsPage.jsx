import { Switch } from '@base-ui/react/switch'
import { AudioLines, Headphones, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { useListeningSettings } from '../context/ListeningSettingsContext.jsx'
import { useTheme } from '../context/ThemeContext.jsx'
import { effectiveQuality, EQ_BANDS, EQ_LIMIT, EQ_PRESET_GROUPS, EQ_PRESETS, eqPresetFor, FLAT_EQ_GAINS, PLAYBACK_RATES, STREAM_QUALITIES } from '../lib/listeningSettings.js'
import '../styles/settings-page.css'

const equalizerSupported = typeof AudioContext !== 'undefined'
const rateFormat = new Intl.NumberFormat('tr-TR')

function SettingSwitch({ id, label, description, checked, onChange, disabled = false }) {
  return (
    <div className="listening-settings__row">
      <div>
        <div className="listening-settings__label" id={id}>{label}</div>
        {description && <p id={`${id}-description`}>{description}</p>}
      </div>
      <Switch.Root
        checked={checked}
        onCheckedChange={onChange}
        disabled={disabled}
        aria-labelledby={id}
        aria-describedby={description ? `${id}-description` : undefined}
        className="listening-settings__switch"
      >
        <Switch.Thumb className="listening-settings__switch-thumb" />
      </Switch.Root>
    </div>
  )
}

export default function SettingsPage() {
  const { settings, updateSettings } = useListeningSettings()
  const { theme, themes, setTheme } = useTheme()
  const quality = effectiveQuality(settings)
  const eqEnabled = equalizerSupported && settings.eqEnabled
  const presetId = eqPresetFor(settings.eqGains, settings.savedEqGains)
  const preset = EQ_PRESETS.find(({ id }) => id === presetId)
  const presetDetail = preset?.detail || (presetId === 'saved'
    ? 'Bu tarayıcıya kaydettiğin ekolayzır ayarı.'
    : 'Elle yaptığın ayarı tekrar kullanmak için kaydedebilirsin.')

  return (
    <div className="listening-settings">
      <header className="listening-settings__intro">
        <h1>Ayarlar</h1>
        <p>Dinleme ve görünüm tercihlerin bu tarayıcıda saklanır.</p>
      </header>

      <section className="listening-settings__section" aria-labelledby="stream-title">
        <h2 id="stream-title"><Headphones size={21} aria-hidden="true" /> Dinleme kalitesi</h2>
        <SettingSwitch
          id="data-saver"
          label="Veri tasarrufu"
          description="Sıradaki parçaları önceden indirmeyi kapatır ve 64 kbps kullanır."
          checked={settings.dataSaver}
          onChange={(dataSaver) => updateSettings({ dataSaver })}
        />
        <fieldset className="listening-settings__quality" disabled={settings.dataSaver} aria-describedby="quality-note">
          <legend>Ses kalitesi</legend>
          <div className="listening-settings__quality-options">
            {STREAM_QUALITIES.map(({ id, label, detail }) => (
              <label key={id} className="listening-settings__quality-option">
                <input type="radio" name="stream-quality" value={id} checked={quality === id}
                  aria-label={label} aria-describedby={`quality-${id}-detail`}
                  onChange={() => updateSettings({ quality: id })} />
                <span><strong>{label}</strong><small id={`quality-${id}-detail`}>{detail}</small></span>
              </label>
            ))}
          </div>
        </fieldset>
        <p className="listening-settings__note" id="quality-note">
          {settings.dataSaver ? 'Veri tasarrufu kapanınca önceki kalite tercihin geri gelir.'
            : 'Yüksek bit hızları daha fazla veri kullanır ve kaynak kaydın ayrıntısını artırmaz.'}
          {' Kalite değişikliği sonraki parçada uygulanır.'}
        </p>
      </section>

      <section className="listening-settings__section" aria-labelledby="eq-title">
        <h2 id="eq-title"><SlidersHorizontal size={21} aria-hidden="true" /> Ekolayzır</h2>
        <SettingSwitch
          id="eq-enabled"
          label="Ekolayzırı etkinleştir"
          description={equalizerSupported ? 'Ses ayarları çalan parçaya anında uygulanır.' : 'Bu tarayıcı ses filtrelerini desteklemiyor.'}
          checked={eqEnabled}
          disabled={!equalizerSupported}
          onChange={(eqEnabled) => updateSettings({ eqEnabled })}
        />
        <div className="listening-settings__eq">
          <div className="listening-settings__eq-header">
            <div className="listening-settings__preset-picker">
              <label htmlFor="eq-preset">Ön ayar</label>
              <select id="eq-preset" value={presetId} disabled={!eqEnabled} aria-describedby="eq-preset-detail" onChange={(event) => {
                const id = event.target.value
                const gains = id === 'saved' ? settings.savedEqGains : EQ_PRESETS.find((item) => item.id === id)?.gains
                if (gains) updateSettings({ eqGains: gains })
              }}>
                {presetId === 'custom' && <option value="custom" disabled>Özel</option>}
                {settings.savedEqGains && <option value="saved">Kendi ayarım</option>}
                {EQ_PRESET_GROUPS.map(({ label, presets }) => (
                  <optgroup key={label} label={label}>
                    {presets.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                  </optgroup>
                ))}
              </select>
              <p id="eq-preset-detail" aria-live="polite">{presetDetail}</p>
            </div>
            <button type="button" className="listening-settings__eq-button" disabled={!eqEnabled || presetId === 'flat'}
              onClick={() => updateSettings({ eqGains: FLAT_EQ_GAINS })}>
              <RotateCcw size={16} aria-hidden="true" /> Sıfırla
            </button>
          </div>
          <div className="listening-settings__bands">
            {EQ_BANDS.map(({ frequency, label, name }, index) => {
              const gain = settings.eqGains[index]
              const gainLabel = `${gain > 0 ? '+' : ''}${gain} dB`
              const id = `eq-${frequency}`
              return (
                <div className="listening-settings__band" key={frequency}>
                  <span aria-hidden="true">{gainLabel}</span>
                  <input id={id} type="range" min={-EQ_LIMIT} max={EQ_LIMIT} step={1} value={gain} disabled={!eqEnabled}
                    aria-orientation="vertical" aria-valuetext={gainLabel} aria-describedby={`${id}-name`} onChange={(event) => {
                      const nextGain = event.target.valueAsNumber
                      updateSettings((previous) => ({
                        eqGains: previous.eqGains.map((value, band) => band === index ? nextGain : value),
                      }))
                    }} />
                  <label htmlFor={id}>{label}</label>
                  <span id={`${id}-name`}>{name}</span>
                </div>
              )
            })}
          </div>
          <div className="listening-settings__eq-footer">
            <button type="button" className="listening-settings__eq-button" disabled={!eqEnabled || presetId !== 'custom'}
              onClick={() => updateSettings((current) => ({ savedEqGains: [...current.eqGains] }))}>
              {settings.savedEqGains ? 'Ayarımı güncelle' : 'Ayarımı kaydet'}
            </button>
          </div>
        </div>
      </section>

      <section className="listening-settings__section" aria-labelledby="player-settings-title">
        <h2 id="player-settings-title"><AudioLines size={21} aria-hidden="true" /> Oynatma ve görünüm</h2>
        <SettingSwitch
          id="radio-autoplay"
          label="Otomatik radyo"
          description="Hesabınla dinlerken sıra bitince benzer parçalarla devam eder."
          checked={settings.radioAutoplay}
          onChange={(radioAutoplay) => updateSettings({ radioAutoplay })}
        />
        <SettingSwitch
          id="mono-audio"
          label="Mono ses"
          description={equalizerSupported ? 'Sol ve sağ kanalı birleştirir. Tek kulaklıkla dinlerken iki kanalı da duyarsın.' : 'Bu tarayıcı mono ses işlemesini desteklemiyor.'}
          checked={equalizerSupported && settings.monoAudio}
          disabled={!equalizerSupported}
          onChange={(monoAudio) => updateSettings({ monoAudio })}
        />
        <div className="listening-settings__row">
          <label htmlFor="settings-rate" className="listening-settings__label">Oynatma hızı</label>
          <select id="settings-rate" value={settings.playbackRate}
            onChange={(event) => updateSettings({ playbackRate: Number(event.target.value) })}>
            {PLAYBACK_RATES.map((rate) => <option key={rate} value={rate}>{rateFormat.format(rate)}×</option>)}
          </select>
        </div>
        <div className="listening-settings__row">
          <label htmlFor="settings-theme" className="listening-settings__label">Tema</label>
          <select id="settings-theme" value={theme} onChange={(event) => setTheme(event.target.value)}>
            {themes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
      </section>
    </div>
  )
}
