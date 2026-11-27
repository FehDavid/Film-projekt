import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { catalogExclusions } from '../../shared/catalog-exclusions.js'
import { bundledMovieImdbId, catalogTarget } from '../../shared/movie-catalog-policy.js'
import { makePool } from '../src/database.js'
import { catalogCoverage, firstCatalogYear, selectCatalogMovies, type CatalogImportMovie } from '../src/movie-catalog-import.js'
import { applyMovieCatalog, readMovieCatalog, validateMovieCatalog } from '../src/movie-catalog-refresh.js'
import { catalogBindingsWithReleaseEvidence, fetchCatalogSnapshot, wikidataEndpoint, type CatalogSnapshot } from '../src/movie-catalog-wikidata.js'

type ReviewedSnapshot = CatalogSnapshot & { preview?: { before: string; selection: string } }

function fingerprint(movies: readonly CatalogImportMovie[]): string {
  return createHash('sha256').update(JSON.stringify(movies)).digest('hex')
}

async function readSnapshot(path: string): Promise<ReviewedSnapshot> {
  const saved = JSON.parse(await readFile(path, 'utf8')) as Partial<ReviewedSnapshot> | null
  if (saved?.source !== wikidataEndpoint || saved.version !== 3
    || !Array.isArray(saved.bindings) || !Array.isArray(saved.failedPages)
    || saved.failedPages.some((page) => typeof page !== 'string')
    || !Array.isArray(saved.animatedImdbIds)
    || saved.animatedImdbIds.some(id => typeof id !== 'string' || !/^tt\d{7,62}$/.test(id))
    || !saved.verifiedReleaseYears || Array.isArray(saved.verifiedReleaseYears)
    || typeof saved.verifiedReleaseYears !== 'object'
    || Object.entries(saved.verifiedReleaseYears).some(([id, year]) => !/^tt\d{7,62}$/.test(id) || !Number.isSafeInteger(year) || year < 1)
    || typeof saved.retrievedAt !== 'string' || !Number.isFinite(Date.parse(saved.retrievedAt))) {
    throw new Error('The input must be a version 3 Wikidata snapshot with verified release years and animation tags.')
  }
  return { ...saved, source: wikidataEndpoint, version: 3, bindings: saved.bindings, failedPages: saved.failedPages,
    retrievedAt: saved.retrievedAt, verifiedReleaseYears: saved.verifiedReleaseYears, animatedImdbIds: saved.animatedImdbIds }
}

function printChanges(before: readonly CatalogImportMovie[], movies: readonly CatalogImportMovie[]) {
  const existing = new Set(before.map(({ imdbId }) => imdbId))
  const existingAnimation = new Set(before.filter(movie => movie.genres.includes('animation')).map(movie => movie.imdbId))
  const selected = new Set(movies.map(({ imdbId }) => imdbId))
  const added = movies.filter(({ imdbId }) => !existing.has(imdbId))
  const removed = before.filter(({ imdbId }) => !selected.has(imdbId))
  const retagged = movies.filter(({ imdbId, genres }) => existing.has(imdbId) && !existingAnimation.has(imdbId) && genres.includes('animation'))
  console.log(`Would add ${added.length}, remove ${removed.length} and retain ${movies.length - added.length} titles.`)
  for (const { title, year, imdbId } of removed) console.log(`  - ${title} (${year}, ${imdbId})`)
  for (const { title, year, imdbId } of added) console.log(`  + ${title} (${year}, ${imdbId})`)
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

    const missingYears = before.filter(({ id, imdbId, year }) => bundledMovieImdbId(id) !== imdbId && year >= firstCatalogYear
      && !Object.hasOwn(catalogExclusions, imdbId) && !Object.hasOwn(snapshot.verifiedReleaseYears, imdbId))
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
    if (movies.some(({ id, imdbId }) => bundledMovieImdbId(id) !== imdbId && !Object.hasOwn(snapshot.verifiedReleaseYears, imdbId))) {
      throw new Error('The export is missing release-year evidence for selected titles. Create a fresh export.')
    }
    validateMovieCatalog(movies)
    const preview = { before: fingerprint(before), selection: fingerprint(movies) }

    if (values['dry-run']) {
      if (values.output) await writeFile(values.output, JSON.stringify({ ...snapshot, preview }), { flag: 'wx' })
      printChanges(before, movies)
      console.log('Dry run completed. No database changes were made.')
    } else {
      if (snapshot.preview?.before !== preview.before || snapshot.preview?.selection !== preview.selection) {
        throw new Error('The input must match a successful preview of the current catalog. Generate a new file with --dry-run --output.')
      }
      const { updated, removed } = await applyMovieCatalog(pool, before, movies)
      console.log(`Wrote ${updated} new or updated titles and removed ${removed}. Catalog now contains ${movies.length}.`)
    }
  } finally {
    await pool.end()
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Movie catalog import failed.')
  process.exitCode = 1
})
