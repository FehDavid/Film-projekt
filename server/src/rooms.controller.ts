import { Controller, Delete, Get, Header, Headers, HttpCode, Inject, Param, Patch, Post, Put } from '@nestjs/common'
import { EmptyRoomBody, JoinByCodeBody, LobbyRemovalBody, NicknameBody, RoomBody, RoundActionBody, RoundPreferenceBody, StartRoomBody, VoteBody } from './room-dto.js'
import { bearerHash, readMovieId, readNickname, readParticipantId, readPreference, readRoundId, readStartRoom,
  readVote, roomCode, tokenHash } from './room-input.js'
import { ROOM_RATE_LIMITS, type RoomRateLimits } from './room-rate-limits.js'
import { RoomSessions } from './room-sessions.js'
import { Rooms } from './rooms.js'

@Controller('api/rooms')
export class RoomsController {
  constructor(
    @Inject(Rooms) private readonly rooms: Rooms,
    @Inject(RoomSessions) private readonly sessions: RoomSessions,
    @Inject(ROOM_RATE_LIMITS) private readonly limits: RoomRateLimits,
  ) {}

  @Post()
  @Header('Cache-Control', 'no-store')
  async create(@Headers('idempotency-key') idempotencyKey: string | undefined, @RoomBody(EmptyRoomBody) _body: EmptyRoomBody) {
    const token = this.sessions.issue('create', idempotencyKey)
    this.limits.admitRoomCreation()
    return { room: await this.rooms.create(tokenHash(token)), token }
  }

  @Get(':code')
  @Header('Cache-Control', 'no-store')
  get(@Param('code') code: string, @Headers('authorization') authorization?: string) {
    return this.rooms.get(roomCode(code), authorization === undefined ? null : bearerHash(authorization))
  }

  @Post('join-by-code')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async joinByCode(@Headers('idempotency-key') idempotencyKey: string | undefined, @RoomBody(JoinByCodeBody) body: JoinByCodeBody) {
    const nickname = readNickname(body)
    const code = await this.rooms.resolveJoinCode(body.joinCode)
    return this.admitGuest(code, idempotencyKey, nickname, body.knownRoomCodes, body.lookupOnly)
  }

  @Post(':code/join')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  async join(@Param('code') code: string, @Headers('idempotency-key') idempotencyKey: string | undefined, @RoomBody(NicknameBody) body: NicknameBody) {
    return this.admitGuest(roomCode(code), idempotencyKey, readNickname(body))
  }

  private async admitGuest(roomId: string, idempotencyKey: string | undefined, nickname: string,
    knownRoomCodes?: string[], lookupOnly = false) {
    const token = this.sessions.issue(`join:${roomId}`, idempotencyKey)
    // A match only identifies the invite. The authenticated GET still verifies membership.
    if (knownRoomCodes?.includes(roomId)) return { resumeCode: roomId }
    if (lookupOnly) return { resumeCode: null }
    return { room: await this.rooms.join(roomId, tokenHash(token), nickname, () => this.limits.admitRoomJoin(roomId)), token }
  }

  @Patch(':code/me')
  rename(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(NicknameBody) body: NicknameBody) {
    return this.rooms.rename(roomCode(code), bearerHash(authorization), readNickname(body))
  }

  @Post(':code/start')
  @HttpCode(200)
  start(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(StartRoomBody) body: StartRoomBody) {
    return this.rooms.start(roomCode(code), bearerHash(authorization), readStartRoom(body))
  }

  @Post(':code/restart')
  @HttpCode(200)
  restart(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(RoundActionBody) body: RoundActionBody) {
    return this.rooms.restart(roomCode(code), bearerHash(authorization), readRoundId(body))
  }

  @Post(':code/presence')
  @HttpCode(204)
  presence(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(EmptyRoomBody) _body: EmptyRoomBody) {
    return this.rooms.touchPresence(roomCode(code), bearerHash(authorization))
  }

  @Post(':code/leave')
  @HttpCode(204)
  leave(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(EmptyRoomBody) _body: EmptyRoomBody) {
    return this.rooms.leave(roomCode(code), bearerHash(authorization))
  }

  @Delete(':code/participants/:participantId')
  removeLobbyParticipant(
    @Param('code') code: string,
    @Headers('authorization') authorization: string | undefined,
    @Param('participantId') participantId: string,
    @RoomBody(LobbyRemovalBody) body: LobbyRemovalBody,
  ) {
    return this.rooms.removeLobbyParticipant(roomCode(code), bearerHash(authorization), body.revision, readParticipantId(participantId))
  }

  @Post(':code/close')
  @HttpCode(200)
  close(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(RoundActionBody) body: RoundActionBody) {
    return this.rooms.closeRound(roomCode(code), bearerHash(authorization), readRoundId(body))
  }

  @Delete(':code')
  @HttpCode(204)
  delete(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(EmptyRoomBody) _body: EmptyRoomBody) {
    return this.rooms.deleteRoom(roomCode(code), bearerHash(authorization))
  }

  @Put(':code/preferences')
  submitPreference(@Param('code') code: string, @Headers('authorization') authorization: string | undefined, @RoomBody(RoundPreferenceBody) body: RoundPreferenceBody) {
    return this.rooms.submitPreference(roomCode(code), bearerHash(authorization), readRoundId(body), readPreference(body))
  }

  @Put(':code/votes/:movieId')
  submitVote(
    @Param('code') code: string,
    @Param('movieId') movieId: string,
    @Headers('authorization') authorization: string | undefined,
    @RoomBody(VoteBody) body: VoteBody,
  ) {
    return this.rooms.submitVote(roomCode(code), bearerHash(authorization), readRoundId(body), readMovieId(movieId), readVote(body))
  }

  @Delete(':code/round-participants/:participantId')
  removeRoundParticipant(
    @Param('code') code: string,
    @Headers('authorization') authorization: string | undefined,
    @Param('participantId') participantId: string,
    @RoomBody(RoundActionBody) body: RoundActionBody,
  ) {
    return this.rooms.removeRoundParticipant(roomCode(code), bearerHash(authorization), readRoundId(body), readParticipantId(participantId))
  }
}
