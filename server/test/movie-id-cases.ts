// One complete round, including valid keys that also occur on Object.prototype.
export const validMovieIds = ['a', 'x'.repeat(64), 'film_1', 'film-1', '__proto__', 'constructor', '-', '_', 'a--b', '0']
export const invalidMovieIds = ['', 'x'.repeat(65), 'Film', 'a b', 'a/b', 'film\n']
