-- Workspace participation (replaces 014's per-capability personal authorization). Additive: one new
-- table and its triggers; 014's authorization table is kept, unchanged in shape, as history.
--
-- Personal settings decides WHERE, the workspace decides WHAT, Orbit enforces authority. An assistant
-- may use a capability in a workspace only while ALL of these hold, at the moment of access:
--   1. its personal connection is live (not ended, consent not run out);
--   2. its person is a member of the workspace (the same membership the participation was given under);
--   3. that person's own permissions there allow the capability (server/utils/authority.ts);
--   4. the workspace's policy permits the capability now (any enablement in force: 014's policies);
--   5. the person has allowed that connection to take part in that workspace (a participation in force);
-- and the capability is an ordinary read capability: participation covers that class of capability
-- only, never sensitive reads, writes or execution (server/utils/assistant-authority.ts).
--
-- A participation names no capability and no policy. So the policy changes effective authority at
-- once, both ways, and never ends a participation: disabling a capability refuses it from the next
-- access; enabling it again permits it to every assistant whose participation is still in force.
-- Leaving (or being removed from) a workspace, or the connection ending (disconnected, replaced,
-- revoked), ends the participations that depended on it: rejoining is a new membership and connecting
-- again a new connection, which no earlier participation refers to, so each needs fresh consent. Each
-- ending is recorded on the participation itself (why and when), whatever code caused it.
--
-- Existing consent is never carried over. Every 014 authorization still in force ends here as
-- 'superseded'; no participation is made from any of them (consent to one capability isn't consent to
-- every read capability a workspace may allow). Authorizations that had already ended stay exactly as
-- they were. The app can no longer write 014's authorizations; its lifecycle triggers, which would
-- write them as the app when a membership or connection ends, are replaced by participation's own.

-- A person's explicit consent that one of their own connections may take part in one workspace.
-- Owners too: owning a workspace lets nobody's assistant in.
CREATE TABLE orbit.assistant_workspace_participations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES orbit.assistant_connections (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES orbit.users (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES orbit.workspaces (id) ON DELETE CASCADE,
  -- The membership it was given under. Not a foreign key on purpose, as in 014: a membership is deleted
  -- when someone leaves, and this keeps saying which one it was (ids are never reused).
  membership_id uuid NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IN ('revoked', 'membership_ended', 'connection_ended')),
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL))
);
-- At most one participation in force per connection and workspace.
CREATE UNIQUE INDEX assistant_workspace_participations_in_force ON orbit.assistant_workspace_participations (connection_id, workspace_id) WHERE ended_at IS NULL;
CREATE INDEX assistant_workspace_participations_workspace ON orbit.assistant_workspace_participations (workspace_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX assistant_workspace_participations_membership ON orbit.assistant_workspace_participations (membership_id) WHERE ended_at IS NULL;

-- A participation is only ever recorded for what it names, as it stands: the person's own live
-- connection and their membership of this workspace. Not the policy: taking part needs no capability
-- to be enabled. Whatever code writes it (the application checks the same, under locks, first).
CREATE FUNCTION orbit.assistant_participation_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM orbit.assistant_connections c
     WHERE c.id = NEW.connection_id AND c.user_id = NEW.user_id AND c.ended_at IS NULL AND c.consent_expires_at > now()
  ) THEN
    RAISE EXCEPTION 'A workspace participation needs its person''s own live connection'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM orbit.memberships m
     WHERE m.id = NEW.membership_id AND m.user_id = NEW.user_id AND m.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'A workspace participation needs its person''s membership of the workspace'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.granted_at := now();
  NEW.ended_at := NULL;
  NEW.ended_reason := NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER assistant_participation_check BEFORE INSERT ON orbit.assistant_workspace_participations
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_participation_check();

-- History is fixed: a participation only ever ends, once; what it named never changes. Times are the database's.
CREATE FUNCTION orbit.assistant_participation_only_ends() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Workspace participation % has ended; its history can''t change', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.connection_id, NEW.user_id, NEW.workspace_id, NEW.membership_id, NEW.granted_at)
     IS DISTINCT FROM (OLD.connection_id, OLD.user_id, OLD.workspace_id, OLD.membership_id, OLD.granted_at) THEN
    RAISE EXCEPTION 'Workspace participation % can only end', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.ended_at IS NOT NULL THEN NEW.ended_at := now(); END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER assistant_participation_only_ends BEFORE UPDATE ON orbit.assistant_workspace_participations
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_participation_only_ends();

-- 014's authorizations: retired. First nothing may write them while this runs, then every one still in
-- force ends as superseded (014's own trigger stamps the time); ended ones are untouched.
LOCK TABLE orbit.assistant_workspace_authorizations IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE orbit.assistant_workspace_authorizations DROP CONSTRAINT assistant_workspace_authorizations_ended_reason_check;
ALTER TABLE orbit.assistant_workspace_authorizations ADD CONSTRAINT assistant_workspace_authorizations_ended_reason_check
  CHECK (ended_reason IN ('revoked', 'policy_disabled', 'membership_ended', 'connection_ended', 'superseded'));
UPDATE orbit.assistant_workspace_authorizations SET ended_at = now(), ended_reason = 'superseded' WHERE ended_at IS NULL;

-- 014's lifecycle triggers wrote its authorizations as whoever caused the ending (the app). With
-- nothing left in force there, and the app no longer allowed to write them, they're replaced: a policy
-- change now ends nothing, and a membership or connection ending ends participations instead.
DROP TRIGGER assistant_policy_disabled ON orbit.workspace_assistant_policies;
DROP TRIGGER assistant_membership_ended ON orbit.memberships;
DROP TRIGGER assistant_connection_ended ON orbit.assistant_connections;
DROP FUNCTION orbit.assistant_authority_end();

-- Each ending is recorded on the participations it ends, in the same transaction as its cause.
CREATE FUNCTION orbit.assistant_participation_end() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'memberships' THEN
    UPDATE orbit.assistant_workspace_participations SET ended_at = now(), ended_reason = 'membership_ended'
     WHERE membership_id = OLD.id AND ended_at IS NULL;
  ELSIF TG_TABLE_NAME = 'assistant_connections' THEN
    UPDATE orbit.assistant_workspace_participations SET ended_at = now(), ended_reason = 'connection_ended'
     WHERE connection_id = NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER assistant_participation_membership_ended AFTER DELETE ON orbit.memberships
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_participation_end();
CREATE TRIGGER assistant_participation_connection_ended AFTER UPDATE OF ended_at ON orbit.assistant_connections
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) EXECUTE FUNCTION orbit.assistant_participation_end();

-- 014's authorizations are history now: read, never written, by the app. (Revoking the table
-- privileges revokes their column grants too.) Its two remaining triggers stay: one still refuses any
-- insert that doesn't hold, the other keeps every row's history fixed, whoever tries.
REVOKE INSERT, UPDATE ON orbit.assistant_workspace_authorizations FROM orbit_app;

REVOKE ALL ON orbit.assistant_workspace_participations FROM PUBLIC;
-- Participations: given and ended, never deleted or rewritten by the app.
GRANT SELECT ON orbit.assistant_workspace_participations TO orbit_app;
GRANT INSERT (connection_id, user_id, workspace_id, membership_id) ON orbit.assistant_workspace_participations TO orbit_app;
GRANT UPDATE (ended_at, ended_reason) ON orbit.assistant_workspace_participations TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.assistant_workspace_participations FROM %I', r);
    END IF;
  END LOOP;
END
$$;
