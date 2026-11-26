export interface MovieMetadata {
  posterUrl: string | null
  imdbRating: number | null
}

export type MovieMetadataById = Record<string, MovieMetadata>
