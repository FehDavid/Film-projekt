ALTER TABLE film_app.movie_metadata
    DROP CONSTRAINT movie_metadata_poster_url_check,
    ADD CONSTRAINT movie_metadata_poster_url_check CHECK (
        poster_url ~ '^https://image\.tmdb\.org/t/p/w500/[A-Za-z0-9_-]+\.(jpg|jpeg|png|webp)$'
        OR poster_url = ('https://image.reeldb.io/' || imdb_id || '.jpg')
    );
