import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { catalogHybridIds } from '../../shared/catalog-editorial.js'
import { genres, selectMovies, type Genre } from '../../src/catalog.js'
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
