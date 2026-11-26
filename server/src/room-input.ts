import { HttpException, HttpStatus } from '@nestjs/common'
import { createHash } from 'node:crypto'
import type { RoomErrorCode } from '../../shared/rooms.js'

const statusByCode: Record<RoomErrorCode, HttpStatus> = {
  AUTH_REQUIRED: HttpStatus.UNAUTHORIZED,
  INVALID_INPUT: HttpStatus.BAD_REQUEST,
  ROOM_NOT_FOUND: HttpStatus.NOT_FOUND,
  ROOM_FULL: HttpStatus.CONFLICT,
  ROOM_STARTED: HttpStatus.CONFLICT,
  HOST_ONLY: HttpStatus.FORBIDDEN,
  NOT_ENOUGH_PARTICIPANTS: HttpStatus.CONFLICT,
  TOKEN_CONFLICT: HttpStatus.CONFLICT,
  SERVICE_UNAVAILABLE: HttpStatus.SERVICE_UNAVAILABLE,
}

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
  if (typeof code !== 'string' || !code || code.length > 64 || /[^a-z0-9_-]/i.test(code)) {
    throw new RoomError('ROOM_NOT_FOUND')
  }
  return code
}

export function readNickname(body: unknown): string {
  const value = body && typeof body === 'object' && 'nickname' in body ? body.nickname : null
  if (typeof value !== 'string') throw new RoomError('INVALID_INPUT')

  const nickname = value.trim()
  if (!nickname || Array.from(nickname).length > 24 || nickname.includes('\0')) {
    throw new RoomError('INVALID_INPUT')
  }
  return nickname
}
