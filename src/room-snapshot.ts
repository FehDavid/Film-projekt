import { roomCodePattern, type RoomErrorCode, type RoomSnapshot, type RoomStage, type RoundSnapshot } from '../shared/rooms'
import type { Movie } from './movie-types'
import { isMovieId, movieEntry } from '../shared/movie-id'
import { isFamiliarity, isGenre, isMovie, isMovieMetadataById, isRecord } from './movie-data'
import { votes, type Vote } from './results'

const roomStages = new Set<unknown>(['lobby', 'genres', 'movies', 'closed'] satisfies RoomStage[])
const roomCodes = new Set<unknown>([
  'AUTH_REQUIRED', 'INVALID_INPUT', 'ROOM_NOT_FOUND', 'ROOM_FULL', 'ROOM_STARTED', 'ROOM_CHANGED', 'HOST_ONLY',
  'NOT_ENOUGH_MOVIES', 'NOT_ENOUGH_PARTICIPANTS', 'PREFERENCES_LOCKED', 'PARTICIPANT_REMOVED',
  'PARTICIPANT_NOT_REMOVABLE', 'VOTING_NOT_OPEN', 'MOVIE_NOT_IN_ROUND', 'VOTE_OUT_OF_ORDER', 'VOTE_CONFLICT',
  'TOKEN_CONFLICT', 'RATE_LIMITED', 'SERVICE_UNAVAILABLE',
] satisfies RoomErrorCode[])
const resultKinds = new Set<unknown>(['empty', 'tie', 'partial', 'winner'])
const voteNames = Object.keys(votes) as Vote[]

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
  return isRecord(value) && Array.isArray(value.genres) && value.genres.every(isGenre) && isFamiliarity(value.familiarity)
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
    && (value.metadata === undefined || isMovieMetadataById(value.metadata))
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
  return isRecord(value) && typeof value.code === 'string' && roomCodePattern.test(value.code)
    && (value.joinCode === undefined || (typeof value.joinCode === 'string' && /^[A-Z]{4}$/.test(value.joinCode)))
    && roomStages.has(value.stage) && isCount(value.revision)
    && Array.isArray(value.participants) && value.participants.every(participant => isMember(participant))
    && (value.viewer === null || isMember(value.viewer, true))
    && (value.roundId === null || (typeof value.roundId === 'string' && value.roundId.length > 0))
    && (value.round === null || isRound(value.round)) && isInviteUrl(value.inviteUrl, value.code)
}

function sameList<T>(a: T[], b: T[], equal: (left: T, right: T) => boolean) {
  return a === b || (a.length === b.length && a.every((item, i) => equal(item, b[i])))
}

function sameMember(a: RoomSnapshot['viewer'], b: RoomSnapshot['viewer']) {
  return a?.id === b?.id && a?.role === b?.role && a?.nickname === b?.nickname
}

function sameMovie(a: Movie, b: Movie) {
  return a.id === b.id && a.title === b.title && a.year === b.year && a.duration === b.duration
    && a.familiarity === b.familiarity && a.synopsis === b.synopsis && sameList(a.genres, b.genres, Object.is)
}

function sameResult(a: RoundSnapshot['result'], b: RoundSnapshot['result']) {
  if (!a || !b) return a === b
  return a.kind === b.kind && a.completed === b.completed && a.cutoffTied === b.cutoffTied
    && sameList(a.shortlist, b.shortlist, (left, right) =>
      left.rank === right.rank && sameMovie(left.movie, right.movie)
      && voteNames.every(vote => left.counts[vote] === right.counts[vote])
      && sameList(left.details, right.details, (x, y) => x.name === y.name && x.vote === y.vote))
}

function sameMetadata(a: RoundSnapshot['metadata'], b: RoundSnapshot['metadata']) {
  if (!a || !b || a === b) return a === b
  const ids = Object.keys(a)
  return ids.length === Object.keys(b).length && ids.every(id => {
    const x = a[id], y = movieEntry(b, id)
    return y !== undefined && x.posterUrl === y.posterUrl && x.imdbRating === y.imdbRating && x.pending === y.pending
  })
}

function reconcileRound(current: RoundSnapshot | null, next: RoundSnapshot | null) {
  if (!current || !next || current === next) return next
  if (!sameList(current.participants, next.participants, (a, b) => sameMember(a, b)
    && a.submitted === b.submitted && a.removed === b.removed && a.voteCompleted === b.voteCompleted)) return next

  const a = current.myPreference, b = next.myPreference
  if (current.viewerRemoved === next.viewerRemoved && current.expanded === next.expanded
    && current.voting?.nextMovieId === next.voting?.nextMovieId
    && current.voting?.completed === next.voting?.completed && current.voting?.total === next.voting?.total
    && (a === b || (a && b && a.familiarity === b.familiarity && sameList(a.genres, b.genres, Object.is)))
    && sameMetadata(current.metadata, next.metadata) && sameList(current.movies, next.movies, sameMovie)
    && sameResult(current.result, next.result)) return current
  return { ...next, participants: current.participants }
}

// Rejected reads must not acknowledge a pending sync. Identical reads can acknowledge it
// without replacing React state. Movie metadata can arrive independently of the revision.
export function reconcileRoomSnapshot(current: RoomSnapshot | null, next: RoomSnapshot): RoomSnapshot | undefined {
  if (!current) return next
  if (current.code !== next.code || current.revision > next.revision || (current.viewer && !next.viewer)) return
  const participants = sameList(current.participants, next.participants, sameMember)
    ? current.participants : next.participants
  const round = current.roundId === next.roundId ? reconcileRound(current.round, next.round) : next.round
  if (current.revision === next.revision && current.stage === next.stage && current.roundId === next.roundId
    && current.joinCode === next.joinCode && current.inviteUrl === next.inviteUrl && sameMember(current.viewer, next.viewer)
    && participants === current.participants && round === current.round) return current
  return participants === next.participants && round === next.round ? next : { ...next, participants, round }
}
