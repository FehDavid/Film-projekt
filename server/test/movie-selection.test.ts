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
