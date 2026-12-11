import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { toast as notify } from 'sonner'
import { shouldToggleMenu } from '../lib/menuState.js'

const UIContext = createContext(null)

export function UIProvider({ children }) {
  const [menu, setMenu] = useState(null)
  const [authPromptOpen, setAuthPromptOpen] = useState(false)
  const clearToasts = useCallback(() => notify.dismiss(), [])
  const toast = useCallback((message, kind = 'info') => {
    const text = String(message || '').trim()
    if (!text) return
    const show = kind === 'success' ? notify.success : kind === 'error' ? notify.error : notify.info
    show(text, { id: text })
  }, [])

  const openMenu = useCallback((x, y, items, trigger) => {
    const nextTrigger = trigger || document.activeElement
    setMenu((current) => {
      if (shouldToggleMenu(current?.trigger, nextTrigger)) {
        queueMicrotask(() => nextTrigger?.focus?.())
        return null
      }
      return { x, y, items, trigger: nextTrigger }
    })
  }, [])

  const closeMenu = useCallback(() => {
    setMenu((current) => {
      queueMicrotask(() => current?.trigger?.focus?.())
      return null
    })
  }, [])

  const openAuthPrompt = useCallback(() => setAuthPromptOpen(true), [])
  const closeAuthPrompt = useCallback(() => setAuthPromptOpen(false), [])

  const value = useMemo(
    () => ({ toast, clearToasts, menu, openMenu, closeMenu, authPromptOpen, openAuthPrompt, closeAuthPrompt }),
    [toast, clearToasts, menu, openMenu, closeMenu, authPromptOpen, openAuthPrompt, closeAuthPrompt],
  )

  return <UIContext.Provider value={value}>{children}</UIContext.Provider>
}

export function useUI() {
  const value = useContext(UIContext)
  if (!value) throw new Error('useUI must be used inside UIProvider')
  return value
}
