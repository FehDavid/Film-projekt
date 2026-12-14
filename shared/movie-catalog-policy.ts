import { catalogNonFeatureIds } from './catalog-editorial.js'
import { catalogExclusions } from './catalog-exclusions.js'

import rankedYears from './letterboxd-500.json' with { type: 'json' }

export const letterboxdYears = new Map(Object.entries(rankedYears))
export const firstCatalogYear = 1990
export const minimumFeatureMinutes = 60
export const minimumGenreCoverage = 150
export const catalogTarget = 5000

// IMDb title IDs for the exact releases in the local catalog.
const imdbIdByMovie: Readonly<Record<string, string>> = {
  arrival: 'tt2543164',
  inception: 'tt1375666',
  interstellar: 'tt0816692',
  'the-martian': 'tt3659388',
  'mad-max-fury-road': 'tt1392190',
  'the-dark-knight': 'tt0468569',
  'the-matrix': 'tt0133093',
  'knives-out': 'tt8946378',
  'the-grand-budapest-hotel': 'tt2278388',
  'groundhog-day': 'tt0107048',
  'the-truman-show': 'tt0120382',
  'love-actually': 'tt0314331',
  'notting-hill': 'tt0125439',
  'la-la-land': 'tt3783958',
  'the-shining': 'tt0081505',
  alien: 'tt0078748',
  'a-quiet-place': 'tt6644200',
  'get-out': 'tt5052448',
  'the-thing': 'tt0084787',
  se7en: 'tt0114369',
  'the-prestige': 'tt0482571',
  'the-lord-of-the-rings': 'tt0120737',
  'spirited-away': 'tt0245429',
  'spider-man-into-the-spider-verse': 'tt4633694',
  'wall-e': 'tt0910970',
  coco: 'tt2380307',
  'how-to-train-your-dragon': 'tt0892769',
  'free-solo': 'tt7775622',
  'apollo-11': 'tt8760684',
  'march-of-the-penguins': 'tt0428803',
  coherence: 'tt2866360',
  primer: 'tt0390384',
  moon: 'tt1182345',
  timecrimes: 'tt0480669',
  upgrade: 'tt6499752',
  'attack-the-block': 'tt1478964',
  'hunt-for-the-wilderpeople': 'tt4698684',
  'sing-street': 'tt3544112',
  'the-lunchbox': 'tt2350496',
  'past-lives': 'tt13238346',
  'the-worst-person-in-the-world': 'tt10370710',
  'the-fall': 'tt0460791',
  'song-of-the-sea': 'tt1865505',
  wolfwalkers: 'tt5198068',
  'the-secret-of-kells': 'tt0485601',
  'a-town-called-panic': 'tt1433540',
  'let-the-right-one-in': 'tt1139797',
  'the-babadook': 'tt2321549',
  'train-to-busan': 'tt5700672',
  'the-descent': 'tt0435625',
  'tucker-and-dale-vs-evil': 'tt1465522',
  locke: 'tt2692904',
  'blue-ruin': 'tt2359024',
  'the-nice-guys': 'tt3799694',
  'the-hunt-2012': 'tt2106476',
  'jiro-dreams-of-sushi': 'tt1772925',
  honeyland: 'tt8991268',
  'man-on-wire': 'tt1155592',
  'the-rescue': 'tt9098872',
  blackfish: 'tt2545118',
}

export function bundledMovieImdbId(id: string): string | undefined {
  return Object.hasOwn(imdbIdByMovie, id) ? imdbIdByMovie[id] : undefined
}

export function isCatalogMovieEligible(year: number, imdbId: string): boolean {
  const listed = letterboxdYears.get(imdbId)
  return Number.isInteger(year) && (listed !== undefined && listed < firstCatalogYear ? listed === year : year >= firstCatalogYear) && !Object.hasOwn(catalogExclusions, imdbId)
}

export function isFeatureRuntime(duration: number | null): boolean {
  return duration !== null && Number.isSafeInteger(duration) && duration >= minimumFeatureMinutes
}

export function isSelectableCatalogMovie(year: number, imdbId: string, duration: number | null): boolean {
  return isCatalogMovieEligible(year, imdbId) && isFeatureRuntime(duration) && !catalogNonFeatureIds.has(imdbId)
}
