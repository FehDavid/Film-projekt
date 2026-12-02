UPDATE film_app.participants AS member
SET last_seen_at = statement_timestamp()
FROM film_app.rooms AS room
JOIN film_app.rounds AS round ON round.room_id = room.id AND round.superseded_at IS NULL
JOIN film_app.round_participants AS entry ON entry.round_id = round.id AND entry.removed_at IS NULL
WHERE member.id = entry.participant_id AND member.left_at IS NULL AND member.last_seen_at IS NULL
    AND room.stage IN ('genres', 'movies') AND room.expires_at > statement_timestamp();
