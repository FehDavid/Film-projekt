import { catalog, genres, type Genre, type Movie } from '../../src/catalog.js'
import { catalogMovieIds } from './movie-imdb-ids.js'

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
  genre?: SparqlValue
  sitelinks?: SparqlValue
  year?: SparqlValue
}

export interface CatalogImportMovie extends Omit<Movie, 'duration' | 'synopsis'> {
  imdbId: string
  duration: number | null
  synopsis: string | null
}

type Candidate = Omit<CatalogImportMovie, 'id' | 'familiarity' | 'synopsis'> & {
  entityId: string
  sitelinks: number
  hasLocalizedTitle: boolean
}

const genreKeys = Object.keys(genres) as Genre[]
const genreByWikidataId = new Map(genreKeys.map((genre) => [wikidataGenres[genre], genre]))
const entityUri = /^https?:\/\/www\.wikidata\.org\/entity\/(Q[1-9]\d*)$/
const imdbPattern = /^tt\d{7,62}$/
const filmDisambiguator = /\s+\((?:film,\s*\d{4}|[^()]*film)\)$/iu
export const firstCatalogYear = 1888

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

function readCandidate(binding: WikidataBinding, lastYear: number): Candidate | null {
  if (!binding || typeof binding !== 'object') return null
  const entityId = readText(binding.film)?.match(entityUri)?.[1]
  const genreId = readText(binding.genre)?.match(entityUri)?.[1]
  const genre = genreId && genreByWikidataId.get(genreId)
  const imdbId = readText(binding.imdb)
  const localizedTitle = readText(binding.localizedTitle, 'hu')?.trim()
  const label = readText(binding.label, 'hu')?.trim().replace(filmDisambiguator, '')
  const title = localizedTitle || label
  const year = integer(binding.year, firstCatalogYear, lastYear)
  const sitelinks = integer(binding.sitelinks, 0, Number.MAX_SAFE_INTEGER)
  if (!entityId || !genre || !imdbId || !imdbPattern.test(imdbId) || !title || title.includes('\0')
    || /^Q\d+$/.test(title) || year === null || sitelinks === null) return null
  return {
    entityId,
    imdbId,
    title,
    year,
    sitelinks,
    genres: [genre],
    duration: integer(binding.duration, 1, 1440),
    hasLocalizedTitle: Boolean(localizedTitle),
  }
}

function candidateOrder(first: Candidate, second: Candidate): number {
  return second.sitelinks - first.sitelinks
    || first.imdbId.localeCompare(second.imdbId)
    || first.entityId.localeCompare(second.entityId)
    || first.title.localeCompare(second.title, 'hu')
}

function mergeCandidates(rows: Candidate[], curatedIds: ReadonlySet<string>): Candidate[] {
  const curatedEntities = new Set(rows.filter(({ imdbId }) => curatedIds.has(imdbId)).map(({ entityId }) => entityId))
  const byImdb = new Map<string, Candidate>()
  const byEntity = new Map<string, Candidate>()
  for (const candidate of rows.sort(candidateOrder)) {
    if (curatedIds.has(candidate.imdbId) || curatedEntities.has(candidate.entityId)) continue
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

function takeAcrossGenres(pool: Candidate[], count: number, familiarity: Movie['familiarity']) {
  const selected = new Set<Candidate>()
  const covered = new Map<Genre, number>()
  const queues = genreKeys.map((genre) => pool.filter((movie) => movie.genres.includes(genre)).values())
  const movies: CatalogImportMovie[] = []
  while (movies.length < count) {
    const priorities = genreKeys.map((genre, index) => ({ genre, index }))
      .sort((first, second) => (covered.get(first.genre) ?? 0) - (covered.get(second.genre) ?? 0))
    let added = false
    for (const { index } of priorities) {
      for (const candidate of queues[index]) {
        if (selected.has(candidate)) continue
        selected.add(candidate)
        for (const genre of candidate.genres) covered.set(genre, (covered.get(genre) ?? 0) + 1)
        const { imdbId, title, year, duration, genres: movieGenres } = candidate
        movies.push({ id: imdbId, imdbId, title, year, duration, genres: movieGenres, familiarity, synopsis: null })
        added = true
        break
      }
      if (added) break
    }
    if (!added) break
  }
  return movies
}

export function selectCatalogMovies(
  bindings: WikidataBinding[],
  target: number,
  lastYear = new Date().getUTCFullYear(),
) {
  const imdbById = new Map(catalogMovieIds())
  const curated = catalog.map((movie): CatalogImportMovie => {
    const imdbId = imdbById.get(movie.id)
    if (!imdbId || !imdbPattern.test(imdbId)) throw new Error(`Invalid curated IMDb ID for ${movie.id}.`)
    return { ...movie, imdbId }
  })
  const curatedIds = new Set(curated.map(({ imdbId }) => imdbId))
  if (curatedIds.size !== curated.length) throw new Error('The curated catalog contains duplicate IMDb IDs.')
  const candidates = mergeCandidates(bindings.flatMap((binding) => {
    const candidate = readCandidate(binding, lastYear)
    return candidate ? [candidate] : []
  }), curatedIds)
  const needed = Math.max(0, target - curated.length)
  const classified = classifyCandidates(candidates)
  const knownCount = Math.ceil(needed / 2)
  const hiddenCount = needed - knownCount
  const known = takeAcrossGenres(classified.known, knownCount, 'known')
  const hidden = takeAcrossGenres(classified.hidden, hiddenCount, 'hidden')
  return {
    movies: [...curated, ...known, ...hidden],
    uniqueCandidates: candidates.length,
  }
}
