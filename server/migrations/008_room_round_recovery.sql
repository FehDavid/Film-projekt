ALTER TABLE film_app.rounds
    ADD COLUMN superseded_at timestamptz,
    DROP CONSTRAINT rounds_room_id_key;

CREATE UNIQUE INDEX rounds_active_room_id_idx ON film_app.rounds (room_id)
    WHERE superseded_at IS NULL;

CREATE INDEX rounds_superseded_room_id_idx ON film_app.rounds (room_id)
    WHERE superseded_at IS NOT NULL;

ALTER TABLE film_app.round_participants
    DROP CONSTRAINT round_participants_preference_check,
    ADD CONSTRAINT round_participants_preference_check CHECK (
        (genres IS NULL AND familiarity IS NULL)
        OR (
            genres IS NOT NULL AND familiarity IS NOT NULL
            AND cardinality(genres) BETWEEN 1 AND 3
            AND array_position(genres, NULL) IS NULL
            AND familiarity IN ('known', 'hidden', 'any')
        )
    );

GRANT UPDATE (superseded_at) ON film_app.rounds TO film_app_runtime;
