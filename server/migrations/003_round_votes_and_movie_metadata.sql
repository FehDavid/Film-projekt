CREATE TABLE film_app.round_votes (
    round_id uuid NOT NULL,
    participant_id uuid NOT NULL,
    movie_id text NOT NULL,
    vote text NOT NULL CHECK (vote IN ('watch', 'maybe', 'skip', 'seen')),
    PRIMARY KEY (round_id, participant_id, movie_id),
    FOREIGN KEY (round_id, participant_id) REFERENCES film_app.round_participants (round_id, participant_id),
    FOREIGN KEY (round_id, movie_id) REFERENCES film_app.round_movies (round_id, movie_id)
);

CREATE TABLE film_app.movie_metadata (
    movie_id text PRIMARY KEY,
    imdb_id text NOT NULL UNIQUE CHECK (imdb_id ~ '^tt[0-9]{7,}$'),
    poster_url text CHECK (poster_url ~ '^https://image\.tmdb\.org/t/p/w500/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$'),
    imdb_rating numeric(3, 1) CHECK (imdb_rating BETWEEN 1 AND 10),
    updated_at timestamptz NOT NULL DEFAULT now()
);

REVOKE ALL ON film_app.round_votes, film_app.movie_metadata FROM PUBLIC;
GRANT SELECT, INSERT ON film_app.round_votes TO film_app_runtime;
GRANT SELECT ON film_app.movie_metadata TO film_app_runtime;
