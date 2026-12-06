-- Definition composition: a version may now contain local objects and references to other Definition
-- versions (exact { id, version }, never "the latest"), as Orbit's model has always allowed
-- (shared/features/definitions.ts). Migration 009 stores a version's contract as JSON, which the
-- database can't hold to account on its own: a reference inside it could name a version that doesn't
-- exist, or another workspace's. This migration makes every reference a row the database checks.
--
-- Additive: nothing existing changes, no existing row is touched, and the application already
-- deployed (which only makes text, number and yes/no properties) works unchanged on top of it.
--
-- Invariants the database holds, whatever code writes:
--   * Every reference a version's contract contains, at any depth (inside local objects too), is a
--     row in definition_version_references, and nothing else is. The rows are derived by the
--     database itself, from the version's own `fields`, in the statement that stores the version;
--     orbit_app can't write them, and versions and their rows never change. So the dependency rows
--     can never diverge from the immutable contract they describe.
--   * Every referenced version exists, in the same workspace as the version referencing it (foreign
--     keys through (workspace_id, definition_id, version) on both sides). A missing, mistyped or
--     another workspace's reference makes the whole version fail to store: nothing is published.
--   * A version may reference an earlier version of its own Definition (a different, finite
--     contract), never itself or a later one. With references only ever pointing at versions that
--     already exist, and versions immutable, no cycle can be stored.
--   * By induction, everything a stored version reaches through references, at any distance, is in
--     its own workspace and exists.
--
-- What the database does NOT decide: soundness of the whole resolved contract (the naming rule,
-- property shapes, the depth limit across references). Orbit's server checks that with the domain's
-- own checkFields, inside the same transaction, before storing (server/utils/definitions.ts).
--
-- Orbit-provided Definitions (visible to every workspace) don't exist yet. When they do, they won't
-- belong to a workspace, so a reference to one needs its own rule here; this migration doesn't
-- presume it.

-- A version's identity within its workspace, for references to point at.
ALTER TABLE orbit.definition_versions
  ADD CONSTRAINT definition_versions_workspace_version UNIQUE (workspace_id, definition_id, version);

CREATE TABLE orbit.definition_version_references (
  -- The referencing version, and the workspace both sides belong to.
  workspace_id uuid NOT NULL,
  definition_id uuid NOT NULL,
  version integer NOT NULL,
  -- Exactly the version referenced.
  referenced_definition_id uuid NOT NULL,
  referenced_version integer NOT NULL,
  PRIMARY KEY (definition_id, version, referenced_definition_id, referenced_version),
  CONSTRAINT definition_version_references_from FOREIGN KEY (workspace_id, definition_id, version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version),
  CONSTRAINT definition_version_references_to FOREIGN KEY (workspace_id, referenced_definition_id, referenced_version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version),
  CONSTRAINT definition_version_references_earlier CHECK (referenced_definition_id <> definition_id OR referenced_version < version)
);
-- "What depends on this version?"
CREATE INDEX definition_version_references_to_idx
  ON orbit.definition_version_references (workspace_id, referenced_definition_id, referenced_version);

-- Every reference in a contract's properties, at any depth: { id, version } of each property whose
-- type is 'reference', inside local objects too. A reference that isn't exactly a UUID and a whole
-- version number fails here (the cast), so it can't be stored.
CREATE FUNCTION orbit.definition_fields_references(fields jsonb)
RETURNS TABLE (definition_id uuid, version integer)
LANGUAGE sql IMMUTABLE AS $$
  WITH RECURSIVE property(field) AS (
    SELECT f FROM jsonb_array_elements(fields) f
    UNION ALL
    SELECT inner_field
    FROM property, jsonb_array_elements(
      CASE WHEN jsonb_typeof(property.field) = 'object' AND property.field->>'type' = 'object' THEN property.field->'fields' ELSE '[]'::jsonb END
    ) inner_field
  )
  SELECT DISTINCT (field->'definition'->>'id')::uuid, (field->'definition'->>'version')::integer
  FROM property
  WHERE jsonb_typeof(field) = 'object' AND field->>'type' = 'reference'
$$;

-- Stores a new version's references, as its contract has them. Runs as the migration's owner, so
-- orbit_app needs (and has) no way to write references itself.
CREATE FUNCTION orbit.definition_versions_record_references() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO orbit.definition_version_references (workspace_id, definition_id, version, referenced_definition_id, referenced_version)
  SELECT NEW.workspace_id, NEW.definition_id, NEW.version, r.definition_id, r.version
  FROM orbit.definition_fields_references(NEW.fields) r;
  RETURN NULL;
END
$$;
CREATE TRIGGER definition_versions_record_references AFTER INSERT ON orbit.definition_versions
  FOR EACH ROW EXECUTE FUNCTION orbit.definition_versions_record_references();

-- References are as permanent as the versions they describe.
CREATE FUNCTION orbit.definition_version_references_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The references of version % of Definition % are part of its published contract: they can''t be changed or deleted', OLD.version, OLD.definition_id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER definition_version_references_immutable BEFORE UPDATE OR DELETE ON orbit.definition_version_references
  FOR EACH ROW EXECUTE FUNCTION orbit.definition_version_references_immutable();

-- Versions stored before this migration (only text, number and yes/no properties so far: none
-- reference anything), held to the same rule all the same.
INSERT INTO orbit.definition_version_references (workspace_id, definition_id, version, referenced_definition_id, referenced_version)
SELECT v.workspace_id, v.definition_id, v.version, r.definition_id, r.version
FROM orbit.definition_versions v, orbit.definition_fields_references(v.fields) r;

-- Least privilege: orbit_app may read references, never write them.
REVOKE ALL ON orbit.definition_version_references FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.definition_fields_references(jsonb), orbit.definition_versions_record_references(), orbit.definition_version_references_immutable() FROM PUBLIC;
GRANT SELECT ON orbit.definition_version_references TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.definition_version_references FROM %I', r);
    END IF;
  END LOOP;
END
$$;
