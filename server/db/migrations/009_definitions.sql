-- Definitions: what some information is, made in one workspace. A Definition is an identity (a
-- server-issued id) with immutable versions; this slice makes a Definition together with its first
-- version, and lists and shows them. Additive: nothing existing changes, and the application already
-- deployed never reads or writes these tables.
--
-- The model is Orbit's (shared/features/definitions.ts): a version's contract is its properties
-- (`fields`), each text, number or yes/no, required unless marked optional, plus local objects and
-- references to other versions, which this slice's server refuses but the storage can hold. Names
-- are for people and never identity: two Definitions may share one.
--
-- Invariants the database holds, whatever code writes:
--   * A Definition belongs to exactly one workspace. Its versions belong to the same workspace (a
--     composite foreign key on (workspace_id, definition_id)), so a version can never be filed
--     under another workspace's Definition.
--   * Versions are numbered 1, 2, 3, ... per Definition, with no gaps or repeats: the primary key
--     (definition_id, version) refuses a repeat, and definition_versions_in_sequence refuses a gap.
--     Two versions made at once for one Definition can't both get the same number.
--   * Versions are immutable and never deleted, by anyone (definition_versions_immutable), so
--     whatever relied on a version can always say exactly what it relied on.
--   * A Definition exists only with its first version: checked at commit (deferred), so the
--     Definition and version 1 land together or not at all. Version 1 is published under the name
--     the Definition was made with.
--   * Identities and times are the database's: orbit_app can't choose an id or a timestamp.
--
-- What the database does NOT decide: who may make a Definition (the owner or a steward), or whether
-- a contract is sound (Orbit's naming rule, types, depth). Orbit's server owns both
-- (server/utils/definitions.ts), checked before and inside the same statements, as for invitations.
--
-- Privileges: orbit_app may read Definitions and versions and create them (only the columns that
-- aren't the database's to decide). It can't rename, change or delete either: renaming a Definition
-- and making later versions are separate, future decisions.
--
-- Deletion: there is none. A Definition has no ON DELETE CASCADE from its workspace, so a workspace
-- that has Definitions can't be deleted until a deliberate retention policy exists (Orbit deletes no
-- workspaces today).

CREATE TABLE orbit.definitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES orbit.workspaces (id),
  -- What people call it now (for a version, the name it was published with is kept in the version).
  name text NOT NULL CONSTRAINT definitions_name CHECK (char_length(name) BETWEEN 1 AND 64 AND name = btrim(name)),
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT definitions_workspace_identity UNIQUE (workspace_id, id)
);
CREATE INDEX definitions_workspace_created_idx ON orbit.definitions (workspace_id, created_at);

CREATE TABLE orbit.definition_versions (
  definition_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  version integer NOT NULL CONSTRAINT definition_versions_version CHECK (version >= 1),
  -- The name it was published with: frozen with the version, whatever the Definition is called later.
  name text NOT NULL CONSTRAINT definition_versions_name CHECK (char_length(name) BETWEEN 1 AND 64 AND name = btrim(name)),
  -- Its properties, as Orbit's model writes them (a non-empty JSON array). Their soundness is Orbit's
  -- to check when the version is made; the database keeps them exactly as made.
  fields jsonb NOT NULL CONSTRAINT definition_versions_fields CHECK (jsonb_typeof(fields) = 'array' AND jsonb_array_length(fields) >= 1),
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (definition_id, version),
  CONSTRAINT definition_versions_definition FOREIGN KEY (workspace_id, definition_id) REFERENCES orbit.definitions (workspace_id, id)
);

-- Versions follow each other: version n is made only after version n - 1 (version 1 first), and
-- version 1 under the Definition's own name. Two attempts at the same next version at once collide
-- on the primary key (the second waits for the first, then is refused); an attempt that skips ahead
-- never sees the other's uncommitted version, so it's refused here.
CREATE FUNCTION orbit.definition_versions_in_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  latest integer;
BEGIN
  SELECT max(v.version) INTO latest FROM orbit.definition_versions v WHERE v.definition_id = NEW.definition_id;
  IF NEW.version <> coalesce(latest, 0) + 1 THEN
    RAISE EXCEPTION 'Definition % can''t have version % now: the next version is %', NEW.definition_id, NEW.version, coalesce(latest, 0) + 1
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.version = 1 AND NOT EXISTS (
    SELECT 1 FROM orbit.definitions d WHERE d.id = NEW.definition_id AND d.name = NEW.name
  ) THEN
    RAISE EXCEPTION 'Version 1 of Definition % must be published under the name it was made with', NEW.definition_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER definition_versions_in_sequence BEFORE INSERT ON orbit.definition_versions
  FOR EACH ROW EXECUTE FUNCTION orbit.definition_versions_in_sequence();

-- Versions are forever: no change and no deletion, whoever asks.
CREATE FUNCTION orbit.definition_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Version % of Definition % is published: it can''t be changed or deleted', OLD.version, OLD.definition_id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER definition_versions_immutable BEFORE UPDATE OR DELETE ON orbit.definition_versions
  FOR EACH ROW EXECUTE FUNCTION orbit.definition_versions_immutable();

-- A Definition exists only with its first version: checked at commit, so both land together.
CREATE FUNCTION orbit.definitions_have_a_first_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orbit.definition_versions v WHERE v.definition_id = NEW.id AND v.version = 1) THEN
    RAISE EXCEPTION 'Definition % was made without its first version', NEW.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER definitions_have_a_first_version AFTER INSERT ON orbit.definitions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.definitions_have_a_first_version();

-- Least privilege: read, and create with only what isn't the database's to decide.
GRANT SELECT ON orbit.definitions, orbit.definition_versions TO orbit_app;
GRANT INSERT (workspace_id, name, created_by) ON orbit.definitions TO orbit_app;
GRANT INSERT (definition_id, workspace_id, version, name, fields, created_by) ON orbit.definition_versions TO orbit_app;
