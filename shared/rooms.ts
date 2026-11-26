export type RoomStage = 'lobby' | 'genres'
export type RoomRole = 'host' | 'guest'

export interface RoomParticipant {
  id: string
  nickname: string
  role: RoomRole
}

export interface RoomSnapshot {
  code: string
  stage: RoomStage
  revision: number
  participants: RoomParticipant[]
  viewer: Omit<RoomParticipant, 'nickname'> & { nickname: string | null } | null
  roundId: string | null
  inviteUrl: string
}

export type RoomErrorCode =
  | 'AUTH_REQUIRED'
  | 'INVALID_INPUT'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_STARTED'
  | 'HOST_ONLY'
  | 'NOT_ENOUGH_PARTICIPANTS'
  | 'TOKEN_CONFLICT'
  | 'SERVICE_UNAVAILABLE'
