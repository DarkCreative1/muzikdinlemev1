import assert from 'node:assert/strict'
import React from 'react'
import react from '@vitejs/plugin-react'
import { createServer } from 'vite'
import { postJson, getJson, startIsolatedServer } from './helpers/isolated-server.mjs'

const originalFetch = globalThis.fetch
const originalLocalStorage = globalThis.localStorage
const originalWindow = globalThis.window
const storage = new Map()
const storageEvents = new EventTarget()
globalThis.localStorage = {
  getItem(key) { return storage.get(key) ?? null },
  setItem(key, value) { storage.set(key, String(value)) },
  removeItem(key) { storage.delete(key) },
}

const server = await startIsolatedServer()
const backendFetch = (input, init) => originalFetch(new URL(typeof input === 'string' ? input : input.url, server.baseUrl), init)
globalThis.fetch = backendFetch
const vite = await createServer({
  configFile: false,
  root: process.cwd(),
  plugins: [react()],
  server: { middlewareMode: true },
  optimizeDeps: { noDiscovery: true, entries: [] },
  appType: 'custom',
})

let authModule
let authState = []
let hookIndex = 0
let mountEffects = []
let layoutEffects = []
const dispatcher = {
  useState(initialValue) {
    const index = hookIndex++
    if (!(index in authState)) authState[index] = typeof initialValue === 'function' ? initialValue() : initialValue
    return [authState[index], (value) => { authState[index] = typeof value === 'function' ? value(authState[index]) : value }]
  },
  useCallback(callback) { hookIndex += 1; return callback },
  useContext(context) { hookIndex += 1; return context?._currentValue ?? context?._currentValue2 },
  useEffect(effect) { hookIndex += 1; if (!mountEffects) return; mountEffects.push(effect) },
  useLayoutEffect(effect) { hookIndex += 1; layoutEffects.push(effect) },
  useMemo(factory) { hookIndex += 1; return factory() },
  useRef(initialValue) { const index = hookIndex++; if (!(index in authState)) authState[index] = { current: initialValue }; return authState[index] },
}

function renderAuthProvider() {
  hookIndex = 0
  layoutEffects = []
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
  const previous = internals.ReactCurrentDispatcher.current
  internals.ReactCurrentDispatcher.current = dispatcher
  try {
    const value = authModule.AuthProvider({ children: null }).props.value
    for (const effect of layoutEffects) effect()
    return value
  } finally {
    internals.ReactCurrentDispatcher.current = previous
  }
}

async function waitFor(condition, label) {
  const deadline = Date.now() + 2_000
  while (Date.now() < deadline) {
    if (condition()) return
    await new Promise((resolve) => setImmediate(resolve))
  }
  throw new Error(`Timed out waiting for ${label}`)
}

try {
  globalThis.window = storageEvents
  const registration = await postJson(server.baseUrl, '/api/auth/register', {
    email: 'auth-race@example.test', password: 'auth-race-password', display_name: 'Auth Race',
  })
  assert.equal(registration.response.status, 201)
  storage.set('wavebox-auth-token', registration.payload.token)

  const { ssrLoadModule } = vite
  authModule = await ssrLoadModule('/src/context/AuthContext.jsx')
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
  const previous = internals.ReactCurrentDispatcher.current
  internals.ReactCurrentDispatcher.current = dispatcher
  let initialEffect
  try {
    hookIndex = 0
    const element = authModule.AuthProvider({ children: null })
    initialEffect = mountEffects[0]
    mountEffects = null
    assert.ok(element?.props?.value, 'AuthProvider should expose its auth actions through context')
  } finally {
    internals.ReactCurrentDispatcher.current = previous
  }
  initialEffect()
  await waitFor(() => renderAuthProvider().loading === false, 'initial session lookup')

  let releaseLogoutResponse
  let markLogoutResponseCaptured
  const logoutResponseCaptured = new Promise((resolve) => { markLogoutResponseCaptured = resolve })
  const holdLogoutResponse = new Promise((resolve) => { releaseLogoutResponse = resolve })
  globalThis.fetch = async (input, init) => {
    const response = await backendFetch(input, init)
    if (new URL(typeof input === 'string' ? input : input.url, server.baseUrl).pathname === '/api/auth/logout') {
      markLogoutResponseCaptured()
      await holdLogoutResponse
    }
    return response
  }

  const logout = renderAuthProvider().logout()
  await logoutResponseCaptured
  const login = await renderAuthProvider().login('auth-race@example.test', 'auth-race-password')
  assert.ok(login.token)
  assert.equal(storage.get('wavebox-auth-token'), login.token, 'new login should install its session token')
  assert.equal(renderAuthProvider().user?.id, registration.payload.user.id)

  releaseLogoutResponse()
  await logout

  assert.equal(
    storage.get('wavebox-auth-token'),
    login.token,
    'a delayed logout for the previous session must not clear a newer login token',
  )
  assert.equal(renderAuthProvider().user?.id, registration.payload.user.id, 'a completed newer login should remain active in context')
  assert.equal((await getJson(server.baseUrl, '/api/auth/me', login.token)).response.status, 200, 'the new server session should remain valid')

  let releaseRefresh
  let markRefreshCaptured
  const refreshCaptured = new Promise((resolve) => { markRefreshCaptured = resolve })
  const holdRefresh = new Promise((resolve) => { releaseRefresh = resolve })
  globalThis.fetch = async (input, init) => {
    const response = await backendFetch(input, init)
    if (new URL(input, server.baseUrl).pathname === '/api/auth/me') {
      markRefreshCaptured()
      await holdRefresh
    }
    return response
  }
  const refresh = renderAuthProvider().refresh()
  await refreshCaptured
  await renderAuthProvider().logout()
  releaseRefresh()
  await refresh
  assert.equal(renderAuthProvider().user, null, 'a delayed session lookup cannot restore a logged-out user')

  globalThis.fetch = backendFetch
  const activeLogin = await renderAuthProvider().login('auth-race@example.test', 'auth-race-password')
  assert.equal(renderAuthProvider().user?.id, registration.payload.user.id)
  const originalSession = renderAuthProvider().sessionRevision
  const replacement = await postJson(server.baseUrl, '/api/auth/register', {
    email: 'replacement@example.test', password: 'replacement-password', display_name: 'Replacement',
  })
  assert.equal(replacement.response.status, 201)
  storage.set('wavebox-auth-token', replacement.payload.token)
  const apiModule = await ssrLoadModule('/src/lib/api.js')
  let sentAuthorization
  globalThis.fetch = (input, init) => {
    sentAuthorization = init.headers.Authorization
    return backendFetch(input, init)
  }
  await apiModule.getFavorites()
  assert.equal(sentAuthorization, `Bearer ${activeLogin.token}`)
  assert.equal(renderAuthProvider().user?.id, registration.payload.user.id)
  globalThis.fetch = backendFetch

  storageEvents.dispatchEvent(Object.assign(new Event('storage'), {
    key: apiModule.AUTH_TOKEN_KEY,
    newValue: replacement.payload.token,
  }))
  await waitFor(() => renderAuthProvider().user?.id === replacement.payload.user.id, 'verified cross-tab session')
  assert.ok(renderAuthProvider().sessionRevision > originalSession)

  const controller = new AbortController()
  globalThis.fetch = async () => ({
    ok: true,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    async json() {
      controller.abort()
      throw new DOMException('Cancelled while reading the body', 'AbortError')
    },
  })
  await assert.rejects(apiModule.getMe({ signal: controller.signal }), { name: 'AbortError' })

  globalThis.fetch = async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } })
  await renderAuthProvider().refresh()
  assert.equal(renderAuthProvider().user, null, 'a successful response without an identity does not authenticate the UI')
} finally {
  globalThis.fetch = originalFetch
  if (originalLocalStorage === undefined) delete globalThis.localStorage
  else globalThis.localStorage = originalLocalStorage
  if (originalWindow === undefined) delete globalThis.window
  else globalThis.window = originalWindow
  await vite.close()
  await server.close()
}

console.log('auth-session-regressions: session races, cross-tab changes, and body cancellation')
