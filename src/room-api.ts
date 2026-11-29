import type { RoomErrorCode, RoomSnapshot } from '../shared/rooms'
import type { Preference } from './catalog'
import type { Vote } from './results'

type StorageArea = 'localStorage' | 'sessionStorage'
const fallbackTokens = new Map<string, string>()
const pendingCreateKey = 'ma-nalam-film:pending-room-create'
const roomKey = (code: string) => `ma-nalam-film:room:${code}`
const roomRequestTimeout = 8000

export class RoomError extends Error {
  readonly code: RoomErrorCode

  constructor(code: RoomErrorCode) {
    super(code)
    this.name = 'RoomError'
    this.code = code
  }
}

function getToken(area: StorageArea, key: string) {
  try {
    return globalThis[area].getItem(key) ?? fallbackTokens.get(key) ?? null
  } catch {
    return fallbackTokens.get(key) ?? null
  }
}

function setToken(area: StorageArea, key: string, token: string | null) {
  if (token === null) fallbackTokens.delete(key)
  else fallbackTokens.set(key, token)
  try {
    if (token === null) globalThis[area].removeItem(key)
    else globalThis[area].setItem(key, token)
  } catch {
    // Keep the credential for retries during this visit if storage is blocked.
  }
}

function pendingToken(area: StorageArea, key: string) {
  const saved = getToken(area, key)
  if (saved) return saved

  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  setToken(area, key, token)
  return token
}

export function readRoomToken(code: string) {
  return getToken('localStorage', roomKey(code))
}

function roomPath(code: string) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(code)) throw new RoomError('ROOM_NOT_FOUND')
  return `/api/rooms/${code}`
}

async function requestRoom(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  token: string | null,
  body?: { nickname: string } | { participantIds: string[]; revision: number }
    | { roundId: string } | (Preference & { roundId: string }) | { roundId: string; vote: Vote },
  signal?: AbortSignal,
): Promise<RoomSnapshot> {
  const headers = new Headers()
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const timeout = AbortSignal.timeout(roomRequestTimeout)

  try {
    const response = await fetch(path, {
      method, headers, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await response.json()
    if (!response.ok) throw new RoomError(data?.code ?? 'SERVICE_UNAVAILABLE')
    return data
  } catch (error) {
    if (error instanceof RoomError || signal?.aborted) throw error
    throw new RoomError('SERVICE_UNAVAILABLE')
  }
}

export async function createRoom() {
  const token = pendingToken('sessionStorage', pendingCreateKey)
  const room = await requestRoom('/api/rooms', 'POST', token)
  setToken('localStorage', roomKey(room.code), token)
  setToken('sessionStorage', pendingCreateKey, null)
  return room
}

export async function getRoom(code: string, token: string | null, signal?: AbortSignal) {
  return requestRoom(roomPath(code), 'GET', token, undefined, signal)
}

export async function joinRoom(code: string, nickname: string, signal?: AbortSignal) {
  const path = roomPath(code)
  const token = pendingToken('localStorage', roomKey(code))
  return requestRoom(`${path}/join`, 'POST', token, { nickname }, signal)
}

export async function setRoomNickname(code: string, token: string, nickname: string, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/me`, 'PATCH', token, { nickname }, signal)
}

export async function startRoom(code: string, token: string, participantIds: string[], revision: number, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/start`, 'POST', token, { participantIds, revision }, signal)
}

export async function restartRoom(code: string, token: string, roundId: string, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/restart`, 'POST', token, { roundId }, signal)
}

export async function submitRoomPreference(code: string, token: string, roundId: string, preference: Preference, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/preferences`, 'PUT', token, { ...preference, roundId }, signal)
}

export async function submitRoomVote(code: string, token: string, roundId: string, movieId: string, vote: Vote, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/votes/${encodeURIComponent(movieId)}`, 'PUT', token, { roundId, vote }, signal)
}

export async function removeRoundParticipant(code: string, token: string, roundId: string, participantId: string, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/round-participants/${encodeURIComponent(participantId)}`, 'DELETE', token, { roundId }, signal)
}
