import { createContext, useContext, useLayoutEffect, useState } from 'react'

export const AVAILABLE_THEMES = [
  { id: 'obsidian', name: 'Koyu', colorScheme: 'dark', browserColor: '#22252a' },
  { id: 'claymorphism', name: 'Açık', colorScheme: 'light', browserColor: '#e5e8ed' },
]

const STORAGE_KEY = 'wavebox_theme'
const DEFAULT_THEME = AVAILABLE_THEMES[0]

const ThemeContext = createContext({
  theme: DEFAULT_THEME.id,
  setTheme: () => {},
  themes: AVAILABLE_THEMES,
})

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY)
      return AVAILABLE_THEMES.find(({ id }) => id === stored)?.id || DEFAULT_THEME.id
    } catch {
      return DEFAULT_THEME.id
    }
  })

  useLayoutEffect(() => {
    const appearance = AVAILABLE_THEMES.find(({ id }) => id === theme) || DEFAULT_THEME
    document.documentElement.dataset.colorMode = appearance.colorScheme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', appearance.browserColor)
    try { localStorage.setItem(STORAGE_KEY, appearance.id) } catch { /* Storage may be unavailable. */ }
  }, [theme])

  return <ThemeContext.Provider value={{ theme, setTheme, themes: AVAILABLE_THEMES }}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  return useContext(ThemeContext)
}
