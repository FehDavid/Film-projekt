import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from '../../src/catalog.js'
import { getResults, orderForDisplay, type Ballot, type Vote } from '../../src/results.js'

const candidates = catalog.slice(0, 5)
const movies = candidates.slice(0, 3)

function ballot(name: string, ...choices: Vote[]): Ballot {
  return { name, votes: Object.fromEntries(choices.map((vote, index) => [candidates[index].id, vote])) }
}

test('inherited movie votes do not complete a ballot', () => {
  const film = { ...movies[0], id: 'constructor' }
  const votes = Object.create({ constructor: 'watch' })
  assert.equal(getResults([film], [{ name: 'A', votes }]).completed, 0)
})

test('inherited movie ratings do not reorder tied results', () => {
  const pair = movies.slice(0, 2)
  const { shortlist } = getResults(pair, [ballot('A', 'watch', 'watch')])
  const metadata = Object.create({ [pair[1].id]: { imdbRating: 10 } })
  assert.deepEqual(orderForDisplay(shortlist, metadata), shortlist)
})

test('ranks shared interest ahead of stronger support from fewer viewers', () => {
  const result = getResults(movies, [
    ballot('Anna', 'watch', 'watch', 'seen'),
    ballot('Béla', 'maybe', 'watch', 'skip'),
    ballot('Csilla', 'maybe', 'skip', 'seen'),
  ])

  assert.equal(result.kind, 'winner')
  assert.equal(result.completed, 3)
  assert.equal(result.shortlist[0].movie.id, movies[0].id)
  assert.deepEqual(result.shortlist[0].counts, { watch: 1, maybe: 2, skip: 0, seen: 0 })
})

test('uses the number of definite yes votes as the tiebreaker', () => {
  const result = getResults(movies, [ballot('Anna', 'watch', 'maybe', 'skip'), ballot('Béla', 'watch', 'maybe', 'seen')])

  assert.equal(result.kind, 'winner')
  assert.deepEqual(result.shortlist.map(({ movie }) => movie.id), [movies[0].id, movies[1].id])
  assert.deepEqual(result.shortlist[0].counts, { watch: 2, maybe: 0, skip: 0, seen: 0 })
})

test('keeps tied films in the original order with each voter’s actual choice', () => {
  const result = getResults(movies, [
    ballot('Anna', 'maybe', 'watch', 'maybe'),
    ballot('Béla', 'seen', 'maybe', 'watch'),
  ])

  assert.equal(result.kind, 'tie')
  assert.deepEqual(result.shortlist.map(({ movie, rank }) => [movie.id, rank]), [
    [movies[1].id, 1], [movies[2].id, 1], [movies[0].id, 3],
  ])
  assert.deepEqual(result.shortlist[1].details, [{ name: 'Anna', vote: 'maybe' }, { name: 'Béla', vote: 'watch' }])
})

test('shows the higher IMDb rating first within a tie without changing ranks, votes or the shortlist', () => {
  const [first, second, third] = movies
  const result = getResults(movies, [
    ballot('Anna', 'watch', 'maybe', 'maybe'),
    ballot('Béla', 'maybe', 'watch', 'skip'),
  ])
  const displayed = orderForDisplay(result.shortlist, {
    [first.id]: { imdbRating: 7.1, posterUrl: null },
    [second.id]: { imdbRating: 8.3, posterUrl: null },
    [third.id]: { imdbRating: 9.5, posterUrl: null },
  })
  assert.equal(result.kind, 'tie')
  assert.deepEqual(displayed.map(({ movie, rank }) => [movie.id, rank]), [
    [second.id, 1], [first.id, 1], [third.id, 3],
  ])
  assert.deepEqual(displayed[0].details, [{ name: 'Anna', vote: 'maybe' }, { name: 'Béla', vote: 'watch' }])
  assert.deepEqual(result.shortlist.map(entry => entry.movie), movies)
})

test('keeps equal ratings stable and shows unrated films last within the same rank', () => {
  const { shortlist } = getResults(movies, [ballot('Anna', 'watch', 'watch', 'watch')])
  const rating = { imdbRating: 8, posterUrl: null }
  const displayed = orderForDisplay(shortlist, {
    [movies[0].id]: { imdbRating: null, posterUrl: null },
    [movies[1].id]: rating,
    [movies[2].id]: rating,
  })
  assert.deepEqual(displayed, [shortlist[1], shortlist[2], shortlist[0]])
  assert.deepEqual(orderForDisplay(shortlist, {}), shortlist)
})

test('includes the next two supported films even with a clear winner', () => {
  const result = getResults(candidates, [
    ballot('Anna', 'watch', 'watch', 'maybe', 'maybe', 'skip'),
    ballot('Béla', 'watch', 'maybe', 'maybe', 'skip', 'seen'),
    ballot('Csilla', 'watch', 'skip', 'skip', 'skip', 'seen'),
  ])

  assert.equal(result.kind, 'winner')
  assert.equal(result.cutoffTied, false)
  assert.deepEqual(result.shortlist.map(({ movie, rank }) => [movie.id, rank]), [
    [candidates[0].id, 1], [candidates[1].id, 2], [candidates[2].id, 3],
  ])
})

test('limits a tie to three films using the frozen candidate order', () => {
  const [first, second, third, fourth, fifth] = candidates
  const result = getResults([fourth, second, first, third, fifth], [
    ballot('Anna', 'watch', 'watch', 'watch', 'watch', 'skip'),
    ballot('Béla', 'maybe', 'maybe', 'maybe', 'maybe', 'seen'),
  ])

  assert.equal(result.kind, 'tie')
  assert.equal(result.cutoffTied, true)
  assert.deepEqual(result.shortlist.map(({ movie, rank }) => [movie.id, rank]), [
    [fourth.id, 1], [second.id, 1], [first.id, 1],
  ])
})

test('flags a tie at the cutoff with a clear first place', () => {
  const result = getResults(candidates, [
    ballot('Anna', 'watch', 'maybe', 'maybe', 'maybe', 'skip'),
    ballot('Béla', 'watch', 'maybe', 'maybe', 'maybe', 'seen'),
  ])

  assert.equal(result.kind, 'winner')
  assert.equal(result.cutoffTied, true)
  assert.deepEqual(result.shortlist.map(({ movie, rank }) => [movie.id, rank]), [
    [candidates[0].id, 1], [candidates[1].id, 2], [candidates[2].id, 2],
  ])
})

test('includes two films when only two have positive support in a partial match', () => {
  const result = getResults(movies, [
    ballot('Anna', 'watch', 'maybe', 'skip'),
    ballot('Béla', 'skip', 'seen', 'skip'),
  ])

  assert.equal(result.kind, 'partial')
  assert.equal(result.cutoffTied, false)
  assert.deepEqual(result.shortlist.map(({ movie }) => movie.id), [movies[0].id, movies[1].id])
})

test('omits a second recommendation if no other film has positive support', () => {
  const result = getResults(movies, [
    ballot('Anna', 'watch', 'seen', 'skip'),
    ballot('Béla', 'skip', 'skip', 'seen'),
  ])

  assert.equal(result.kind, 'partial')
  assert.deepEqual(result.shortlist.map(({ movie }) => movie.id), [movies[0].id])
})

test('omits recommendations without positive or uncertain votes and ignores incomplete ballots', () => {
  const result = getResults(movies, [ballot('Anna', 'seen', 'skip', 'seen'), ballot('Béla', 'watch')])

  assert.deepEqual(result, { kind: 'empty', completed: 1, shortlist: [], cutoffTied: false })
})
