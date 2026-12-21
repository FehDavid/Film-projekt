import assert from 'node:assert/strict'
import test from 'node:test'
import { selectCatalogMovies, wikidataGenres, type CatalogImportMovie } from '../src/movie-catalog-import.js'
import { catalogBindingsWithReleaseEvidence, fetchCatalogSnapshot, verifyAnimatedMovies } from '../src/movie-catalog-wikidata.js'

function movie(imdbId: string): CatalogImportMovie {
  return {
    id: imdbId, imdbId, title: imdbId, year: 2010, duration: 90,
    familiarity: 'known', genres: ['drama'], synopsis: null,
  }
}

function result(bindings: object[]): Response {
  return Response.json({ head: { vars: ['imdb', 'year'] }, results: { bindings } })
}

function retainedCatalog(size: number, animationCount = 0): CatalogImportMovie[] {
  const bundled = selectCatalogMovies([], 2000).movies
  const otherGenres = (Object.keys(wikidataGenres) as CatalogImportMovie['genres']).filter(genre => genre !== 'animation')
  const additionalAnimation = animationCount - bundled.filter(movie => movie.genres.includes('animation')).length
  return [...bundled, ...Array.from({ length: size - bundled.length }, (_, index): CatalogImportMovie => ({
    ...movie(`tt${4000000 + index}`), genres: index < additionalAnimation ? [...otherGenres, 'animation'] : otherGenres,
    familiarity: index % 2 ? 'known' : 'hidden',
  }))]
}

test('credits verified animation coverage before fetching another genre page', async (t) => {
  const existing = retainedCatalog(2000)
  const animated = new Set(existing.slice(-160).map(({ imdbId }) => imdbId))
  let extraPages = 0
  t.mock.method(globalThis, 'fetch', async (input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : input.searchParams.get('query')
    if (query?.includes('SELECT DISTINCT ?imdb')) {
      return result((query.match(/tt\d+/g) ?? []).filter(id => animated.has(id)).map(id => ({ imdb: { value: id } })))
    }
    if (query?.includes('VALUES ?imdb')) {
      return result((query.match(/tt\d+/g) ?? []).map(id => ({ imdb: { value: id }, year: { value: '2010' } })))
    }
    if (query?.includes('OFFSET 240')) {
      extraPages++
      return new Response(null, { status: 403 })
    }
    return result(Array.from({ length: 240 }, () => ({})))
  })

  const snapshot = await fetchCatalogSnapshot(2000, existing)
  assert.equal(extraPages, 0)
  assert.deepEqual(snapshot.failedPages, [])
  assert.equal(snapshot.animatedImdbIds.length, animated.size)
})

test('reports deficient genres before paging when retained titles fill the catalog', async (t) => {
  const existing = retainedCatalog(2000)
  let extraPages = 0
  t.mock.method(globalThis, 'fetch', async (input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : input.searchParams.get('query')
    if (query?.includes('SELECT DISTINCT ?imdb')) return result([])
    if (query?.includes('VALUES ?imdb')) {
      return result((query.match(/tt\d+/g) ?? []).map(id => ({ imdb: { value: id }, year: { value: '2010' } })))
    }
    if (query?.includes('OFFSET 0')) return result(Array.from({ length: 240 }, () => ({})))
    extraPages++
    return result([])
  })

  await assert.rejects(fetchCatalogSnapshot(2000, existing), /retained titles.*genre coverage.*animation/i)
  assert.equal(extraPages, 0)
})

test('continues paging when dropping a first-page candidate can improve coverage', async (t) => {
  const existing = retainedCatalog(1999, 149)
  const candidate = (id: number, genre: string) => ({
    film: { value: `http://www.wikidata.org/entity/Q${id}` },
    imdb: { value: `tt${id}` },
    label: { value: 'Film', 'xml:lang': 'hu' },
    year: { value: '2010' },
    sitelinks: { value: '30' },
    genre: { value: `http://www.wikidata.org/entity/${genre}` },
    duration: { value: '90' },
  })
  const animated = candidate(8800002, wikidataGenres.animation)
  let extraPages = 0
  t.mock.method(globalThis, 'fetch', async (input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : input.searchParams.get('query')
    if (query?.includes('SELECT DISTINCT ?imdb')) return result([])
    if (query?.includes('VALUES ?imdb')) {
      return result((query.match(/tt\d+/g) ?? []).map(id => ({ imdb: { value: id }, year: { value: '2010' } })))
    }
    if (!query?.includes(`BIND(wd:${wikidataGenres.animation}`) || !query.includes('<= 2009')) return result([])
    if (query.includes('OFFSET 0')) {
      return result([candidate(8800001, wikidataGenres.drama), ...Array.from({ length: 239 }, () => ({}))])
    }
    extraPages++
    return result([animated])
  })

  const snapshot = await fetchCatalogSnapshot(2000, existing)
  assert.equal(extraPages, 1)
  const { movies } = selectCatalogMovies(catalogBindingsWithReleaseEvidence(snapshot), 2000, 2025, existing)
  assert.equal(movies.at(-1)?.imdbId, animated.imdb.value)
})

test('Wikidata confirms years for existing IMDb IDs outside the candidate pages', async (t) => {
  const reissue = 'tt1000001'
  const missing = 'tt1000002'
  t.mock.method(globalThis, 'fetch', async (_input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : null
    if (!query?.includes('VALUES ?imdb')) return result([])
    if (query.includes('SELECT DISTINCT ?imdb')) return result([{ imdb: { value: missing } }])
    assert.match(query, /MIN\(YEAR\(\?release\)\)/)
    assert.match(query, /wikibase:DeprecatedRank/)
    assert.ok(query.includes(reissue))
    assert.ok(query.includes(missing))
    return result([{ imdb: { type: 'literal', value: reissue }, year: { type: 'literal', value: '1985' } }])
  })

  const snapshot = await fetchCatalogSnapshot(60, [movie(reissue), movie(missing)])

  assert.equal(snapshot.version, 4)
  assert.equal(snapshot.releaseEvidenceRevision, 1)
  assert.deepEqual(snapshot.verifiedReleaseYears, { [reissue]: 1985 })
  assert.deepEqual(snapshot.releaseYearCheck, { missingImdbIds: [missing], failedImdbIds: [] })
  assert.deepEqual(snapshot.animatedImdbIds, [missing])
  assert.deepEqual(snapshot.failedPages, [])
})

test('Wikidata carries non-feature classifications and verified runtime into selection', async (t) => {
  const short = 'tt7000001'
  const feature = 'tt0114287'
  const concert = 'tt7000003'
  t.mock.method(globalThis, 'fetch', async (_input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : null
    if (!query?.includes('MIN(YEAR(?release))')) return result([])
    assert.match(query, /wd:Q24862/)
    assert.match(query, /wd:Q21191270/)
    assert.match(query, /wd:Q5398426/)
    assert.doesNotMatch(query, /wd:Q506240/)
    assert.match(query, /\(wdt:P31\/wdt:P279\*\|wdt:P136\) \?nonFeatureClass/)
    return result([
      { imdb: { value: short }, year: { value: '2010' }, duration: { value: '90' }, nonFeature: { value: '1' } },
      { imdb: { value: feature }, year: { value: '1995' }, duration: { value: '139' }, nonFeature: { value: '0' } },
      { imdb: { value: concert }, year: { value: '2010' }, duration: { value: '95' }, nonFeature: { value: '1' } },
    ])
  })

  const existing = [short, feature, concert].map(imdbId => ({ ...movie(imdbId), duration: null }))
  const snapshot = await fetchCatalogSnapshot(60, existing)
  assert.deepEqual(snapshot.nonFeatureImdbIds, [short, concert])
  const { movies } = selectCatalogMovies(catalogBindingsWithReleaseEvidence(snapshot), 60, 2025, existing)
  assert.equal(movies.find(({ imdbId }) => imdbId === feature)?.duration, 139)
  assert.ok(movies.every(({ imdbId }) => imdbId !== short && imdbId !== concert))
})

test('Wikidata candidate periods operate on the earliest release across statement ranks', async (t) => {
  const queries: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: URL) => {
    queries.push(new URL(input).searchParams.get('query') ?? '')
    return result([])
  })

  await fetchCatalogSnapshot(60)

  assert.ok(queries.length)
  for (const query of queries) {
    assert.match(query, /p:P577 \?dateStatement/)
    assert.match(query, /\?dateRank != wikibase:DeprecatedRank/)
    assert.match(query, /HAVING\(MIN\(YEAR\(\?date\)\) >= (1990|2010)/)
    assert.doesNotMatch(query, /FILTER\(\?date >=/)
  }
})

test('Wikidata verifies animation for new candidates with confirmed release years', async (t) => {
  const candidate = 'tt1000001'
  const missingYear = 'tt1000002'
  t.mock.method(globalThis, 'fetch', async (input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : null
    if (query?.includes('MIN(YEAR(?release))')) return result([{ imdb: { value: candidate }, year: { value: '2010' } }])
    if (query?.includes('SELECT DISTINCT ?imdb')) {
      assert.ok(query.includes(candidate))
      assert.ok(!query.includes(missingYear))
      return result([{ imdb: { value: candidate } }])
    }
    const page = input.searchParams.get('query') ?? ''
    return page.includes('BIND(wd:Q319221') ? result([
      { imdb: { value: candidate }, year: { value: '2010' } },
      { imdb: { value: missingYear }, year: { value: '2011' } },
    ]) : result([])
  })

  const snapshot = await fetchCatalogSnapshot(60)
  assert.deepEqual(snapshot.animatedImdbIds, [candidate])
  assert.deepEqual(snapshot.releaseYearCheck?.missingImdbIds, [missingYear])
})

test('Wikidata splits oversized release lookups and distinguishes failed batches from missing dates', async (t) => {
  const imdbIds = Array.from({ length: 30 }, (_, index) => `tt${1000000 + index}`)
  t.mock.method(globalThis, 'fetch', async (_input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : null
    if (!query?.includes('MIN(YEAR(?release))')) return result([])
    const ids: string[] = query.match(/tt\d+/g) ?? []
    if (ids.length > 15) return new Response(null, { status: 414 })
    if (ids.includes(imdbIds[0])) return new Response(null, { status: 403 })
    return result(ids.slice(1).map((id) => ({
      imdb: { type: 'literal', value: id },
      year: { type: 'literal', value: '2010' },
    })))
  })

  const snapshot = await fetchCatalogSnapshot(60, imdbIds.map(movie))

  assert.deepEqual(snapshot.releaseYearCheck, { failedImdbIds: imdbIds.slice(0, 15), missingImdbIds: [imdbIds[15]] })
  assert.equal(Object.keys(snapshot.verifiedReleaseYears).length, 14)
  assert.equal(snapshot.failedPages.length, 1)
  assert.match(snapshot.failedPages[0], /HTTP 403/)
})

test('Wikidata verifies animation in bounded batches from classifications and traditional animation', async (t) => {
  const imdbIds = Array.from({ length: 151 }, (_, index) => `tt${1000000 + index}`)
  const requested: string[][] = []
  t.mock.method(globalThis, 'fetch', async (_input: URL, options?: RequestInit) => {
    assert.equal(options?.method, 'POST')
    assert.ok(options.body instanceof URLSearchParams)
    const query = options.body.get('query') ?? ''
    assert.match(query, /\(wdt:P31\|wdt:P136\) \?animationClass/)
    assert.match(query, /\?animationClass wdt:P279\* wd:Q202866/)
    assert.match(query, /FILTER NOT EXISTS \{ \?animationClass wdt:P279\* wd:Q25110269/)
    assert.match(query, /wdt:P2079 wd:Q184781/)
    assert.match(query, /FILTER NOT EXISTS \{[^}]*wd:Q517386/)
    assert.doesNotMatch(query, /Q(?:2850042|1049253|1401416|676252)\b/)
    const ids = query.match(/tt\d+/g) ?? []
    requested.push(ids)
    return result([{ imdb: { value: ids[0] } }, { imdb: { value: ids[0] } }])
  })

  assert.deepEqual(await verifyAnimatedMovies([...imdbIds, imdbIds[0], 'invalid']), [imdbIds[0], imdbIds[150]])
  assert.deepEqual(requested, [imdbIds.slice(0, 150), imdbIds.slice(150)])
})

test('Wikidata animation verification includes individually reviewed animated hybrids', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => result([]))

  const imdbIds = ['tt4823776', 'tt2967856', 'tt0499549']
  assert.deepEqual(await verifyAnimatedMovies(imdbIds), ['tt2967856', 'tt4823776'])
})

test('Wikidata recognizes a Best Animated Feature nominee without an animation genre', async (t) => {
  const mitchells = 'tt7979580'
  const avatar = 'tt0499549'
  t.mock.method(globalThis, 'fetch', async (_input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') ?? '' : ''
    const checksAnimatedFeatureAwards = /\(wdt:P1411\|wdt:P166\)/.test(query) && query.includes('wd:Q106800')
    return result(checksAnimatedFeatureAwards ? [{ imdb: { value: mitchells } }] : [])
  })

  assert.deepEqual(await verifyAnimatedMovies([mitchells, avatar]), [mitchells])
})

test('a failed animation check marks a Wikidata snapshot incomplete', async (t) => {
  t.mock.method(globalThis, 'fetch', async (_input: URL, options?: RequestInit) => {
    const query = options?.body instanceof URLSearchParams ? options.body.get('query') : null
    if (query?.includes('SELECT DISTINCT ?imdb')) return new Response(null, { status: 403 })
    return result([])
  })

  const snapshot = await fetchCatalogSnapshot(60, [movie('tt0129167')])
  assert.deepEqual(snapshot.animatedImdbIds, [])
  assert.deepEqual(snapshot.failedPages, ['animation classification (HTTP 403)'])
})
