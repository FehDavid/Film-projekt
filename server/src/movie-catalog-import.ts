import { catalogHybridIds, catalogNonFeatureIds, catalogOverrides } from '../../shared/catalog-editorial.js'
import { catalogExclusions } from '../../shared/catalog-exclusions.js'
import { firstCatalogYear, isSelectableCatalogMovie, minimumGenreCoverage } from '../../shared/movie-catalog-policy.js'
import { bundledCatalog, genres, type Genre, type Movie } from '../../src/catalog.js'
import { catalogMovieIds } from './movie-imdb-ids.js'

export { firstCatalogYear } from '../../shared/movie-catalog-policy.js'

export const wikidataGenres = {
  horror: 'Q200092',
  comedy: 'Q157443',
  thriller: 'Q2484376',
  scifi: 'Q471839',
  action: 'Q188473',
  adventure: 'Q319221',
  crime: 'Q959790',
  drama: 'Q130232',
  romance: 'Q1054574',
  fantasy: 'Q157394',
  animation: 'Q202866',
  documentary: 'Q93204',
} satisfies Record<Genre, string>

interface SparqlValue {
  value: string
  'xml:lang'?: string
}

export interface WikidataBinding {
  film?: SparqlValue
  imdb?: SparqlValue
  label?: SparqlValue
  localizedTitle?: SparqlValue
  duration?: SparqlValue
  nonFeature?: SparqlValue
  genre?: SparqlValue
  sitelinks?: SparqlValue
  year?: SparqlValue
}

export interface CatalogImportMovie extends Omit<Movie, 'duration' | 'synopsis'> {
  imdbId: string
  duration: number | null
  synopsis: string | null
  catalogActive?: boolean
  evidenceDuration?: number | null
}

export interface CatalogSelectionOptions {
  addOnly?: boolean
  uniqueTitleYears?: boolean
}

type Candidate = Omit<CatalogImportMovie, 'familiarity'> & {
  entityId: string
  sitelinks: number
  hasLocalizedTitle: boolean
}

const genreKeys = Object.keys(genres) as Genre[]
export function catalogCoverage(movies: readonly CatalogImportMovie[]) {
  return genreKeys.map(genre => {
    const matching = movies.filter(movie => movie.genres.includes(genre))
    const known = matching.filter(movie => movie.familiarity === 'known').length
    return { genre, total: matching.length, known, hidden: matching.length - known }
  })
}

const genreByWikidataId = new Map(genreKeys.map((genre) => [wikidataGenres[genre], genre]))
const entityUri = /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/
const imdbPattern = /^tt\d{7,62}$/
const filmDisambiguator = /\s+\((?:film,\s*\d{4}|[^()]*film)\)$/iu
const familiarities = ['known', 'hidden'] as const

function integer(binding: SparqlValue | undefined, minimum: number, maximum: number): number | null {
  const value = binding?.value
  if (typeof value !== 'string' || !/^\d+(?:\.0+)?$/.test(value)) return null
  const number = Number(value)
  return Number.isSafeInteger(number) && number >= minimum && number <= maximum ? number : null
}

function readText(binding: SparqlValue | undefined, language?: 'hu'): string | undefined {
  if (language && binding?.['xml:lang'] !== language) return undefined
  return typeof binding?.value === 'string' ? binding.value : undefined
}

function readImdbId(binding: WikidataBinding): string | undefined {
  const id = readText(binding.imdb)
  return id && imdbPattern.test(id) ? id : undefined
}

function rememberYear(years: Map<string, number>, id: string, year: number): void {
  years.set(id, Math.min(year, years.get(id) ?? year))
}

function readSourceEvidence(bindings: WikidataBinding[], stored: readonly CatalogImportMovie[], addOnly: boolean) {
  const observedYears = new Map<string, number>()
  const sourceDurations = new Map<string, number>()
  const excludedIds = new Set([...Object.keys(catalogExclusions), ...catalogNonFeatureIds])
  const nonFeatureIds = new Set<string>()
  const archivedAliases = new Set<string>()
  const imdbIdsByEntity = new Map<string, Set<string>>()
  const entitiesByImdbId = new Map<string, Set<string>>()
  for (const { imdbId, year, catalogActive } of stored) {
    const correctedYear = catalogOverrides[imdbId]?.year ?? year
    if (Number.isSafeInteger(correctedYear)) rememberYear(observedYears, imdbId, correctedYear)
    if (addOnly && catalogActive === false) archivedAliases.add(imdbId)
  }
  for (const binding of bindings) {
    if (!binding || typeof binding !== 'object') continue
    const entityId = readText(binding.film)?.match(entityUri)?.[1]
    const imdbId = readImdbId(binding)
    const year = (imdbId ? catalogOverrides[imdbId]?.year : undefined) ?? integer(binding.year, 1, Number.MAX_SAFE_INTEGER)
    const duration = integer(binding.duration, 1, 1440)
    if (year !== null) {
      if (entityId) rememberYear(observedYears, entityId, year)
      if (imdbId) rememberYear(observedYears, imdbId, year)
    }
    if (imdbId && duration !== null) sourceDurations.set(imdbId, Math.max(sourceDurations.get(imdbId) ?? 0, duration))
    if (imdbId && binding.nonFeature?.value === '1' && !catalogOverrides[imdbId]?.standaloneFeature) {
      nonFeatureIds.add(imdbId)
    }
    if (!entityId || !imdbId) continue
    const imdbIds = imdbIdsByEntity.get(entityId) ?? new Set<string>()
    imdbIds.add(imdbId)
    imdbIdsByEntity.set(entityId, imdbIds)
    const entities = entitiesByImdbId.get(imdbId) ?? new Set<string>()
    entities.add(entityId)
    entitiesByImdbId.set(imdbId, entities)
  }

  const earliestYears = new Map(observedYears)
  for (const [entityId, imdbIds] of imdbIdsByEntity) {
    let year = observedYears.get(entityId) ?? Infinity
    for (const imdbId of imdbIds) {
      year = Math.min(year, observedYears.get(imdbId) ?? Infinity)
    }
    if (Number.isFinite(year)) {
      for (const imdbId of imdbIds) rememberYear(earliestYears, imdbId, year)
    }
  }
  // Set iteration also visits newly discovered aliases.
  for (const ids of [excludedIds, nonFeatureIds, archivedAliases]) {
    for (const imdbId of ids) {
      for (const entityId of entitiesByImdbId.get(imdbId) ?? []) {
        for (const alias of imdbIdsByEntity.get(entityId) ?? []) ids.add(alias)
      }
    }
  }
  for (const imdbId of nonFeatureIds) {
    if (!catalogOverrides[imdbId]?.standaloneFeature) excludedIds.add(imdbId)
  }
  return { earliestYears, sourceDurations, excludedIds, entitiesByImdbId, archivedAliases }
}

function readCandidate(binding: WikidataBinding): Candidate | null {
  if (!binding || typeof binding !== 'object') return null
  const entityId = readText(binding.film)?.match(entityUri)?.[1]
  const genreId = readText(binding.genre)?.match(entityUri)?.[1]
  const genre = genreId && genreByWikidataId.get(genreId)
  const imdbId = readImdbId(binding)
  if (!imdbId) return null
  const override = catalogOverrides[imdbId]
  const localizedTitle = readText(binding.localizedTitle, 'hu')?.trim()
  const label = readText(binding.label, 'hu')?.trim().replace(filmDisambiguator, '')
  const title = override?.title ?? (localizedTitle || label)
  const year = override?.year ?? integer(binding.year, 1, Number.MAX_SAFE_INTEGER)
  const sitelinks = integer(binding.sitelinks, 0, Number.MAX_SAFE_INTEGER)
  if (!entityId || !genre || !title || title.includes('\0')
    || /^Q\d+$/.test(title) || year === null || sitelinks === null) return null
  return {
    entityId,
    imdbId,
    id: imdbId,
    title,
    year,
    sitelinks,
    genres: [genre],
    duration: integer(binding.duration, 1, 1440),
    synopsis: override?.synopsis ?? null,
    hasLocalizedTitle: Boolean(localizedTitle),
  }
}

function candidateOrder(first: Candidate, second: Candidate): number {
  return second.sitelinks - first.sitelinks
    || first.imdbId.localeCompare(second.imdbId)
    || first.entityId.localeCompare(second.entityId)
    || first.title.localeCompare(second.title, 'hu')
}

function mergeCandidates(rows: Candidate[], savedImdbIds: ReadonlyMap<string, CatalogImportMovie>): Candidate[] {
  const byImdb = new Map<string, Candidate>()
  const byEntity = new Map<string, Candidate>()
  for (const candidate of rows.sort((a, b) => Number(savedImdbIds.has(b.imdbId)) - Number(savedImdbIds.has(a.imdbId))
    || candidateOrder(a, b))) {
    const sameImdb = byImdb.get(candidate.imdbId)
    if (sameImdb && sameImdb.entityId !== candidate.entityId) continue
    const existing = byEntity.get(candidate.entityId)
    if (!existing) {
      byEntity.set(candidate.entityId, candidate)
      byImdb.set(candidate.imdbId, candidate)
      continue
    }
    byImdb.set(candidate.imdbId, existing)
    existing.genres.push(...candidate.genres)
    existing.year = Math.min(existing.year, candidate.year)
    existing.duration = Math.max(existing.duration ?? 0, candidate.duration ?? 0) || null
    if (candidate.hasLocalizedTitle && !existing.hasLocalizedTitle) {
      existing.title = candidate.title
      existing.hasLocalizedTitle = true
    }
  }
  for (const candidate of byEntity.values()) {
    candidate.genres = genreKeys.filter((genre) => candidate.genres.includes(genre))
  }
  return [...byEntity.values()]
}

function classifyCandidates(candidates: Candidate[]) {
  const genreSizes = new Map(genreKeys.map((genre) => [genre, candidates.filter((movie) => movie.genres.includes(genre)).length]))
  const byGenre = new Map(genreKeys.map((genre) => [genre, [] as Candidate[]]))
  for (const candidate of candidates) {
    // Group multi-genre movies by their least represented genre for the popularity split.
    const primaryGenre = candidate.genres.reduce((first, second) =>
      genreSizes.get(first)! <= genreSizes.get(second)! ? first : second,
    )
    byGenre.get(primaryGenre)!.push(candidate)
  }
  const groups = [...byGenre.values()]
  const oddGroups = groups.filter((group) => group.length % 2 === 1)
    .sort((first, second) => candidateOrder(first[Math.floor(first.length / 2)], second[Math.floor(second.length / 2)]))
  const getsExtraKnown = new Set(oddGroups.slice(0, Math.ceil(oddGroups.length / 2)))
  const known: Candidate[] = []
  const hidden: Candidate[] = []
  for (const group of groups) {
    const midpoint = Math.floor(group.length / 2) + Number(getsExtraKnown.has(group))
    known.push(...group.slice(0, midpoint))
    hidden.push(...group.slice(midpoint))
  }
  return { known: known.sort(candidateOrder), hidden: hidden.sort(candidateOrder) }
}

function fillAcrossGenres(pools: Record<Movie['familiarity'], Candidate[]>, movies: CatalogImportMovie[], target: number): void {
  const selected = new Set<Candidate>()
  const covered = new Map(genreKeys.map((genre) => [genre, { known: 0, hidden: 0 }]))
  const totals = { known: 0, hidden: 0 }
  const genreFloor = Math.min(minimumGenreCoverage, Math.floor(target / genreKeys.length))
  const queues = genreKeys.flatMap((genre) => familiarities.map((familiarity) => ({
    genre, familiarity, candidates: pools[familiarity].filter((movie) => movie.genres.includes(genre)).values(),
  })))

  function countMovie({ familiarity, genres: movieGenres }: CatalogImportMovie): void {
    totals[familiarity]++
    for (const genre of movieGenres) covered.get(genre)![familiarity]++
  }

  function addMovie(candidate: Candidate, familiarity: Movie['familiarity']): void {
    selected.add(candidate)
    const { id, imdbId, title, year, duration, genres: movieGenres, synopsis } = candidate
    const movie = { id, imdbId, title, year, duration, genres: movieGenres, familiarity, synopsis }
    movies.push(movie)
    countMovie(movie)
  }

  movies.forEach(countMovie)
  while (movies.length < target) {
    const preferred = totals.known <= totals.hidden ? 'known' : 'hidden'
    const uncovered = new Set(genreKeys.filter(genre => {
      const coverage = covered.get(genre)!
      return coverage.known + coverage.hidden < genreFloor
    }))
    if (uncovered.size > 1) {
      let crossover: { candidate: Candidate; familiarity: Movie['familiarity']; coverage: number } | undefined
      for (const familiarity of [preferred, preferred === 'known' ? 'hidden' : 'known'] as const) {
        for (const candidate of pools[familiarity]) {
          if (candidate.genres.length < 2 || selected.has(candidate)) continue
          const coverage = candidate.genres.filter(genre => uncovered.has(genre)).length
          if (coverage > (crossover?.coverage ?? 1)) crossover = { candidate, familiarity, coverage }
        }
      }
      if (crossover) {
        addMovie(crossover.candidate, crossover.familiarity)
        continue
      }
    }
    const priorities = queues.map((queue) => {
      const coverage = covered.get(queue.genre)!
      return { ...queue, total: coverage.known + coverage.hidden, count: coverage[queue.familiarity] }
    }).sort((first, second) =>
      Number(first.count > 0) - Number(second.count > 0)
      || Number(first.total >= genreFloor) - Number(second.total >= genreFloor)
      || Number(first.familiarity !== preferred) - Number(second.familiarity !== preferred)
      || first.total - second.total
      || first.count - second.count,
    )
    let added = false
    for (const { candidates, familiarity } of priorities) {
      for (const candidate of candidates) {
        if (selected.has(candidate)) continue
        addMovie(candidate, familiarity)
        added = true
        break
      }
      if (added) break
    }
    if (!added) break
  }
}

export function selectCatalogMovies(
  bindings: WikidataBinding[],
  target: number,
  lastYear = new Date().getUTCFullYear(),
  existing: readonly CatalogImportMovie[] = [],
  animatedImdbIds: ReadonlySet<string> = new Set(),
  { addOnly = false, uniqueTitleYears = false }: CatalogSelectionOptions = {},
) {
  const imdbById = new Map(catalogMovieIds(bundledCatalog))
  const bundled = bundledCatalog.map((movie): CatalogImportMovie => {
    const imdbId = imdbById.get(movie.id)
    if (!imdbId || !imdbPattern.test(imdbId)) throw new Error(`Invalid bundled IMDb ID for ${movie.id}.`)
    return { ...movie, imdbId }
  })
  const defaults = bundled.filter(movie => movie.year >= firstCatalogYear)
  const stored = [...existing, ...defaults]
  const storedByImdb = new Map([...defaults, ...existing].map(movie => [movie.imdbId, movie]))
  const reservedIds = new Map(existing.map(movie => [movie.id, movie.imdbId]))
  const { earliestYears, sourceDurations, excludedIds, entitiesByImdbId, archivedAliases } = readSourceEvidence(bindings, [...existing, ...bundled], addOnly)
  const movieIds = new Set<string>()
  const imdbIds = new Set<string>()
  const entityIds = new Set<string>()
  const movies: CatalogImportMovie[] = []

  function isEligible(imdbId: string, year: number, duration: number | null): boolean {
    return isSelectableCatalogMovie(year, imdbId, duration) && year <= lastYear && !excludedIds.has(imdbId)
  }

  function correctedGenres(movieGenres: Genre[], imdbId: string): Genre[] {
    const override = catalogOverrides[imdbId]?.genres
    if (override) return [...override]
    return (animatedImdbIds.has(imdbId) || catalogHybridIds.has(imdbId)) && !movieGenres.includes('animation')
      ? [...movieGenres, 'animation'] : movieGenres
  }

  for (const movie of addOnly ? existing : stored) {
    if (movies.length >= target) break
    if (movie.catalogActive === false) continue
    const { imdbId } = movie
    const saved = storedByImdb.get(imdbId)!
    const { id } = saved
    const override = catalogOverrides[imdbId]
    const year = override?.year ?? earliestYears.get(imdbId) ?? movie.year
    const duration = override?.duration ?? movie.duration ?? movie.evidenceDuration ?? sourceDurations.get(imdbId) ?? null
    if (!isEligible(imdbId, year, duration) || movieIds.has(id) || imdbIds.has(imdbId)
      || (reservedIds.has(id) && reservedIds.get(id) !== imdbId)) continue
    movieIds.add(id)
    imdbIds.add(imdbId)
    for (const entity of entitiesByImdbId.get(imdbId) ?? []) entityIds.add(entity)
    movies.push({
      ...movie, id, year, duration, title: override?.title ?? movie.title,
      genres: correctedGenres(movie.genres, imdbId),
      synopsis: override?.synopsis ?? saved.synopsis ?? movie.synopsis,
    })
  }
  const retainedCount = movies.length

  const candidates = mergeCandidates(bindings.flatMap((binding) => {
    const candidate = readCandidate(binding)
    if (!candidate || imdbIds.has(candidate.imdbId) || entityIds.has(candidate.entityId) || archivedAliases.has(candidate.imdbId)) return []
    const { imdbId } = candidate
    const saved = storedByImdb.get(imdbId)
    const id = saved?.id ?? imdbId
    if (movieIds.has(id) || (reservedIds.has(id) && reservedIds.get(id) !== imdbId)) return []
    const override = catalogOverrides[imdbId]
    const year = override?.year ?? earliestYears.get(imdbId) ?? candidate.year
    if (year < firstCatalogYear && candidate.year !== year) return []
    const duration = override?.duration ?? sourceDurations.get(imdbId) ?? candidate.duration
    return isEligible(imdbId, year, duration)
      ? [{ ...candidate, id, year, duration, synopsis: candidate.synopsis ?? saved?.synopsis ?? null }]
      : []
  }), storedByImdb)
  for (const candidate of candidates) {
    const override = catalogOverrides[candidate.imdbId]
    candidate.year = override?.year ?? candidate.year
    candidate.duration = override?.duration ?? candidate.duration
    candidate.genres = correctedGenres(candidate.genres, candidate.imdbId)
  }

  const titleYear = ({ title, year }: CatalogImportMovie | Candidate) =>
    year + ':' + title.normalize('NFC').toLocaleLowerCase('hu').trim().replace(/\s+/g, ' ')
  const taken = new Set(uniqueTitleYears ? existing.map(titleYear) : [])
  const eligible = uniqueTitleYears ? candidates.filter(movie => {
    const key = titleYear(movie)
    if (taken.has(key)) return false
    taken.add(key)
    return true
  }) : candidates
  fillAcrossGenres(classifyCandidates(eligible), movies, target)
  return { movies, retainedCount, uniqueCandidates: eligible.length }
}
