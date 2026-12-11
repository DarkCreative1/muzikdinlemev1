export const DEVICE_TTL_MS = 60_000
const MAX_DEVICES_PER_ACCOUNT = 24
const MAX_ONLINE_DEVICES = 10_000

export function createDevicePresence({ now = Date.now } = {}) {
  const accounts = new Map()
  const sessions = new Map()
  let total = 0

  function removeEntry(entry) {
    const account = accounts.get(entry.accountId)
    account.delete(entry.id)
    if (!account.size) accounts.delete(entry.accountId)
    const session = sessions.get(entry.sessionKey)
    session.delete(entry)
    if (!session.size) sessions.delete(entry.sessionKey)
    total -= 1
  }

  function activeEntries(accountId, time) {
    const account = accounts.get(accountId)
    if (account) {
      for (const entry of account.values()) {
        if (entry.lastSeen + DEVICE_TTL_MS <= time) removeEntry(entry)
      }
    }
    return account
  }

  function prune(time = now()) {
    for (const accountId of accounts.keys()) activeEntries(accountId, time)
  }

  function refresh(accountId, sessionKey, { id, name, platform }) {
    const time = now()
    const account = activeEntries(accountId, time)
    const previous = account?.get(id)
    if (previous?.sessionKey === sessionKey) {
      Object.assign(previous, { name, platform, lastSeen: time })
      return true
    }
    if (previous) removeEntry(previous)
    if (total >= MAX_ONLINE_DEVICES) prune(time)
    if (total >= MAX_ONLINE_DEVICES || account?.size >= MAX_DEVICES_PER_ACCOUNT) return false

    const entry = { accountId, sessionKey, id, name, platform, lastSeen: time }
    if (!accounts.has(accountId)) accounts.set(accountId, new Map())
    if (!sessions.has(sessionKey)) sessions.set(sessionKey, new Set())
    accounts.get(accountId).set(id, entry)
    sessions.get(sessionKey).add(entry)
    total += 1
    return true
  }

  return {
    refresh,
    prune,
    list(accountId) {
      const account = activeEntries(accountId, now())
      return Array.from(account?.values() ?? []).sort((a, b) => b.lastSeen - a.lastSeen)
        .map(({ id, name, platform, lastSeen }) => ({ id, name, platform, last_seen: new Date(lastSeen).toISOString() }))
    },
    remove(accountId, sessionKey, id) {
      const entry = accounts.get(accountId)?.get(id)
      if (entry?.sessionKey === sessionKey) removeEntry(entry)
    },
    removeSession(sessionKey) {
      const entries = sessions.get(sessionKey)
      if (entries) for (const entry of entries) removeEntry(entry)
    },
  }
}
