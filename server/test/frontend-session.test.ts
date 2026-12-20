import assert from 'node:assert/strict'
import { test } from 'node:test'
import { movieEntries } from '../../shared/movie-id.js'
import { beginVoting, loadSession, newSession, recentSoloMovieIds, saveSession } from '../../src/session.js'

import { catalog } from '../../src/catalog.js'
import { requestSoloRound } from '../../src/movie-api.js'
import { getResults, type Vote } from '../../src/results.js'
import { invalidMovieIds, validMovieIds } from './movie-id-cases.js'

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
    removeItem: (key: string) => data.delete(key),
  } })
  return function restore() {
    if (previous) Object.defineProperty(globalThis, 'sessionStorage', previous)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
}

test('solo movie IDs survive metadata parsing, votes, storage and history', async context => {
  context.after(mockSessionStorage())
  const movies = validMovieIds.map((id, index) => ({ ...catalog[index], id, synopsis: 'Story' }))
  const metadata = Object.fromEntries(movies.map(({ id }, i) => [id, { posterUrl: 'https://example.org/' + id, imdbRating: i + 1 }]))
  context.mock.method(globalThis, 'fetch', async () => Response.json({ movies, expanded: false, metadata }))
  const preference = { genres: ['comedy' as const], familiarity: 'any' as const }
  const selection = await requestSoloRound(preference, new AbortController().signal)
  assert.ok(selection?.metadata)
  const session = await beginVoting({ ...newSession(), preference }, 0, selection)
  assert.deepEqual(recentSoloMovieIds(), validMovieIds)
  for (const id of validMovieIds) {
    assert.ok(Object.hasOwn(selection.metadata, id))
    assert.equal(selection.metadata[id].imdbRating, metadata[id].imdbRating)
    session.ballots = movieEntries<Vote>(session.ballots, { [id]: 'watch' })
    if (Object.keys(session.ballots).length === movies.length) session.stage = 'results'
    saveSession(session)
    const saved = loadSession()!
    assert.deepEqual(saved.ballots, { ...session.ballots })
    assert.equal(saved.metadata?.[id].imdbRating, metadata[id].imdbRating)
  }
  assert.equal(getResults(movies, [{ name: 'A', votes: loadSession()!.ballots }]).completed, 1)
})

test('invalid movie IDs cannot enter solo rounds, saved sessions or history', async context => {
  context.after(mockSessionStorage())
  const preference = { genres: ['comedy' as const], familiarity: 'any' as const }
  const movies = legacyRound.movies.map(movie => ({ ...movie, synopsis: 'Story' }))
  context.mock.method(globalThis, 'fetch', async () => Response.json({ movies, expanded: false,
    metadata: Object.fromEntries(movies.map(({ id }) => [id, { posterUrl: 'https://example.org/poster', imdbRating: 8 }])) }))
  for (const id of invalidMovieIds) {
    movies[0].id = id
    assert.equal(await requestSoloRound(preference, new AbortController().signal), undefined, id)
    saveSession(await beginVoting({ ...newSession(), preference }, 0, { movies, expanded: false }))
    assert.equal(loadSession(), null, id)
    assert.deepEqual(recentSoloMovieIds(), [], id)
  }
})

test('returning home retains the last 50 solo film IDs without retaining the old ballot', async context => {
  context.after(mockSessionStorage())
  for (let i = 0; i < 6; i++) {
    const movies = legacyRound.movies.map((m, j) => ({ ...m, id: 'movie-' + (i * 10 + j) }))
    await beginVoting(newSession(), 0, { movies, expanded: false })
    saveSession(null)
    assert.equal(loadSession(), null)
  }
  const ids = recentSoloMovieIds()
  assert.equal(ids.length, 50)
  assert.equal(ids[0], 'movie-50')
  assert.equal(ids.at(-1), 'movie-19')
  assert(!ids.includes('movie-0'))
})

test('a repeated solo list still counts as one of the five most recent rounds', async context => {
  context.after(mockSessionStorage())
  const older = legacyRound.movies.map(movie => ({ ...movie, id: 'old-' + movie.id }))
  await beginVoting(newSession(), 0, { movies: older, expanded: false })
  for (let i = 0; i < 5; i++) await beginVoting(newSession(), i, legacyRound)
  assert.deepEqual(recentSoloMovieIds(), legacyRound.movies.map(movie => movie.id))
})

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
