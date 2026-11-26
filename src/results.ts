import type { Movie } from './catalog'

export const votes = {
  watch: 'Megnézném',
  maybe: 'Talán',
  skip: 'Most kihagynám',
  seen: 'Már láttam',
} as const

export type Vote = keyof typeof votes

export interface Ballot {
  name: string
  votes: Record<string, Vote>
}

export interface MovieResult {
  movie: Movie
  counts: Record<Vote, number>
  details: { name: string; vote: Vote }[]
}

interface RoundResult {
  completed: number
  leaders: MovieResult[]
  runnerUp?: MovieResult
  kind: 'empty' | 'tie' | 'partial' | 'winner'
}

function openCount(result: MovieResult): number {
  return result.counts.watch + result.counts.maybe
}

function compareResults(a: MovieResult, b: MovieResult): number {
  return openCount(b) - openCount(a) || b.counts.watch - a.counts.watch
}

export function getResults(movies: Movie[], ballots: Ballot[]): RoundResult {
  const completeBallots = ballots.filter((ballot) =>
    movies.every((movie) => Object.hasOwn(votes, ballot.votes[movie.id])),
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
  }).sort(compareResults)

  const [leader, runnerUp] = ranked
  if (!leader || openCount(leader) === 0) return { completed, leaders: [], kind: 'empty' }

  const leaders = ranked.filter((result) => compareResults(leader, result) === 0)
  if (leaders.length > 1) return { completed, leaders, kind: 'tie' }
  if (openCount(leader) === completed) return { completed, leaders, kind: 'winner' }
  return { completed, leaders, kind: 'partial', ...(runnerUp && { runnerUp }) }
}
