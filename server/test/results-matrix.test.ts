import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from '../../src/catalog.js'
import { getResults, type Vote } from '../../src/results.js'

// Independent ordering for two viewers, from no support to two definite yes votes.
const choices: Vote[] = ['skip', 'seen', 'maybe', 'watch']
const priority = [
  [0, 0, 1, 2],
  [0, 0, 1, 2],
  [1, 1, 3, 4],
  [2, 2, 4, 5],
]

test('Top 3 matches all 65,536 two-viewer ballots on four contenders, including the cutoff', () => {
  const films = catalog.slice(0, 10)
  const ballots = ['A', 'B'].map(name => ({ name, votes: Object.fromEntries(films.map(m => [m.id, 'skip' as Vote])) }))
  for (let scenario = 0; scenario < 16 ** 4; scenario++) {
    let code = scenario
    const scores = films.slice(0, 4).map(({ id }) => {
      const a = code % 4
      const b = Math.floor(code / 4) % 4
      code = Math.floor(code / 16)
      ballots[0].votes[id] = choices[a]
      ballots[1].votes[id] = choices[b]
      return { id, score: priority[a][b] }
    })
    const ordered = scores.filter(m => m.score).sort((a, b) => b.score - a.score)
    const expected = ordered.slice(0, 3).map(({ id, score }) => [id, 1 + scores.filter(m => m.score > score).length])
    const kind = !ordered.length ? 'empty' : ordered[0].score === ordered[1]?.score ? 'tie'
      : ordered[0].score >= 3 ? 'winner' : 'partial'
    const result = getResults(films, [...ballots, { name: 'Incomplete', votes: { [films[9].id]: 'watch' } }])
    assert.equal(result.completed, 2)
    assert.equal(result.kind, kind, `Scenario ${scenario}`)
    assert.equal(result.cutoffTied, ordered.length === 4 && ordered[2].score === ordered[3].score, `Scenario ${scenario}`)
    assert.deepEqual(result.shortlist.map(m => [m.movie.id, m.rank]), expected, `Scenario ${scenario}`)
  }
})
