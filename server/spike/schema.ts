// EXPERIMENTAL (A1.2b spike, never merged): the spike's own schema, created only by its setup scripts
// (scripts/spike/isolated-db.mjs locally, scripts/spike/setup-hosted-db.mjs for an approved disposable
// hosted database). Never a production migration. The runtime only reads and writes it.

export const SPIKE_MARKER = 'disposable-assistant-spike-database'

/** SQLSTATE raised when the database refuses a client registration past the limit. */
export const CLIENT_LIMIT_SQLSTATE = 'SP429'

/**
 * The schema, for a runtime that connects as `runtimeRole` (orbit_app, created by Orbit's migrations).
 *
 * - isolation: positive identity. The marker plus a random database_id minted at setup; the runtime
 *   serves only when it finds exactly the id it was configured with.
 * - limits: the client registration ceiling, enforced by the database itself (enforce_client_limit),
 *   so concurrent requests on any number of instances can't exceed it: inserts of new clients are
 *   serialized by a transaction-scoped advisory lock, and each counts after the previous one committed.
 * - lockout: the login shortcut's failure counter, shared by every instance and invocation.
 */
export function spikeSchemaSql(runtimeRole = 'orbit_app') {
  if (!/^[a-z_][a-z0-9_]*$/.test(runtimeRole)) throw new Error('Invalid runtime role name')
  return `
CREATE SCHEMA orbit_spike;
REVOKE ALL ON SCHEMA orbit_spike FROM PUBLIC;

CREATE TABLE orbit_spike.isolation (
  marker text PRIMARY KEY,
  database_id uuid NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orbit_spike.limits (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  max_clients integer NOT NULL CHECK (max_clients > 0)
);

CREATE TABLE orbit_spike.oidc (
  model text NOT NULL,
  id text NOT NULL,
  payload jsonb NOT NULL,
  grant_id text,
  uid text,
  user_code text,
  expires_at timestamptz,
  consumed_at timestamptz,
  PRIMARY KEY (model, id)
);
CREATE INDEX oidc_grant_id ON orbit_spike.oidc (grant_id);
CREATE INDEX oidc_uid ON orbit_spike.oidc (model, uid);

CREATE TABLE orbit_spike.lockout (
  name text PRIMARY KEY,
  failures integer NOT NULL DEFAULT 0
);

CREATE FUNCTION orbit_spike.enforce_client_limit() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  cap integer;
  n integer;
BEGIN
  IF NEW.model <> 'Client' THEN RETURN NEW; END IF;
  -- One new client at a time, until the inserting transaction ends. Each statement below takes a
  -- fresh snapshot (READ COMMITTED, volatile function), so it counts every client committed before.
  PERFORM pg_advisory_xact_lock(hashtext('orbit_spike.client_limit'));
  IF EXISTS (SELECT 1 FROM orbit_spike.oidc WHERE model = 'Client' AND id = NEW.id) THEN RETURN NEW; END IF;
  SELECT max_clients INTO cap FROM orbit_spike.limits;
  IF cap IS NULL THEN
    RAISE EXCEPTION 'client registration limit is not configured' USING ERRCODE = '${CLIENT_LIMIT_SQLSTATE}';
  END IF;
  SELECT count(*) INTO n FROM orbit_spike.oidc WHERE model = 'Client';
  IF n >= cap THEN
    RAISE EXCEPTION 'client registration limit reached' USING ERRCODE = '${CLIENT_LIMIT_SQLSTATE}';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER oidc_client_limit BEFORE INSERT ON orbit_spike.oidc
  FOR EACH ROW EXECUTE FUNCTION orbit_spike.enforce_client_limit();

GRANT USAGE ON SCHEMA orbit_spike TO ${runtimeRole};
GRANT SELECT ON orbit_spike.isolation, orbit_spike.limits TO ${runtimeRole};
GRANT SELECT, INSERT, UPDATE, DELETE ON orbit_spike.oidc TO ${runtimeRole};
GRANT SELECT, INSERT, UPDATE ON orbit_spike.lockout TO ${runtimeRole};
`
}
