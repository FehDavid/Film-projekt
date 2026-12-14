import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { catalogOverrides } from '../../shared/catalog-editorial.js'
import { bundledMovieImdbId, catalogTarget, isSelectableCatalogMovie } from '../../shared/movie-catalog-policy.js'
import { makePool } from '../src/database.js'
import { catalogCoverage, selectCatalogMovies, type CatalogImportMovie } from '../src/movie-catalog-import.js'
import { applyMovieCatalog, catalogChanges, catalogImportApproval, readMovieCatalog, validateCatalogAddition, validateCatalogApproval,
  validateMovieCatalog, type CatalogImportApproval } from '../src/movie-catalog-refresh.js'
import { catalogBindingsWithReleaseEvidence, fetchCatalogSnapshot, releaseEvidenceRevision, wikidataEndpoint,
  type CatalogSnapshot } from '../src/movie-catalog-wikidata.js'

type ReviewedSnapshot = CatalogSnapshot & { preview?: CatalogImportApproval; review?: unknown }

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
  if (saved.releaseEvidenceRevision !== releaseEvidenceRevision) {
    throw new Error('The input uses an older Wikidata title-type policy. Create a fresh export with --dry-run --output.')
  }
  if (saved.preview && saved.preview.addCount !== null
    && (!Number.isSafeInteger(saved.preview.addCount) || saved.preview.addCount < 1)) {
    throw new Error('The saved preview has an invalid addition count.')
  }
  return {
    ...saved, source: wikidataEndpoint, version: 4, releaseEvidenceRevision, bindings: saved.bindings, failedPages: saved.failedPages,
    retrievedAt: saved.retrievedAt, verifiedReleaseYears: saved.verifiedReleaseYears, verifiedDurations: saved.verifiedDurations,
    animatedImdbIds: saved.animatedImdbIds, nonFeatureImdbIds: saved.nonFeatureImdbIds,
  }
}

function printChanges({ added, reactivated, deactivated, updated }: ReturnType<typeof catalogChanges>, total: number) {
  const describe = ({ title, year, duration, imdbId, genres }: Pick<CatalogImportMovie, 'title' | 'year' | 'duration' | 'imdbId' | 'genres'>) =>
    `${title} (${year}, ${duration ?? '?'} min, ${imdbId}) [${genres.join(', ')}]`
  console.log(`Would add ${added.length}, reactivate ${reactivated.length}, deactivate ${deactivated.length} and retain ${total - added.length - reactivated.length} active titles.`)
  for (const movie of deactivated) console.log(`  - ${describe(movie)}`)
  for (const movie of added) console.log(`  + ${describe(movie)}`)
  for (const movie of reactivated) console.log(`  + ${describe(movie)} (reactivated)`)
  for (const { before, after } of updated) console.log(`  ~ ${describe(before)} -> ${describe(after)}`)
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      'dry-run': { type: 'boolean' },
      'add-count': { type: 'string' },
      input: { type: 'string' },
      output: { type: 'string' },
    },
  })
  if (!values['dry-run'] && !values.input) throw new Error('Create a preview with --dry-run --output, then apply it with --input.')
  const requestedCount = values['add-count'] === undefined ? null : Number(values['add-count'])
  if (requestedCount !== null && (!/^\d+$/.test(values['add-count']!) || !Number.isSafeInteger(requestedCount) || requestedCount < 1)) {
    throw new Error('The --add-count value must be a positive whole number.')
  }
  const saved = values.input ? await readSnapshot(values.input) : undefined
  const addCount = requestedCount ?? saved?.preview?.addCount ?? null
  const options = { addOnly: addCount !== null }
  const connection = values['dry-run'] ? 'DATABASE_URL' : 'MIGRATION_DATABASE_URL'
  const databaseUrl = process.env[connection]?.trim()
  if (!databaseUrl) throw new Error(`Configure ${connection} in server/.env.`)
  const pool = makePool(databaseUrl, connection)
  try {
    const before = await readMovieCatalog(pool)
    const activeCount = before.filter(movie => movie.catalogActive !== false).length
    const target = addCount === null ? catalogTarget : activeCount + addCount
    if (target < activeCount) throw new Error('Full refresh would shrink the active catalog.')
    if (!Number.isSafeInteger(target)) throw new Error('The requested catalog size is too large.')
    const snapshot: ReviewedSnapshot = saved ?? await fetchCatalogSnapshot(target, before, options)
    for (const failed of snapshot.failedPages) console.warn(`Wikidata request failed: ${failed}.`)
    if (snapshot.failedPages.length) throw new Error('The Wikidata export is incomplete. Retry the export before applying changes.')

    const nonFeature = new Set(snapshot.nonFeatureImdbIds)
    const hasReleaseEvidence = ({ id, imdbId }: CatalogImportMovie) => bundledMovieImdbId(id) === imdbId
      || catalogOverrides[imdbId]?.year !== undefined || Object.hasOwn(snapshot.verifiedReleaseYears, imdbId)
    const missingYears = before.filter(movie => {
      const { imdbId } = movie
      const override = catalogOverrides[imdbId]
      if (movie.catalogActive === false || (nonFeature.has(imdbId) && !override?.standaloneFeature) || hasReleaseEvidence(movie)) return false
      const duration = override?.duration ?? movie.duration ?? movie.evidenceDuration ?? snapshot.verifiedDurations[imdbId] ?? null
      return isSelectableCatalogMovie(override?.year ?? movie.year, imdbId, duration)
    })
    if (missingYears.length) {
      throw new Error(`The export is missing release-year evidence for ${missingYears.length} existing titles. Create a fresh export.`)
    }
    const { movies, uniqueCandidates } = selectCatalogMovies(
      catalogBindingsWithReleaseEvidence(snapshot), target,
      Math.min(new Date(snapshot.retrievedAt).getUTCFullYear(), new Date().getUTCFullYear()), before,
      new Set(snapshot.animatedImdbIds), options,
    )
    const known = movies.filter(({ familiarity }) => familiarity === 'known').length
    console.log(`Wikidata query returned ${snapshot.bindings.length} rows and ${uniqueCandidates} eligible new IMDb titles.`)
    console.log(`Selected ${movies.length} films: ${known} known, ${movies.length - known} hidden.`)
    const coverage = catalogCoverage(movies)
    for (const { genre, total, known, hidden } of coverage) console.log(`  ${genre}: ${total} (${known} known, ${hidden} hidden)`)
    if (movies.some(movie => !hasReleaseEvidence(movie))) {
      throw new Error('The export is missing release-year evidence for selected titles. Create a fresh export.')
    }
    const preview = catalogImportApproval(before, movies, addCount)
    const review = { target, coverage, ...catalogChanges(before, movies) }
    if (values['dry-run']) {
      printChanges(review, movies.length)
      if (addCount !== null) validateCatalogAddition(before, movies, addCount)
      validateMovieCatalog(movies, target)
      if (values.output) await writeFile(values.output, JSON.stringify({ ...snapshot, preview, review }), { flag: 'wx' })
      console.log('Dry run completed. No database changes were made.')
    } else {
      validateCatalogApproval(snapshot.preview, preview, snapshot.review, review)
      const { updated, deactivated } = await applyMovieCatalog(pool, before, movies, target, undefined, addCount ?? undefined)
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
