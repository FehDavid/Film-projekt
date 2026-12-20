import type { PoolClient } from 'pg'
import type { RoomStage } from '../../shared/rooms.js'
import type { Vote } from '../../src/results.js'
import { RoomError } from './room-input.js'

type VotingRoom = { id: string; stage: RoomStage }

interface VoteContext {
  currentRound: boolean
  participantId: string | null
  removed: boolean
  movies: { movieId: string; vote: Vote | null }[]
}

async function readVoteContext(client: PoolClient, room: VotingRoom, hash: string, roundId: string) {
  const { rows: [context] } = await client.query<VoteContext>(
    `SELECT round.id IS NOT NULL AS "currentRound", entry.participant_id AS "participantId",
       entry.removed_at IS NOT NULL AS removed,
       COALESCE((
         SELECT json_agg(json_build_object('movieId', candidate.movie_id, 'vote', ballot.vote)
           ORDER BY candidate.position)
         FROM film_app.round_movies AS candidate
         LEFT JOIN film_app.round_votes AS ballot
           ON ballot.round_id = candidate.round_id AND ballot.movie_id = candidate.movie_id
             AND ballot.participant_id = entry.participant_id
         WHERE candidate.round_id = entry.round_id
       ), '[]'::json) AS movies
     FROM film_app.participants AS member
     JOIN film_app.rooms AS room ON room.id = member.room_id
     LEFT JOIN film_app.rounds AS round
       ON round.room_id = room.id AND round.id = $3 AND round.superseded_at IS NULL
     LEFT JOIN film_app.round_participants AS entry
       ON entry.round_id = round.id AND entry.participant_id = member.id
     WHERE room.id = $1 AND member.token_hash = $2 AND member.left_at IS NULL
       AND room.expires_at > clock_timestamp()`,
    [room.id, hash, roundId],
  )
  if (!context) throw new RoomError('AUTH_REQUIRED')
  if (!context.currentRound) throw new RoomError('ROOM_CHANGED')
  if (room.stage !== 'movies') throw new RoomError('VOTING_NOT_OPEN')
  if (!context.participantId) throw new RoomError('AUTH_REQUIRED')
  if (context.removed) throw new RoomError('PARTICIPANT_REMOVED')
  return { participantId: context.participantId, movies: context.movies }
}

export async function recordVote(
  client: PoolClient, room: VotingRoom, hash: string, roundId: string, movieId: string, vote: Vote,
): Promise<boolean | 'member-only'> {
  // Read after acquiring the lock so a queued request sees the preceding commit.
  const { participantId, movies } = await readVoteContext(client, room, hash, roundId)
  const movie = movies.find(candidate => candidate.movieId === movieId)
  if (!movie) throw new RoomError('MOVIE_NOT_IN_ROUND')
  if (movie.vote === vote) return false
  if (movie.vote !== null) throw new RoomError('VOTE_CONFLICT')
  if (movies.find(candidate => candidate.vote === null) !== movie) {
    throw new RoomError('VOTE_OUT_OF_ORDER')
  }

  await client.query(
    `INSERT INTO film_app.round_votes (round_id, participant_id, movie_id, vote)
     VALUES ($1, $2, $3, $4)`,
    [roundId, participantId, movie.movieId, vote],
  )
  // Only finishing the ballot changes another player's view.
  return movies.some(candidate => candidate !== movie && candidate.vote === null) ? 'member-only' : true
}
