-- Existing invitations remain usable with their original long identifier.
ALTER TABLE film_app.rooms
    ADD COLUMN join_code text UNIQUE CHECK (join_code ~ '^[A-Z]{4}$');
