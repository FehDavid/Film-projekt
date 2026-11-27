CREATE TABLE film_app.movie_catalog (
    id text PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{1,64}$'),
    imdb_id text NOT NULL UNIQUE CHECK (imdb_id ~ '^tt[0-9]{7,}$'),
    title text NOT NULL CHECK (title <> '' AND title = btrim(title)),
    year integer NOT NULL CHECK (year BETWEEN 1880 AND 2200),
    duration integer CHECK (duration > 0),
    genres text[] NOT NULL CHECK (cardinality(genres) > 0 AND genres <@ ARRAY[
        'horror', 'comedy', 'thriller', 'scifi', 'action', 'adventure', 'crime',
        'drama', 'romance', 'fantasy', 'animation', 'documentary'
    ]::text[]),
    familiarity text NOT NULL CHECK (familiarity IN ('known', 'hidden')),
    synopsis text
);

CREATE TABLE film_app.solo_movie_rounds (
    request_id uuid PRIMARY KEY,
    selection jsonb NOT NULL
);

REVOKE ALL ON film_app.movie_catalog, film_app.solo_movie_rounds FROM PUBLIC;
GRANT SELECT ON film_app.movie_catalog TO film_app_runtime;
GRANT SELECT, INSERT ON film_app.solo_movie_rounds TO film_app_runtime;
