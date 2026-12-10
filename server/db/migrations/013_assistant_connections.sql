-- Assistant connections (#49, #50): a person connects an external assistant (Claude) to their own
-- Orbit account. Additive only: two new tables, nothing existing changes.
--
-- orbit.assistant_connections is authoritative. A connection belongs to one person, says which
-- assistant (by its verified web address, never by the name it gives itself), and ends when the
-- person disconnects it, when the assistant gives it up, when Orbit detects a reused credential,
-- or when its consent runs out: 90 days after it was given, absolutely. Every assistant request is
-- checked against it, whatever state the protocol records are in. A connection grants nothing in
-- any workspace.
--
-- orbit.oauth_records is the protocol's working state (codes, tokens, grants, interactions), kept
-- by Orbit's adapter for oidc-provider. Records are partitioned by issuer, so one deployment
-- (production, or a deploy preview sharing this database) never sees another's. A record's id is
-- stored only as a SHA-256 hash, and bearer credentials are removed from its payload: nothing read
-- from this table can be presented as a code or token.

CREATE TABLE orbit.assistant_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES orbit.users (id) ON DELETE CASCADE,
  issuer text NOT NULL CHECK (issuer ~ '^https?://[^/]+$'),
  client_id text NOT NULL CHECK (client_id ~ '^https://'),
  client_host text NOT NULL CHECK (char_length(client_host) BETWEEN 1 AND 253),
  grant_id text NOT NULL,
  scope text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  consent_expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IN ('disconnected', 'replaced', 'assistant', 'reuse')),
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL)),
  CHECK (consent_expires_at > created_at),
  UNIQUE (issuer, grant_id)
);
CREATE INDEX assistant_connections_user_idx ON orbit.assistant_connections (user_id, issuer);
-- At most one live connection per person, assistant and deployment: connecting again replaces it.
CREATE UNIQUE INDEX assistant_connections_one_live ON orbit.assistant_connections (user_id, issuer, client_id) WHERE ended_at IS NULL;

CREATE TABLE orbit.oauth_records (
  issuer text NOT NULL,
  model text NOT NULL,
  id_hash text NOT NULL,
  payload jsonb NOT NULL,
  grant_id text,
  uid_hash text,
  expires_at timestamptz,
  consumed_at timestamptz,
  claimed_at timestamptz, -- an interaction answered (approved or declined): answered once only
  PRIMARY KEY (issuer, model, id_hash)
);
CREATE INDEX oauth_records_grant_idx ON orbit.oauth_records (issuer, grant_id) WHERE grant_id IS NOT NULL;
CREATE INDEX oauth_records_uid_idx ON orbit.oauth_records (issuer, model, uid_hash) WHERE uid_hash IS NOT NULL;
CREATE INDEX oauth_records_expiry_idx ON orbit.oauth_records (expires_at);

REVOKE ALL ON orbit.assistant_connections, orbit.oauth_records FROM PUBLIC;
-- Connections are ended, never deleted by the app (they go with the account), and the app can't
-- rewrite who, what or when: only record use and end them. Consent can't be extended in the database.
GRANT SELECT, INSERT ON orbit.assistant_connections TO orbit_app;
GRANT UPDATE (last_used_at, ended_at, ended_reason) ON orbit.assistant_connections TO orbit_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON orbit.oauth_records TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.assistant_connections, orbit.oauth_records FROM %I', r);
    END IF;
  END LOOP;
END
$$;
