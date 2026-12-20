import { movieEntry } from '../shared/movie-id.js'
import type { MovieMetadataById } from '../shared/movie-metadata.js'
import type { Movie } from './movie-types.js'

export const votes = {
  watch: 'Megnézném',
  maybe: 'Talán',
  skip: 'Most kihagynám',
  seen: 'Már láttam',
} as const

export type Vote = keyof typeof votes
export const voteOptions = Object.keys(votes) as Vote[]

export interface Ballot {
  name: string
  votes: Record<string, Vote>
}

interface MovieResult {
  movie: Movie
  counts: Record<Vote, number>
  details: { name: string; vote: Vote }[]
}

export interface RankedMovieResult extends MovieResult {
  rank: number
}

export interface RoundResult {
  completed: number
  shortlist: RankedMovieResult[]
  cutoffTied: boolean
  kind: 'empty' | 'tie' | 'partial' | 'winner'
}

// Only reorder the displayed films. Votes still determine the shortlist and shared ranks.
export function orderForDisplay(shortlist: readonly RankedMovieResult[], metadata: MovieMetadataById) {
  const rating = (entry: RankedMovieResult) => movieEntry(metadata, entry.movie.id)?.imdbRating ?? -1
  return [...shortlist].sort((a, b) => a.rank - b.rank || rating(b) - rating(a))
}

function openCount(result: MovieResult): number {
  return result.counts.watch + result.counts.maybe
}

function compareResults(a: MovieResult, b: MovieResult): number {
  return openCount(b) - openCount(a) || b.counts.watch - a.counts.watch
}

export function getResults(movies: Movie[], ballots: Ballot[]): RoundResult {
  const completeBallots = ballots.filter((ballot) =>
    movies.every(({ id }) => Object.hasOwn(ballot.votes, id) && Object.hasOwn(votes, ballot.votes[id])),
  )
  const completed = completeBallots.length
  const ranked = movies.map((movie) => {
    const counts = { watch: 0, maybe: 0, skip: 0, seen: 0 }
    const details = completeBallots.map((ballot) => {
      const vote = ballot.votes[movie.id]
      counts[vote]++
      return { name: ballot.name, vote }
    })
    return { movie, counts, details }
  }).filter(result => openCount(result) > 0).sort(compareResults)

  const shortlist: RankedMovieResult[] = []
  for (const result of ranked.slice(0, 3)) {
    const previous = shortlist.at(-1)
    const rank = previous && compareResults(previous, result) === 0 ? previous.rank : shortlist.length + 1
    shortlist.push({ ...result, rank })
  }

  const [leader, second, third, fourth] = ranked
  const summary = { completed, shortlist, cutoffTied: !!(third && fourth && compareResults(third, fourth) === 0) }
  if (!leader) return { ...summary, kind: 'empty' }
  if (second && compareResults(leader, second) === 0) return { ...summary, kind: 'tie' }
  return { ...summary, kind: openCount(leader) === completed ? 'winner' : 'partial' }
}
