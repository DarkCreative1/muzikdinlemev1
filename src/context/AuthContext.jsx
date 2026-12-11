import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import * as api from '../lib/api.js'

const AuthContext = createContext(null)
const initialSession = { token: '', user: null, loading: true, sessionRevision: 0 }

function readUser(data) {
  const user = data?.user ?? data
  return typeof user?.id === 'string' && user.id.trim() ? user : null
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(initialSession)
  const currentSession = useRef(session)
  const verification = useRef(null)
  const operation = useRef(0)

  const updateSession = useCallback((token, user, loading) => {
    const previous = currentSession.current
    const changed = previous.token !== token || previous.user?.id !== user?.id
    const next = { token, user, loading, sessionRevision: previous.sessionRevision + Number(changed) }
    currentSession.current = next
    if (changed) api.activateAuthToken('')
    setSession(next)
  }, [])

  // Publish the verified token when the corresponding account view commits.
  useLayoutEffect(() => {
    api.activateAuthToken(session.user ? session.token : '')
  }, [session.token, session.user])

  const verify = useCallback(async (token, replace = false) => {
    verification.current?.abort()
    if (replace) updateSession(token, null, Boolean(token))
    if (!token) return

    const controller = new AbortController()
    verification.current = controller
    try {
      const data = await api.getMe({ authToken: token, timeout: 8000, signal: controller.signal })
      if (controller.signal.aborted) return
      const user = readUser(data)
      updateSession(token, user, false)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error?.status === 401 || error?.code === 'AUTH_REQUIRED') {
        api.clearAuthToken(token)
        updateSession('', null, false)
      } else if (!currentSession.current.user) {
        updateSession(token, null, false)
      }
    } finally {
      if (verification.current === controller) verification.current = null
    }
  }, [updateSession])

  const refresh = useCallback(() => verify(currentSession.current.token), [verify])

  useEffect(() => {
    void verify(api.getStoredAuthToken(), true)
    const syncStoredSession = (event) => {
      if (event.key !== null && event.key !== api.AUTH_TOKEN_KEY) return
      const token = api.getStoredAuthToken()
      if (token === currentSession.current.token) return
      operation.current += 1
      void verify(token, true)
    }
    window.addEventListener('storage', syncStoredSession)
    return () => {
      window.removeEventListener('storage', syncStoredSession)
      verification.current?.abort()
      operation.current += 1
      api.activateAuthToken('')
    }
  }, [verify])

  const signIn = useCallback(async (request) => {
    const revision = ++operation.current
    const data = await request()
    if (revision !== operation.current) return data
    const token = data?.token
    if (typeof token !== 'string' || !/^\S+$/u.test(token)) {
      throw new api.ApiError('Oturum bilgisi alınamadı.', 502, 'INVALID_AUTH_RESPONSE')
    }
    const user = readUser(data) || readUser(await api.getMe({ authToken: token, timeout: 8000 }))
    if (revision !== operation.current) return data
    if (!user) throw new api.ApiError('Kullanıcı bilgisi alınamadı.', 502, 'INVALID_AUTH_RESPONSE')
    verification.current?.abort()
    api.setAuthToken(token)
    updateSession(token, user, false)
    return data
  }, [updateSession])

  const login = useCallback((email, password) => signIn(() => api.login(email, password)), [signIn])
  const register = useCallback(
    (email, password, displayName) => signIn(() => api.register(email, password, displayName)),
    [signIn],
  )

  const logout = useCallback(async () => {
    const { token } = currentSession.current
    operation.current += 1
    verification.current?.abort()
    api.clearAuthToken(token)
    updateSession('', null, false)
    if (!token) return
    try { await api.logout({ authToken: token, timeout: 4000 }) } catch { /* Yerel oturum zaten kapatıldı. */ }
  }, [updateSession])

  const { user, loading, sessionRevision } = session
  const value = useMemo(
    () => ({ user, loading, sessionRevision, login, register, logout, refresh }),
    [user, loading, sessionRevision, login, register, logout, refresh],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside AuthProvider')
  return value
}
