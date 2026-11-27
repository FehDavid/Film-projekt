CREATE TABLE film_app.movie_metadata_jobs (
    movie_id text PRIMARY KEY REFERENCES film_app.movie_catalog (id) ON DELETE CASCADE,
    available_at timestamptz NOT NULL DEFAULT now(),
    attempts smallint NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    lease_token uuid,
    leased_until timestamptz,
    CHECK ((lease_token IS NULL) = (leased_until IS NULL))
);

CREATE TABLE film_app.reeldb_request_gate (
    singleton boolean PRIMARY KEY CHECK (singleton),
    cooldown_until timestamptz NOT NULL DEFAULT '-infinity'
);
INSERT INTO film_app.reeldb_request_gate (singleton) VALUES (true);

CREATE TABLE film_app.reeldb_requests (requested_at timestamptz NOT NULL);
CREATE INDEX reeldb_requests_requested_at_idx ON film_app.reeldb_requests (requested_at);

REVOKE ALL ON film_app.movie_metadata_jobs, film_app.reeldb_request_gate, film_app.reeldb_requests FROM PUBLIC;
GRANT INSERT, UPDATE ON film_app.movie_metadata TO film_app_runtime;
GRANT SELECT, INSERT, DELETE ON film_app.movie_metadata_jobs TO film_app_runtime;
GRANT UPDATE (available_at, attempts, lease_token, leased_until) ON film_app.movie_metadata_jobs TO film_app_runtime;
GRANT SELECT ON film_app.reeldb_request_gate TO film_app_runtime;
GRANT UPDATE (cooldown_until) ON film_app.reeldb_request_gate TO film_app_runtime;
GRANT SELECT, INSERT, DELETE ON film_app.reeldb_requests TO film_app_runtime;
