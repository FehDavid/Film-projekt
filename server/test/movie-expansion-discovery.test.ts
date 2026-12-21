import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { type CatalogImportMovie, wikidataGenres } from '../src/movie-catalog-import.js'
import { discoverMovies } from '../src/movie-expansion-discovery.js'

const value = (input: number | string) => ({ value: String(input) })
const entity = (id: string) => value(`http://www.wikidata.org/entity/${id}`)
const imdb = (n: number) => `tt${8600000 + n}`
const candidate = (n: number) => ({
  film: entity(`Q${n}`), imdb: value(imdb(n)), sitelinks: value(n),
  label: { value: `Film ${n}`, 'xml:lang': 'hu' },
})
const detail = (n: number) => ({
  imdb: value(imdb(n)), classIds: entity('Q11424'), genreIds: entity(wikidataGenres.drama), duration: value(85), year: value(1994),
})
const response = (bindings: object[]) => Response.json({ results: { bindings } })
function taxonomy(query: string) {
  return response([
    ...(query.match(/Q\d+/g) ?? []).map(id => ({ class: entity(id), root: entity(id) })),
    { class: entity('Q100'), root: entity(wikidataGenres.animation) },
    { class: entity('Q101'), root: entity('Q24862') },
  ])
}

async function fixture(t: TestContext, reply: (query: string) => Response) {
  const dir = await mkdtemp(join(tmpdir(), 'filmest-wikidata-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  t.mock.method(globalThis, 'fetch', async (_input: URL, options: RequestInit) => {
    assert.ok(options.body instanceof URLSearchParams)
    return reply(options.body.get('query') ?? '')
  })
  return dir
}

test('discovery verifies formats, animation, aliases and original release before reserving titles', async t => {
  let requested = 0
  const dir = await fixture(t, query => {
    requested++
    if (query.includes('?class ?root')) return taxonomy(query)
    if (query.includes('SELECT DISTINCT ?film')) {
      return response(query.includes('1990-01-01') ? Array.from({ length: 10 }, (_, index) => candidate(index + 1)) : [])
    }
    assert.match(query, /MIN\(YEAR\(\?release\)\)/)
    assert.match(query, /\?secondId != \?imdb/)
    assert.doesNotMatch(query, /tt860000[12]/)
    return response([
      { ...detail(3), duration: value(59) },
      { ...detail(4), year: value(1989) },
      { ...detail(5), classIds: entity('Q101') },
      { ...detail(6), genreIds: entity('Q100') },
      { ...detail(7), awardIds: entity('Q106800') },
      { ...detail(8), localizedTitle: { value: 'Hivatalos cím', 'xml:lang': 'hu' } },
      { ...detail(9), classIds: undefined },
      detail(10),
    ])
  })
  const saved: CatalogImportMovie[] = [1, 2].map(n => ({
    id: imdb(n), imdbId: imdb(n), title: `Saved ${n}`, duration: 80, year: 2000,
    genres: ['drama'], familiarity: 'known', synopsis: 'Original.', catalogActive: n === 1,
  }))
  const results = await discoverMovies(dir, saved, 10)
  assert.deepEqual(results.map(r => r.imdbId).sort(), [6, 7, 8, 10].map(imdb))
  assert.deepEqual(results.filter(r => r.genres.includes('animation')).map(r => r.imdbId).sort(), [imdb(6), imdb(7)])
  assert.equal(results.find(r => r.imdbId === imdb(8))?.title, 'Hivatalos cím')
  assert.equal(results.filter(r => r.familiarity === 'known').length, 2)
  const count = requested
  assert.deepEqual(await discoverMovies(dir, saved, 10), results)
  assert.equal(requested, count)
})

test('incomplete detail batches yield no unchecked titles and only failed batches retry', async t => {
  let attempts = 0
  let loadedPages = 0
  const dir = await fixture(t, query => {
    if (query.includes('?class ?root')) return taxonomy(query)
    if (query.includes('SELECT DISTINCT ?film')) {
      loadedPages++
      return response(query.includes('1990-01-01') ? [candidate(1)] : [])
    }
    if (!attempts++) return new Response(null, { status: 403 })
    return response([detail(1)])
  })
  await assert.rejects(discoverMovies(dir, [], 10), /No verified titles/)
  assert.match(await readFile(join(dir, 'report.json'), 'utf8'), /HTTP 403/)
  const before = loadedPages
  assert.equal((await discoverMovies(dir, [], 10)).length, 1)
  assert.equal(loadedPages, before)
  assert.equal(attempts, 2)
})

test('oversized detail requests split and independent successful batches are retained', async t => {
  const dir = await fixture(t, query => {
    if (query.includes('?class ?root')) return taxonomy(query)
    if (query.includes('SELECT DISTINCT ?film')) {
      return response(query.includes('1990-01-01') ? Array.from({ length: 30 }, (_, i) => candidate(i + 1)) : [])
    }
    const ids: string[] = query.match(/tt\d+/g) ?? []
    if (ids.length > 15) return new Response(null, { status: 414 })
    if (ids.includes(imdb(1))) return new Response(null, { status: 403 })
    return response([detail(30)])
  })
  assert.deepEqual((await discoverMovies(dir, [], 30)).map(m => m.id), [imdb(30)])
  assert.match(await readFile(join(dir, 'report.json'), 'utf8'), /HTTP 403/)
})

test('missing classification evidence blocks discovery', async t => {
  const dir = await fixture(t, () => response([]))
  await assert.rejects(discoverMovies(dir, [], 5), /Incomplete Wikidata classification/)
})
