ALTER TABLE film_app.rooms
    ADD COLUMN expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours'),
    DROP CONSTRAINT rooms_stage_check,
    ADD CONSTRAINT rooms_stage_check CHECK (stage IN ('lobby', 'genres', 'movies', 'closed'));

ALTER TABLE film_app.participants
    ADD COLUMN last_seen_at timestamptz,
    ADD COLUMN left_at timestamptz;

ALTER TABLE film_app.solo_movie_rounds
    ADD COLUMN expires_at timestamptz NOT NULL DEFAULT (now() + interval '24 hours');

CREATE INDEX rooms_expiry_idx ON film_app.rooms (expires_at);
CREATE INDEX solo_movie_rounds_expiry_idx ON film_app.solo_movie_rounds (expires_at);
CREATE INDEX participants_presence_idx ON film_app.participants (last_seen_at)
    WHERE left_at IS NULL AND last_seen_at IS NOT NULL;

CREATE FUNCTION film_app.purge_room(target_room uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $purge$
BEGIN
    DELETE FROM film_app.round_votes WHERE round_id IN (SELECT id FROM film_app.rounds WHERE room_id = target_room);
    DELETE FROM film_app.round_movies WHERE round_id IN (SELECT id FROM film_app.rounds WHERE room_id = target_room);
    DELETE FROM film_app.round_participants WHERE round_id IN (SELECT id FROM film_app.rounds WHERE room_id = target_room);
    DELETE FROM film_app.rounds WHERE room_id = target_room;
    DELETE FROM film_app.participants WHERE room_id = target_room;
    DELETE FROM film_app.rooms WHERE id = target_room;
END;
$purge$;

REVOKE ALL ON FUNCTION film_app.purge_room(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION film_app.purge_room(uuid) TO film_app_runtime;
GRANT UPDATE (expires_at) ON film_app.rooms TO film_app_runtime;
GRANT UPDATE (last_seen_at, left_at) ON film_app.participants TO film_app_runtime;
GRANT DELETE, UPDATE (expires_at) ON film_app.solo_movie_rounds TO film_app_runtime;
