import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { catalogHybridIds } from '../../shared/catalog-editorial.js'
import { catalogTarget } from '../../shared/movie-catalog-policy.js'
import { genres, roundSize, selectMovies, type Genre, type Movie, type Preference } from '../../src/catalog.js'

type Candidate = Movie & { imdbId: string }
const genreKeys = Object.keys(genres) as Genre[]
const modes = ['known', 'hidden', 'any'] as const

function fixtures(count: number): Candidate[] {
  return Array.from({ length: count }, (_, i) => {
    const first = Math.floor(i / 2) % genreKeys.length
    const shift = Math.floor(i / (2 * genreKeys.length)) % (genreKeys.length - 1)
    const second = (first + 1 + shift) % genreKeys.length
    const id = `test-${i}`
    return { id, imdbId: id, title: id, year: 2000, duration: 95, synopsis: '',
      genres: [genreKeys[first], genreKeys[second]], familiarity: i % 2 ? 'hidden' : 'known' }
  })
}

function activeMovies(path: string): Candidate[] {
  const rows: (Candidate & { catalogActive: boolean })[] = JSON.parse(readFileSync(path, 'utf8'))
  return rows.filter(row => row.catalogActive).map(({ id, imdbId, title, year, duration, genres, familiarity }) =>
    ({ id, imdbId, title, year, duration, genres, familiarity, synopsis: '' }))
}

test('1,000 solo and group rounds per catalog keep genre, familiarity, animation and reroll rules', t => {
  const path = process.env.FILMEST_ROUND_BASELINE
  const baseline = path ? activeMovies(path) : fixtures(2000)
  assert.ok(baseline.length > 0 && baseline.length < catalogTarget)
  const release = process.env.FILMEST_ROUND_RELEASE
  const larger = release ? activeMovies(release) : [...baseline, ...fixtures(catalogTarget).slice(baseline.length)]
  assert.equal(larger.length, release ? 4991 : catalogTarget)
  assert.equal(roundSize, 10)
  for (const source of [baseline, larger]) {
    const ids = new Map(source.map(movie => [movie.id, movie.imdbId]))
    assert.equal(ids.size, source.length)
    assert.equal(new Set(ids.values()).size, source.length)
    const seen = new Set<string>()
    const times: number[] = []
    let previous: string[] = []
    for (let i = 0; i < 1000; i++) {
      const pair = Math.floor(i / 2)
      const first = pair % genreKeys.length
      const group = Math.floor(pair / genreKeys.length) % 2 === 1
      const mode = modes[Math.floor(pair / (2 * genreKeys.length)) % modes.length]
      const preferences: Preference[] = [{ genres: [genreKeys[first]], familiarity: group ? 'known' : mode }]
      if (group) preferences.push({ genres: [genreKeys[(first + 1) % genreKeys.length]], familiarity: 'hidden' })
      const requested = preferences.flatMap(p => p.genres)
      const excluded = i % 2 ? previous : []
      const start = performance.now()
      const seed = (i * 104729) % 1_000_003
      const { movies, expanded } = selectMovies(preferences, seed, source, excluded)
      times.push(performance.now() - start)
      if (group) {
        const matching = source.filter(m => m.genres.some(g => requested.includes(g)))
        assert.deepEqual(selectMovies(preferences, seed, matching, excluded), { movies, expanded })
      }
      assert.equal(expanded, false)
      assert.equal(movies.length, roundSize)
      previous = movies.map(movie => movie.id)
      assert.equal(new Set(previous).size, roundSize)
      assert.ok(requested.every(genre => movies.some(movie => movie.genres.includes(genre))))
      const expectedKnown = group || mode === 'any' ? roundSize / 2 : mode === 'known' ? roundSize : 0
      assert.equal(movies.filter(movie => movie.familiarity === 'known').length, expectedKnown)
      for (const movie of movies) {
        assert.ok(ids.has(movie.id) && !excluded.includes(movie.id))
        assert.ok(movie.genres.some(genre => requested.includes(genre)))
        if (!requested.includes('animation') && movie.genres.includes('animation')) {
          assert.ok(catalogHybridIds.has(ids.get(movie.id)!))
        }
        seen.add(movie.id)
      }
    }
    times.sort((a, b) => a - b)
    t.diagnostic(`${source.length} titles, ${seen.size} selected, p50 ${times[499].toFixed(2)} ms, p95 ${times[949].toFixed(2)} ms`)
  }
})
