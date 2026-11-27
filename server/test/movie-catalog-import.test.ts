import assert from 'node:assert/strict'
import { test } from 'node:test'
import { catalog } from '../../src/catalog.js'
import { selectCatalogMovies, type WikidataBinding } from '../src/movie-catalog-import.js'

function film(id: number, imdb: string, sitelinks: number, genre = 'Q130232'): WikidataBinding {
  return {
    film: { value: `http://www.wikidata.org/entity/Q${id}` },
    imdb: { value: imdb },
    label: { value: `Példafilm ${id} (film, 2005)`, 'xml:lang': 'hu' },
    sitelinks: { value: String(sitelinks) },
    genre: { value: `http://www.wikidata.org/entity/${genre}` },
    year: { value: '2005' },
  }
}

test('keeps curated movie identities and accepts each valid Hungarian IMDb title only once', () => {
  const accepted = film(101, 'tt12345678', 39)
  const imported = selectCatalogMovies([
    accepted,
    { ...accepted, genre: { value: 'http://www.wikidata.org/entity/Q157443' }, duration: { value: '92.0' } },
    film(102, 'tt2543164', 140),
    film(103, 'nm12345678', 10),
    { ...film(104, 'tt12345679', 9), label: { value: 'Film', 'xml:lang': 'en' } },
    { ...film(105, 'tt12345680', 8), year: { value: '3000' } },
    film(106, 'tt12345681', 7, 'Q1'),
  ], 61)

  assert.deepEqual(imported.movies.slice(0, 60).map(({ imdbId: _imdbId, ...movie }) => movie), catalog)
  assert.deepEqual(imported.movies[60], {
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
  const { movies } = selectCatalogMovies(candidates, 64)
  const byId = Object.fromEntries(movies.slice(60).map(({ id, familiarity }) => [id, familiarity]))
  assert.deepEqual(byId, {
    tt12345671: 'known',
    tt12345672: 'known',
    tt12345675: 'hidden',
    tt12345676: 'hidden',
  })
  assert.deepEqual(selectCatalogMovies([...candidates].reverse(), 64).movies, movies)
})
