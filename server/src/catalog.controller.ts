import { Controller, Header, HttpCode, Inject, Post } from '@nestjs/common'
import { RoomBody, SoloRoundBody } from './room-dto.js'
import { readMovieId, readParticipantId, readPreference } from './room-input.js'
import { Rooms } from './rooms.js'

@Controller('api/movies')
export class CatalogController {
  constructor(@Inject(Rooms) private readonly rooms: Rooms) {}

  @Post('solo-rounds')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  startSoloRound(@RoomBody(SoloRoundBody) body: SoloRoundBody) {
    const excluded = (body.excludeMovieIds ?? []).map(readMovieId)
    return this.rooms.startSoloRound(readParticipantId(body.requestId), readPreference(body.preference), [...new Set(excluded)])
  }
}
