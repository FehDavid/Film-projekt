import { movieSeriesKey } from '../shared/movie-series.js'
import type { Movie } from './movie-types.js'

type Edge = { to: number; reverse: number; capacity: number }

function connect(graph: Edge[][], from: number, to: number, capacity = 1) {
  graph[from].push({ to, reverse: graph[to].length, capacity })
  graph[to].push({ to: from, reverse: graph[from].length - 1, capacity: 0 })
}

// Each path adds one film. Reverse edges can move earlier picks to other slots
// or release a full familiarity quota without changing the size of the draw.
function augment(graph: Edge[][], source: number, sink: number): boolean {
  const back = new Array<Edge | undefined>(graph.length)
  const queue = [source]
  for (let head = 0; head < queue.length; head++) {
    for (const edge of graph[queue[head]]) {
      if (!edge.capacity || edge.to === source || back[edge.to]) continue
      back[edge.to] = graph[edge.to][edge.reverse]
      if (edge.to !== sink) {
        queue.push(edge.to)
        continue
      }
      for (let node = sink; node !== source;) {
        const reverse = back[node]!
        reverse.capacity++
        graph[reverse.to][reverse.reverse].capacity--
        node = reverse.to
      }
      return true
    }
  }
  return false
}

type Slot = { index: number; pool: readonly Movie[] }

function* preferredMovies(pool: readonly Movie[], recent: ReadonlyMap<string, number>) {
  const repeats: Movie[] = []
  for (const movie of pool) {
    if (recent.has(movie.id)) repeats.push(movie)
    else yield movie
  }
  yield* repeats.sort((a, b) => recent.get(b.id)! - recent.get(a.id)!)
}

// For a quota of k, at most k-1 other slots can use films of that familiarity.
// The first k distinct options therefore always contain a usable substitute.
function slotOptions(pool: readonly Movie[], known: number, hidden: number, recent: ReadonlyMap<string, number>) {
  const left = { known, hidden }
  const options = new Map<string, Movie>()
  for (const movie of preferredMovies(pool, recent)) {
    if (!left[movie.familiarity] || options.has(movie.id)) continue
    left[movie.familiarity]--
    options.set(movie.id, movie)
    if (!left.known && !left.hidden) break
  }
  return [...options.values()]
}

// Only run after the greedy draw misses a quota. The pools are already
// shuffled and filtered for eligibility, including the animation rule.
export function allocateMovies(
  order: readonly Slot[], knownTarget: number, recent: ReadonlyMap<string, number>,
): Movie[] | undefined {
  const size = order.length
  const demand = new Map<readonly Movie[], number>()
  for (const { pool } of order) {
    const count = (demand.get(pool) ?? 0) + 1
    if (pool.length < count) return
    demand.set(pool, count)
  }

  const ids = new Map<string, number>()
  const candidates: Movie[] = []
  const options = new Map<readonly Movie[], Movie[]>()
  let known = 0
  for (const [pool, count] of demand) {
    const films = slotOptions(pool, knownTarget, size - knownTarget, recent)
    if (films.length < count) return
    options.set(pool, films)
    for (const movie of films) {
      if (ids.has(movie.id)) continue
      ids.set(movie.id, candidates.length)
      candidates.push(movie)
      if (movie.familiarity === 'known') known++
    }
  }
  if (known < knownTarget || candidates.length - known < size - knownTarget) return

  // Slots occupy nodes 0..size-1. Each distinct movie has a single outgoing
  // edge, even when it can fill several different genre slots.
  const source = size, sink = size + 1
  const groups = { known: size + 2, hidden: size + 3 }
  const firstMovie = size + 4
  const graph: Edge[][] = Array.from({ length: firstMovie + candidates.length }, () => [])
  connect(graph, groups.known, sink, knownTarget)
  connect(graph, groups.hidden, sink, size - knownTarget)
  for (const { index, pool } of order) {
    connect(graph, source, index)
    for (const movie of options.get(pool)!) connect(graph, index, firstMovie + ids.get(movie.id)!)
  }

  const repeats: number[] = []
  function enable(i: number) {
    connect(graph, firstMovie + i, groups[candidates[i].familiarity])
  }
  candidates.forEach((movie, i) => {
    if (recent.has(movie.id)) repeats.push(i)
    else enable(i)
  })
  // Pop the oldest first and keep the existing flow when the pool grows.
  repeats.sort((a, b) => recent.get(candidates[a].id)! - recent.get(candidates[b].id)!)
  for (let filled = 0; filled < size; filled++) {
    while (!augment(graph, source, sink)) {
      const next = repeats.pop()
      if (next === undefined) return
      enable(next)
    }
  }

  const result = new Array<Movie>(size)
  for (const { index } of order) {
    const chosen = graph[index].find(edge => edge.to >= firstMovie && edge.capacity === 0)!
    result[index] = candidates[chosen.to - firstMovie]
  }
  avoidSequels(result, order, recent)
  return result
}

// A replacement in the same slot and familiarity group preserves both quotas.
function avoidSequels(result: Movie[], order: readonly Slot[], recent: ReadonlyMap<string, number>) {
  const series = result.map(movieSeriesKey)
  const used = new Set(result.map(movie => movie.id))
  // Replace more recent repeats first, keeping older titles and fresh picks.
  const age = ({ index }: Slot) => recent.get(result[index].id) ?? Infinity
  for (const { index, pool } of [...order].sort((a, b) => age(a) - age(b))) {
    const key = series[index]
    if (!key || series.indexOf(key) === series.lastIndexOf(key)) continue
    const current = result[index]
    for (const movie of preferredMovies(pool, recent)) {
      if (recent.has(movie.id) && !recent.has(current.id)) break
      if (movie.familiarity !== current.familiarity || used.has(movie.id)) continue
      const other = movieSeriesKey(movie)
      if (other && series.includes(other)) continue
      used.delete(current.id)
      used.add(movie.id)
      result[index] = movie
      series[index] = other
      break
    }
  }
}
