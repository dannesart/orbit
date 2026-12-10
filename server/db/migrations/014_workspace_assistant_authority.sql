-- Workspace assistant authority (A1.3a). Additive only: two new tables and triggers that record
-- when authority ends; nothing existing changes shape or data.
--
-- A personal assistant connection (013) establishes identity, not workspace authority. An assistant
-- may use a capability in a workspace only while ALL of these hold, at the moment of access:
--   1. its personal connection is live (not ended, consent not run out);
--   2. its person is a member of the workspace (the same membership the authorization was given under);
--   3. that person's own permissions there allow the capability (server/utils/authority.ts);
--   4. the workspace's policy permits the capability (the same enablement it was given under);
--   5. the person has explicitly authorized that connection for that capability there, and hasn't revoked it.
-- Capabilities are explicit and enumerated (a CHECK, here and in code): a new capability is a new
-- value, which no existing policy or authorization covers. There is no "all".
--
-- Authority never silently returns. Each authorization is tied to the exact connection, membership
-- and policy enablement it was given under, so:
--   * disabling a capability ends its enablement; enabling it again is a new enablement, which no
--     earlier authorization refers to: everyone must authorize again;
--   * leaving (or being removed from) a workspace deletes the membership; rejoining is a new one;
--   * disconnecting ends the connection; connecting again is a new one;
-- and an earlier authorization can't be valid again. The triggers below also record each ending on
-- the authorization itself (why and when), whatever code caused it. Running out of consent is a
-- moment, not an event: it ends access at that moment (checked at access) and isn't stamped.
-- Revoking an authorization ends only it: the connection, and other workspaces, are untouched.

-- A period during which a workspace permits a capability to assistants. Disabled by default: no row,
-- no permission. Enabling grants nobody anything. Only the owner changes it (checked by the
-- application in the same statement that writes; server/utils/assistant-authority.ts).
CREATE TABLE orbit.workspace_assistant_policies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES orbit.workspaces (id) ON DELETE CASCADE,
  capability text NOT NULL CHECK (capability IN ('read_definitions')),
  enabled_by uuid NOT NULL REFERENCES orbit.users (id),
  enabled_at timestamptz NOT NULL DEFAULT now(),
  disabled_by uuid REFERENCES orbit.users (id),
  disabled_at timestamptz,
  CHECK ((disabled_at IS NULL) = (disabled_by IS NULL)),
  CHECK (disabled_at IS NULL OR disabled_at >= enabled_at)
);
-- At most one enablement in force per workspace and capability.
CREATE UNIQUE INDEX workspace_assistant_policies_in_force ON orbit.workspace_assistant_policies (workspace_id, capability) WHERE disabled_at IS NULL;

-- A person's explicit authorization of one of their own connections, for one capability, in one
-- workspace. Owners too: owning a workspace authorizes nobody's assistant.
CREATE TABLE orbit.assistant_workspace_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES orbit.assistant_connections (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES orbit.users (id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES orbit.workspaces (id) ON DELETE CASCADE,
  -- The membership it was given under. Not a foreign key on purpose: a membership is deleted when
  -- someone leaves, and this keeps saying which one it was (ids are never reused).
  membership_id uuid NOT NULL,
  policy_id uuid NOT NULL REFERENCES orbit.workspace_assistant_policies (id) ON DELETE CASCADE,
  capability text NOT NULL CHECK (capability IN ('read_definitions')),
  authorized_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IN ('revoked', 'policy_disabled', 'membership_ended', 'connection_ended')),
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL))
);
-- At most one authorization in force per connection, workspace and capability.
CREATE UNIQUE INDEX assistant_workspace_authorizations_in_force ON orbit.assistant_workspace_authorizations (connection_id, workspace_id, capability) WHERE ended_at IS NULL;
CREATE INDEX assistant_workspace_authorizations_workspace ON orbit.assistant_workspace_authorizations (workspace_id, user_id) WHERE ended_at IS NULL;
CREATE INDEX assistant_workspace_authorizations_policy ON orbit.assistant_workspace_authorizations (policy_id) WHERE ended_at IS NULL;
CREATE INDEX assistant_workspace_authorizations_membership ON orbit.assistant_workspace_authorizations (membership_id) WHERE ended_at IS NULL;
CREATE INDEX assistant_workspace_authorizations_connection ON orbit.assistant_workspace_authorizations (connection_id) WHERE ended_at IS NULL;

-- An authorization is only ever recorded for what it names, as it stands: the person's own live
-- connection, their membership of this workspace, and the capability's enablement in force there.
-- Whatever code writes it (the application checks the same, under locks, before inserting).
CREATE FUNCTION orbit.assistant_authorization_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM orbit.assistant_connections c
     WHERE c.id = NEW.connection_id AND c.user_id = NEW.user_id AND c.ended_at IS NULL AND c.consent_expires_at > now()
  ) THEN
    RAISE EXCEPTION 'An assistant authorization needs its person''s own live connection'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM orbit.memberships m
     WHERE m.id = NEW.membership_id AND m.user_id = NEW.user_id AND m.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'An assistant authorization needs its person''s membership of the workspace'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM orbit.workspace_assistant_policies p
     WHERE p.id = NEW.policy_id AND p.workspace_id = NEW.workspace_id AND p.capability = NEW.capability AND p.disabled_at IS NULL
  ) THEN
    RAISE EXCEPTION 'An assistant authorization needs the workspace to permit the capability'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.authorized_at := now();
  NEW.ended_at := NULL;
  NEW.ended_reason := NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER assistant_authorization_check BEFORE INSERT ON orbit.assistant_workspace_authorizations
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_authorization_check();

-- History is fixed: an authorization only ever ends, once; what it named never changes. A policy
-- enablement only ever ends, once. Times are the database's.
CREATE FUNCTION orbit.assistant_authority_only_ends() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'assistant_workspace_authorizations' THEN
    IF OLD.ended_at IS NOT NULL THEN
      RAISE EXCEPTION 'Assistant authorization % has ended; its history can''t change', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF (NEW.connection_id, NEW.user_id, NEW.workspace_id, NEW.membership_id, NEW.policy_id, NEW.capability, NEW.authorized_at)
       IS DISTINCT FROM (OLD.connection_id, OLD.user_id, OLD.workspace_id, OLD.membership_id, OLD.policy_id, OLD.capability, OLD.authorized_at) THEN
      RAISE EXCEPTION 'Assistant authorization % can only end', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.ended_at IS NOT NULL THEN NEW.ended_at := now(); END IF;
  ELSE
    IF OLD.disabled_at IS NOT NULL THEN
      RAISE EXCEPTION 'Assistant policy % has ended; its history can''t change', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF (NEW.workspace_id, NEW.capability, NEW.enabled_by, NEW.enabled_at) IS DISTINCT FROM (OLD.workspace_id, OLD.capability, OLD.enabled_by, OLD.enabled_at) THEN
      RAISE EXCEPTION 'Assistant policy % can only end', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
    END IF;
    IF NEW.disabled_at IS NOT NULL THEN NEW.disabled_at := now(); END IF;
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER assistant_authorization_only_ends BEFORE UPDATE ON orbit.assistant_workspace_authorizations
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_authority_only_ends();
CREATE TRIGGER assistant_policy_only_ends BEFORE UPDATE ON orbit.workspace_assistant_policies
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_authority_only_ends();

-- Each ending is recorded on the authorizations it ends, in the same transaction as its cause.
CREATE FUNCTION orbit.assistant_authority_end() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'workspace_assistant_policies' THEN
    UPDATE orbit.assistant_workspace_authorizations SET ended_at = now(), ended_reason = 'policy_disabled'
     WHERE policy_id = NEW.id AND ended_at IS NULL;
  ELSIF TG_TABLE_NAME = 'memberships' THEN
    UPDATE orbit.assistant_workspace_authorizations SET ended_at = now(), ended_reason = 'membership_ended'
     WHERE membership_id = OLD.id AND ended_at IS NULL;
  ELSIF TG_TABLE_NAME = 'assistant_connections' THEN
    UPDATE orbit.assistant_workspace_authorizations SET ended_at = now(), ended_reason = 'connection_ended'
     WHERE connection_id = NEW.id AND ended_at IS NULL;
  END IF;
  RETURN NULL;
END
$$;
CREATE TRIGGER assistant_policy_disabled AFTER UPDATE OF disabled_at ON orbit.workspace_assistant_policies
  FOR EACH ROW WHEN (OLD.disabled_at IS NULL AND NEW.disabled_at IS NOT NULL) EXECUTE FUNCTION orbit.assistant_authority_end();
CREATE TRIGGER assistant_membership_ended AFTER DELETE ON orbit.memberships
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_authority_end();
CREATE TRIGGER assistant_connection_ended AFTER UPDATE OF ended_at ON orbit.assistant_connections
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) EXECUTE FUNCTION orbit.assistant_authority_end();

REVOKE ALL ON orbit.workspace_assistant_policies, orbit.assistant_workspace_authorizations FROM PUBLIC;
-- Policies: enabled and disabled, never deleted or rewritten by the app.
GRANT SELECT ON orbit.workspace_assistant_policies TO orbit_app;
GRANT INSERT (workspace_id, capability, enabled_by) ON orbit.workspace_assistant_policies TO orbit_app;
GRANT UPDATE (disabled_at, disabled_by) ON orbit.workspace_assistant_policies TO orbit_app;
-- Authorizations: given and ended, never deleted or rewritten by the app.
GRANT SELECT ON orbit.assistant_workspace_authorizations TO orbit_app;
GRANT INSERT (connection_id, user_id, workspace_id, membership_id, policy_id, capability) ON orbit.assistant_workspace_authorizations TO orbit_app;
GRANT UPDATE (ended_at, ended_reason) ON orbit.assistant_workspace_authorizations TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.workspace_assistant_policies, orbit.assistant_workspace_authorizations FROM %I', r);
    END IF;
  END LOOP;
END
$$;
