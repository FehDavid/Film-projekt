import { firstCatalogYear, selectCatalogMovies, wikidataGenres, type WikidataBinding } from './movie-catalog-import.js'

export const wikidataEndpoint = 'https://query-next.wikidata.org/sparql'
const pageSize = 240
const queryTimeoutMs = 15_000
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface GenrePeriod {
  genre: string
  first: number
  last: number
}

export interface CatalogSnapshot {
  source: typeof wikidataEndpoint
  version: 1
  retrievedAt: string
  bindings: WikidataBinding[]
  failedPages: string[]
}

function catalogQuery({ genre, first, last }: GenrePeriod, offset: number): string {
  const genreMatch = genre === wikidataGenres.animation || genre === wikidataGenres.documentary
    ? `{ ?film wdt:P136 wd:${genre}. } UNION { ?film wdt:P31/wdt:P279* wd:${genre}. }`
    : `?film wdt:P136 wd:${genre}.`
  return `
SELECT ?film ?imdb ?label ?sitelinks ?genre ?year (MIN(?official) AS ?localizedTitle) (MAX(?minutes) AS ?duration) WHERE {
  {
    SELECT ?film ?imdb ?label ?sitelinks ?genre (MIN(YEAR(?date)) AS ?year) WHERE {
      BIND(wd:${genre} AS ?genre)
      ${genreMatch}
      ?film wdt:P345 ?imdb; rdfs:label ?label; wikibase:sitelinks ?sitelinks; wdt:P577 ?date.
      FILTER(LANG(?label) = "hu")
      FILTER(?date >= "${first}-01-01T00:00:00Z"^^xsd:dateTime && ?date < "${last + 1}-01-01T00:00:00Z"^^xsd:dateTime)
      FILTER EXISTS { ?film wdt:P31/wdt:P279* wd:Q11424 . }
    }
    GROUP BY ?film ?imdb ?label ?sitelinks ?genre
    ORDER BY DESC(?sitelinks) ?film ?imdb
    LIMIT ${pageSize}
    OFFSET ${offset}
  }
  OPTIONAL { ?film wdt:P1476 ?official. FILTER(LANG(?official) = "hu") }
  OPTIONAL {
    ?film p:P2047 ?durationStatement.
    ?durationStatement a wikibase:BestRank; psn:P2047 ?runtime.
    ?runtime wikibase:quantityUnit wd:Q11574; wikibase:quantityAmount ?seconds.
    BIND(ROUND(?seconds / 60) AS ?minutes)
    FILTER(?minutes > 0 && ?minutes <= 1440)
  }
}
GROUP BY ?film ?imdb ?label ?sitelinks ?genre ?year
ORDER BY DESC(?sitelinks) ?film ?imdb`
}

async function loadPageInto(
  page: GenrePeriod,
  offset: number,
  snapshot: CatalogSnapshot,
): Promise<boolean> {
  const url = new URL(wikidataEndpoint)
  url.searchParams.set('query', catalogQuery(page, offset))
  url.searchParams.set('format', 'json')
  let reason = 'request failed'
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, {
        headers: {
          accept: 'application/sparql-results+json',
          'user-agent': 'MaNalamFilmCatalog/1.0 (Hungarian Wikidata film catalog import)',
        },
        signal: AbortSignal.timeout(queryTimeoutMs),
      })
      if (response.ok) {
        const payload = await response.json() as { results?: { bindings?: WikidataBinding[] } }
        if (!Array.isArray(payload.results?.bindings)) throw new Error('Missing SPARQL bindings')
        snapshot.bindings.push(...payload.results.bindings)
        return payload.results.bindings.length === pageSize
      }
      reason = `HTTP ${response.status}`
      const retryAfter = response.headers.get('retry-after')
      await response.body?.cancel()
      if (response.status === 429 && retryAfter) {
        const seconds = Number(retryAfter)
        const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now()
        if (wait > queryTimeoutMs) throw new RateLimitError(reason)
        if (attempt === 0) await pause(Math.max(1000, wait || 0))
      } else if (response.status < 500 && response.status !== 429 && response.status !== 408) {
        break
      } else if (attempt === 0) {
        await pause(1000)
      }
    } catch (error) {
      if (error instanceof RateLimitError) throw error
      reason = error instanceof Error ? error.message : 'request failed'
      if (attempt === 0) await pause(1000)
    }
  }
  snapshot.failedPages.push(`${page.genre}, ${page.first}–${page.last}, offset ${offset} (${reason})`)
  return false
}

class RateLimitError extends Error {}

export async function fetchCatalogSnapshot(target: number): Promise<CatalogSnapshot> {
  const retrievedAt = new Date().toISOString()
  const lastYear = new Date(retrievedAt).getUTCFullYear()
  const periods = [
    [firstCatalogYear, 1989],
    [1990, 2009],
    [2010, lastYear],
  ]
  const pages = Object.values(wikidataGenres).flatMap((genre) => periods.map(([first, last]) => ({ genre, first, last })))
  const snapshot: CatalogSnapshot = { source: wikidataEndpoint, version: 1, retrievedAt, bindings: [], failedPages: [] }
  const fullPages: GenrePeriod[] = []

  for (let index = 0; index < pages.length; index += 2) {
    const batch = pages.slice(index, index + 2)
    const completed = await Promise.all(batch.map((page) => loadPageInto(page, 0, snapshot)))
    fullPages.push(...batch.filter((_, resultIndex) => completed[resultIndex]))
  }
  if (selectCatalogMovies(snapshot.bindings, target, lastYear).movies.length < target) {
    for (let index = 0; index < fullPages.length; index += 2) {
      await Promise.all(fullPages.slice(index, index + 2).map((page) => loadPageInto(page, pageSize, snapshot)))
    }
  }
  return snapshot
}
