CREATE TABLE film_app.movie_catalog_evidence (
    movie_id text PRIMARY KEY REFERENCES film_app.movie_catalog (id) ON DELETE CASCADE,
    imdb_id text NOT NULL CHECK (imdb_id ~ '^tt[0-9]{7,}$'),
    genres text[] CHECK (cardinality(genres) > 0 AND genres <@ ARRAY[
        'horror', 'comedy', 'thriller', 'scifi', 'action', 'adventure', 'crime',
        'drama', 'romance', 'fantasy', 'animation', 'documentary'
    ]::text[]),
    duration integer CHECK (duration BETWEEN 1 AND 1440),
    CHECK (genres IS NOT NULL OR duration IS NOT NULL)
);

REVOKE ALL ON film_app.movie_catalog_evidence FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON film_app.movie_catalog_evidence TO film_app_runtime;
