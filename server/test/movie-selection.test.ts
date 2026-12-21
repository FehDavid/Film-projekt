import assert from 'node:assert/strict'
import { test } from 'node:test'
import { selectMovies, type Genre, type Movie, type Preference } from '../../src/catalog.js'

function pool(genre: Genre, count: number): Movie[] {
  return Array.from({ length: count }, (_, i) => ({
    id: genre + '-' + i, title: genre + '-' + i, year: 2020, duration: 95, synopsis: 'Film',
    genres: [genre], familiarity: i % 2 ? 'known' : 'hidden',
  }))
}

const votes: Preference[] = (['horror', 'horror', 'horror', 'comedy', 'action'] as const).map((g, i) =>
  ({ genres: [g], familiarity: i < 3 ? 'known' : 'hidden' }))
const source = [...pool('action', 80), ...pool('horror', 80), ...pool('comedy', 80)]

const pair: Preference[] = [
  { genres: ['horror'], familiarity: 'known' },
  { genres: ['action'], familiarity: 'hidden' },
]
const narrow = [...pool('horror', 10), ...pool('action', 20)].map((movie, i): Movie => ({
  ...movie, familiarity: i < 20 ? 'known' : 'hidden',
}))

test('all 100 narrow draws reserve the five known places for horror', () => {
  const full = [...pool('drama', 12), ...narrow]
  let exact = 0
  for (let seed = 0; seed < 100; seed++) {
    const result = selectMovies(pair, seed, narrow)
    assert.deepEqual(selectMovies(pair, seed, full), result)
    assert.deepEqual(selectMovies([...pair].reverse(), seed, narrow), result)
    const { movies, expanded } = result
    assert.equal(new Set(movies.map(m => m.id)).size, 10)
    if (!expanded && movies.filter(m => m.genres.includes('horror')).length === 5
      && movies.filter(m => m.genres.includes('action')).length === 5
      && movies.filter(m => m.familiarity === 'known').length === 5) exact++
  }
  assert.equal(exact, 100)
})

test('all 100 overlapping draws fit 6/2/2 places without counting any film twice', () => {
  // Both action/comedy films must be used outside horror. Greedy picks can strand a horror place.
  const crossovers = pool('crime', 10).map((movie, i): Movie => ({
    ...movie, genres: i < 2 ? ['action', 'comedy'] : i < 6 ? ['horror', 'action'] : ['horror', 'comedy'],
    familiarity: i >= 2 && i < 6 ? 'hidden' : 'known',
  }))
  let exact = 0
  for (let seed = 0; seed < 100; seed++) {
    const result = selectMovies(votes, seed, crossovers)
    assert.deepEqual(selectMovies(votes, seed, [...crossovers, ...pool('drama', 5)]), result)
    assert.equal(new Set(result.movies.map(m => m.id)).size, 10)
    assert.equal(result.movies.filter(m => m.familiarity === 'known').length, 6)
    if (!result.expanded) exact++
  }
  assert.equal(exact, 100)
})

test('a valid greedy quota split still gets repaired if fresh titles can replace all repeats', () => {
  const history = pool('horror', 5).map((m, i): Movie => ({
    ...m, id: 'recent-' + i, title: 'Recent ' + i, familiarity: 'hidden',
  }))
  const films = [...narrow.slice(0, 10), ...history, ...narrow.slice(10)]
  const ids = history.map(m => m.id)
  let repeated = 0
  for (let seed = 0; seed < 100; seed++) {
    const { movies, expanded } = selectMovies(pair, seed, films, ids)
    assert.equal(expanded, false)
    assert.equal(new Set(movies.map(m => m.id)).size, 10)
    assert.equal(movies.filter(m => m.genres.includes('horror')).length, 5)
    assert.equal(movies.filter(m => m.familiarity === 'known').length, 5)
    if (movies.some(m => ids.includes(m.id))) repeated++
  }
  assert.equal(repeated, 0)
})

test('narrow draws use fresh alternatives, then the oldest necessary repeat', () => {
  const recent = narrow.slice(24).map(m => m.id)
  const newest = recent[0]
  for (let seed = 0; seed < 30; seed++) {
    const fresh = selectMovies(pair, seed, narrow, recent.slice(0, 5))
    assert.equal(fresh.expanded, false)
    assert.ok(fresh.movies.every(m => !recent.slice(0, 5).includes(m.id)))
    const draw = selectMovies(pair, seed, narrow, [...recent, newest])
    assert.equal(draw.expanded, false)
    assert.deepEqual(draw.movies.filter(m => recent.includes(m.id)).map(m => m.id), [recent.at(-1)])
  }
})

test('narrow draws avoid sequels and keep internal IMDb IDs out of the response', () => {
  const films = narrow.map((movie, i) => ({
    ...movie, imdbId: 'tt97000' + (10 + i), title: ['Fűrész', 'Fűrész II.', 'Fűrész III.'][i] ?? movie.title,
  }))
  const history = films.slice(0, 10).map(movie => movie.id).reverse()
  for (let seed = 0; seed < 100; seed++) {
    for (const recent of [[], history]) {
      const { movies, expanded } = selectMovies(pair, seed, films, recent)
      assert.equal(expanded, false)
      assert.ok(movies.every(m => !('imdbId' in m)))
      assert.ok(movies.filter(m => m.title.startsWith('Fűrész')).length <= 1)
    }
  }
})

test('real shortages keep the expanded draw and never reuse an ID to fill two places', () => {
  const scarce = narrow.slice(0, 24)
  const ineligible = narrow.slice(24).map((m, i): Movie => i % 2
    ? { ...m, duration: 59 } : { ...m, genres: ['action', 'animation'] })
  const impossible = [
    [...scarce, ...ineligible, scarce[23]], // only four eligible hidden IDs
    [...narrow.slice(0, 4), ...narrow.slice(10)], // only four horror IDs
  ]
  for (const films of impossible) {
    const { movies, expanded } = selectMovies(pair, 0, films)
    assert.equal(expanded, true)
    assert.equal(new Set(movies.map(m => m.id)).size, 10)
    assert.ok(movies.every(m => m.duration === 95 && !m.genres.includes('animation')))
  }
})

test('enough films in each category separately need not satisfy the combined quotas', () => {
  // Six horror places would require six known films, but the known quota is five.
  const preferences = votes.map((vote, i): Preference => i === 2 ? { ...vote, familiarity: 'any' } : vote)
  const films = [...pool('horror', 500), ...pool('action', 5), ...pool('comedy', 5)]
    .map((m): Movie => ({ ...m, familiarity: m.genres[0] === 'horror' ? 'known' : 'hidden' }))
  const recent = films.slice(0, 50).map(m => m.id)
  const { movies, expanded } = selectMovies(preferences, 0, films, recent)
  assert.equal(expanded, true)
  assert.equal(movies.filter(m => m.genres.includes('horror')).length, 6)
  assert.ok(movies.every(m => !recent.includes(m.id)))
  assert.equal(new Set(movies.map(m => m.id)).size, 10)
})

test('3:1:1 gives six horror, two comedy, two action slots and independent familiarity targets', () => {
  for (let seed = 0; seed < 50; seed++) {
    const result = selectMovies(votes, seed, source)
    assert.equal(result.expanded, false)
    assert.deepEqual(['horror', 'comedy', 'action'].map(g => result.movies.filter(m => m.genres[0] === g).length), [6, 2, 2])
    assert.equal(result.movies.filter(m => m.familiarity === 'known').length, 6)
    assert.deepEqual(selectMovies(votes.slice().reverse(), seed, source), result)
  }
})

test('each player has one vote, even if split over several genres', () => {
  const preferences: Preference[] = [{ genres: ['action', 'comedy'], familiarity: 'any' }, { genres: ['horror'], familiarity: 'any' }]
  const { movies } = selectMovies(preferences, 978, source)
  assert.equal(movies.filter(m => m.genres[0] === 'horror').length, 5)
  assert.deepEqual(['action', 'comedy'].map(g => movies.filter(m => m.genres[0] === g).length).sort(), [2, 3])
})

test('a film tagged with every requested genre can only fill one slot and does not dominate the draw', () => {
  const crossover = pool('crime', 20).map((m): Movie => ({ ...m, genres: ['horror', 'action', 'comedy'] }))
  const seen = new Set<string>()
  for (let seed = 0; seed < 50; seed++) {
    const { movies } = selectMovies(votes, seed, [...crossover, ...source])
    assert.equal(new Set(movies.map(m => m.id)).size, 10)
    for (const movie of movies) seen.add(movie.id)
    assert(movies.filter(m => m.genres[0] === 'horror' && m.genres.length === 1).length <= 6)
  }
  assert.ok(seen.size > 150)
  assert.ok(crossover.some(m => seen.has(m.id)))
})

test('separate draws avoid adjacent blocks, recent IDs and multiple entries from the same series', () => {
  const preference: Preference[] = [{ genres: ['horror'], familiarity: 'any' }]
  const movies = pool('horror', 120)
  const recent: string[] = []
  for (let i = 0; i < 5; i++) {
    const round = selectMovies(preference, 42, movies, recent).movies
    assert.equal(round.length, 10)
    assert.ok(round.some((m, j) => j && Math.abs(movies.findIndex(x => x.id === m.id) -
      movies.findIndex(x => x.id === round[j - 1].id)) > 10))
    recent.unshift(...round.map(m => m.id))
  }
  assert.equal(new Set(recent).size, 50)
  const films = pool('horror', 14)
  for (const [i, title] of ['Fűrész', 'Fűrész II.', 'Fűrész III.'].entries()) films[i].title = title
  for (let seed = 0; seed < 30; seed++) {
    const list = selectMovies(preference, seed, films).movies
    assert.equal(list.length, 10)
    assert(list.filter(m => m.title.startsWith('Fűrész')).length <= 1)
  }
})

test('a repeated title is ranked by its most recent appearance when the pool runs out', () => {
  const movies = pool('horror', 11).map(m => ({ ...m, familiarity: 'known' as const }))
  const recent = [movies[0].id, movies[1].id, movies[0].id]
  const draw = selectMovies([{ genres: ['horror'], familiarity: 'known' }], 12, movies, recent)
  assert.equal(draw.movies.length, 10)
  assert(!draw.movies.some(movie => movie.id === movies[0].id))
})

test('the only five comedy matches are kept for comedy even if they also fit horror', () => {
  const movies = pool('horror', 20)
  for (const movie of movies.slice(0, 5)) movie.genres.push('comedy')
  const preference: Preference = { genres: ['horror', 'comedy'], familiarity: 'any' }
  for (let seed = 0; seed < 20; seed++) {
    const result = selectMovies([preference], seed, movies)
    assert.equal(result.movies.filter(m => m.genres.includes('comedy')).length, 5)
    assert.equal(result.movies.filter(m => m.familiarity === 'known').length, 5)
    assert.equal(result.expanded, false)
  }
})
