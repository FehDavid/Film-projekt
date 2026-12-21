import { knownRoomCodeLimit, roomCodePattern } from '../shared/rooms'

export type StorageArea = 'localStorage' | 'sessionStorage'
const fallbackTokens = new Map<string, { value: string | null; persisted: boolean }>()
const roomPrefix = 'ma-nalam-film:room:'
const joinPrefix = 'ma-nalam-film:join-code:'
const pendingPrefix = 'ma-nalam-film:pending-room-join:'
const shortPendingPrefix = pendingPrefix + 'short:'
export const pendingJoinKey = (invite: { code: string } | { joinCode: string }) =>
  'code' in invite ? pendingPrefix + invite.code : shortPendingPrefix + invite.joinCode
const recentKey = 'ma-nalam-film:recent-rooms'
const roomKey = (code: string) => roomPrefix + code

export function getToken(area: StorageArea, key: string) {
  const cached = fallbackTokens.get(key)
  if (cached && !cached.persisted) return cached.value
  try {
    return globalThis[area].getItem(key)
  } catch {
    return cached?.value ?? null
  }
}

export function setToken(area: StorageArea, key: string, token: string | null) {
  try {
    if (token === null) globalThis[area].removeItem(key)
    else globalThis[area].setItem(key, token)
    if (token === null) fallbackTokens.delete(key)
    else fallbackTokens.set(key, { value: token, persisted: true })
  } catch {
    // A failed write or removal must take precedence over an older persisted value.
    fallbackTokens.set(key, { value: token, persisted: false })
  }
}

export function idempotencyKey(area: StorageArea, key: string) {
  const saved = getToken(area, key)
  if (saved) return saved

  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const nonce = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  setToken(area, key, nonce)
  return nonce
}

export function readRoomToken(code: string) {
  return getToken('localStorage', roomKey(code))
}

function localKeys(prefix: string) {
  const keys = new Set<string>()
  for (const key of fallbackTokens.keys()) if (key.startsWith(prefix)) keys.add(key)
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key?.startsWith(prefix)) keys.add(key)
    }
  } catch {
    // Storage can be unavailable even when in-memory credentials work.
  }
  return keys
}

function recentRooms() {
  return (getToken('localStorage', recentKey) ?? '').split(',').filter(code => roomCodePattern.test(code))
}

// Keep a single nonce under the original route until admission is confirmed.
export function pendingJoins(route: 'link' | 'short') {
  const prefix = route === 'short' ? shortPendingPrefix : pendingPrefix
  const pattern = route === 'short' ? /^[A-Z]{4}$/ : roomCodePattern
  const pending = new Map<string, string>()
  for (const key of localKeys(prefix)) {
    const id = key.slice(prefix.length)
    if (!pattern.test(id)) continue
    const nonce = getToken('localStorage', key)
    if (nonce && /^[a-f0-9]{64}$/i.test(nonce)) pending.set(id, nonce)
  }
  return pending
}

export function knownRoomCodes() {
  const codes = new Set<string>()
  function include(code: string) {
    if (roomCodePattern.test(code) && /^[a-f0-9]{64}$/i.test(readRoomToken(code) ?? '')) codes.add(code)
  }
  for (const code of recentRooms()) {
    include(code)
    if (codes.size === knownRoomCodeLimit) return [...codes]
  }
  // Sessions saved before the recent-room index was introduced are still usable.
  for (const key of localKeys(roomPrefix)) {
    include(key.slice(roomPrefix.length))
    if (codes.size === knownRoomCodeLimit) break
  }
  return [...codes]
}

export function roomForJoinCode(joinCode: string) {
  return getToken('localStorage', joinPrefix + joinCode)
}

export function rememberRoom(code: string, joinCode?: string, token?: string) {
  if (token) setToken('localStorage', roomKey(code), token)
  if (joinCode) setToken('localStorage', joinPrefix + joinCode, code)
  const recent = [code, ...recentRooms().filter(saved => saved !== code)].slice(0, knownRoomCodeLimit)
  setToken('localStorage', recentKey, recent.join(','))
}

export function forgetRoomToken(code: string) {
  setToken('localStorage', roomKey(code), null)
  for (const key of localKeys(joinPrefix)) {
    if (getToken('localStorage', key) === code) setToken('localStorage', key, null)
  }
  const recent = recentRooms().filter(saved => saved !== code)
  setToken('localStorage', recentKey, recent.join(',') || null)
}
