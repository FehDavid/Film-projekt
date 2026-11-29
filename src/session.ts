import { selectMovies, type Familiarity, type Movie, type MovieSelection, type Preference } from './catalog'
import type { Vote } from './results'
import type { MovieMetadataById } from '../shared/movie-metadata'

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
    const session = saved ? JSON.parse(saved) : null
    return session?.mode === 'solo' ? session : null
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

export function beginVoting(session: Session, offset = session.offset, selection?: MovieSelection): Session {
  const preference = { ...session.preference, familiarity: session.preference.familiarity ?? 'any' }
  const previousIds = session.stage === 'results' ? session.movies.map(movie => movie.id) : []
  const { movies, expanded, metadata } = selection ?? selectMovies([preference], offset, undefined, previousIds)
  return { ...session, movies, expanded, metadata, offset, stage: 'voting', ballots: {} }
}
