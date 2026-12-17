import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { catalogHybridIds } from '../../shared/catalog-editorial.js'
import { movieSeriesKey } from '../../shared/movie-series.js'
import { genres, selectMovies, type Genre, type Movie, type Preference } from '../../src/catalog.js'
import { isMovie } from '../../src/movie-data.js'
import { previewExpansion, type ExpansionMovie } from '../src/movie-expansion-apply.js'

const baseline = process.env.FILMEST_ROUND_BASELINE
const release = process.env.FILMEST_ROUND_RELEASE
const skip = !baseline || !release ? 'Set FILMEST_ROUND_BASELINE and FILMEST_ROUND_RELEASE to the saved JSON files' : false

function normalized(text: string) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

test('December cards match the saved preview and pass client validation', { skip }, t => {
  const before: ExpansionMovie[] = JSON.parse(readFileSync(baseline!, 'utf8'))
  const after: ExpansionMovie[] = JSON.parse(readFileSync(release!, 'utf8'))
  const preview = previewExpansion(before, after, [], 'December-4991')
  assert.deepEqual(preview, JSON.parse(readFileSync(join(dirname(release!), 'review.json'), 'utf8')))
  assert.equal(preview.added.length, 3000)
  assert.deepEqual(preview.archived, ['tt0317731', 'tt1113829', 'tt1673431'])
  const inactive = new Set([...before.filter(m => !m.catalogActive).map(m => m.imdbId), ...preview.archived])
  assert.equal(inactive.size, 49)
  const titles = new Map<string, Set<number>>()
  const descriptions = new Set<string>()
  const posters = new Set<string>()
  for (const m of after) {
    assert.ok(m.catalogActive && !inactive.has(m.imdbId) && isMovie(m), m.imdbId)
    assert.ok(m.posterUrl && m.synopsis && m.synopsis.length <= 320, m.imdbId)
    if (m.evidence?.genres?.includes('animation')) {
      assert.ok(m.genres.includes('animation') || catalogHybridIds.has(m.imdbId), m.imdbId)
    }
    const title = normalized(m.title)
    const years = titles.get(title) ?? new Set<number>()
    assert.ok(!years.has(m.year), `Duplicate title and year: ${m.title} (${m.year})`)
    titles.set(title, years.add(m.year))
    descriptions.add(normalized(m.synopsis))
    posters.add(m.posterUrl)
  }
  assert.equal(descriptions.size, after.length)
  assert.equal(posters.size, after.length)
  t.diagnostic(`${after.length} distinct cards, ${[...titles.values()].filter(y => y.size > 1).length} titles shared across years`)
})

test('all one-, two- and three-genre choices work at every familiarity setting', { skip }, t => {
  const source: (ExpansionMovie & { synopsis: string })[] = JSON.parse(readFileSync(release!, 'utf8'))
  const keys = Object.keys(genres) as Genre[]
  let rounds = 0
  function check(requested: Genre[], start: number) {
    const matching = source.filter(m => m.genres.some(g => requested.includes(g)))
    for (const familiarity of ['known', 'hidden', 'any'] as const) {
      const preferences = [{ genres: requested, familiarity }]
      const seed = rounds++ * 104729
      const original = selectMovies(preferences, seed, source)
      const { movies, expanded } = original
      assert.deepEqual(selectMovies(preferences, seed, matching), original)
      const previous = movies.map(m => m.id)
      assert.deepEqual(selectMovies(preferences, seed, matching, previous), selectMovies(preferences, seed, source, previous))
      assert.equal(expanded, false)
      assert.equal(movies.length, 10)
      assert.equal(new Set(movies.map(m => m.id)).size, 10)
      assert.equal(movies.filter(m => m.familiarity === 'known').length, { known: 10, hidden: 0, any: 5 }[familiarity])
      assert.ok(requested.every(g => movies.some(m => m.genres.includes(g))), requested.join(', '))
      assert.ok(movies.every(m => m.genres.some(g => requested.includes(g))))
    }
    if (requested.length < 3) for (let i = start; i < keys.length; i++) check([...requested, keys[i]], i + 1)
  }
  keys.forEach((genre, i) => check([genre], i + 1))
  assert.equal(rounds, 894)
  t.diagnostic(`${rounds} preference combinations tested`)
})

// Count each title once even when several of its genre labels match the requested places.
function fitsPlaces(movies: Movie[], places: Partial<Record<Genre, number>>, index = 0): boolean {
  if (index === movies.length) return Object.values(places).every(count => count === 0)
  for (const genre of movies[index].genres) {
    const count = places[genre] ?? 0
    if (count && fitsPlaces(movies, { ...places, [genre]: count - 1 }, index + 1)) return true
  }
  return false
}

test('five rounds in each genre and familiarity mode avoid recent titles and same-list sequels', { skip }, t => {
  const source: (Movie & { imdbId: string })[] = JSON.parse(readFileSync(release!, 'utf8'))
  const byId = new Map(source.map(movie => [movie.id, movie]))
  let rounds = 0
  for (const genre of Object.keys(genres) as Genre[]) {
    for (const familiarity of ['known', 'hidden', 'any'] as const) {
      const recent: string[] = []
      for (let i = 0; i < 5; i++) {
        const { movies, expanded } = selectMovies([{ genres: [genre], familiarity }], ++rounds * 104729, source, recent)
        assert.equal(expanded, false)
        assert.equal(movies.length, 10)
        assert.ok(movies.every(m => m.genres.includes(genre)))
        assert.equal(movies.filter(m => m.familiarity === 'known').length, { known: 10, hidden: 0, any: 5 }[familiarity])
        const series = movies.map(m => movieSeriesKey(byId.get(m.id)!)).filter(Boolean)
        assert.equal(new Set(series).size, series.length)
        recent.unshift(...movies.map(m => m.id))
      }
      assert.equal(new Set(recent).size, 50, `${genre} / ${familiarity}`)
    }
  }
  t.diagnostic(`${rounds} draws across 36 five-round runs`)
})

test('real group draws fit 6/2/2 and two separate three-genre ballots', { skip }, t => {
  const source: (Movie & { imdbId: string })[] = JSON.parse(readFileSync(release!, 'utf8'))
  const votes: Preference[] = (['horror', 'horror', 'horror', 'comedy', 'action'] as const)
    .map((genre, i) => ({ genres: [genre], familiarity: i < 3 ? 'known' : 'hidden' }))
  const pair: Preference[] = [
    { genres: ['action', 'adventure', 'comedy'], familiarity: 'known' },
    { genres: ['horror', 'thriller', 'crime'], familiarity: 'hidden' },
  ]
  const choices = pair.flatMap(p => p.genres)
  const seen = new Set<string>()
  for (let seed = 0; seed < 100; seed++) {
    const group = selectMovies(votes, seed, source)
    assert.equal(group.expanded, false)
    assert.equal(new Set(group.movies.map(m => m.id)).size, 10)
    assert.ok(fitsPlaces(group.movies, { horror: 6, comedy: 2, action: 2 }))
    assert.equal(group.movies.filter(m => m.familiarity === 'known').length, 6)
    for (const movie of group.movies) seen.add(movie.id)

    const two = selectMovies(pair, seed, source)
    assert.equal(two.expanded, false)
    assert.equal(new Set(two.movies.map(m => m.id)).size, 10)
    assert.equal(two.movies.filter(m => m.familiarity === 'known').length, 5)
    // Equal shares give two genres one place each and four genres two places each.
    assert.ok(choices.some((first, i) => choices.slice(i + 1).some(second => fitsPlaces(two.movies,
      Object.fromEntries(choices.map(g => [g, g === first || g === second ? 1 : 2]))))))
  }
  assert.ok(seen.size > 500)
  t.diagnostic(`${seen.size} different titles in 100 independent 6/2/2 draws, 100 six-genre draws`)
})
