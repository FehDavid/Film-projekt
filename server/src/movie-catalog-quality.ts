import type { Pool } from 'pg'
import { genres, type Genre } from '../../src/catalog.js'

export interface CatalogEvidence {
  genres: Genre[] | null
  duration: number | null
}

const catalogGenres = Object.keys(genres) as Genre[]
const genreAliases = new Map<string, Genre>([['science fiction', 'scifi'], ['sci fi', 'scifi'], ['animated', 'animation']])

export function readCatalogEvidence(rawGenres: unknown, runtime: unknown): CatalogEvidence {
  const normalized = new Set<string>()
  if (Array.isArray(rawGenres)) {
    for (const value of rawGenres) {
      if (typeof value !== 'string') continue
      const name = value.toLowerCase().trim().replace(/[-\s]+/g, ' ')
      normalized.add(genreAliases.get(name) ?? name)
    }
  }
  const evidenceGenres = catalogGenres.filter(genre => normalized.has(genre))
  const duration = typeof runtime === 'number' && Number.isInteger(runtime) && runtime >= 1 && runtime <= 1440
    ? runtime : null
  return { genres: evidenceGenres.length ? evidenceGenres : null, duration }
}

export async function saveCatalogEvidence(
  db: Pick<Pool, 'query'>, movieId: string, imdbId: string, evidence: CatalogEvidence,
): Promise<void> {
  if (evidence.genres === null && evidence.duration === null) return
  await db.query(`INSERT INTO film_app.movie_catalog_evidence (movie_id, imdb_id, genres, duration)
    SELECT id, imdb_id, $3::text[], $4::integer FROM film_app.movie_catalog
    WHERE id = $1 AND imdb_id = $2
    ON CONFLICT (movie_id) DO UPDATE SET imdb_id = EXCLUDED.imdb_id,
      genres = CASE WHEN movie_catalog_evidence.imdb_id = EXCLUDED.imdb_id
        THEN COALESCE(EXCLUDED.genres, movie_catalog_evidence.genres) ELSE EXCLUDED.genres END,
      duration = CASE WHEN movie_catalog_evidence.imdb_id = EXCLUDED.imdb_id
        THEN COALESCE(EXCLUDED.duration, movie_catalog_evidence.duration) ELSE EXCLUDED.duration END`,
  [movieId, imdbId, evidence.genres, evidence.duration])
}

interface CatalogQualityRow {
  imdb_id: string
  title: string
  year: number
  catalog_genres: Genre[]
  catalog_duration: number | null
  evidence_genres: Genre[] | null
  evidence_duration: number | null
}

export async function readMovieCatalogQuality(db: Pick<Pool, 'query'>) {
  const { rows } = await db.query<CatalogQualityRow>(`SELECT c.imdb_id, c.title, c.year,
    c.genres AS catalog_genres, c.duration AS catalog_duration,
    e.genres AS evidence_genres, e.duration AS evidence_duration
    FROM film_app.movie_catalog c
    LEFT JOIN film_app.movie_catalog_evidence e ON e.movie_id = c.id AND e.imdb_id = c.imdb_id
    ORDER BY c.imdb_id`)

  const missingDuration = rows.flatMap(({ imdb_id, title, year, catalog_duration, evidence_duration }) =>
    catalog_duration === null ? [{ imdb_id, title, year, evidenceMinutes: evidence_duration }] : [])
  const genreDisagreements = rows.flatMap(({ imdb_id, title, year, catalog_genres, evidence_genres }) => {
    if (evidence_genres === null) return []
    const catalogOnly = [...new Set(catalog_genres)].filter(genre => !evidence_genres.includes(genre))
    const evidenceOnly = evidence_genres.filter(genre => !catalog_genres.includes(genre))
    return catalogOnly.length || evidenceOnly.length ? [{ imdb_id, title, year, catalogOnly, evidenceOnly }] : []
  })
  const durationDisagreements = rows.flatMap(({ imdb_id, title, year, catalog_duration, evidence_duration }) =>
    catalog_duration !== null && evidence_duration !== null && catalog_duration !== evidence_duration
      ? [{ imdb_id, title, year, catalogMinutes: catalog_duration, evidenceMinutes: evidence_duration }]
      : [])

  const genreReview = new Set(genreDisagreements.map(row => row.imdb_id))
  const durationReview = new Set(durationDisagreements.map(row => row.imdb_id))
  const manualReview = rows.flatMap(({ imdb_id, title, year, catalog_duration, evidence_duration, evidence_genres }) => {
    const reasons = []
    if (catalog_duration === null) reasons.push('missing-duration')
    if (evidence_duration === null) reasons.push('missing-duration-evidence')
    if (evidence_genres === null) reasons.push('missing-genre-evidence')
    if (genreReview.has(imdb_id)) reasons.push('genre-disagreement')
    if (durationReview.has(imdb_id)) reasons.push('duration-disagreement')
    return reasons.length ? [{ imdb_id, title, year, reasons }] : []
  })

  const summary = {
    total: rows.length,
    genreEvidence: rows.filter(row => row.evidence_genres !== null).length,
    durationEvidence: rows.filter(row => row.evidence_duration !== null).length,
    missingDuration: missingDuration.length,
    genreDisagreements: genreDisagreements.length,
    durationDisagreements: durationDisagreements.length,
    manualReview: manualReview.length,
  }
  return { summary, missingDuration, genreDisagreements, durationDisagreements, manualReview }
}
