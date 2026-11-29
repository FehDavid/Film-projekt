ALTER TABLE film_app.movie_catalog
    ADD COLUMN synopsis_attempts smallint NOT NULL DEFAULT 0 CHECK (synopsis_attempts BETWEEN 0 AND 3),
    ADD COLUMN synopsis_next_attempt_at timestamptz,
    ADD COLUMN synopsis_recovery_status text CHECK (synopsis_recovery_status IN ('eligible', 'queued')),
    ADD COLUMN synopsis_recovery_pilot boolean NOT NULL DEFAULT false
        CHECK (NOT synopsis_recovery_pilot OR synopsis_recovery_status IS NOT DISTINCT FROM 'queued');

UPDATE film_app.movie_catalog SET synopsis_recovery_status = 'eligible'
WHERE nullif(btrim(synopsis), '') IS NULL AND synopsis_source IS NULL AND synopsis_issue = 'missing-source';

CREATE TABLE film_app.movie_synopsis_provider_gate (
    singleton boolean PRIMARY KEY CHECK (singleton),
    cooldown_until timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO film_app.movie_synopsis_provider_gate (singleton) VALUES (true);

REVOKE ALL ON film_app.movie_synopsis_provider_gate FROM PUBLIC;
GRANT SELECT ON film_app.movie_synopsis_provider_gate TO film_app_runtime;
GRANT UPDATE (cooldown_until) ON film_app.movie_synopsis_provider_gate TO film_app_runtime;
GRANT UPDATE (synopsis_attempts, synopsis_next_attempt_at) ON film_app.movie_catalog TO film_app_runtime;
