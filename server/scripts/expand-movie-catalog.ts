import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { letterboxdYears, catalogTarget } from '../../shared/movie-catalog-policy.js'
import { loadBindings } from '../src/movie-catalog-wikidata.js'
import { makePool } from '../src/database.js'
import { discoverMovies } from '../src/movie-expansion-discovery.js'
import { auditPosters, load, loadPosters, save } from '../src/movie-expansion-files.js'
import { isReelDbImdbId, readReelDbPosterUrl } from '../src/movie-metadata-sync.js'
import { enrich, lastQuota, publishedFirst, readResults, workbookCount } from '../src/movie-expansion-enrich.js'
import { applyExpansion, previewExpansion, readExpansionCatalog, type ExpansionMovie } from '../src/movie-expansion-apply.js'
import omissions from './expansion-omissions.json' with { type: 'json' }
import type { CatalogImportMovie, WikidataBinding } from '../src/movie-catalog-import.js'

const dir = 'outputs/catalog-5000'
const path = (name: string) => join(dir, name + '.json')
const action = process.argv[2] ?? 'status'
const titles: Record<string, string> = {
  tt0109830:'Forrest Gump', tt15398776:'Oppenheimer', tt0499549:'Avatar', tt0126029:'Shrek',
  tt0119217:'Good Will Hunting', tt0107290:'Jurassic Park', tt1211837:'Doctor Strange',
  tt0246578:'Donnie Darko', tt0441773:'Kung Fu Panda', tt0800369:'Thor', tt1312221:'Frankenstein',
  tt0209144:'Memento', tt28607951:'Anora', tt2911666:'John Wick', tt5013056:'Dunkirk',
  tt18925334:'Pearl', tt0103639:'Aladdin', tt1270797:'Venom', tt0369610:'Jurassic World',
  tt12801262:'Luca', tt0077631:'Grease', tt0451279:'Wonder Woman', tt1156398:'Zombieland',
  tt11378946:'Michael', tt1677720:'Ready Player One', tt0116282:'Fargo', tt14905854:'Hamnet',
  tt0117951:'Trainspotting', tt0092099:'Top Gun', tt0113497:'Jumanji', tt0093779:'A herceg menyasszonya',
  tt1074638:'Skyfall', tt17527468:'Bottoms', tt0075148:'Rocky', tt0418279:'Transformers',
}

async function databaseCatalog() {
  const pool = makePool(process.env.DATABASE_URL!, 'DATABASE_URL', { useBundledSupabaseCa: true })
  try {
    return await readExpansionCatalog(pool)
  } finally { await pool.end() }
}

async function releasePosters() {
  const movies = await load<ExpansionMovie[]>(path('release'))
  if (!Array.isArray(movies) || !movies.length || movies.some(m => !isReelDbImdbId(m?.imdbId)
    || !m.posterUrl || readReelDbPosterUrl(m.posterUrl, m.imdbId) !== m.posterUrl)) {
    throw new Error('Invalid posters in release.json. Create a new preview.')
  }
  return movies
}

async function main() {
  await mkdir(dir, { recursive: true })
  if (action === 'snapshot') {
    const rows = await databaseCatalog()
    await writeFile(path('source'), JSON.stringify(rows), { flag: 'wx' })
    return
  }
  if (action === 'posters') {
    const { values } = parseArgs({
      args: process.argv.slice(3), options: { release: { type: 'boolean' }, refresh: { type: 'boolean' } },
    })
    const movies = values.release ? await releasePosters() : (await databaseCatalog()).filter(m => m.catalogActive)
    const states = await auditPosters(dir, movies, values.refresh)
    console.log(movies.filter(m => !m.posterUrl || states[m.posterUrl] !== 'ok')
      .map(m => ({ imdbId: m.imdbId, status: m.posterUrl ? states[m.posterUrl] : 'missing' })))
    return
  }
  const source = await load<ExpansionMovie[]>(path('source'))
  if (action === 'preview' || action === 'apply') {
    const descriptions = await load<Record<string, string>>(path('descriptions'))
    const workbook = await load<ExpansionMovie[]>(path('selection'))
    const additions = workbook.filter(m => !omissions.includes(m.imdbId))
      .map(m => ({ ...m, synopsis: descriptions[m.imdbId] }))
    if (workbook.length !== 3004 || additions.length !== 3000 || Object.keys(descriptions).length !== 3000
        || !omissions.every(id => workbook.some(m => m.imdbId === id))) throw new Error('Unexpected workbook selection.')
    const retained = source.filter(m => m.catalogActive && m.posterUrl && m.imdbRating)
      .map(m => m.imdbId === 'tt12133722' && m.duration === 125 ? { ...m, duration: 85 } : m)
    const after = [...retained, ...additions]
    const review = previewExpansion(source, after, [], 'December-4991')
    const posters = await loadPosters(dir)
    const counts = { ok: 0, pending: 0, broken: 0, retry: 0 }
    for (const movie of after) counts[posters[movie.posterUrl!] ?? 'pending']++
    if (action === 'preview') {
      await save(path('release'), after)
      await save(path('review'), review)
      console.log({ active: after.length, added: review.added.length, archived: review.archived,
        repaired: review.repaired, ...counts, selection: review.selection })
      return
    }
    if (counts.ok !== after.length) throw new Error('Check posters with posters --release before applying.')
    const approved = await load<typeof review>(path('review'))
    const release = await load<ExpansionMovie[]>(path('release'))
    if (review.selection !== process.argv[3] || !isDeepStrictEqual(approved, review) || !isDeepStrictEqual(release, after)) {
      throw new Error('The release or preview changed. Check the preview fingerprint.')
    }
    const pool = makePool(process.env.MIGRATION_DATABASE_URL!, 'MIGRATION_DATABASE_URL', { useBundledSupabaseCa: true })
    try {
      console.log(await applyExpansion(pool, after, approved, path('backup-' + Date.now())))
    } finally { await pool.end() }
    return
  }
  const reserved = new Set(source.map(m => m.imdbId))
  const missing = [...letterboxdYears.keys()].filter(id => !reserved.has(id))
  const needed = catalogTarget - source.filter(m => m.catalogActive).length
  if (action === 'collect') {
    const query = 'SELECT DISTINCT ?film ?imdb ?label ?sitelinks WHERE { VALUES ?imdb { '
      + missing.map(id => JSON.stringify(id)).join(' ')
      + ' } ?film wdt:P345 ?imdb; wikibase:sitelinks ?sitelinks . OPTIONAL { ?film rdfs:label ?label. FILTER(lang(?label)="hu") } }'
    const rows = (await load<{rows: WikidataBinding[]} | null>(path('priority'), null))?.rows ?? await loadBindings(query, 'POST')
    for (const row of rows) {
      const name = titles[row.imdb!.value]
      if (!row.label && name) row.label = { value: name, 'xml:lang': 'hu' }
    }
    const movies = await discoverMovies(join(dir, 'discovery'), source, Math.max(3605, needed), rows)
    if (!movies.length) throw new Error('No candidates')
    await save(path('candidates'), movies)
  }
  const queue = await load<CatalogImportMovie[]>(path('candidates'))
  const results = await readResults(dir)
  const priority = queue.filter(m => letterboxdYears.has(m.imdbId))
  if (queue.some(m => reserved.has(m.imdbId)) || new Set(queue.map(m => m.imdbId)).size !== queue.length) {
    throw new Error('Duplicate or reserved candidate.')
  }
  if (priority.some((m, i) => queue[i] !== m || m.familiarity !== 'known' || m.imdbId !== missing[i])) {
    throw new Error('Review the ranked order before processing.')
  }
  const unresolved = missing.filter(id => !priority.some(m => m.imdbId === id))
  if (action === 'status' && process.env.REELDB_API_KEY) {
    console.log({ lastReportedQuota: await lastQuota(dir, process.env.REELDB_API_KEY) })
  }
  if (action === 'enrich' || action === 'priority') {
    const key = process.env.REELDB_API_KEY
    const limit = Number(process.argv[3] ?? 50)
    const target = process.argv[4] === undefined ? Infinity : Number(process.argv[4])
    if (!key || !Number.isSafeInteger(limit) || limit < 1 ||
        (process.argv[4] !== undefined && (!Number.isSafeInteger(target) || target < 1))) {
      throw new Error('Check API configuration, request limit and ready target')
    }
    console.log(await enrich(dir, key, action === 'priority' ? priority : queue, limit, results, fetch, target))
  }
  const ready = queue.flatMap(m => {
    const row = results.get(m.imdbId)
    return row?.state === 'ready' ? [{ ...row.movie, familiarity: m.familiarity, title: m.title }] : []
  })
  console.log({ needed, candidates: queue.length, priority: priority.length, unresolved,
    ready: ready.length, priorityReady: ready.filter(m => letterboxdYears.has(m.imdbId)).length })
  if (action === 'select') {
    if (unresolved.length || priority.some(m => results.get(m.imdbId)?.state !== 'ready')) throw new Error('Review unresolved priority titles first.')
    const previous = await load<ExpansionMovie[]>(path('selection'), [])
    const remaining = { known: 2500, hidden: 2500 }
    for (const m of source) if (m.catalogActive && m.posterUrl && m.imdbRating) remaining[m.familiarity]--
    const selection = publishedFirst(ready, previous).filter(m => remaining[m.familiarity]-- > 0)
    if (priority.some((m,i) => selection[i]?.imdbId !== m.imdbId)) throw new Error('Published priority order changed.')
    if (previous.some((m,i) => selection[i]?.imdbId !== m.imdbId)) throw new Error('Published order changed.')
    const count = workbookCount(selection.length, remaining.known <= 0 && remaining.hidden <= 0)
    if (!count) throw new Error('First batch not ready.')
    if (count > previous.length) await save(path('selection'), selection.slice(0, count))
  } else if (!['collect','status','enrich','priority'].includes(action)) throw new Error('Unknown action')
}

main().catch(error => { console.error(error.message); process.exitCode = 1 })
