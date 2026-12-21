import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { enrich, lastQuota, publishedFirst, workbookCount, type Results } from '../src/movie-expansion-enrich.js'

test('the 1004-row third workbook can be exported before the separate replacements', () => {
  for (const [available, expected] of [[999, 0], [1000, 1000], [2000, 2000], [3000, 2000],
    [3003, 2000], [3004, 3004], [3008, 3004], [3009, 3009]]) {
    assert.equal(workbookCount(available, available === 3009), expected)
  }
})

const queue = ['tt0133093', 'tt2543164'].map(imdbId => ({
  imdbId, id: imdbId, title: 'Fixture', year: 1999, duration: 120,
  familiarity: 'known' as const, genres: ['action' as const], synopsis: null,
}))

test('later results fill the next workbook without moving published rows', () => {
  const [next, published] = queue
  const last = { ...next, imdbId: 'tt0000001' }
  assert.deepEqual(publishedFirst([...queue, last], [published]), [published, next, last])
  assert.deepEqual(publishedFirst([...queue, last], [last, published]), [last, published, next])
  assert.throws(() => publishedFirst(queue, [last]))
  assert.throws(() => publishedFirst(queue, [published, published]))
  assert.throws(() => publishedFirst(queue, [{ ...published, title: 'Changed' }]))
  assert.throws(() => publishedFirst(queue, [{ ...published, year: 2000 }]))
})

for (const [status, remaining, target, reason] of [
  [200, 0, 2, 'daily quota exhausted'],
  [200, 750, 1, 'target reached'],
  [429, null, 2, 'provider 429'],
] as const) {
  test('catalog enrichment stops at ' + reason, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'filmest-quota-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    await mkdir(join(dir, 'metadata'))
    const results: Results = new Map()
    const imdb = queue[0].imdbId
    const poster = 'https://image.reeldb.io/' + imdb + '.jpg'
    const jpeg = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).jpeg().toBuffer()
    const run = await enrich(dir, 'secret-fixture-key', queue, 2, results, async input => {
      if (String(input) === poster) {
        return new Response(new Uint8Array(jpeg), {
          headers: { 'content-type': 'image/jpeg' },
        })
      }
      if (status === 429) return new Response(null, { status })
      return Response.json({ ids: { imdb }, type: 'movie', poster, ratings: { imdb: { rating: 8 } } },
        { headers: { 'X-RateLimit-Limit': '1000', 'X-RateLimit-Remaining': String(remaining) } })
    }, target)
    assert.deepEqual(run, { requests: 1, stop: reason, remaining })
    assert.equal(results.get(imdb)?.state, status === 429 ? undefined : 'ready')
    const logged = await readFile(join(dir, 'reeldb-usage.jsonl'), 'utf8')
    assert.equal(JSON.parse(logged).remaining, remaining)
    assert(!logged.includes('secret-fixture-key'))
    assert.equal((await lastQuota(dir, 'secret-fixture-key'))?.remaining, remaining)
    assert.equal(await lastQuota(dir, 'different-key'), null)
  })
}
