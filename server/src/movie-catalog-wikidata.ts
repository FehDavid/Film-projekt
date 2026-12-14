import { catalogHybridIds, catalogOverrides } from '../../shared/catalog-editorial.js'
import { bundledMovieImdbId, minimumGenreCoverage } from '../../shared/movie-catalog-policy.js'
import { catalogCoverage, firstCatalogYear, selectCatalogMovies, wikidataGenres, type CatalogImportMovie, type CatalogSelectionOptions, type WikidataBinding } from './movie-catalog-import.js'

export const wikidataEndpoint = 'https://query-next.wikidata.org/sparql'
export const releaseEvidenceRevision = 1
const pageSize = 240
const releaseBatchSize = 150
const minimumReleaseBatchSize = 25
const animationBatchSize = 150
const minimumAnimationBatchSize = 25
const queryTimeoutMs = 15_000
const imdbPattern = /^tt\d{7,62}$/
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
export const nonFeatureClasses = [
  'Q24862', // short film
  'Q5398426', // television series
  'Q3464665', // television season
  'Q21191270', // television series episode
  'Q1259759', // miniseries
  'Q1261214', // television special
  'Q140299056', // stand-up special
  'Q430525', // concert film
]

export const filmRuntime = `
  ?film p:P2047 ?durationStatement.
  ?durationStatement a wikibase:BestRank; psn:P2047 ?runtime.
  ?runtime wikibase:quantityUnit wd:Q11574; wikibase:quantityAmount ?seconds.
  BIND(FLOOR(?seconds / 60) AS ?minutes)
  FILTER(?minutes > 0 && ?minutes <= 1440)
`

// Wikidata's live-action/animated class also covers films with incidental animation.
const animatedFilmClass = `
  ?film (wdt:P31|wdt:P136) ?animationClass.
  ?animationClass wdt:P279* wd:${wikidataGenres.animation}.
  FILTER NOT EXISTS { ?animationClass wdt:P279* wd:Q25110269. }`

interface GenrePeriod {
  genre: string
  first: number
  last: number
}

export interface CatalogSnapshot {
  source: typeof wikidataEndpoint
  version: 4
  releaseEvidenceRevision: typeof releaseEvidenceRevision
  retrievedAt: string
  bindings: WikidataBinding[]
  failedPages: string[]
  verifiedReleaseYears: Record<string, number>
  verifiedDurations: Record<string, number>
  animatedImdbIds: string[]
  nonFeatureImdbIds: string[]
  releaseYearCheck?: { missingImdbIds: string[]; failedImdbIds: string[] }
}

export function catalogBindingsWithReleaseEvidence(
  { bindings, verifiedReleaseYears, verifiedDurations, nonFeatureImdbIds }: CatalogSnapshot,
): WikidataBinding[] {
  const nonFeature = new Set(nonFeatureImdbIds)
  const verified = new Set([...Object.keys(verifiedReleaseYears), ...Object.keys(verifiedDurations), ...nonFeature])
  return [
    ...bindings.map(binding => {
      const imdbId = binding?.imdb?.value
      if (imdbId && !Object.hasOwn(verifiedReleaseYears, imdbId) && catalogOverrides[imdbId]?.year === undefined) {
        return { film: binding.film, imdb: binding.imdb, year: binding.year, nonFeature: binding.nonFeature }
      }
      return binding
    }),
    ...[...verified].map(imdbId => ({
      imdb: { value: imdbId },
      year: Object.hasOwn(verifiedReleaseYears, imdbId) ? { value: String(verifiedReleaseYears[imdbId]) } : undefined,
      duration: Object.hasOwn(verifiedDurations, imdbId) ? { value: String(verifiedDurations[imdbId]) } : undefined,
      nonFeature: nonFeature.has(imdbId) ? { value: '1' } : undefined,
    })),
  ]
}

function catalogQuery({ genre, first, last }: GenrePeriod, offset: number): string {
  let genreMatch = `?film wdt:P136 wd:${genre}.`
  if (genre === wikidataGenres.animation) genreMatch = animatedFilmClass
  if (genre === wikidataGenres.documentary) {
    genreMatch = `{ ?film wdt:P136 wd:${genre}. } UNION { ?film wdt:P31/wdt:P279* wd:${genre}. }`
  }
  return `
SELECT ?film ?imdb ?label ?sitelinks ?genre ?year (MIN(?official) AS ?localizedTitle) (MAX(?minutes) AS ?duration) WHERE {
  {
    SELECT ?film ?imdb ?label ?sitelinks ?genre (MIN(YEAR(?date)) AS ?year) WHERE {
      BIND(wd:${genre} AS ?genre)
      ${genreMatch}
      ?film wdt:P345 ?imdb; rdfs:label ?label; wikibase:sitelinks ?sitelinks; p:P577 ?dateStatement.
      ?dateStatement ps:P577 ?date; wikibase:rank ?dateRank.
      FILTER(?dateRank != wikibase:DeprecatedRank && DATATYPE(?date) = xsd:dateTime)
      FILTER(LANG(?label) = "hu")
      FILTER EXISTS { ?film wdt:P31/wdt:P279* wd:Q11424 . }
    }
    GROUP BY ?film ?imdb ?label ?sitelinks ?genre
    HAVING(MIN(YEAR(?date)) >= ${first} && MIN(YEAR(?date)) <= ${last})
    ORDER BY DESC(?sitelinks) ?film ?imdb
    LIMIT ${pageSize}
    OFFSET ${offset}
  }
  OPTIONAL { ?film wdt:P1476 ?official. FILTER(LANG(?official) = "hu") }
  OPTIONAL { ${filmRuntime} }
}
GROUP BY ?film ?imdb ?label ?sitelinks ?genre ?year
ORDER BY DESC(?sitelinks) ?film ?imdb`
}

function releaseYearQuery(imdbIds: readonly string[]): string {
  // Genre ancestry can describe a film's subject without establishing its format.
  return `
SELECT ?imdb (MIN(YEAR(?release)) AS ?year) (MAX(?minutes) AS ?duration) (MAX(?nonFeatureValue) AS ?nonFeature) WHERE {
  VALUES ?imdb { ${imdbIds.map((id) => JSON.stringify(id)).join(' ')} }
  ?film wdt:P345 ?imdb.
  OPTIONAL {
    ?film p:P577 ?statement.
    ?statement ps:P577 ?release; wikibase:rank ?rank.
    FILTER(?rank != wikibase:DeprecatedRank && DATATYPE(?release) = xsd:dateTime)
  }
  OPTIONAL { ${filmRuntime} }
  BIND(IF(EXISTS {
    VALUES ?nonFeatureClass { ${nonFeatureClasses.map(id => `wd:${id}`).join(' ')} }
    ?film (wdt:P31/wdt:P279*|wdt:P136) ?nonFeatureClass.
  }, 1, 0) AS ?nonFeatureValue)
}
GROUP BY ?imdb`
}

function animationQuery(imdbIds: readonly string[]): string {
  // Traditional animation is a filmmaking method. CGI and motion capture alone can be effects in live action.
  return `
SELECT DISTINCT ?imdb WHERE {
  VALUES ?imdb { ${imdbIds.map((id) => JSON.stringify(id)).join(' ')} }
  ?film wdt:P345 ?imdb.
  FILTER(
    EXISTS { ${animatedFilmClass} }
    || EXISTS {
      VALUES ?animatedFeatureAward { wd:Q106800 wd:Q1800189 wd:Q922357 }
      ?film (wdt:P1411|wdt:P166) ?animatedFeatureAward.
    }
    || EXISTS {
      ?film wdt:P2079 wd:Q184781.
      FILTER NOT EXISTS { ?film (wdt:P31|wdt:P136)/wdt:P279* wd:Q517386. }
    }
  )
}`
}

class RateLimitError extends Error {}

export class QueryError extends Error {
  constructor(message: string, readonly splittable: boolean) {
    super(message)
  }
}

export async function loadBindings(query: string, method: 'GET' | 'POST'): Promise<WikidataBinding[]> {
  const url = new URL(wikidataEndpoint)
  const params = new URLSearchParams({ query, format: 'json', timeout: '13s' })
  if (method === 'GET') url.search = params.toString()
  let failure = new QueryError('request failed', false)
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        method,
        body: method === 'POST' ? params : undefined,
        headers: {
          accept: 'application/sparql-results+json',
          'user-agent': 'MaNalamFilmCatalog/1.0 (Hungarian Wikidata film catalog import)',
        },
        signal: AbortSignal.timeout(queryTimeoutMs),
      })
      if (response.ok) {
        const payload = await response.json() as { results?: { bindings?: WikidataBinding[] }; meta?: { 'result-size-total'?: number } }
        if (!Array.isArray(payload.results?.bindings)) throw new Error('Missing SPARQL bindings')
        const total = payload.meta?.['result-size-total']
        if (total !== undefined && total > payload.results.bindings.length) throw new Error('Incomplete SPARQL response')
        return payload.results.bindings
      }
      const status = response.status
      failure = new QueryError(`HTTP ${status}`, [408, 413, 414, 504].includes(status))
      const retryAfter = response.headers.get('retry-after')
      await response.body?.cancel()
      if (status === 429 && attempt > 0) throw new RateLimitError(failure.message)
      if (status === 429 && retryAfter) {
        const seconds = Number(retryAfter)
        const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now()
        if (wait > queryTimeoutMs) throw new RateLimitError(failure.message)
        if (attempt === 0) await pause(Math.max(1000, wait || 0))
      } else if (status < 500 && status !== 429 && status !== 408) {
        break
      } else if (attempt === 0) {
        await pause(1000)
      }
    } catch (error) {
      if (error instanceof RateLimitError) throw error
      failure = new QueryError(
        error instanceof Error ? error.message : 'request failed',
        error instanceof Error && error.name === 'TimeoutError',
      )
      if (attempt === 0) await pause(1000)
    }
  }
  throw failure
}

export async function verifyAnimatedMovies(imdbIds: readonly string[]): Promise<string[]> {
  const ids = [...new Set(imdbIds.filter(id => imdbPattern.test(id)))].sort()
  const animated = new Set(ids.filter(id => catalogHybridIds.has(id)))

  async function verifyBatch(batch: string[]): Promise<void> {
    let bindings: WikidataBinding[]
    try {
      bindings = await loadBindings(animationQuery(batch), 'POST')
    } catch (error) {
      if (!(error instanceof QueryError) || !error.splittable || batch.length <= minimumAnimationBatchSize) throw error
      const middle = Math.floor(batch.length / 2)
      await verifyBatch(batch.slice(0, middle))
      await verifyBatch(batch.slice(middle))
      return
    }
    const requested = new Set(batch)
    for (const binding of bindings) {
      const imdbId = binding?.imdb?.value
      if (typeof imdbId !== 'string' || !requested.has(imdbId)) {
        throw new QueryError('Invalid IMDb animation result', false)
      }
      animated.add(imdbId)
    }
  }

  for (let index = 0; index < ids.length; index += animationBatchSize) {
    await verifyBatch(ids.slice(index, index + animationBatchSize))
  }
  return [...animated].sort()
}

async function loadPageInto(page: GenrePeriod, offset: number, snapshot: CatalogSnapshot): Promise<boolean> {
  try {
    const bindings = await loadBindings(catalogQuery(page, offset), 'GET')
    snapshot.bindings.push(...bindings)
    return bindings.length === pageSize
  } catch (error) {
    if (!(error instanceof QueryError)) throw error
    snapshot.failedPages.push(`${page.genre}, ${page.first}–${page.last}, offset ${offset} (${error.message})`)
    return false
  }
}

type ReleaseYearCheck = NonNullable<CatalogSnapshot['releaseYearCheck']>

async function loadReleaseYears(
  imdbIds: string[],
  snapshot: CatalogSnapshot,
  check: ReleaseYearCheck,
): Promise<void> {
  try {
    const bindings = await loadBindings(releaseYearQuery(imdbIds), 'POST')
    const requested = new Set(imdbIds)
    const years = new Map<string, number>()
    const durations = new Map<string, number>()
    const nonFeature = new Set<string>()
    for (const binding of bindings) {
      const imdbId = binding?.imdb?.value
      const year = binding?.year?.value
      const duration = binding?.duration?.value
      const flag = binding?.nonFeature?.value
      if (!imdbId || !requested.has(imdbId)
        || (year !== undefined && (!/^\d+$/.test(year) || !Number.isSafeInteger(Number(year)) || Number(year) < 1))
        || (duration !== undefined && (!/^\d+(?:\.0+)?$/.test(duration) || Number(duration) < 1 || Number(duration) > 1440))
        || (flag !== undefined && flag !== '0' && flag !== '1')) {
        throw new QueryError('Invalid IMDb release evidence', false)
      }
      if (year !== undefined) years.set(imdbId, Math.min(Number(year), years.get(imdbId) ?? Infinity))
      if (duration !== undefined) durations.set(imdbId, Math.max(Number(duration), durations.get(imdbId) ?? 0))
      if (flag === '1') nonFeature.add(imdbId)
    }
    for (const [imdbId, year] of years) snapshot.verifiedReleaseYears[imdbId] = year
    for (const [imdbId, duration] of durations) snapshot.verifiedDurations[imdbId] = duration
    snapshot.nonFeatureImdbIds.push(...nonFeature)
    check.missingImdbIds.push(...imdbIds.filter((id) => !years.has(id)))
  } catch (error) {
    if (!(error instanceof QueryError)) throw error
    if (error.splittable && imdbIds.length > minimumReleaseBatchSize) {
      const middle = Math.floor(imdbIds.length / 2)
      await loadReleaseYears(imdbIds.slice(0, middle), snapshot, check)
      await loadReleaseYears(imdbIds.slice(middle), snapshot, check)
      return
    }
    check.failedImdbIds.push(...imdbIds)
    snapshot.failedPages.push(`release years for ${imdbIds.length} IMDb IDs beginning ${imdbIds[0]} (${error.message})`)
  }
}

export async function fetchCatalogSnapshot(
  target: number,
  existing: readonly CatalogImportMovie[] = [],
  options: CatalogSelectionOptions = {},
): Promise<CatalogSnapshot> {
  const retrievedAt = new Date().toISOString()
  const lastYear = new Date(retrievedAt).getUTCFullYear()
  const periods = [
    [firstCatalogYear, 2009],
    [2010, lastYear],
  ]
  const pages = Object.values(wikidataGenres).flatMap((genre) => periods.map(([first, last]) => ({ genre, first, last })))
  const releaseYearCheck: ReleaseYearCheck = { missingImdbIds: [], failedImdbIds: [] }
  const snapshot: CatalogSnapshot = {
    source: wikidataEndpoint,
    version: 4,
    releaseEvidenceRevision,
    retrievedAt,
    bindings: [],
    failedPages: [],
    verifiedReleaseYears: {},
    verifiedDurations: {},
    animatedImdbIds: [],
    nonFeatureImdbIds: [],
    releaseYearCheck,
  }
  const fullPages: GenrePeriod[] = []
  const checked = new Set<string>()
  const checkedAnimation = new Set<string>()
  const active = existing.filter(movie => movie.catalogActive !== false)

  async function verifyReleaseYears(ids: string[]) {
    const pending = [...new Set(ids.filter((id) => imdbPattern.test(id) && !checked.has(id)))].sort()
    for (let index = 0; index < pending.length; index += releaseBatchSize) {
      const batch = pending.slice(index, index + releaseBatchSize)
      for (const id of batch) checked.add(id)
      await loadReleaseYears(batch, snapshot, releaseYearCheck)
    }
  }

  async function verifyAnimation() {
    if (snapshot.failedPages.length) return
    const pending = [...new Set([
      ...active.map(({ imdbId }) => imdbId),
      ...Object.keys(snapshot.verifiedReleaseYears),
    ])].filter(id => !checkedAnimation.has(id))
    try {
      snapshot.animatedImdbIds.push(...await verifyAnimatedMovies(pending))
      for (const id of pending) checkedAnimation.add(id)
    } catch (error) {
      if (!(error instanceof QueryError || error instanceof RateLimitError)) throw error
      snapshot.failedPages.push(`animation classification (${error.message})`)
    }
  }

  for (let index = 0; index < pages.length; index += 2) {
    const batch = pages.slice(index, index + 2)
    const completed = await Promise.all(batch.map((page) => loadPageInto(page, 0, snapshot)))
    fullPages.push(...batch.filter((_, resultIndex) => completed[resultIndex]))
  }
  await verifyReleaseYears([
    ...active.filter(({ id, imdbId }) => bundledMovieImdbId(id) !== imdbId).map(({ imdbId }) => imdbId),
    ...snapshot.bindings.map((binding) => binding?.imdb?.value ?? ''),
  ])
  await verifyAnimation()
  let pending = fullPages
  for (let offset = pageSize; !snapshot.failedPages.length; offset += pageSize) {
    const { movies, retainedCount } = selectCatalogMovies(
      catalogBindingsWithReleaseEvidence(snapshot), target, lastYear, existing, new Set(snapshot.animatedImdbIds), options,
    )
    const checkCoverage = options.addOnly || target >= minimumGenreCoverage * Object.keys(wikidataGenres).length
    const insufficient = !checkCoverage ? [] : catalogCoverage(movies).filter(
      ({ total, known, hidden }) => total < minimumGenreCoverage || !known || !hidden,
    )
    if (movies.length >= target && !insufficient.length) break
    if (retainedCount >= target) {
      const genres = insufficient.map(({ genre, total, known, hidden }) =>
        `${genre} (${total} total, ${known} known, ${hidden} hidden)`).join(', ')
      throw new Error(`The retained titles fill the catalog. Genre coverage is insufficient for ${genres}. ` +
        'Review these genres or free catalog slots before retrying.')
    }
    if (!pending.length) break
    const next: GenrePeriod[] = []
    for (let index = 0; index < pending.length; index += 2) {
      const batch = pending.slice(index, index + 2)
      const loaded = await Promise.all(batch.map(page => loadPageInto(page, offset, snapshot)))
      next.push(...batch.filter((_, resultIndex) => loaded[resultIndex]))
    }
    await verifyReleaseYears(snapshot.bindings.map((binding) => binding?.imdb?.value ?? ''))
    await verifyAnimation()
    pending = next
  }
  return snapshot
}
