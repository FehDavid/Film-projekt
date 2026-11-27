export interface MovieMetadata {
  posterUrl: string | null
  imdbRating: number | null
  pending?: boolean
}

export type MovieMetadataById = Record<string, MovieMetadata>
