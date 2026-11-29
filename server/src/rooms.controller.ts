import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Inject, Param, Patch, Post, Put } from '@nestjs/common'
import { bearerHash, readNickname, readParticipantId, readPreference, readRoundId, readStartRoom, readVote, roomCode } from './room-input.js'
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
  start(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.rooms.start(roomCode(code), bearerHash(authorization), readStartRoom(body))
  }

  @Post(':code/restart')
  @HttpCode(200)
  restart(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.rooms.restart(roomCode(code), bearerHash(authorization), readRoundId(body))
  }

  @Put(':code/preferences')
  submitPreference(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @Body() body: unknown) {
    return this.rooms.submitPreference(roomCode(code), bearerHash(authorization), readRoundId(body), readPreference(body))
  }

  @Put(':code/votes/:movieId')
  submitVote(
    @Param('code') code: string,
    @Param('movieId') movieId: string,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: unknown,
  ) {
    return this.rooms.submitVote(roomCode(code), bearerHash(authorization), readRoundId(body), movieId, readVote(body))
  }

  @Delete(':code/round-participants/:participantId')
  removeRoundParticipant(
    @Param('code') code: string,
    @Headers('authorization') authorization: string | undefined,
    @Param('participantId') participantId: string,
    @Body() body: unknown,
  ) {
    return this.rooms.removeRoundParticipant(roomCode(code), bearerHash(authorization), readRoundId(body), readParticipantId(participantId))
  }
}
