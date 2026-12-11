import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { normalizeListeningSettings } from '../lib/listeningSettings.js'

const ListeningSettingsContext = createContext(null)
const STORAGE_KEY = 'wavebox-listening-settings'

function loadSettings() {
  try { return normalizeListeningSettings(JSON.parse(localStorage.getItem(STORAGE_KEY))) } catch {
    return normalizeListeningSettings()
  }
}

export function ListeningSettingsProvider({ children }) {
  const [settings, setSettings] = useState(loadSettings)
  const updateSettings = useCallback((change) => {
    setSettings((previous) => ({ ...previous, ...(typeof change === 'function' ? change(previous) : change) }))
  }, [])

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)) } catch { /* Storage may be unavailable. */ }
  }, [settings])

  const value = useMemo(() => ({ settings, updateSettings }), [settings, updateSettings])
  return <ListeningSettingsContext.Provider value={value}>{children}</ListeningSettingsContext.Provider>
}

export function useListeningSettings() {
  return useContext(ListeningSettingsContext)
}
