import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common'
import { bearerHash, readNickname, roomCode } from './room-input.js'
import { Rooms } from './rooms.js'

@Controller('api/rooms')
export class RoomsController {
  constructor(@Inject(Rooms) private readonly rooms: Rooms) {}

  @Post()
  create(@Headers('authorization') authorization?: string) {
    return this.rooms.create(bearerHash(authorization))
  }

  @Get(':code')
  @Header('Cache-Control', 'no-store')
  get(@Param('code') code: string, @Headers('authorization') authorization?: string) {
    return this.rooms.get(roomCode(code), authorization === undefined ? null : bearerHash(authorization))
  }

  @Post(':code/join')
  @HttpCode(200)
  join(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.rooms.join(roomCode(code), bearerHash(authorization), readNickname(body))
  }

  @Patch(':code/me')
  rename(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.rooms.rename(roomCode(code), bearerHash(authorization), readNickname(body))
  }

  @Post(':code/start')
  @HttpCode(200)
  start(@Param('code') code: string, @Headers('authorization') authorization?: string) {
    return this.rooms.start(roomCode(code), bearerHash(authorization))
  }
}
