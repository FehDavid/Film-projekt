import type { MovieMetadataById } from '../shared/movie-metadata.js'

export const genres = {
  horror: 'Horror',
  comedy: 'Vígjáték',
  thriller: 'Thriller',
  scifi: 'Sci-fi',
  action: 'Akció',
  adventure: 'Kaland',
  crime: 'Krimi',
  drama: 'Dráma',
  romance: 'Romantikus',
  fantasy: 'Fantasy',
  animation: 'Animáció',
  documentary: 'Dokumentumfilm',
}

export type Genre = keyof typeof genres
export type Familiarity = 'known' | 'hidden' | 'any'

export interface Preference {
  genres: Genre[]
  familiarity: Familiarity
}

export interface Movie {
  id: string
  title: string
  year: number
  duration: number | null
  genres: Genre[]
  familiarity: Exclude<Familiarity, 'any'>
  synopsis: string
}

export const roundSize = 10
export const recentMovieLimit = 5 * roundSize

export interface MovieSelection {
  metadata?: MovieMetadataById
  movies: Movie[]
  expanded: boolean
}
