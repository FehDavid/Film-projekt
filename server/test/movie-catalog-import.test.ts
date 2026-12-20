import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog, roundSize, selectMovies, type Genre, type Movie } from '../../src/catalog.js'
import { catalogCoverage, selectCatalogMovies, wikidataGenres, type CatalogImportMovie, type WikidataBinding } from '../src/movie-catalog-import.js'
import { invalidMovieIds, validMovieIds } from './movie-id-cases.js'

test('catalog approval fingerprints structure while preserving genre display order', async () => {
  const { catalogFingerprint } = await import('../src/movie-catalog-refresh.js')
  const saved = selectCatalogMovies([], 2000).movies
  const movie = saved.find(entry => entry.genres.length > 1)!
  assert.equal(catalogFingerprint(saved), catalogFingerprint([...saved].reverse()))
  assert.equal(catalogFingerprint([movie]), catalogFingerprint([{ ...movie, synopsis: 'New description.' }]))
  assert.notEqual(catalogFingerprint([movie]), catalogFingerprint([{ ...movie, genres: [...movie.genres].reverse() }]))
  assert.notEqual(catalogFingerprint([movie]), catalogFingerprint([{ ...movie, catalogActive: false }]))
})

function film(id: number, imdb: string, sitelinks: number, genre = 'Q130232'): WikidataBinding {
  return {
    film: { value: `http://www.wikidata.org/entity/Q${id}` },
    imdb: { value: imdb },
    label: { value: `Példafilm ${id} (film, 2005)`, 'xml:lang': 'hu' },
    sitelinks: { value: String(sitelinks) },
    genre: { value: `http://www.wikidata.org/entity/${genre}` },
    year: { value: '2005' },
    duration: { value: '90' },
  }
}

test('new rounds exclude animation until a participant chooses it, including when the selection expands', () => {
  const adventure = { genres: ['adventure' as const], familiarity: 'known' as const }
  const liveAction = Array.from({ length: roundSize }, (_, index): Movie => ({
    id: `live-${index}`, title: `Film ${index}`, year: 2010, duration: 100, synopsis: '',
    genres: [index < 3 ? 'adventure' : 'drama'], familiarity: 'known',
  }))
  const animated = liveAction.map((movie): Movie => ({
    ...movie, id: `animated-${movie.id}`, genres: ['adventure', 'animation'],
  }))
  const source = [...animated, ...liveAction]
  const unselected = selectMovies([adventure], 0, source)
  assert.equal(unselected.movies.length, roundSize)
  assert.equal(unselected.expanded, true)
  assert(unselected.movies.every(movie => !movie.genres.includes('animation')))

  const selected = selectMovies([adventure, { genres: ['animation'], familiarity: 'known' }], 0, source)
  assert(selected.movies.some(movie => movie.genres.includes('animation')))
})

test('a reroll includes a fresh match even when the previous films score higher', () => {
  const preference = { genres: ['adventure', 'action'] as Genre[], familiarity: 'known' as const }
  const previous = Array.from({ length: roundSize }, (_, index): Movie => ({
    id: `previous-${index}`, title: `Film ${index}`, year: 2010, duration: 100, synopsis: '',
    genres: ['adventure', 'action'], familiarity: 'known',
  }))
  const fresh: Movie = { ...previous[0], id: 'new-live-action', genres: ['adventure'] }
  const animated: Movie = { ...previous[0], id: 'new-animation', genres: ['adventure', 'action', 'animation'] }
  const rerolled = selectMovies([preference], 0, [...previous, animated, fresh], previous.map(movie => movie.id))
  assert.equal(rerolled.movies.length, roundSize)
  assert(rerolled.movies.some(movie => movie.id === fresh.id))
  assert(rerolled.movies.every(movie => !movie.genres.includes('animation')))
  assert.equal(rerolled.expanded, false)
})

test('flags independently verified animated titles in both saved and new catalog entries', () => {
  const saved: CatalogImportMovie = {
    id: 'tt0129167', imdbId: 'tt0129167', title: 'Szuper haver', year: 1999, duration: 86,
    genres: ['adventure'], familiarity: 'known', synopsis: null,
  }
  const newFilm = film(701, 'tt19000012', 10, wikidataGenres.adventure)
  const { movies } = selectCatalogMovies([newFilm], catalog.length + 2, 2026, [saved], new Set([saved.imdbId, 'tt19000012']))
  assert.deepEqual(movies.find(movie => movie.id === saved.id)?.genres, ['adventure', 'animation'])
  assert.deepEqual(movies.find(movie => movie.id === 'tt19000012')?.genres, ['adventure', 'animation'])
})

test('keeps curated movie identities and accepts each valid Hungarian IMDb title only once', () => {
  const accepted = film(101, 'tt12345678', 39)
  const imported = selectCatalogMovies([
    accepted,
    { ...accepted, genre: { value: 'http://www.wikidata.org/entity/Q157443' }, duration: { value: '92.0' } },
    { ...film(102, 'tt2543164', 140), year: { value: '2016' } },
    film(103, 'nm12345678', 10),
    { ...film(104, 'tt12345679', 9), label: { value: 'Film', 'xml:lang': 'en' } },
    { ...film(105, 'tt12345680', 8), year: { value: '3000' } },
    film(106, 'tt12345681', 7, 'Q1'),
  ], catalog.length + 1)

  assert.deepEqual(imported.movies.slice(0, catalog.length).map(({ imdbId: _imdbId, ...movie }) => movie), catalog)
  assert.deepEqual(imported.movies[catalog.length], {
    id: 'tt12345678',
    imdbId: 'tt12345678',
    title: 'Példafilm 101',
    year: 2005,
    duration: 92,
    genres: ['comedy', 'drama'],
    familiarity: 'known',
    synopsis: null,
  })
  assert.equal(imported.uniqueCandidates, 1)
})

test('balances familiarity and genre coverage even when popular movies share one genre', () => {
  const candidates = [
    film(101, 'tt12345671', 80),
    film(102, 'tt12345672', 15, 'Q157443'),
    film(103, 'tt12345673', 60),
    film(104, 'tt12345674', 50),
    film(105, 'tt12345675', 16),
    film(106, 'tt12345676', 14, 'Q157443'),
    film(107, 'tt12345677', 12),
    film(108, 'tt12345678', 10),
  ]
  const target = catalog.length + 6
  const { movies } = selectCatalogMovies(candidates, target)
  const byId = Object.fromEntries(movies.slice(catalog.length).map(({ id, familiarity }) => [id, familiarity]))
  assert.equal(byId.tt12345672, 'known')
  assert.equal(byId.tt12345676, 'hidden')
  assert.equal(movies.length, target)
  assert.equal(movies.filter(({ familiarity }) => familiarity === 'known').length, 31)
  assert.deepEqual(selectCatalogMovies([...candidates].reverse(), target).movies, movies)
})

test('excludes pre-1990 titles from the bundled fallback', () => {
  assert.ok(catalog.some(({ id }) => id === 'groundhog-day'))
  assert.ok(catalog.every(({ year }) => year >= 1990))
  for (const oldTitle of ['alien', 'the-shining', 'the-thing']) {
    assert.ok(catalog.every(({ id }) => id !== oldTitle))
  }
})

test('admits only ranked classics with the correct year and runtime', async () => {
  const { letterboxdYears, isSelectableCatalogMovie } = await import('../../shared/movie-catalog-policy.js')
  assert.equal(letterboxdYears.size, 500)
  assert.equal([...letterboxdYears.values()].filter(year => year < 1990).length, 42)
  assert.equal(isSelectableCatalogMovie(1979, 'tt0078748', 117), true)
  assert.equal(isSelectableCatalogMovie(1979, 'tt0078748', 59), false)
  assert.equal(isSelectableCatalogMovie(1980, 'tt0078748', 117), false)
  assert.equal(isSelectableCatalogMovie(1979, 'tt999999999', 117), false)
})

test('accepts a 1990 premiere and rejects pre-1990 evidence even through another IMDb ID', () => {
  const { movies, uniqueCandidates } = selectCatalogMovies([
    { ...film(201, 'tt12345701', 70), year: { value: '1990' } },
    { ...film(202, 'tt12345702', 60), year: { value: '1989' } },
    film(203, 'tt12345703', 50),
    {
      film: { value: 'http://www.wikidata.org/entity/Q203' },
      imdb: { value: 'tt12345704' },
      year: { value: '1980' },
    },
    film(204, 'tt0078748', 100),
    film(204, 'tt12345705', 90),
    film(205, 'tt1273235', 40),
    film(205, 'tt12345706', 50),
  ], catalog.length + 4)

  assert.deepEqual(movies.slice(catalog.length).map(({ id, year }) => ({ id, year })), [
    { id: 'tt12345701', year: 1990 },
  ])
  assert.equal(uniqueCandidates, 1)
})

test('keeps eligible existing IDs and rejects existing titles with earlier release evidence', () => {
  const existing = [
    { id: 'saved-id', imdbId: 'tt12345711', title: 'Mentett film', year: 1999 },
    { id: 'old-record', imdbId: 'tt12345712', title: 'Régi film', year: 1998 },
    { id: 'saved-arrival', imdbId: 'tt2543164', title: 'Érkezés', year: 2016 },
  ].map((entry): CatalogImportMovie => ({
    ...entry, duration: 91, genres: ['thriller'], familiarity: 'known', synopsis: 'Ismertető.',
  }))
  const { movies } = selectCatalogMovies([
    film(211, 'tt12345711', 70),
    film(211, 'tt12345713', 56),
    film(212, 'tt12345712', 62),
    { imdb: { value: 'tt12345712' }, year: { value: '1989' } },
    film(213, 'tt12345714', 80),
  ], catalog.length + 2, 2025, existing)

  assert.deepEqual(movies.find(({ id }) => id === 'saved-id'), existing[0])
  assert.equal(movies.find(({ imdbId }) => imdbId === 'tt2543164')?.id, 'saved-arrival')
  assert.ok(movies.some(({ id }) => id === 'tt12345714'))
  assert.ok(movies.every(({ imdbId }) => !['tt12345712', 'tt12345713'].includes(imdbId)))
})

test('requires a feature runtime and rejects non-standalone source classifications', () => {
  const { movies } = selectCatalogMovies([
    { ...film(401, 'tt12345801', 10), duration: { value: '60' } },
    { ...film(402, 'tt12345802', 20), duration: { value: '59' } },
    { ...film(403, 'tt12345803', 30), duration: undefined },
    film(404, 'tt12345804', 40),
    { imdb: { value: 'tt12345804' }, nonFeature: { value: '1' } },
    film(407, 'tt12345807', 60),
    film(407, 'tt12345806', 70),
    film(406, 'tt12345806', 80),
    film(406, 'tt12345804', 90),
    film(405, 'tt4661600', 50),
  ], 2000, 2025)
  assert.deepEqual(movies.filter(movie => movie.imdbId.startsWith('tt123458')).map(movie => movie.imdbId), ['tt12345801'])
  assert.ok(movies.every(movie => movie.imdbId !== 'tt4661600'))
})

test('a current eligible candidate reactivates a stored ID without relying on its old runtime', () => {
  const retired = (id: string, imdbId: string): CatalogImportMovie => ({
    id, imdbId, title: 'Archived film', year: 2005, duration: 110, genres: ['drama'],
    synopsis: 'Existing synopsis.', familiarity: 'known', catalogActive: false,
  })
  const saved = retired('reactivated-id', 'tt12345811')
  const { movies } = selectCatalogMovies([
    film(411, saved.imdbId, 20),
    { ...film(412, 'tt12345812', 30), duration: { value: '59' } },
  ], 2000, 2025, [saved, retired('still-short', 'tt12345812'), retired('still-archived', 'tt12345813')])

  assert.deepEqual(movies.filter(movie => movie.imdbId.startsWith('tt1234581')).map(({ id, duration, synopsis }) =>
    ({ id, duration, synopsis })), [{ id: saved.id, duration: 90, synopsis: saved.synopsis }])
})

test('add-only selection keeps the existing scope and omits archived candidates and their aliases', () => {
  const active = { ...selectCatalogMovies([], 1).movies[0], id: 'existing-id', imdbId: 'tt12345911' }
  const archived = { ...active, id: 'old-id', imdbId: 'tt12345912', catalogActive: false }
  const { movies } = selectCatalogMovies([
    film(501, archived.imdbId, 100),
    film(501, 'tt12345913', 90),
    film(502, 'tt12345914', 50),
  ], 2, 2025, [active, archived], new Set(), { addOnly: true })

  assert.deepEqual(movies.map(({ id }) => id), [active.id, 'tt12345914'])
})

test('add-only selection omits transitive archived aliases while retaining active IMDb IDs', () => {
  const active = { ...selectCatalogMovies([], 1).movies[0], id: 'existing-id', imdbId: 'tt12345915' }
  const archived = { ...active, id: 'old-id', imdbId: 'tt12345916', catalogActive: false }
  const bridge = 'tt12345917'
  const linked = 'tt12345918'
  const unrelated = 'tt12345919'
  const { movies } = selectCatalogMovies([
    film(504, archived.imdbId, 100),
    film(504, bridge, 90),
    film(505, bridge, 95),
    film(505, linked, 85),
    film(506, archived.imdbId, 80),
    film(506, active.imdbId, 80),
    film(507, unrelated, 50),
  ], 3, 2025, [active, archived], new Set(), { addOnly: true })

  assert.deepEqual(movies.map(({ imdbId }) => imdbId), [active.imdbId, unrelated])
})

test('catalog import enforces database movie IDs before writing', async () => {
  const { validateMovieCatalog } = await import('../src/movie-catalog-refresh.js')
  const known = { ...selectCatalogMovies([], 1).movies[0], genres: Object.keys(wikidataGenres) as Genre[], familiarity: 'known' as const }
  const hidden = { ...known, imdbId: 'tt12345923', familiarity: 'hidden' as const }
  const validate = (id: string) => validateMovieCatalog([known, { ...hidden, id }], 2, 1)
  for (const id of validMovieIds) assert.doesNotThrow(() => validate(id))
  for (const id of invalidMovieIds) assert.throws(() => validate(id), /Invalid movie ID/)
})

test('add-only review verifies membership and previews exact added and revised movie data', async () => {
  const { catalogChanges, validateCatalogAddition, validateMovieCatalog } = await import('../src/movie-catalog-refresh.js')
  const allGenres = Object.keys(wikidataGenres) as Genre[]
  const existing = selectCatalogMovies([], 1).movies[0]
  const active = { ...existing, genres: allGenres, familiarity: 'known' as const }
  const archived = { ...active, id: 'old-id', imdbId: 'tt12345922', catalogActive: false }
  const next = { ...active, id: 'tt12345923', imdbId: 'tt12345923', duration: 87, familiarity: 'hidden' as const }
  const revised = { ...active, duration: 105 }
  const before = [active, archived]

  validateCatalogAddition(before, [revised, next], 1)
  validateMovieCatalog([revised, next], 2, 1)
  assert.throws(() => validateMovieCatalog([revised, { ...next, genres: ['drama'] }], 2, 1), /Insufficient coverage/)
  assert.throws(() => validateCatalogAddition(before, [next], 1), /deactivat/i)
  assert.throws(() => validateCatalogAddition(before, [active, { ...archived, catalogActive: true }], 1), /reactivat/i)
  assert.throws(() => validateCatalogAddition(before, [{ ...revised, id: 'other-id' }, next], 1), /existing movie ID/i)
  const { synopsis: _synopsis, ...activeFields } = active
  assert.deepEqual(catalogChanges(before, [revised, next]), {
    added: [next], reactivated: [], deactivated: [], updated: [{ before: activeFields, after: { ...activeFields, duration: 105 } }],
  })
})

test('a saved import approval is bound to the catalog, selection, and requested addition count', async () => {
  const { catalogChanges, catalogImportApproval, validateCatalogApproval } = await import('../src/movie-catalog-refresh.js')
  const [active] = selectCatalogMovies([], 1).movies
  const next = { ...active, id: 'tt12345933', imdbId: 'tt12345933' }
  const approval = catalogImportApproval([active], [active, next], 1)
  const review = { target: 2, coverage: catalogCoverage([active, next]), ...catalogChanges([active], [active, next]) }
  const validate = (current: typeof approval) => validateCatalogApproval(approval, current, review, review)

  validate(catalogImportApproval([{ ...active, synopsis: 'New synopsis.' }], [active, next], 1))
  assert.throws(() => validate(catalogImportApproval([{ ...active, duration: 70 }], [active, next], 1)), /successful preview/)
  assert.throws(() => validate(catalogImportApproval([active], [active, { ...next, year: 2005 }], 1)), /successful preview/)
  assert.throws(() => validate(catalogImportApproval([active], [active, next], null)), /successful preview/)
})

test('import approval rejects a tampered review without treating a background synopsis as a catalog update', async () => {
  const { catalogChanges, catalogImportApproval, validateCatalogApproval } = await import('../src/movie-catalog-refresh.js')
  const [active] = selectCatalogMovies([], 1).movies
  const revised = { ...active, duration: 105 }
  const next = { ...active, id: 'tt12345933', imdbId: 'tt12345933' }
  const movies = [revised, next]
  const confirmation = catalogImportApproval([active], movies, 1)
  const buildReview = (before: CatalogImportMovie) => ({ target: 2, coverage: catalogCoverage(movies), ...catalogChanges([before], movies) })
  const reviewed = buildReview(active)
  const refreshed = buildReview({ ...active, synopsis: 'Supplied by the metadata worker.' })
  const tamperedAddition = { ...reviewed, added: [{ ...reviewed.added[0], imdbId: 'tt12345934' }] }
  const tamperedUpdate = { ...reviewed, updated: [] }

  assert.throws(() => validateCatalogApproval(confirmation, confirmation, tamperedAddition, reviewed), /successful preview/)
  assert.throws(() => validateCatalogApproval(confirmation, confirmation, tamperedUpdate, reviewed), /successful preview/)
  assert.throws(() => validateCatalogApproval(confirmation, confirmation, undefined, reviewed), /successful preview/)
  validateCatalogApproval(confirmation, confirmation, JSON.parse(JSON.stringify(reviewed)), refreshed)
})

test('a verified standalone feature can override source flags while curated and runtime exclusions still apply', () => {
  const imdbId = 'tt11023922'
  const feature = film(503, imdbId, 90)
  const alias = 'tt12345934'
  const flag = (id: string) => ({ imdb: { value: id }, nonFeature: { value: '1' } })
  const addOnly = { addOnly: true }
  const select = (...bindings: WikidataBinding[]) => selectCatalogMovies(bindings, 1, 2025, [], new Set(), addOnly)
    .movies.map(movie => movie.imdbId)

  assert.deepEqual(select(feature, flag(imdbId)), [imdbId])
  assert.deepEqual(select(feature, film(503, alias, 95), flag(alias)), [imdbId])
  assert.deepEqual(select(feature, film(503, 'tt4661600', 95), flag(imdbId)), [])
  assert.deepEqual(select({ ...feature, duration: { value: '59' } }, flag(imdbId)), [])
})

test('verified runtime evidence can fill a missing active catalogue runtime', () => {
  const saved: CatalogImportMovie = {
    id: 'existing-runtime', imdbId: 'tt12345814', title: 'Saved film', year: 2005, duration: null, genres: ['drama'],
    synopsis: null, familiarity: 'known',
  }
  const { movies } = selectCatalogMovies([
    { imdb: { value: saved.imdbId }, year: { value: '2005' }, duration: { value: '88' } },
  ], 2000, 2025, [saved])

  assert.equal(movies.find(movie => movie.id === saved.id)?.duration, 88)
})

test('editorial feature corrections take precedence over source and stored metadata', () => {
  const flee = 'tt8430054'
  const historyX = 'tt0120587'
  const breach = 'tt0401997'
  const existing: CatalogImportMovie[] = [
    { id: 'existing-flee', imdbId: flee, title: 'Imported title', year: 2021, duration: 45,
      genres: ['thriller'], familiarity: 'known', synopsis: 'Old description.' },
    { id: 'existing-history', imdbId: historyX, title: 'Imported title', year: 1985, duration: 119,
      genres: ['drama'], familiarity: 'known', synopsis: null },
  ]
  const { movies } = selectCatalogMovies([
    film(421, flee, 80),
    { ...film(422, historyX, 100), year: { value: '1980' } },
    film(423, breach, 80, wikidataGenres.animation),
  ], 2000, 2025, existing, new Set([breach]))
  const corrected = movies.find(movie => movie.imdbId === flee)
  assert.equal(corrected?.id, 'existing-flee')
  assert.equal(corrected?.duration, 89)
  assert.deepEqual(corrected?.genres, ['animation', 'documentary'])
  assert.match(corrected?.synopsis ?? '', /^Amin Afganisztánból/)
  assert.equal(movies.find(movie => movie.imdbId === historyX)?.year, 1998)
  assert.deepEqual(movies.find(movie => movie.imdbId === breach)?.genres, ['thriller', 'crime', 'drama'])
})

test('covers all twelve genres with a balanced mix in a 2,000-title catalog', () => {
  const allGenres = Object.entries(wikidataGenres) as [Genre, string][]
  const candidates = allGenres.flatMap(([genre, entity], genreIndex) =>
    Array.from({ length: genre === 'drama' ? 1250 : 175 }, (_, index) => {
      const id = 13000000 + genreIndex * 2000 + index
      return film(id, `tt${id}`, genre === 'drama' ? 1300 - index : 200 - index, entity)
    }),
  )
  const existing = Array.from({ length: 100 }, (_, index): CatalogImportMovie => ({
    id: `saved-${index}`, imdbId: `tt${15000000 + index}`, title: `Mentett film ${index}`, year: 2005,
    duration: 90, genres: ['drama'], familiarity: 'known', synopsis: null,
  }))
  const { movies } = selectCatalogMovies(candidates, 2000, 2025, existing)

  assert.ok(movies.some(({ id }) => id === 'saved-99'))
  assert.equal(movies.length, 2000)
  assert.equal(movies.filter(({ familiarity }) => familiarity === 'known').length, 1000)
  for (const [genre] of allGenres) {
    const matches = movies.filter(({ genres }) => genres.includes(genre))
    assert.ok(matches.length >= 150, `${genre} has only ${matches.length} films`)
    assert.ok(matches.some(({ familiarity }) => familiarity === 'known'), `${genre} has no known films`)
    assert.ok(matches.some(({ familiarity }) => familiarity === 'hidden'), `${genre} has no hidden films`)
  }
})

test('prefers a crossover that meets two genre floors with the final catalog slot', () => {
  const bundled = selectCatalogMovies([], 2000).movies
  const horrorGap = 149 - bundled.filter(movie => movie.genres.includes('horror')).length
  const comedyGap = 149 - bundled.filter(movie => movie.genres.includes('comedy')).length
  const otherGenres = (Object.keys(wikidataGenres) as Genre[]).filter(genre => genre !== 'horror' && genre !== 'comedy')
  const existing = Array.from({ length: 1999 - bundled.length }, (_, index): CatalogImportMovie => ({
    id: `retained-${index}`, imdbId: `tt${77000000 + index}`, title: `Film ${index}`, year: 2001,
    duration: 90, synopsis: null, familiarity: index % 2 ? 'known' : 'hidden',
    genres: [...otherGenres, ...(index < horrorGap ? ['horror' as const] : []), ...(index < comedyGap ? ['comedy' as const] : [])],
  }))
  const { movies } = selectCatalogMovies([
    film(500, 'tt77009991', 100, wikidataGenres.horror),
    film(501, 'tt77009992', 80, wikidataGenres.comedy),
    film(502, 'tt77009993', 30, wikidataGenres.horror),
    film(502, 'tt77009993', 30, wikidataGenres.comedy),
  ], 2000, 2025, existing)

  assert.equal(movies.at(-1)?.imdbId, 'tt77009993')
})
