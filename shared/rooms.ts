import type { Movie, Preference } from '../src/catalog.js'
import type { RoundResult } from '../src/results.js'
import type { MovieMetadataById } from './movie-metadata.js'

export const knownRoomCodeLimit = 64
export const roomCodePattern = /^[a-zA-Z0-9_-]{1,64}$/

export type RoomStage = 'lobby' | 'genres' | 'movies' | 'closed'
export type RoomRole = 'host' | 'guest'

export interface RoomParticipant {
  id: string
  nickname: string
  role: RoomRole
}

export interface RoundParticipant extends RoomParticipant {
  submitted: boolean
  removed: boolean
  voteCompleted: boolean
}

export interface StartRoomRequest {
  participantIds?: string[]
  revision: number
}

export interface RoundSnapshot {
  participants: RoundParticipant[]
  myPreference: Preference | null
  movies: Movie[]
  metadata?: MovieMetadataById
  expanded: boolean
  viewerRemoved: boolean
  voting: {
    nextMovieId: string | null
    completed: number
    total: number
  } | null
  result: RoundResult | null
}

export interface RoomSnapshot {
  code: string
  joinCode?: string
  stage: RoomStage
  revision: number
  participants: RoomParticipant[]
  viewer: Omit<RoomParticipant, 'nickname'> & { nickname: string | null } | null
  roundId: string | null
  round: RoundSnapshot | null
  inviteUrl: string
}

export type RoomErrorCode =
  | 'AUTH_REQUIRED'
  | 'INVALID_INPUT'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'ROOM_STARTED'
  | 'ROOM_CHANGED'
  | 'HOST_ONLY'
  | 'NOT_ENOUGH_MOVIES'
  | 'NOT_ENOUGH_PARTICIPANTS'
  | 'PREFERENCES_LOCKED'
  | 'PARTICIPANT_REMOVED'
  | 'PARTICIPANT_NOT_REMOVABLE'
  | 'VOTING_NOT_OPEN'
  | 'MOVIE_NOT_IN_ROUND'
  | 'VOTE_OUT_OF_ORDER'
  | 'VOTE_CONFLICT'
  | 'TOKEN_CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
