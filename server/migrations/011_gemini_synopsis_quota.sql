CREATE TABLE film_app.gemini_synopsis_requests (requested_at timestamptz NOT NULL);
CREATE INDEX gemini_synopsis_requests_requested_at_idx ON film_app.gemini_synopsis_requests (requested_at);

REVOKE ALL ON film_app.gemini_synopsis_requests FROM PUBLIC;
GRANT SELECT, INSERT, DELETE ON film_app.gemini_synopsis_requests TO film_app_runtime;
