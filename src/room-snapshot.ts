import type { RoomErrorCode, RoomSnapshot, RoomStage } from '../shared/rooms'
import { genres } from './catalog'
import { isMovie, isMovieId, isRecord } from './movie-api'
import { votes } from './results'

const roomStages = new Set<unknown>(['lobby', 'genres', 'movies', 'closed'] satisfies RoomStage[])
const roomCodes = new Set<unknown>([
  'AUTH_REQUIRED', 'INVALID_INPUT', 'ROOM_NOT_FOUND', 'ROOM_FULL', 'ROOM_STARTED', 'ROOM_CHANGED', 'HOST_ONLY',
  'NOT_ENOUGH_PARTICIPANTS', 'ROUND_NOT_STARTED', 'PREFERENCES_LOCKED', 'PARTICIPANT_REMOVED',
  'PARTICIPANT_NOT_REMOVABLE', 'VOTING_NOT_OPEN', 'MOVIE_NOT_IN_ROUND', 'VOTE_OUT_OF_ORDER', 'VOTE_CONFLICT',
  'TOKEN_CONFLICT', 'RATE_LIMITED', 'SERVICE_UNAVAILABLE',
] satisfies RoomErrorCode[])
const resultKinds = new Set<unknown>(['empty', 'tie', 'partial', 'winner'])
const voteNames = Object.keys(votes)

export function readRoomErrorCode(value: unknown): RoomErrorCode {
  return isRecord(value) && roomCodes.has(value.code) ? value.code as RoomErrorCode : 'SERVICE_UNAVAILABLE'
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isMember(value: unknown, allowUnnamed = false): value is Record<string, unknown> {
  return isRecord(value) && typeof value.id === 'string' && value.id.length > 0
    && (typeof value.nickname === 'string' || (allowUnnamed && value.nickname === null))
    && (value.role === 'host' || value.role === 'guest')
}

function isPreference(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.genres)
    && value.genres.every(genre => typeof genre === 'string' && Object.hasOwn(genres, genre))
    && (value.familiarity === 'known' || value.familiarity === 'hidden' || value.familiarity === 'any')
}

function isMetadata(value: unknown): boolean {
  return isRecord(value) && Object.entries(value).every(([id, entry]) =>
    isMovieId(id) && isRecord(entry) && (entry.posterUrl === null || typeof entry.posterUrl === 'string')
    && (entry.imdbRating === null || (typeof entry.imdbRating === 'number' && Number.isFinite(entry.imdbRating)))
    && (entry.pending === undefined || typeof entry.pending === 'boolean'),
  )
}

function isRankedMovie(value: unknown): boolean {
  if (!isRecord(value) || !isMovie(value.movie) || !isCount(value.rank)) return false
  const { counts, details } = value
  return isRecord(counts) && voteNames.every(vote => isCount(counts[vote])) && Array.isArray(details)
    && details.every(detail => isRecord(detail) && typeof detail.name === 'string'
      && typeof detail.vote === 'string' && Object.hasOwn(votes, detail.vote))
}

function isResult(value: unknown): boolean {
  return isRecord(value) && isCount(value.completed) && typeof value.cutoffTied === 'boolean'
    && resultKinds.has(value.kind) && Array.isArray(value.shortlist) && value.shortlist.every(isRankedMovie)
}

function isVoting(value: unknown): boolean {
  return isRecord(value) && (value.nextMovieId === null || isMovieId(value.nextMovieId))
    && isCount(value.completed) && isCount(value.total)
}

function isRound(value: unknown): boolean {
  return isRecord(value) && Array.isArray(value.participants)
    && value.participants.every(participant => isMember(participant) && typeof participant.submitted === 'boolean'
      && typeof participant.removed === 'boolean' && typeof participant.voteCompleted === 'boolean')
    && (value.myPreference === null || isPreference(value.myPreference))
    && Array.isArray(value.movies) && value.movies.every(isMovie)
    && (value.metadata === undefined || isMetadata(value.metadata))
    && typeof value.expanded === 'boolean' && typeof value.viewerRemoved === 'boolean'
    && (value.voting === null || isVoting(value.voting)) && (value.result === null || isResult(value.result))
}

function isInviteUrl(value: unknown, code: string): boolean {
  if (typeof value !== 'string') return false
  try {
    const invite = new URL(value)
    return (invite.protocol === 'https:' || invite.protocol === 'http:')
      && !invite.username && !invite.password && invite.searchParams.get('room') === code
  } catch {
    return false
  }
}

export function isRoomSnapshot(value: unknown): value is RoomSnapshot {
  return isRecord(value) && typeof value.code === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value.code)
    && roomStages.has(value.stage) && isCount(value.revision)
    && Array.isArray(value.participants) && value.participants.every(participant => isMember(participant))
    && (value.viewer === null || isMember(value.viewer, true))
    && (value.roundId === null || (typeof value.roundId === 'string' && value.roundId.length > 0))
    && (value.round === null || isRound(value.round)) && isInviteUrl(value.inviteUrl, value.code)
}
