ALTER TABLE film_app.rooms
    ADD COLUMN requires_start_revision boolean NOT NULL DEFAULT false;

UPDATE film_app.rooms AS room SET requires_start_revision = true
WHERE EXISTS (SELECT 1 FROM film_app.rounds WHERE room_id = room.id AND superseded_at IS NOT NULL);

CREATE INDEX rounds_superseded_at_idx ON film_app.rounds (superseded_at, id)
    WHERE superseded_at IS NOT NULL;

CREATE FUNCTION film_app.purge_superseded_round(target_round uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $purge$
DECLARE
    target_room uuid;
BEGIN
    SELECT round.room_id INTO target_room
    FROM film_app.rounds AS round
    JOIN film_app.rooms AS room ON room.id = round.room_id
    WHERE round.id = target_round AND round.superseded_at <= statement_timestamp() - interval '24 hours'
    FOR UPDATE OF room;
    IF NOT FOUND THEN
        RETURN;
    END IF;

    UPDATE film_app.rooms SET requires_start_revision = true WHERE id = target_room AND NOT requires_start_revision;
    DELETE FROM film_app.round_votes WHERE round_id = target_round;
    DELETE FROM film_app.round_movies WHERE round_id = target_round;
    DELETE FROM film_app.round_participants WHERE round_id = target_round;
    DELETE FROM film_app.rounds WHERE id = target_round;
END;
$purge$;

REVOKE ALL ON FUNCTION film_app.purge_superseded_round(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION film_app.purge_superseded_round(uuid) TO film_app_runtime;
GRANT UPDATE (requires_start_revision) ON film_app.rooms TO film_app_runtime;
