// Keep in sync with the movie_catalog.id constraint in migration 005.
export const maxMovieIdLength = 64
const movieIdPattern = new RegExp(`^[a-z0-9_-]{1,${maxMovieIdLength}}$`)

export function isMovieId(value: unknown): value is string {
  return typeof value === 'string' && movieIdPattern.test(value)
}

// JSON objects may inherit keys that are also valid movie IDs.
export function movieEntry<T>(entries: Readonly<Record<string, T>> | undefined, id: string): T | undefined {
  return entries && Object.hasOwn(entries, id) ? entries[id] : undefined
}

export function movieEntries<T>(...sources: (Readonly<Record<string, T>> | undefined)[]): Record<string, T> {
  return Object.assign(Object.create(null), ...sources)
}
