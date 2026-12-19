import type { RoomErrorCode, RoomSnapshot, StartRoomRequest } from '../shared/rooms'
import type { Preference } from './movie-types'
import type { Vote } from './results'
import { isRecord } from './movie-data'
import { requestDeadline } from './request-deadline'
import { isRoomSnapshot, readRoomErrorCode } from './room-snapshot'

type StorageArea = 'localStorage' | 'sessionStorage'
const fallbackTokens = new Map<string, string>()
const pendingCreateKey = 'ma-nalam-film:pending-room-create:v2'
const pendingJoinKey = (code: string) => `ma-nalam-film:pending-room-join:${code}`
const joinCodeKey = (joinCode: string) => `ma-nalam-film:join-code:${joinCode}`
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

function idempotencyKey(area: StorageArea, key: string) {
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

export function forgetRoomToken(code: string) {
  setToken('localStorage', roomKey(code), null)
}

function roomPath(code: string) {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(code)) throw new RoomError('ROOM_NOT_FOUND')
  return `/api/rooms/${code}`
}

async function requestRoomData(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  token: string | null,
  body?: { nickname: string; joinCode?: string } | StartRoomRequest
    | { roundId: string } | (Preference & { roundId: string }) | { roundId: string; vote: Vote },
  signal?: AbortSignal,
  idempotency?: string,
): Promise<unknown> {
  const headers = new Headers()
  if (idempotency) headers.set('Idempotency-Key', idempotency)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (body !== undefined) headers.set('Content-Type', 'application/json')
  const deadline = requestDeadline(roomRequestTimeout, signal)

  try {
    const response = await fetch(path, {
      method, headers, signal: deadline.signal, cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (response.status === 204) return undefined
    const data: unknown = await response.json()
    if (!response.ok) throw new RoomError(readRoomErrorCode(data))
    return data
  } catch (error) {
    if (error instanceof RoomError || signal?.aborted) throw error
    throw new RoomError('SERVICE_UNAVAILABLE')
  } finally {
    deadline.clear()
  }
}

async function requestRoom(...request: Parameters<typeof requestRoomData>): Promise<RoomSnapshot> {
  const data = await requestRoomData(...request)
  if (!isRoomSnapshot(data)) throw new RoomError('SERVICE_UNAVAILABLE')
  return data
}

async function requestRoomEmpty(...request: Parameters<typeof requestRoomData>) {
  if (await requestRoomData(...request) !== undefined) throw new RoomError('SERVICE_UNAVAILABLE')
}

function saveRoomSession(data: unknown, area: StorageArea, pendingKey: string, code?: string) {
  if (!isRecord(data) || !isRoomSnapshot(data.room)
    || (code !== undefined && data.room.code !== code)
    || typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) {
    throw new RoomError('SERVICE_UNAVAILABLE')
  }
  setToken('localStorage', roomKey(data.room.code), data.token)
  if (data.room.joinCode) setToken('localStorage', joinCodeKey(data.room.joinCode), data.room.code)
  setToken(area, pendingKey, null)
  return data.room
}

export async function createRoom() {
  const nonce = idempotencyKey('sessionStorage', pendingCreateKey)
  const data = await requestRoomData('/api/rooms', 'POST', null, undefined, undefined, nonce)
  return saveRoomSession(data, 'sessionStorage', pendingCreateKey)
}

export async function getRoom(code: string, token: string | null, signal?: AbortSignal) {
  return requestRoom(roomPath(code), 'GET', token, undefined, signal)
}

export function joinRoom(code: string, nickname: string, signal?: AbortSignal) {
  return requestMembership({ code }, nickname, signal)
}

export async function joinRoomByCode(value: string, nickname: string, signal?: AbortSignal) {
  if (!/^[A-Za-z]{4}$/.test(value)) throw new RoomError('INVALID_INPUT')
  const joinCode = value.toUpperCase()
  const key = joinCodeKey(joinCode)
  const known = getToken('localStorage', key)
  const token = known && readRoomToken(known)
  // A host or a returning guest must not take a second seat on the same device.
  if (known && token) {
    try {
      return await getRoom(known, token, signal)
    } catch (error) {
      if (!(error instanceof RoomError && (error.code === 'AUTH_REQUIRED' || error.code === 'ROOM_NOT_FOUND'))) throw error
      setToken('localStorage', key, null)
    }
  }
  const room = await requestMembership({ joinCode }, nickname, signal)
  setToken('localStorage', key, room.code)
  return room
}

async function requestMembership(invite: { code: string } | { joinCode: string }, nickname: string, signal?: AbortSignal) {
  const code = 'code' in invite ? invite.code : undefined
  const path = code !== undefined ? `${roomPath(code)}/join` : '/api/rooms/join-by-code'
  const key = pendingJoinKey('joinCode' in invite ? `short:${invite.joinCode}` : invite.code)
  const body = 'joinCode' in invite ? { nickname, joinCode: invite.joinCode } : { nickname }
  const nonce = idempotencyKey('localStorage', key)
  try {
    const data = await requestRoomData(path, 'POST', null, body, signal, nonce)
    return saveRoomSession(data, 'localStorage', key, code)
  } catch (error) {
    if (error instanceof RoomError && error.code === 'AUTH_REQUIRED' && getToken('localStorage', key) === nonce) {
      setToken('localStorage', key, null)
    }
    throw error
  }
}

export async function setRoomNickname(code: string, token: string, nickname: string, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/me`, 'PATCH', token, { nickname }, signal)
}

export async function startRoom(code: string, token: string, revision: number, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/start`, 'POST', token, { revision }, signal)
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

export async function removeLobbyParticipant(code: string, token: string, revision: number, participantId: string, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/participants/${encodeURIComponent(participantId)}`, 'DELETE', token, { revision }, signal)
}

export async function pingRoomPresence(code: string, token: string, signal?: AbortSignal) {
  return requestRoomEmpty(`${roomPath(code)}/presence`, 'POST', token, undefined, signal)
}

export async function leaveRoom(code: string, token: string, signal?: AbortSignal) {
  return requestRoomEmpty(`${roomPath(code)}/leave`, 'POST', token, undefined, signal)
}

export async function closeRoom(code: string, token: string, roundId: string, signal?: AbortSignal) {
  return requestRoom(`${roomPath(code)}/close`, 'POST', token, { roundId }, signal)
}

export async function deleteRoom(code: string, token: string, signal?: AbortSignal) {
  return requestRoomEmpty(roomPath(code), 'DELETE', token, undefined, signal)
}
