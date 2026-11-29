import assert from 'node:assert/strict'
import test from 'node:test'
import { requestReelDbMetadata } from '../src/movie-metadata-sync.js'

const imdb = 'tt0133093'
const read = (fields: Record<string, unknown>) => requestReelDbMetadata(imdb, 'fixture', async () =>
  Response.json({ ids: { imdb }, type: 'movie', ...fields }))

test('uses the documented description and falls back to a usable plot', async () => {
  for (const fields of [
    { description: '  The setup.  ', plot: 'Less relevant.' },
    { description: ' No description available. ', plot: 'The setup.' },
    { description: 'Bad\0data', plot: 'The setup.' },
  ]) {
    const result = await read(fields)
    assert.equal(result.kind, 'title')
    assert.equal(result.plot, 'The setup.')
  }
})

test('does not return source material for a different IMDb ID or a series', async () => {
  for (const fields of [{ ids: { imdb: 'tt2543164' } }, { type: 'series' }]) {
    assert.deepEqual(await read({ ...fields, description: 'Incorrect source.' }), { kind: 'invalid-title' })
  }
})

test('uses a bounded exact ID lookup and normalizes a TMDB poster', async () => {
  const result = await requestReelDbMetadata(imdb, 'fixture', async (input, options) => {
    assert.equal(String(input), 'https://api.reeldb.io/v1/title?imdb=tt0133093&append=ratings&apikey=fixture')
    assert(options?.signal instanceof AbortSignal)
    assert.equal(options.redirect, 'error')
    return Response.json({ ids: { imdb }, type: 'movie',
      poster: 'https://image.tmdb.org/t/p/original/matrix.jpg', ratings: { imdb: { rating: 8.7 } } })
  })
  assert.equal(result.kind, 'title')
  assert.deepEqual(result.values, { posterUrl: 'https://image.tmdb.org/t/p/w500/matrix.jpg', imdbRating: 8.7 })
})

test('ignores invalid poster identities, query strings and out-of-range ratings', async () => {
  for (const [poster, rating] of [
    ['https://image.reeldb.io/tt2543164.jpg', 0],
    ['https://image.reeldb.io/tt0133093.jpg?ref=other', 10.1],
    ['https://elsewhere.invalid/tt0133093.jpg', '8.7'],
  ]) {
    const result = await read({ poster, ratings: { imdb: { rating } } })
    assert.equal(result.kind, 'title')
    assert.deepEqual(result.invalidFields, ['poster', 'rating'])
    assert.deepEqual(result.values, { posterUrl: null, imdbRating: null })
  }
})

test('returns safe errors for provider failures and rejects invalid identifiers locally', async () => {
  for (const fetcher of [async () => new Response('not JSON'), async (input: RequestInfo | URL) => { throw new Error(String(input)) }]) {
    assert.deepEqual(await requestReelDbMetadata(imdb, 'fixture', fetcher), { kind: 'request-error' })
  }
  let called = false
  assert.deepEqual(await requestReelDbMetadata('../invalid', 'fixture', async () => {
    called = true
    return Response.json({})
  }), { kind: 'invalid-title' })
  assert.equal(called, false)
})
