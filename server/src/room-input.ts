import { HttpException, HttpStatus } from '@nestjs/common'
import { createHash } from 'node:crypto'
import { isMovieId } from '../../shared/movie-id.js'
import { roomCodePattern, type RoomErrorCode, type StartRoomRequest } from '../../shared/rooms.js'
import { genres } from '../../src/catalog.js'
import type { Genre, Preference } from '../../src/catalog.js'
import type { Vote } from '../../src/results.js'

const statusByCode: Record<RoomErrorCode, HttpStatus> = {
  AUTH_REQUIRED: HttpStatus.UNAUTHORIZED,
  INVALID_INPUT: HttpStatus.BAD_REQUEST,
  ROOM_NOT_FOUND: HttpStatus.NOT_FOUND,
  ROOM_FULL: HttpStatus.CONFLICT,
  ROOM_STARTED: HttpStatus.CONFLICT,
  ROOM_CHANGED: HttpStatus.CONFLICT,
  HOST_ONLY: HttpStatus.FORBIDDEN,
  NOT_ENOUGH_MOVIES: HttpStatus.CONFLICT,
  NOT_ENOUGH_PARTICIPANTS: HttpStatus.CONFLICT,
  PREFERENCES_LOCKED: HttpStatus.CONFLICT,
  PARTICIPANT_REMOVED: HttpStatus.FORBIDDEN,
  PARTICIPANT_NOT_REMOVABLE: HttpStatus.CONFLICT,
  VOTING_NOT_OPEN: HttpStatus.CONFLICT,
  MOVIE_NOT_IN_ROUND: HttpStatus.NOT_FOUND,
  VOTE_OUT_OF_ORDER: HttpStatus.CONFLICT,
  VOTE_CONFLICT: HttpStatus.CONFLICT,
  TOKEN_CONFLICT: HttpStatus.CONFLICT,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
  SERVICE_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
}

const genreKeys = Object.keys(genres) as Genre[]

export class RoomError extends HttpException {
  constructor(readonly code: RoomErrorCode) {
    super({ code }, statusByCode[code])
  }
}

export function tokenHash(token: unknown): string {
  if (typeof token !== 'string' || token.length !== 64 || /[^a-f0-9]/i.test(token)) {
    throw new RoomError('AUTH_REQUIRED')
  }
  return createHash('sha256').update(token.toLowerCase()).digest('hex')
}

export function bearerHash(authorization: string | undefined): string {
  return tokenHash(authorization?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1])
}

export function roomCode(code: unknown): string {
  if (typeof code !== 'string' || !roomCodePattern.test(code)) {
    throw new RoomError('ROOM_NOT_FOUND')
  }
  return code
}

export function readSocketAuth(auth: unknown): { code: string; hash: string } {
  if (!auth || typeof auth !== 'object' || Array.isArray(auth) || Object.keys(auth).length !== 2
    || !('code' in auth) || !('token' in auth)) throw new RoomError('AUTH_REQUIRED')
  return { code: roomCode(auth.code), hash: tokenHash(auth.token) }
}

export function readMovieId(value: unknown): string {
  if (!isMovieId(value)) throw new RoomError('INVALID_INPUT')
  return value
}

export function readNickname(body: unknown): string {
  const value = body && typeof body === 'object' && 'nickname' in body ? body.nickname : null
  if (typeof value !== 'string') throw new RoomError('INVALID_INPUT')

  const nickname = value.normalize('NFC').trim()
  if (!nickname || Array.from(nickname).length > 24 || /[\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(nickname)) {
    throw new RoomError('INVALID_INPUT')
  }
  return nickname
}

export function readPreference(body: unknown): Preference {
  if (!body || typeof body !== 'object' || !('genres' in body) || !('familiarity' in body)) {
    throw new RoomError('INVALID_INPUT')
  }
  const { genres: selected, familiarity } = body
  if (!Array.isArray(selected) || selected.length < 1 || selected.length > 3 ||
      (familiarity !== 'known' && familiarity !== 'hidden' && familiarity !== 'any')) {
    throw new RoomError('INVALID_INPUT')
  }
  const requested = new Set(selected)
  const normalized = genreKeys.filter(genre => requested.has(genre))
  if (normalized.length !== selected.length) throw new RoomError('INVALID_INPUT')
  return { genres: normalized, familiarity }
}

export function readParticipantId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new RoomError('INVALID_INPUT')
  }
  return value.toLowerCase()
}

export function readRoundId(body: unknown): string {
  return readParticipantId(body && typeof body === 'object' && 'roundId' in body ? body.roundId : null)
}

export function readStartRoom(body: unknown): StartRoomRequest | null {
  if (body === undefined) return null
  if (!body || typeof body !== 'object' || !('revision' in body)) {
    throw new RoomError('INVALID_INPUT')
  }
  const { revision } = body
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new RoomError('INVALID_INPUT')
  }
  if (!('participantIds' in body) || body.participantIds === undefined) return { revision }

  const { participantIds } = body
  if (!Array.isArray(participantIds) || participantIds.length > 9) throw new RoomError('INVALID_INPUT')
  const ids = participantIds.map(readParticipantId)
  if (new Set(ids).size !== ids.length) throw new RoomError('INVALID_INPUT')
  return { participantIds: ids, revision }
}

export function readVote(body: unknown): Vote {
  const vote = body && typeof body === 'object' && 'vote' in body ? body.vote : null
  if (vote !== 'watch' && vote !== 'maybe' && vote !== 'skip' && vote !== 'seen') {
    throw new RoomError('INVALID_INPUT')
  }
  return vote
}
