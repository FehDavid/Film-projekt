CREATE TABLE film_app.rooms (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    stage text NOT NULL DEFAULT 'lobby' CHECK (stage IN ('lobby', 'genres')),
    revision int NOT NULL DEFAULT 0 CHECK (revision >= 0),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE film_app.participants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id uuid NOT NULL REFERENCES film_app.rooms (id),
    role text NOT NULL CHECK (role IN ('host', 'guest')),
    nickname text CHECK (nickname = btrim(nickname) AND char_length(nickname) BETWEEN 1 AND 24),
    token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    joined_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX participants_room_id_idx ON film_app.participants (room_id);

CREATE TABLE film_app.rounds (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    room_id uuid NOT NULL UNIQUE REFERENCES film_app.rooms (id),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE film_app.round_participants (
    round_id uuid NOT NULL REFERENCES film_app.rounds (id),
    participant_id uuid NOT NULL REFERENCES film_app.participants (id),
    PRIMARY KEY (round_id, participant_id)
);

REVOKE ALL ON ALL TABLES IN SCHEMA film_app FROM PUBLIC;
GRANT USAGE ON SCHEMA film_app TO film_app_runtime;
GRANT SELECT, INSERT ON film_app.rooms, film_app.participants, film_app.rounds, film_app.round_participants TO film_app_runtime;
GRANT UPDATE (stage, revision) ON film_app.rooms TO film_app_runtime;
GRANT UPDATE (nickname) ON film_app.participants TO film_app_runtime;
