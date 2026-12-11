export const STREAM_QUALITIES = [
  { id: 'original', label: 'Orijinal', detail: 'Kaynak kalitesi' },
  { id: 'low', label: 'Düşük', detail: '64 kbps' },
  { id: 'standard', label: 'Standart', detail: '128 kbps' },
  { id: 'high', label: 'Yüksek', detail: '192 kbps' },
  { id: 'very-high', label: 'Çok yüksek', detail: '320 kbps' },
]

export const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2]

export const EQ_BANDS = [
  { frequency: 60, label: '60 Hz', name: 'Alt bas' },
  { frequency: 250, label: '250 Hz', name: 'Bas' },
  { frequency: 1000, label: '1 kHz', name: 'Orta' },
  { frequency: 4000, label: '4 kHz', name: 'Üst orta' },
  { frequency: 12000, label: '12 kHz', name: 'Tiz' },
]

export const FLAT_EQ_GAINS = [0, 0, 0, 0, 0]

export const EQ_PRESET_GROUPS = [
  {
    label: 'Ses karakteri',
    presets: [
      { id: 'flat', label: 'Düz', gains: FLAT_EQ_GAINS, detail: 'Tüm frekans bantları 0 dB.' },
      { id: 'bass', label: 'Bas', gains: [6, 3, 0, -1, 0], detail: 'Alt frekansları ve vuruşları öne çıkarır.' },
      { id: 'vocal', label: 'Vokal', gains: [-3, -1, 4, 3, 0], detail: 'Vokallerin bulunduğu orta frekansları öne çıkarır.' },
      { id: 'bright', label: 'Parlak', gains: [-1, -1, 0, 3, 6], detail: 'Tizleri belirginleştirir.' },
      { id: 'soft-treble', label: 'Yumuşak tiz', gains: [0, 1, 0, -2, -4], detail: 'Keskin gelen üst frekansları yumuşatır.' },
      { id: 'light-bass', label: 'Hafif bas', gains: [-5, -3, 0, 1, 0], detail: 'Alt frekansların ağırlığını azaltır.' },
    ],
  },
  {
    label: 'Müzik türü',
    presets: [
      { id: 'pop', label: 'Pop', gains: [2, 0, 2, 2, 1], detail: 'Vokal ve ritmi hafifçe öne çıkarır.' },
      { id: 'rock', label: 'Rock', gains: [4, 2, -2, 3, 4], detail: 'Davul vuruşlarını ve gitarların üst frekanslarını öne çıkarır.' },
      { id: 'electronic', label: 'Elektronik', gains: [5, 2, -1, 2, 5], detail: 'Alt bası ve parlak synth seslerini öne çıkarır.' },
      { id: 'hip-hop', label: 'Hip-hop', gains: [5, 1, 1, 2, 0], detail: 'Alt bası güçlendirir ve vokale yer açar.' },
      { id: 'jazz', label: 'Caz', gains: [2, 3, 0, 2, 1], detail: 'Bas, üflemeliler ve zillerin frekanslarını hafifçe öne çıkarır.' },
      { id: 'acoustic', label: 'Akustik', gains: [0, -2, 1, 3, 2], detail: 'Gitar tellerini ve diğer akustik enstrümanların ayrıntılarını öne çıkarır.' },
      { id: 'classical', label: 'Klasik', gains: [1, 0, 0, 1, 2], detail: 'Dengeli bir eğriyle üst frekansları hafifçe açar.' },
    ],
  },
]

export const EQ_PRESETS = EQ_PRESET_GROUPS.flatMap(({ presets }) => presets)

export const EQ_LIMIT = 9

function normalizeEqGains(gains) {
  return EQ_BANDS.map((_, index) => {
    const gain = gains?.[index]
    return Number.isFinite(gain) ? Math.max(-EQ_LIMIT, Math.min(EQ_LIMIT, Math.round(gain))) : 0
  })
}

export function normalizeListeningSettings(settings) {
  const savedGains = settings?.savedEqGains
  const hasSavedPreset = Array.isArray(savedGains) && savedGains.length === EQ_BANDS.length && savedGains.every(Number.isFinite)
  return {
    dataSaver: settings?.dataSaver === true,
    quality: STREAM_QUALITIES.find(({ id }) => id === settings?.quality)?.id || 'original',
    radioAutoplay: settings?.radioAutoplay !== false,
    playbackRate: PLAYBACK_RATES.includes(settings?.playbackRate) ? settings.playbackRate : 1,
    monoAudio: settings?.monoAudio === true,
    eqEnabled: settings?.eqEnabled === true,
    eqGains: normalizeEqGains(settings?.eqGains),
    savedEqGains: hasSavedPreset ? normalizeEqGains(savedGains) : null,
  }
}

export function effectiveQuality(settings) {
  return settings.dataSaver ? 'low' : settings.quality
}

export function eqPresetFor(gains, savedGains) {
  const matches = (values) => values.every((value, index) => value === gains[index])
  if (savedGains && matches(savedGains)) return 'saved'
  return EQ_PRESETS.find((preset) => matches(preset.gains))?.id || 'custom'
}
