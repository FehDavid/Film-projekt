ALTER TABLE film_app.movie_metadata_jobs ADD COLUMN round_priority boolean NOT NULL DEFAULT false;
GRANT UPDATE (round_priority) ON film_app.movie_metadata_jobs TO film_app_runtime;

ALTER TABLE film_app.movie_catalog
    ADD COLUMN synopsis_source text,
    ADD COLUMN synopsis_issue text;
GRANT UPDATE (synopsis, synopsis_source, synopsis_issue) ON film_app.movie_catalog TO film_app_runtime;
