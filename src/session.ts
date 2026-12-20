import type { MovieMetadataById } from '../shared/movie-metadata'
import { isMovieId, movieEntry } from '../shared/movie-id'
import { isFamiliarity, isGenre, isMovie, isMovieMetadataById, isRecord } from './movie-data'
import { recentMovieLimit, roundSize, type Familiarity, type Movie, type MovieSelection, type Preference } from './movie-types'
import { votes, type Vote } from './results'

export type PlayMode = 'solo' | 'group'
type Stage = 'genres' | 'familiarity' | 'voting' | 'results'

export interface Session {
  mode: 'solo'
  stage: Stage
  preference: Omit<Preference, 'familiarity'> & { familiarity: Familiarity | null }
  movies: Movie[]
  ballots: Record<string, Vote>
  expanded: boolean
  offset: number
  metadata?: MovieMetadataById
}

const storageKey = 'ma-nalam-film-session-v1'
const recentKey = 'ma-nalam-film-recent-v1'

// Keep five rounds of IDs in this tab, independently of the current ballot.
function readSoloHistory(): string[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(recentKey) ?? '[]')
    if (Array.isArray(saved) && saved.length <= recentMovieLimit && saved.every(isMovieId)) return saved
  } catch { /* Storage may be disabled. The current round is still available. */ }
  return []
}

export function recentSoloMovieIds(current: readonly Movie[] = []): string[] {
  return [...new Set([...current.map(movie => movie.id), ...readSoloHistory()])].slice(0, recentMovieLimit)
}

function isSession(value: unknown): value is Session {
  if (!isRecord(value) || value.mode !== 'solo') return false
  const { stage, preference, movies, ballots, metadata, expanded, offset } = value
  if (stage !== 'genres' && stage !== 'familiarity' && stage !== 'voting' && stage !== 'results') return false
  if (!isRecord(preference) || !Array.isArray(preference.genres) || preference.genres.length > 3
    || !preference.genres.every(isGenre) || new Set(preference.genres).size !== preference.genres.length
    || (preference.familiarity !== null && !isFamiliarity(preference.familiarity))) return false
  if (!Array.isArray(movies) || movies.length > roundSize || !movies.every(isMovie) || !isRecord(ballots)
    || (metadata !== undefined && !isMovieMetadataById(metadata)) || typeof expanded !== 'boolean'
    || typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) return false

  const voteCount = Object.keys(ballots).length
  if (stage === 'genres' || stage === 'familiarity') {
    return movies.length === 0 && voteCount === 0 && (stage === 'genres' || preference.genres.length > 0)
  }
  if (!preference.genres.length || preference.familiarity === null || !movies.length
    || new Set(movies.map(movie => movie.id)).size !== movies.length) return false
  if (stage === 'voting' ? voteCount >= movies.length : voteCount !== movies.length) return false
  return movies.slice(0, voteCount).every(({ id }) => {
    const vote = movieEntry(ballots, id)
    return typeof vote === 'string' && Object.hasOwn(votes, vote)
  })
}

export function newSession(): Session {
  return {
    mode: 'solo', stage: 'genres',
    preference: { genres: [], familiarity: null },
    movies: [], ballots: {}, expanded: false, offset: 0,
  }
}

export function loadSession(): Session | null {
  try {
    const saved = sessionStorage.getItem(storageKey)
    const session: unknown = saved ? JSON.parse(saved) : null
    return isSession(session) ? session : null
  } catch {
    return null
  }
}

export function saveSession(session: Session | null) {
  try {
    if (session) sessionStorage.setItem(storageKey, JSON.stringify(session))
    else sessionStorage.removeItem(storageKey)
  } catch {
    return
  }
}

export async function beginVoting(session: Session, offset = session.offset, selection?: MovieSelection): Promise<Session> {
  if (!selection) throw new Error('Selection unavailable')
  const { movies, expanded, metadata } = selection
  const history = [...movies.map(movie => movie.id), ...readSoloHistory()].slice(0, recentMovieLimit)
  try { sessionStorage.setItem(recentKey, JSON.stringify(history)) } catch { /* Optional history. */ }
  return { ...session, movies, expanded, metadata, offset, stage: 'voting', ballots: {} }
}
