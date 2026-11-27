import { Body, Controller, Header, HttpCode, Inject, Post } from '@nestjs/common'
import { readParticipantId, readPreference, RoomError } from './room-input.js'
import { Rooms } from './rooms.js'

@Controller('api/movies')
export class CatalogController {
  constructor(@Inject(Rooms) private readonly rooms: Rooms) {}

  @Post('solo-rounds')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  startSoloRound(@Body() body: unknown) {
    if (!body || typeof body !== 'object' || !('requestId' in body) || !('preference' in body) ||
      typeof body.requestId !== 'string') throw new RoomError('INVALID_INPUT')
    return this.rooms.startSoloRound(readParticipantId(body.requestId), readPreference(body.preference))
  }
}
