import { Controller, Header, HttpCode, Inject, Post } from '@nestjs/common'
import { RoomBody, SoloRoundBody } from './room-dto.js'
import { readMovieId, readParticipantId, readPreference } from './room-input.js'
import { ROOM_RATE_LIMITS, type RoomRateLimits } from './room-rate-limits.js'
import { Rooms } from './rooms.js'

@Controller('api/movies')
export class CatalogController {
  constructor(@Inject(Rooms) private readonly rooms: Rooms, @Inject(ROOM_RATE_LIMITS) private readonly limits: RoomRateLimits) {}

  @Post('solo-rounds')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  startSoloRound(@RoomBody(SoloRoundBody) body: SoloRoundBody) {
    const requestId = readParticipantId(body.requestId)
    const preference = readPreference(body.preference)
    const excluded = (body.excludeMovieIds ?? []).map(readMovieId)
    return this.limits.runSolo(() => this.rooms.startSoloRound(requestId, preference, [...new Set(excluded)]))
  }
}
