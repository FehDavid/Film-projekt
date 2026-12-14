import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { firstCatalogYear, selectCatalogMovies, wikidataGenres, type CatalogImportMovie, type WikidataBinding } from './movie-catalog-import.js'
import { filmRuntime, loadBindings, nonFeatureClasses, QueryError, wikidataEndpoint } from './movie-catalog-wikidata.js'

type Row = WikidataBinding & Partial<Record<'root' | 'class' | 'classIds' | 'genreIds' | 'methodIds' | 'awardIds', { value: string }>>
import { letterboxdYears } from '../../shared/movie-catalog-policy.js'

const genres = Object.values(wikidataGenres)
const hybrid = 'Q25110269'
const effects = 'Q517386'
const doubleFeature = 'Q1251417'
const mockumentary = 'Q459435'
// These performances lack the concert-film class on Wikidata.
const performances = new Set(['tt1702443', 'tt0893382', 'tt4935462', 'tt0473692', 'tt0380275', 'tt35616060', 'tt35534649', 'tt36049393'])
const roots = [...genres, ...nonFeatureClasses, hybrid, effects]
const entity = 'http://www.wikidata.org/entity/'

const ancestry = `
SELECT DISTINCT ?class ?root WHERE {
  VALUES ?root { ${roots.map(id => `wd:${id}`).join(' ')} }
  ?class wdt:P279* ?root.
}`

function titles(first: number, end: number) {
  return `
SELECT DISTINCT ?film ?imdb ?label ?sitelinks WHERE {
  ?film wdt:P31/wdt:P279* wd:Q11424; wdt:P345 ?imdb; rdfs:label ?label;
    wdt:P2047 ?duration; wdt:P577 ?date; wikibase:sitelinks ?sitelinks.
  FILTER(LANG(?label)="hu")
  FILTER(?date >= "${first}-01-01T00:00:00Z"^^xsd:dateTime &&
         ?date < "${end}-01-01T00:00:00Z"^^xsd:dateTime && ?date <= NOW())
} ORDER BY ?film ?imdb`
}

function details(ids: string[]) {
  return `
SELECT ?imdb (MIN(YEAR(?release)) AS ?year) (MAX(?minutes) AS ?duration) (MIN(?official) AS ?localizedTitle)
  (GROUP_CONCAT(DISTINCT STR(?genre); separator=",") AS ?genreIds)
  (GROUP_CONCAT(DISTINCT STR(?class); separator=",") AS ?classIds)
  (GROUP_CONCAT(DISTINCT STR(?method); separator=",") AS ?methodIds)
  (GROUP_CONCAT(DISTINCT STR(?award); separator=",") AS ?awardIds)
WHERE {
  VALUES ?imdb { ${ids.map(id => JSON.stringify(id)).join(' ')} }
  ?film wdt:P345 ?imdb; wdt:P31 ?class; p:P577 ?statement.
  FILTER NOT EXISTS { ?film p:P345/ps:P345 ?secondId. FILTER(?secondId != ?imdb) }
  FILTER NOT EXISTS { ?secondMovie wdt:P345 ?imdb. FILTER(?secondMovie != ?film) }
  ?statement ps:P577 ?release; wikibase:rank ?rank.
  FILTER(?rank != wikibase:DeprecatedRank && DATATYPE(?release) = xsd:dateTime)
  ${filmRuntime}
  OPTIONAL { ?film wdt:P1476 ?official. FILTER(LANG(?official) = "hu") }
  OPTIONAL { ?film wdt:P136 ?genre. }
  OPTIONAL { ?film wdt:P2079 ?method. FILTER(?method=wd:Q184781) }
  OPTIONAL { ?film (wdt:P1411|wdt:P166) ?award. FILTER(?award IN (wd:Q106800,wd:Q1800189,wd:Q922357)) }
} GROUP BY ?imdb`
}

async function checkpoint(directory: string, query: string): Promise<Row[]> {
  const key = createHash('sha256').update(wikidataEndpoint).update(query).digest('hex')
  const file = join(directory, `${key}.json`)
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
  const rows = await loadBindings(query, 'POST')
  const temp = `${file}.${process.pid}.tmp`
  await writeFile(temp, JSON.stringify(rows))
  await rename(temp, file)
  return rows
}

const qids = (field?: { value: string }): string[] => field?.value.match(/Q[1-9]\d*/g) ?? []

function classify(source: Row, row: Row, ancestors: Map<string, Set<string>>): WikidataBinding[] {
  const classes = qids(row.classIds)
  const tags = qids(row.genreIds)
  const matches = (id: string, root: string) => ancestors.get(id)?.has(root)
  const subgenres: Record<string, string[]> = {
    Q860626: [wikidataGenres.romance, wikidataGenres.comedy],
    Q859369: [wikidataGenres.drama, wikidataGenres.comedy],
    Q1535153: [wikidataGenres.action],
    Q1200678: [wikidataGenres.crime],
  }
  const types = [...classes, ...tags, ...tags.flatMap(id => subgenres[id] ?? [])]
  if (!classes.length || !row.duration || !row.year || types.includes(doubleFeature)
    || nonFeatureClasses.some(root => tags.includes(root) || classes.some(id => matches(id, root)))
    || types.some(id => matches(id, 'Q430525'))) return []
  const animated = types.some(id => matches(id, wikidataGenres.animation) && !matches(id, hybrid))
    || qids(row.awardIds).length > 0 || (qids(row.methodIds).length > 0 && !types.some(id => matches(id, effects)))
  return genres.filter(root => {
    if (root === wikidataGenres.animation) return animated
    if (root === wikidataGenres.documentary && types.includes(mockumentary)) return false
    return types.some(id => id === root || matches(id, root))
  })
    .map(id => ({
      ...source, year: row.year, duration: row.duration, localizedTitle: row.localizedTitle,
      genre: { value: entity + id },
    }))
}

export async function discoverMovies(
  directory: string, existing: readonly CatalogImportMovie[], count: number, priority: Row[] = [],
): Promise<CatalogImportMovie[]> {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Expected a positive candidate count.')
  await mkdir(directory, { recursive: true })
  const year = new Date().getUTCFullYear()
  const ancestors = new Map<string, Set<string>>()
  for (const row of await checkpoint(directory, ancestry)) {
    const id = qids(row.class)[0]
    const root = qids(row.root)[0]
    if (!id || !roots.includes(root)) throw new Error('Invalid Wikidata film classification.')
    if (!ancestors.has(id)) ancestors.set(id, new Set())
    ancestors.get(id)!.add(root)
  }
  if (roots.some(root => !ancestors.get(root)?.has(root))) throw new Error('Incomplete Wikidata classification.')

  const failures: string[] = []
  const heldForReview: string[] = []
  const reserved = new Set(existing.map(movie => movie.imdbId))
  const byId = new Map<string, Row>()
  const verified: WikidataBinding[] = []

  async function collect(batch: number[] | string[]): Promise<void> {
    const range = typeof batch[0] === 'number'
    const query = range ? titles(Number(batch[0]), Number(batch.at(-1)) + 1) : details(batch as string[])
    let rows: Row[]
    try {
      rows = await checkpoint(directory, query)
    } catch (error) {
      if (!(error instanceof QueryError)) throw error
      if (error.splittable && batch.length > (range ? 1 : 25)) {
        const middle = Math.floor(batch.length / 2)
        await collect(batch.slice(0, middle))
        await collect(batch.slice(middle))
        return
      }
      failures.push(`${batch[0]}–${batch.at(-1)} (${error.message})`)
      return
    }
    for (const row of rows) {
      const id = row.imdb?.value
      if (!id || !/^tt\d{7,62}$/.test(id) || reserved.has(id)) continue
      if (range) byId.set(id, row)
      else if (byId.has(id) && (batch as string[]).includes(id)) {
        if (Number(row.duration?.value) > 270 || performances.has(id)) heldForReview.push(id)
        else verified.push(...classify(byId.get(id)!, row, ancestors))
      }
    }
  }

  for (let first = firstCatalogYear; first <= year; first += 5) {
    await collect(Array.from({ length: Math.min(5, year - first + 1) }, (_, i) => first + i))
  }
  const ids = [...byId.keys()].sort()
  for (let i = 0; i < ids.length; i += 500) await collect(ids.slice(i, i + 500))
  const ranked = new Map(priority.flatMap(row => {
    const id = row.imdb?.value
    return id && letterboxdYears.has(id) && !reserved.has(id) ? [[id, row] as const] : []
  }))
  if (ranked.size) {
    for (const [id, row] of ranked) byId.set(id, row)
    await collect([...ranked.keys()])
  }
  const active = existing.filter(movie => movie.catalogActive !== false).length
  const { movies, retainedCount, uniqueCandidates } = selectCatalogMovies(
    verified, active + count + ranked.size * 2, year, existing, new Set(), { addOnly: true, uniqueTitleYears: true },
  )
  const priorityRows = verified.filter(row => ranked.has(row.imdb!.value))
  const preferred = priorityRows.length ? selectCatalogMovies(priorityRows, active + ranked.size, year, existing,
    new Set(), { addOnly: true, uniqueTitleYears: true }) : undefined
  const indexed = new Map(preferred?.movies.slice(preferred.retainedCount).map(movie => [movie.imdbId, movie]))
  const candidates: CatalogImportMovie[] = [...letterboxdYears.keys()].flatMap(id => {
    const movie = indexed.get(id)
    return movie ? [{ ...movie, familiarity: 'known' as const }] : []
  })
  const totals = { known: Math.ceil(count / 2) - candidates.length, hidden: Math.floor(count / 2) }
  for (const movie of movies.slice(retainedCount)) {
    if (ranked.has(movie.imdbId) || totals[movie.familiarity] <= 0) continue
    totals[movie.familiarity]--
    candidates.push(movie)
  }
  const report = { year, discovered: ids.length, eligible: uniqueCandidates, selected: candidates.length, failures, heldForReview, unresolved: [...ranked.keys()].filter(id => !indexed.has(id)) }
  await writeFile(join(directory, 'report.json'), JSON.stringify(report, null, 2))
  if (failures.length && !candidates.length) throw new Error(`No verified titles. See ${join(directory, 'report.json')}.`)
  return candidates
}
