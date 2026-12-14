import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beginVoting, loadSession, newSession, saveSession } from '../../src/session.js'

import { catalog } from '../../src/catalog.js'

const legacyRound = { movies: catalog.slice(0, 10), expanded: false }

test('network failure cannot start a local fallback round', async () => {
  await assert.rejects(beginVoting(newSession()), /unavailable/)
})

function mockSessionStorage() {
  const data = new Map<string, string>()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  } })
  return function restore() {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
}

test('discard a saved voting session that has no films left to display', context => {
  context.after(mockSessionStorage())
  saveSession({ ...newSession(), stage: 'voting' })
  assert.equal(loadSession(), null)
})

test('resume a saved fallback round without newer optional metadata', async context => {
  context.after(mockSessionStorage())
  const initial = newSession()
  initial.preference = { genres: ['comedy'], familiarity: 'any' }
  const round = await beginVoting(initial, 0, legacyRound)
  const { metadata: _metadata, ...saved } = { ...round, ballots: { [round.movies[0].id]: 'watch' as const } }
  saveSession(saved)
  assert.deepEqual(loadSession(), saved)
})

test('fresh local selection requires a known runtime of at least sixty minutes', async () => {
  const { selectMovies } = await import('../../src/catalog.js')
  const base = { title: 'Film', year: 2000, genres: ['adventure' as const], familiarity: 'known' as const, synopsis: '' }
  const source = [
    { ...base, id: 'short', duration: 59 },
    { ...base, id: 'unknown', duration: null },
    { ...base, id: 'feature', duration: 60 },
  ]
  const { movies } = selectMovies([{ genres: ['adventure'], familiarity: 'known' }], 0, source)
  assert.deepEqual(movies.map(movie => movie.id), ['feature'])
})

test('only vetted hybrids can pass the animation gate without an animation preference', async () => {
  const { selectMovies } = await import('../../src/catalog.js')
  const base = { title: 'Film', year: 2024, duration: 100, genres: ['adventure' as const, 'animation' as const], familiarity: 'known' as const, synopsis: '' }
  const source = [
    { ...base, id: 'hybrid', imdbId: 'tt18259086' },
    { ...base, id: 'animation', imdbId: 'tt4633694' },
    { ...base, id: 'non-feature', imdbId: 'tt0420737' },
  ]
  const adventure = { genres: ['adventure' as const], familiarity: 'known' as const }
  const animation = { genres: ['animation' as const], familiarity: 'known' as const }

  assert.deepEqual(selectMovies([adventure], 0, source).movies, [{ ...base, id: 'hybrid' }])
  assert.deepEqual(selectMovies([animation], 0, source).movies.map(movie => movie.id), ['hybrid', 'animation'])
})

test('resume a frozen browser round containing a film with an unknown runtime', async context => {
  context.after(mockSessionStorage())
  const initial = newSession()
  initial.preference = { genres: ['comedy'], familiarity: 'any' }
  const round = await beginVoting(initial, 0, legacyRound)
  const { metadata: _metadata, ...saved } = { ...round, movies: round.movies.map(movie => ({ ...movie, duration: null })) }
  saveSession(saved)
  assert.deepEqual(loadSession(), saved)
})
