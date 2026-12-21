import { knownRoomCodeLimit, roomCodePattern, type RoomErrorCode, type RoomSnapshot, type StartRoomRequest } from '../shared/rooms'
import type { Preference } from './movie-types'
import type { Vote } from './results'
import { isRecord } from './movie-data'
import { requestDeadline } from './request-deadline'
import { isRoomSnapshot, readRoomErrorCode } from './room-snapshot'
import { forgetRoomToken, getToken, idempotencyKey, knownRoomCodes, readRoomToken, rememberRoom,
  pendingJoinKey, pendingJoins, roomForJoinCode, setToken, type StorageArea } from './room-storage'

export { forgetRoomToken, readRoomToken }

const pendingCreateKey = 'ma-nalam-film:pending-room-create:v2'
const joinByCodePath = '/api/rooms/join-by-code'
const roomRequestTimeout = 8000
// All room snapshots share one source limit, including reads after an uncertain save.
let snapshotRetryAt = 0

export class RoomError extends Error {
  readonly code: RoomErrorCode
  readonly retryAt?: number

  constructor(code: RoomErrorCode, retryAt?: number) {
    super(code)
    this.name = 'RoomError'
    this.code = code
    this.retryAt = retryAt
  }
}

function retryDeadline(header: string | null) {
  if (!header) return
  const now = Date.now()
  const deadline = /^\d+$/.test(header) ? now + Number(header) * 1000
    : header.endsWith(' GMT') ? Date.parse(header) : NaN
  if (Number.isSafeInteger(deadline) && deadline > now) return deadline
}

function roomPath(code: string) {
  if (!roomCodePattern.test(code)) throw new RoomError('ROOM_NOT_FOUND')
  return `/api/rooms/${code}`
}

async function requestRoomData(
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  token: string | null,
  body?: { nickname: string; joinCode?: string; knownRoomCodes?: string[]; lookupOnly?: boolean } | StartRoomRequest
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
    if (response.status === 429) {
      const retryAt = retryDeadline(response.headers.get('Retry-After'))
      if (method === 'GET' && retryAt) snapshotRetryAt = Math.max(snapshotRetryAt, retryAt)
      throw new RoomError('RATE_LIMITED', retryAt)
    }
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

function saveRoomSession(data: unknown, area: StorageArea, pendingKey: string, code?: string, joinCode?: string) {
  if (!isRecord(data) || !isRoomSnapshot(data.room)
    || (code !== undefined && data.room.code !== code)
    || typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) {
    throw new RoomError('SERVICE_UNAVAILABLE')
  }
  rememberRoom(data.room.code, joinCode ?? data.room.joinCode, data.token)
  setToken(area, pendingKey, null)
  return data.room
}

export async function createRoom() {
  const nonce = idempotencyKey('sessionStorage', pendingCreateKey)
  const data = await requestRoomData('/api/rooms', 'POST', null, undefined, undefined, nonce)
  return saveRoomSession(data, 'sessionStorage', pendingCreateKey)
}

export async function getRoom(code: string, token: string | null, signal?: AbortSignal) {
  if (Date.now() < snapshotRetryAt) throw new RoomError('RATE_LIMITED', snapshotRetryAt)
  snapshotRetryAt = 0
  return requestRoom(roomPath(code), 'GET', token, undefined, signal)
}

async function restoreRoomSession(code: string, signal?: AbortSignal, joinCode?: string) {
  const token = readRoomToken(code)
  if (!token) return null
  try {
    const room = await getRoom(code, token, signal)
    if (room.code !== code || !room.viewer) throw new RoomError('SERVICE_UNAVAILABLE')
    rememberRoom(code, joinCode ?? room.joinCode)
    return room
  } catch (error) {
    if (signal?.aborted || !(error instanceof RoomError)
      || (error.code !== 'AUTH_REQUIRED' && error.code !== 'ROOM_NOT_FOUND')) throw error
    // Another tab may have replaced the credential while the request was in flight.
    if (readRoomToken(code) !== token) throw error
    forgetRoomToken(code)
    if (error.code === 'ROOM_NOT_FOUND' && !joinCode) throw error
    return null
  }
}

export async function loadRoomInvite(code: string, signal?: AbortSignal) {
  return await restoreRoomSession(code, signal) ?? getRoom(code, null, signal)
}

export async function joinRoom(code: string, nickname: string, signal?: AbortSignal) {
  return await restoreRoomSession(code, signal) ?? requestMembership({ code }, nickname, signal)
}

export async function joinRoomByCode(value: string, nickname: string, signal?: AbortSignal) {
  if (!/^[A-Za-z]{4}$/.test(value)) throw new RoomError('INVALID_INPUT')
  const joinCode = value.toUpperCase()
  const known = roomForJoinCode(joinCode)
  const restored = known ? await restoreRoomSession(known, signal, joinCode) : null
  return restored ?? requestMembership({ joinCode }, nickname, signal)
}

type Invite = { code: string } | { joinCode: string }

function clearPending(key: string, nonce: string) {
  if (getToken('localStorage', key) === nonce) setToken('localStorage', key, null)
}

async function matchPendingJoin(invite: Invite, pending: Map<string, string>, nickname: string, signal?: AbortSignal) {
  const byLink = 'code' in invite
  const codes = byLink ? [invite.code] : [...pending.keys()]
  const shortCodes = byLink ? [...pending.keys()] : [invite.joinCode]
  for (const joinCode of shortCodes) {
    for (let i = 0; i < codes.length; i += knownRoomCodeLimit) {
      const knownRoomCodes = codes.slice(i, i + knownRoomCodeLimit)
      const nonce = pending.get(byLink ? joinCode : knownRoomCodes[0])!
      let data: unknown
      try {
        data = await requestRoomData(joinByCodePath, 'POST', null,
          { nickname, joinCode, knownRoomCodes, lookupOnly: true }, signal, nonce)
      } catch (error) {
        if (!byLink || !(error instanceof RoomError) || error.code !== 'ROOM_NOT_FOUND') throw error
        clearPending(pendingJoinKey({ joinCode }), nonce)
        break
      }
      if (!isRecord(data) || Object.keys(data).length !== 1) throw new RoomError('SERVICE_UNAVAILABLE')
      const code = data.resumeCode
      if (code === null) continue
      if (typeof code !== 'string' || !knownRoomCodes.includes(code)) throw new RoomError('SERVICE_UNAVAILABLE')
      const key = pendingJoinKey(byLink ? { joinCode } : { code })
      return { code, joinCode, key, nonce: pending.get(byLink ? joinCode : code)! }
    }
  }
}

async function requestMembership(invite: Invite, nickname: string, signal?: AbortSignal) {
  const directKey = pendingJoinKey(invite)
  const previous = getToken('localStorage', directKey)
  const pending = previous ? null : pendingJoins('code' in invite ? 'short' : 'link')
  const match = pending?.size ? await matchPendingJoin(invite, pending, nickname, signal) : undefined
  const code = match?.code ?? ('code' in invite ? invite.code : undefined)
  const joinCode = match?.joinCode ?? ('joinCode' in invite ? invite.joinCode : undefined)
  if (match) {
    // A concurrent retry may have finished while the lookup was in flight.
    const restored = await restoreRoomSession(match.code, signal, match.joinCode)
    if (restored) {
      clearPending(match.key, match.nonce)
      return restored
    }
    if (getToken('localStorage', match.key) !== match.nonce) throw new RoomError('SERVICE_UNAVAILABLE')
  }
  const path = code !== undefined ? `${roomPath(code)}/join` : joinByCodePath
  const key = match?.key ?? directKey
  const nonce = match?.nonce ?? idempotencyKey('localStorage', key)
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const known = code ? [] : knownRoomCodes()
      const body = code ? { nickname } : { nickname, joinCode, knownRoomCodes: known.length ? known : undefined }
      const data = await requestRoomData(path, 'POST', null, body, signal, nonce)
      if (!isRecord(data) || !('resumeCode' in data)) {
        return saveRoomSession(data, 'localStorage', key, code, joinCode)
      }
      if (!joinCode || typeof data.resumeCode !== 'string' || !known.includes(data.resumeCode)
        || Object.keys(data).length !== 1 || !readRoomToken(data.resumeCode)) {
        throw new RoomError('SERVICE_UNAVAILABLE')
      }
      const room = await restoreRoomSession(data.resumeCode, signal, joinCode)
      if (room) {
        clearPending(key, nonce)
        return room
      }
      // A revoked membership was removed from storage. Retry once without that ID.
    }
    throw new RoomError('SERVICE_UNAVAILABLE')
  } catch (error) {
    if (error instanceof RoomError && (
      ['AUTH_REQUIRED', 'ROOM_NOT_FOUND', 'ROOM_FULL', 'ROOM_STARTED'].includes(error.code) ||
      (!previous && !match && ['RATE_LIMITED', 'INVALID_INPUT'].includes(error.code))
    )) {
      clearPending(key, nonce)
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
