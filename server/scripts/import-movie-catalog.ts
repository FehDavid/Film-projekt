import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { catalogOverrides } from '../../shared/catalog-editorial.js'
import { bundledMovieImdbId, catalogTarget, isSelectableCatalogMovie } from '../../shared/movie-catalog-policy.js'
import { makePool } from '../src/database.js'
import { catalogCoverage, selectCatalogMovies, type CatalogImportMovie } from '../src/movie-catalog-import.js'
import { applyMovieCatalog, catalogFingerprint, readMovieCatalog, validateMovieCatalog } from '../src/movie-catalog-refresh.js'
import { catalogBindingsWithReleaseEvidence, fetchCatalogSnapshot, wikidataEndpoint, type CatalogSnapshot } from '../src/movie-catalog-wikidata.js'

type ReviewedSnapshot = CatalogSnapshot & { preview?: { before: string; selection: string } }

async function readSnapshot(path: string): Promise<ReviewedSnapshot> {
  const saved = JSON.parse(await readFile(path, 'utf8')) as Partial<ReviewedSnapshot> | null
  if (saved?.source !== wikidataEndpoint || saved.version !== 4
    || !Array.isArray(saved.bindings) || !Array.isArray(saved.failedPages)
    || saved.failedPages.some((page) => typeof page !== 'string')
    || !Array.isArray(saved.animatedImdbIds)
    || saved.animatedImdbIds.some(id => typeof id !== 'string' || !/^tt\d{7,62}$/.test(id))
    || !Array.isArray(saved.nonFeatureImdbIds)
    || saved.nonFeatureImdbIds.some(id => typeof id !== 'string' || !/^tt\d{7,62}$/.test(id))
    || !saved.verifiedReleaseYears || Array.isArray(saved.verifiedReleaseYears)
    || typeof saved.verifiedReleaseYears !== 'object'
    || Object.entries(saved.verifiedReleaseYears).some(([id, year]) => !/^tt\d{7,62}$/.test(id) || !Number.isSafeInteger(year) || year < 1)
    || !saved.verifiedDurations || Array.isArray(saved.verifiedDurations)
    || typeof saved.verifiedDurations !== 'object'
    || Object.entries(saved.verifiedDurations).some(([id, minutes]) => !/^tt\d{7,62}$/.test(id) || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440)
    || typeof saved.retrievedAt !== 'string' || !Number.isFinite(Date.parse(saved.retrievedAt))) {
    throw new Error('The input must be a version 4 Wikidata snapshot with release-year, runtime, and title-type evidence.')
  }
  return {
    ...saved, source: wikidataEndpoint, version: 4, bindings: saved.bindings, failedPages: saved.failedPages,
    retrievedAt: saved.retrievedAt, verifiedReleaseYears: saved.verifiedReleaseYears, verifiedDurations: saved.verifiedDurations,
    animatedImdbIds: saved.animatedImdbIds, nonFeatureImdbIds: saved.nonFeatureImdbIds,
  }
}

function printChanges(before: readonly CatalogImportMovie[], movies: readonly CatalogImportMovie[]) {
  const existing = new Map(before.map(movie => [movie.imdbId, movie]))
  const selected = new Set(movies.map(({ imdbId }) => imdbId))
  const added = movies.filter(({ imdbId }) => !existing.has(imdbId))
  const reactivated = movies.filter(({ imdbId }) => existing.get(imdbId)?.catalogActive === false)
  const deactivated = before.filter(({ imdbId, catalogActive }) => catalogActive !== false && !selected.has(imdbId))
  const retagged = movies.filter(({ imdbId, genres }) =>
    existing.has(imdbId) && !existing.get(imdbId)!.genres.includes('animation') && genres.includes('animation'))
  console.log(`Would add ${added.length}, reactivate ${reactivated.length}, deactivate ${deactivated.length} and retain ${movies.length - added.length - reactivated.length} active titles.`)
  for (const { title, year, imdbId } of deactivated) console.log(`  - ${title} (${year}, ${imdbId})`)
  for (const { title, year, imdbId } of added) console.log(`  + ${title} (${year}, ${imdbId})`)
  for (const { title, year, imdbId } of reactivated) console.log(`  + ${title} (${year}, ${imdbId}, reactivated)`)
  if (retagged.length) console.log(`Would add the animation genre to ${retagged.length} existing titles.`)
  for (const { title, year, imdbId } of retagged) console.log(`  ~ ${title} (${year}, ${imdbId})`)
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean' },
      input: { type: 'string' },
      output: { type: 'string' },
    },
  })
  if (!values['dry-run'] && !values.input) throw new Error('Create a preview with --dry-run --output, then apply it with --input.')
  const connection = values['dry-run'] ? 'DATABASE_URL' : 'MIGRATION_DATABASE_URL'
  const databaseUrl = process.env[connection]?.trim()
  if (!databaseUrl) throw new Error(`Configure ${connection} in server/.env.`)
  const pool = makePool(databaseUrl, connection)
  try {
    const before = await readMovieCatalog(pool)
    const snapshot: ReviewedSnapshot = values.input ? await readSnapshot(values.input) : await fetchCatalogSnapshot(catalogTarget, before)
    for (const failed of snapshot.failedPages) console.warn(`Wikidata request failed: ${failed}.`)
    if (snapshot.failedPages.length) throw new Error('The Wikidata export is incomplete. Retry the export before applying changes.')

    const nonFeature = new Set(snapshot.nonFeatureImdbIds)
    const hasReleaseEvidence = ({ id, imdbId }: CatalogImportMovie) => bundledMovieImdbId(id) === imdbId
      || catalogOverrides[imdbId]?.year !== undefined || Object.hasOwn(snapshot.verifiedReleaseYears, imdbId)
    const missingYears = before.filter(movie => {
      const { imdbId } = movie
      if (movie.catalogActive === false || nonFeature.has(imdbId) || hasReleaseEvidence(movie)) return false
      const override = catalogOverrides[imdbId]
      const duration = override?.duration ?? movie.duration ?? movie.evidenceDuration ?? snapshot.verifiedDurations[imdbId] ?? null
      return isSelectableCatalogMovie(override?.year ?? movie.year, imdbId, duration)
    })
    if (missingYears.length) {
      throw new Error(`The export is missing release-year evidence for ${missingYears.length} existing titles. Create a fresh export.`)
    }
    const { movies, uniqueCandidates } = selectCatalogMovies(
      catalogBindingsWithReleaseEvidence(snapshot), catalogTarget,
      Math.min(new Date(snapshot.retrievedAt).getUTCFullYear(), new Date().getUTCFullYear()), before,
      new Set(snapshot.animatedImdbIds),
    )
    const known = movies.filter(({ familiarity }) => familiarity === 'known').length
    console.log(`Wikidata query returned ${snapshot.bindings.length} rows and ${uniqueCandidates} eligible new IMDb titles.`)
    console.log(`Selected ${movies.length} films: ${known} known, ${movies.length - known} hidden.`)
    const coverage = catalogCoverage(movies)
    for (const { genre, total, known, hidden } of coverage) console.log(`  ${genre}: ${total} (${known} known, ${hidden} hidden)`)
    if (movies.some(movie => !hasReleaseEvidence(movie))) {
      throw new Error('The export is missing release-year evidence for selected titles. Create a fresh export.')
    }
    validateMovieCatalog(movies)
    const preview = { before: catalogFingerprint(before), selection: catalogFingerprint(movies) }

    if (values['dry-run']) {
      if (values.output) await writeFile(values.output, JSON.stringify({ ...snapshot, preview }), { flag: 'wx' })
      printChanges(before, movies)
      console.log('Dry run completed. No database changes were made.')
    } else {
      if (snapshot.preview?.before !== preview.before || snapshot.preview?.selection !== preview.selection) {
        throw new Error('The input must match a successful preview of the current catalog. Generate a new file with --dry-run --output.')
      }
      const { updated, deactivated } = await applyMovieCatalog(pool, before, movies)
      console.log(`Wrote ${updated} new or updated titles and deactivated ${deactivated}. Catalog now contains ${movies.length} active titles.`)
    }
  } finally {
    await pool.end()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Movie catalog import failed.')
  process.exitCode = 1
})
