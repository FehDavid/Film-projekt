import type { Pool } from 'pg'
import type { RoomSnapshot, RoundSnapshot } from '../../shared/rooms.js'
import { getResults, type Ballot } from '../../src/results.js'
import type { MovieMetadataStore } from './movie-metadata.js'
import { RoomError } from './room-input.js'

type SnapshotRow = Omit<RoomSnapshot, 'inviteUrl' | 'round' | 'joinCode'> & {
  joinCode: string | null
  round: Omit<RoundSnapshot, 'result'> | null
  ballots: Ballot[] | null
}

export async function readRoomSnapshot(
  db: Pick<Pool, 'query'>, code: string, hash: string | null,
  publicOrigin: string, store: Pick<MovieMetadataStore, 'list'>,
): Promise<RoomSnapshot> {
  const { rows: [row] } = await db.query<SnapshotRow>(
    `SELECT room.code, room.join_code AS "joinCode", room.stage, room.revision,
       COALESCE(roster.participants, '[]'::json) AS participants,
       CASE WHEN viewer.id IS NOT NULL THEN json_build_object(
         'id', viewer.id, 'nickname', viewer.nickname, 'role', viewer.role
       ) END AS viewer,
       round.id AS "roundId",
       CASE WHEN round_viewer.participant_id IS NOT NULL THEN json_build_object(
         'participants', COALESCE(round_roster.participants, '[]'::json),
         'myPreference', CASE WHEN round_viewer.removed_at IS NULL AND round_viewer.genres IS NOT NULL THEN
           json_build_object('genres', round_viewer.genres, 'familiarity', round_viewer.familiarity)
         END,
         'movies', COALESCE(movie_list.movies, '[]'::jsonb),
         'expanded', round.expanded AND round_viewer.removed_at IS NULL,
         'viewerRemoved', round_viewer.removed_at IS NOT NULL,
         'voting', CASE WHEN room.stage = 'movies' AND round_viewer.removed_at IS NULL THEN
           json_build_object('nextMovieId', movie_list.next_movie_id,
             'completed', round_roster.completed, 'total', round_roster.total)
         END
       ) END AS round,
       ballot_list.ballots
     FROM film_app.rooms AS room
     LEFT JOIN film_app.participants AS viewer
       ON viewer.room_id = room.id AND viewer.token_hash = $2 AND viewer.left_at IS NULL
     LEFT JOIN film_app.rounds AS round
       ON round.room_id = room.id AND round.superseded_at IS NULL AND viewer.id IS NOT NULL
     LEFT JOIN film_app.round_participants AS round_viewer
       ON round_viewer.round_id = round.id AND round_viewer.participant_id = viewer.id
     LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object(
         'id', member.id, 'nickname', member.nickname, 'role', member.role
       ) ORDER BY (member.role = 'host') DESC, member.joined_at, member.id) AS participants
       FROM film_app.participants AS member
       WHERE member.room_id = room.id AND member.nickname IS NOT NULL AND member.left_at IS NULL
         AND viewer.id IS NOT NULL AND round_viewer.removed_at IS NULL
     ) AS roster ON true
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(candidate.movie ORDER BY candidate.position) AS movies,
         (array_agg(candidate.movie_id ORDER BY candidate.position)
           FILTER (WHERE ballot.movie_id IS NULL))[1] AS next_movie_id,
         count(*) AS movie_count
       FROM film_app.round_movies AS candidate
       LEFT JOIN film_app.round_votes AS ballot
         ON ballot.round_id = candidate.round_id AND ballot.movie_id = candidate.movie_id
           AND ballot.participant_id = round_viewer.participant_id
       WHERE candidate.round_id = round.id AND room.stage = 'movies'
         AND round_viewer.participant_id IS NOT NULL AND round_viewer.removed_at IS NULL
     ) AS movie_list ON true
     LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object(
         'id', member.id, 'nickname', member.nickname, 'role', member.role,
         'submitted', entry.genres IS NOT NULL, 'removed', entry.removed_at IS NOT NULL,
         'voteCompleted', ballot.completed
       ) ORDER BY (member.role = 'host') DESC, member.joined_at, member.id) AS participants,
         count(*) FILTER (WHERE ballot.completed)::int AS completed,
         count(*) FILTER (WHERE entry.removed_at IS NULL)::int AS total
       FROM film_app.round_participants AS entry
       JOIN film_app.participants AS member ON member.id = entry.participant_id
       LEFT JOIN LATERAL (
         SELECT movie_list.movie_count > 0 AND count(*) = movie_list.movie_count AS completed
         FROM film_app.round_votes AS vote
         WHERE vote.round_id = entry.round_id AND vote.participant_id = entry.participant_id
           AND entry.removed_at IS NULL AND room.stage = 'movies'
       ) AS ballot ON true
       WHERE entry.round_id = round.id
         AND round_viewer.participant_id IS NOT NULL AND round_viewer.removed_at IS NULL
     ) AS round_roster ON true
     LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object('name', entry.nickname, 'votes', entry.votes)
         ORDER BY (entry.role = 'host') DESC, entry.joined_at, entry.id) AS ballots
       FROM (
         SELECT member.id, member.nickname, member.role, member.joined_at,
           json_object_agg(ballot.movie_id, ballot.vote) AS votes
         FROM film_app.round_participants AS voter
         JOIN film_app.participants AS member ON member.id = voter.participant_id
         JOIN film_app.round_votes AS ballot
           ON ballot.round_id = voter.round_id AND ballot.participant_id = voter.participant_id
         WHERE voter.round_id = round.id AND voter.removed_at IS NULL
           AND round_roster.total > 0 AND round_roster.completed = round_roster.total
         GROUP BY member.id
       ) AS entry
     ) AS ballot_list ON true
     WHERE room.code = $1 AND room.expires_at > clock_timestamp()`,
    [code, hash],
  )
  if (!row) throw new RoomError('ROOM_NOT_FOUND')
  const { round, ballots, joinCode, ...room } = row
  if (hash !== null && !room.viewer) throw new RoomError('AUTH_REQUIRED')

  const invite = new URL('/', publicOrigin)
  invite.searchParams.set('room', room.code)
  const metadata = round?.movies.length ? await store.list(round.movies.map(movie => movie.id), db) : undefined
  return {
    ...room,
    ...(room.viewer?.role === 'host' && joinCode ? { joinCode } : {}),
    round: round && { ...round, ...(metadata && Object.keys(metadata).length ? { metadata } : {}),
      result: ballots === null ? null : getResults(round.movies, ballots) },
    inviteUrl: invite.toString(),
  }
}
