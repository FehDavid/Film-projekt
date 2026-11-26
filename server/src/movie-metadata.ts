import { Controller, Get, Header, Inject } from '@nestjs/common'
import type { Pool } from 'pg'
import type { MovieMetadataById } from '../../shared/movie-metadata.js'

export class MovieMetadataStore {
  constructor(private readonly pool: Pool) {}

  async list(): Promise<MovieMetadataById> {
    const { rows } = await this.pool.query<{
      movie_id: string
      poster_url: string | null
      imdb_rating: string | null
    }>('SELECT movie_id, poster_url, imdb_rating FROM film_app.movie_metadata')

    return Object.fromEntries(rows.map(({ movie_id, poster_url, imdb_rating }) => [
      movie_id,
      { posterUrl: poster_url, imdbRating: imdb_rating === null ? null : Number(imdb_rating) },
    ]))
  }
}

@Controller('api/movies')
export class MovieMetadataController {
  constructor(@Inject(MovieMetadataStore) private readonly metadata: MovieMetadataStore) {}

  @Get('metadata')
  @Header('Cache-Control', 'no-cache')
  list(): Promise<MovieMetadataById> {
    return this.metadata.list()
  }
}
