ALTER TABLE film_app.rooms
    DROP CONSTRAINT rooms_stage_check,
    ADD CONSTRAINT rooms_stage_check CHECK (stage IN ('lobby', 'genres', 'movies'));

ALTER TABLE film_app.round_participants
    ADD COLUMN genres text[],
    ADD COLUMN familiarity text,
    ADD COLUMN removed_at timestamptz,
    ADD CONSTRAINT round_participants_preference_check CHECK (
        (genres IS NULL AND familiarity IS NULL)
        OR (
            genres IS NOT NULL AND familiarity IS NOT NULL AND removed_at IS NULL
            AND cardinality(genres) BETWEEN 1 AND 3
            AND array_position(genres, NULL) IS NULL
            AND familiarity IN ('known', 'hidden', 'any')
        )
    );

ALTER TABLE film_app.rounds ADD COLUMN expanded boolean NOT NULL DEFAULT false;

CREATE TABLE film_app.round_movies (
    round_id uuid NOT NULL REFERENCES film_app.rounds (id),
    position integer NOT NULL CHECK (position BETWEEN 1 AND 10),
    movie_id text NOT NULL,
    movie jsonb NOT NULL,
    PRIMARY KEY (round_id, position),
    UNIQUE (round_id, movie_id)
);

REVOKE ALL ON film_app.round_movies FROM PUBLIC;
GRANT SELECT, INSERT ON film_app.round_movies TO film_app_runtime;
GRANT UPDATE (genres, familiarity, removed_at) ON film_app.round_participants TO film_app_runtime;
GRANT UPDATE (expanded) ON film_app.rounds TO film_app_runtime;
