import { createHmac, randomBytes } from 'node:crypto'
import { RoomError } from './room-input.js'

const localSecret = randomBytes(32)

function isHexKey(value: unknown): value is string {
  return typeof value === 'string' && value.length === 64 && !/[^a-f0-9]/i.test(value)
}

export class RoomSessions {
  private readonly secret: Buffer

  constructor(secret?: string, production = false) {
    if ((secret !== undefined && !isHexKey(secret)) || (production && !secret)) {
      throw new Error('ROOM_SESSION_SECRET must contain 64 hexadecimal characters.')
    }
    this.secret = secret ? Buffer.from(secret, 'hex') : localSecret
  }

  issue(scope: 'create' | `join:${string}`, idempotencyKey: unknown): string {
    if (!isHexKey(idempotencyKey)) throw new RoomError('INVALID_INPUT')
    return createHmac('sha256', this.secret)
      .update(`film-room-session-v1\0${scope}\0${idempotencyKey.toLowerCase()}`).digest('hex')
  }
}
