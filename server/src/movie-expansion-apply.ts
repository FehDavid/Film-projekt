import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import type { Pool } from 'pg'
import { withTransaction } from './database-transaction.js'
import omissions from '../scripts/expansion-omissions.json' with { type: 'json' }
import { catalogOverrides } from '../../shared/catalog-editorial.js'
import { catalogTarget, letterboxdYears } from '../../shared/movie-catalog-policy.js'
import { genres } from '../../src/movie-types.js'
import { catalogCoverage, type CatalogImportMovie } from './movie-catalog-import.js'
import type { CatalogEvidence } from './movie-catalog-quality.js'
import { validateMovieCatalog } from './movie-catalog-refresh.js'
import { isImdbRating, isReelDbImdbId, readReelDbPosterUrl } from './movie-metadata-sync.js'

export type ExpansionMovie = CatalogImportMovie & {
  posterUrl: string | null
  imdbRating: number | null
  evidence?: CatalogEvidence
}

export async function readExpansionCatalog(db: Pick<Pool, 'query'>): Promise<ExpansionMovie[]> {
  const { rows } = await db.query<ExpansionMovie & { evidenceGenres: CatalogEvidence['genres'] }>(`
    SELECT c.id, c.imdb_id AS "imdbId", c.title, c.year, c.duration, c.genres, c.familiarity, c.synopsis,
      c.catalog_active AS "catalogActive", m.poster_url AS "posterUrl", m.imdb_rating::float8 AS "imdbRating",
      e.duration AS "evidenceDuration", e.genres AS "evidenceGenres"
    FROM film_app.movie_catalog c
    LEFT JOIN film_app.movie_metadata m ON m.movie_id = c.id AND m.imdb_id = c.imdb_id
    LEFT JOIN film_app.movie_catalog_evidence e ON e.movie_id = c.id AND e.imdb_id = c.imdb_id
    ORDER BY c.imdb_id`)
  return rows.map(({ evidenceGenres, ...movie }) => {
    const duration = movie.evidenceDuration ?? null
    return evidenceGenres || duration ? { ...movie, evidence: { genres: evidenceGenres, duration } } : movie
  })
}

function details(movie: ExpansionMovie) {
  const { id, imdbId, title, year, duration, genres, familiarity, synopsis } = movie
  return {
    id, imdbId, title, year, duration, genres, familiarity, synopsis, catalogActive: movie.catalogActive !== false,
    evidenceDuration: movie.evidence?.duration ?? movie.evidenceDuration ?? null, evidenceGenres: movie.evidence?.genres ?? null,
  }
}

function fingerprint(movies: readonly ExpansionMovie[]) {
  const rows = movies.map(movie => ({ ...details(movie), posterUrl: movie.posterUrl, imdbRating: movie.imdbRating }))
  rows.sort((a, b) => a.imdbId.localeCompare(b.imdbId))
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}

function validGenres(values: ExpansionMovie['genres']) {
  return Array.isArray(values) && values.length > 0 && new Set(values).size === values.length
    && values.every(value => Object.hasOwn(genres, value))
}

function validateSelection(movies: readonly ExpansionMovie[], release: boolean) {
  validateMovieCatalog(movies, release ? 4991 : catalogTarget)
  const synopses = new Set<string>()
  const posters = new Map<string, string>()
  const titles = new Map<string, string>()
  let known = 0
  const year = new Date().getUTCFullYear()
  for (const movie of movies) {
    const { imdbId, title, synopsis, posterUrl, imdbRating, familiarity, evidence } = movie
    if (release && omissions.includes(imdbId)) throw new Error(`Excluded movie: ${imdbId}.`)
    const { evidenceDuration, evidenceGenres } = details(movie)
    if (!isReelDbImdbId(imdbId)
      || typeof title !== 'string' || !title || title !== title.trim() || title.includes('\0')
      || movie.year > year || !validGenres(movie.genres) || (familiarity !== 'known' && familiarity !== 'hidden')
      || !posterUrl || readReelDbPosterUrl(posterUrl, imdbId) !== posterUrl || !isImdbRating(imdbRating)
      || Math.round(imdbRating * 10) / 10 !== imdbRating || typeof synopsis !== 'string' || !synopsis.trim() || synopsis.includes('\0')
      || (evidence && movie.evidenceDuration != null && evidence.duration !== movie.evidenceDuration)
      || (evidenceGenres !== null && !validGenres(evidenceGenres))
      || (evidenceDuration !== null && (!Number.isInteger(evidenceDuration) || evidenceDuration < 1 || evidenceDuration > 1440))) {
      throw new Error(`Invalid or incomplete movie card: ${imdbId}.`)
    }
    if (synopsis.length > 320) throw new Error(`Synopsis exceeds 320 characters: ${imdbId}.`)
    const samePoster = posters.get(posterUrl)
    if (samePoster) throw new Error(`Duplicate poster URL: ${samePoster}, ${imdbId}.`)
    posters.set(posterUrl, imdbId)
    const titleKey = title.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') + ':' + movie.year
    const sameTitle = titles.get(titleKey)
    if (sameTitle) throw new Error(`Duplicate title and year: ${sameTitle}, ${imdbId}.`)
    titles.set(titleKey, imdbId)
    const normalized = synopsis.trim().replace(/\s+/g, ' ').normalize()
    if (synopses.has(normalized)) throw new Error(`Duplicate synopsis: ${imdbId}.`)
    synopses.add(normalized)
    if (familiarity === 'known') known++
  }
  if (known !== (release ? 2496 : catalogTarget / 2)) {
    if (release) throw new Error('Expected 2496 known and 2495 hidden movies.')
    throw new Error('The expanded catalog must have equal numbers of known and hidden movies.')
  }
}

function matchReplacements(archived: ExpansionMovie[], additions: ExpansionMovie[]) {
  const assigned = new Map<string, ExpansionMovie>()
  function match(previous: ExpansionMovie, visited: Set<string>): boolean {
    for (const { imdbId, familiarity, genres } of additions) {
      if (visited.has(imdbId) || previous.familiarity !== familiarity || !genres.some(g => previous.genres.includes(g))) continue
      visited.add(imdbId)
      const other = assigned.get(imdbId)
      if (other && !match(other, visited)) continue
      assigned.set(imdbId, previous)
      return true
    }
    return false
  }
  for (const movie of archived) {
    if (!match(movie, new Set())) throw new Error(`No matching replacement for ${movie.imdbId}.`)
  }
  return [...assigned].map(([added, previous]) => ({ archived: previous.imdbId, added }))
}

export function previewExpansion(
  before: readonly ExpansionMovie[], after: readonly ExpansionMovie[], failedPosterIds: readonly string[] = [],
  edition: 'full' | 'December-4991' = 'full',
) {
  validateSelection(after, edition === 'December-4991')
  const stored = new Map(before.map(movie => [movie.imdbId, movie]))
  const reserved = new Set(before.map(movie => movie.id))
  const selected = new Map(after.map(movie => [movie.imdbId, movie]))
  const broken = new Set(failedPosterIds)
  const added: string[] = []
  const repaired: string[] = []
  const archived: string[] = []
  const durationCorrections: { imdbId: string; from: number; to: number }[] = []
  const active = before.filter(movie => movie.catalogActive !== false)
  if (active.length > after.length) throw new Error('An expansion cannot reduce the active catalog.')
  for (const imdbId of broken) {
    const movie = stored.get(imdbId)
    if (!movie?.posterUrl || movie.catalogActive === false) throw new Error(`Unknown active poster: ${imdbId}.`)
  }
  for (const movie of after) {
    const { id, imdbId, posterUrl, imdbRating } = movie
    const previous = stored.get(imdbId)
    if (!previous) {
      if (letterboxdYears.has(imdbId) && movie.familiarity !== 'known') {
        throw new Error(`New ranked movie must be known: ${imdbId}.`)
      }
      if (reserved.has(id)) throw new Error(`Movie ID is already reserved: ${id}.`)
      if (movie.evidence?.genres?.includes('animation') && !movie.genres.includes('animation')) {
        throw new Error(`Missing animation classification: ${imdbId}.`)
      }
      added.push(imdbId)
      continue
    }
    const original = details(previous)
    const from = previous.duration
    const to = movie.duration
    const correction = imdbId === 'tt12133722' && from === 125 && to === 85
      && original.evidenceDuration === to && catalogOverrides[imdbId]?.duration === to
    if (correction) {
      durationCorrections.push({ imdbId, from, to })
      original.duration = to
    }
    if (previous.catalogActive === false || !isDeepStrictEqual(original, details(movie))
      || (previous.imdbRating !== null && previous.imdbRating !== imdbRating)
      || (broken.has(imdbId) ? previous.posterUrl === posterUrl : previous.posterUrl && previous.posterUrl !== posterUrl)) {
      throw new Error(`Unexpected change to existing movie: ${imdbId}.`)
    }
    if (correction || previous.posterUrl !== posterUrl || previous.imdbRating !== imdbRating) repaired.push(imdbId)
  }
  for (const movie of active) {
    if (selected.has(movie.imdbId)) continue
    if (movie.posterUrl && movie.imdbRating !== null && !broken.has(movie.imdbId)) {
      throw new Error(`Cannot archive a complete movie: ${movie.imdbId}.`)
    }
    archived.push(movie.imdbId)
  }
  added.sort()
  archived.sort()
  const replacements = matchReplacements(archived.map(id => stored.get(id)!), added.map(id => selected.get(id)!))
  return {
    edition, before: fingerprint(before), selection: fingerprint(after), coverage: catalogCoverage(after),
    added, repaired: repaired.sort(), archived, replacements, durationCorrections, failedPosterIds: [...broken].sort(),
  }
}

export async function applyExpansion(
  pool: Pool, after: readonly ExpansionMovie[], review: ReturnType<typeof previewExpansion>, backupPath: string,
) {
  return withTransaction(pool, async (db, rollbackOnly) => {
    await db.query("SET LOCAL lock_timeout = '10s'")
    await db.query('LOCK TABLE film_app.movie_metadata_jobs IN EXCLUSIVE MODE')
    await db.query('LOCK TABLE film_app.movie_catalog, film_app.movie_metadata, film_app.movie_catalog_evidence IN SHARE ROW EXCLUSIVE MODE')
    const before = await readExpansionCatalog(db)
    if (fingerprint(before.filter(movie => movie.catalogActive)) === review.selection && fingerprint(after) === review.selection) {
      rollbackOnly()
      return { added: 0, repaired: 0, archived: 0 }
    }
    const current = previewExpansion(before, after, review.failedPosterIds, review.edition)
    if (!isDeepStrictEqual(current, review)) throw new Error('The catalog or selection changed. Create a new preview.')
    const { rows: [backup] } = await db.query(`SELECT
      (SELECT json_agg(c) FROM film_app.movie_catalog c) AS catalog,
      (SELECT json_agg(m) FROM film_app.movie_metadata m) AS metadata,
      (SELECT json_agg(e) FROM film_app.movie_catalog_evidence e) AS evidence,
      (SELECT json_agg(j) FROM film_app.movie_metadata_jobs j) AS jobs`)
    await writeFile(backupPath, JSON.stringify({ capturedAt: new Date().toISOString(), review, ...backup }),
      { encoding: 'utf8', flag: 'wx', flush: true, mode: 0o600 })

    const selected = new Map(after.map(movie => [movie.imdbId, movie]))
    const storedById = new Map(before.map(movie => [movie.imdbId, movie]))
    const additions = JSON.stringify(current.added.map(id => details(selected.get(id)!)))
    const metadataRepairs = current.repaired.filter(id => {
      const previous = storedById.get(id)!
      const movie = selected.get(id)!
      return previous.posterUrl !== movie.posterUrl || previous.imdbRating !== movie.imdbRating
    })
    const metadata = [...current.added, ...metadataRepairs].map(id => {
      const { id: movieId, posterUrl, imdbRating } = selected.get(id)!
      return { id: movieId, imdbId: id, posterUrl, imdbRating }
    })
    await db.query(`INSERT INTO film_app.movie_catalog (id, imdb_id, title, year, duration, genres, familiarity, synopsis)
      SELECT id, "imdbId", title, year, duration, genres, familiarity, synopsis
      FROM jsonb_to_recordset($1::jsonb) AS r(id text, "imdbId" text, title text, year integer, duration integer,
        genres text[], familiarity text, synopsis text)`, [additions])
    const written = await db.query(`INSERT INTO film_app.movie_metadata AS m (movie_id, imdb_id, poster_url, imdb_rating)
      SELECT id, "imdbId", "posterUrl", "imdbRating"
      FROM jsonb_to_recordset($1::jsonb) AS r(id text, "imdbId" text, "posterUrl" text, "imdbRating" numeric)
      ON CONFLICT (movie_id) DO UPDATE SET poster_url = EXCLUDED.poster_url, imdb_rating = EXCLUDED.imdb_rating, updated_at = now()
      WHERE m.imdb_id = EXCLUDED.imdb_id AND (m.imdb_id = ANY($2::text[])
        OR (m.poster_url = EXCLUDED.poster_url AND m.imdb_rating = EXCLUDED.imdb_rating))`,
    [JSON.stringify(metadata), metadataRepairs])
    if (written.rowCount !== metadata.length) throw new Error('Conflicting metadata identity.')
    await db.query(`INSERT INTO film_app.movie_catalog_evidence (movie_id, imdb_id, genres, duration)
      SELECT id, "imdbId", "evidenceGenres", "evidenceDuration"
      FROM jsonb_to_recordset($1::jsonb) AS r(id text, "imdbId" text, "evidenceGenres" text[], "evidenceDuration" integer)
      WHERE "evidenceGenres" IS NOT NULL OR "evidenceDuration" IS NOT NULL`, [additions])
    await db.query('UPDATE film_app.movie_catalog SET catalog_active = false WHERE imdb_id = ANY($1::text[])', [current.archived])
    for (const correction of current.durationCorrections) {
      await db.query('UPDATE film_app.movie_catalog SET duration = $1 WHERE imdb_id = $2 AND duration = $3',
        [correction.to, correction.imdbId, correction.from])
    }
    await db.query(`DELETE FROM film_app.movie_metadata_jobs j USING film_app.movie_catalog c
      WHERE j.movie_id = c.id AND c.imdb_id = ANY($1::text[])`, [[...current.archived, ...metadataRepairs]])
    const stored = await readExpansionCatalog(db)
    const archived = new Set(current.archived)
    const inactive = before.filter(movie => !movie.catalogActive || archived.has(movie.imdbId))
      .map(movie => ({ ...movie, catalogActive: false }))
    if (fingerprint(stored.filter(movie => movie.catalogActive)) !== current.selection
      || fingerprint(stored.filter(movie => !movie.catalogActive)) !== fingerprint(inactive)) {
      throw new Error('Stored catalog differs from preview.')
    }
    return { added: current.added.length, repaired: current.repaired.length, archived: current.archived.length }
  })
}
