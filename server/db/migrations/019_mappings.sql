-- Mappings (M8.1): a Transform step's configuration. A Mapping says how information of one exact
-- Definition version becomes information of another; it belongs to the Transform step that applies it.
-- Additive: nothing existing changes, and the application already deployed never reads or writes these
-- tables. The domain: docs/domain/mappings.md.
--
-- Three tables, three kinds of fact:
--   * orbit.transform_configurations: one per Transform step (a Workflow, and a step in it, by the
--     step's id), made when its draft is first saved, never deleted. It holds the step's draft (work in
--     progress, saved by revision: the exact Definition versions it reads and builds, each or both not
--     chosen yet; its output properties; properties set aside), and which Mapping version the step has
--     applied, if any.
--   * orbit.mappings: the step's Mappings, one per pair of exact contracts (the Definition version read,
--     the one built). A Mapping's identity names its contracts, so its versions are always read against
--     exactly those: changing either contract is another Mapping, never a reinterpretation of this one.
--     Made by its first Apply, with its first version.
--   * orbit.mapping_versions: every applied version, 1, 2, 3, ... per Mapping: its properties exactly as
--     applied, the exact Feature version they were assessed for, and who applied them when. Immutable.
--
-- Invariants the database holds, whatever code writes:
--   * Everything belongs to one workspace: a configuration to its Workflow's, a Mapping to its
--     configuration's, a version to its Mapping's (composite foreign keys).
--   * Every contract named is an exact Definition version of that same workspace (composite foreign keys
--     to definition_versions): a draft or a Mapping can never name another workspace's version.
--   * One configuration per step. A Mapping per contract pair, per configuration. A Mapping exists only
--     with its first version (checked at commit).
--   * Versions follow each other (n after n - 1), each different from the one before it, never changed
--     or deleted. A step can only apply a version of one of its own Mappings, and once something is
--     applied, never nothing again.
--   * A draft's revision starts at 1 and each change to the draft is exactly the next, changing
--     something; changing only what's applied leaves the draft's revision as it is.
--   * Identities and times are the database's.
--
-- What the database does NOT decide: who may change a step's Mapping (as for the step's Workflow: its
-- maker, the owner and stewards; every member may read), whether the step is a Transform step, or
-- whether a draft may be applied. Orbit's server owns those (server/utils/mappings.ts), checked inside
-- one transaction that locks what it depends on, and again in the statements that write.
--
-- Deletion: there is none. No ON DELETE CASCADE from a workspace or an account.

CREATE TABLE orbit.transform_configurations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  -- The step's id in the Workflow's graph (shared/features/workflowGraph.ts: a UUID).
  step_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  revision integer NOT NULL DEFAULT 1 CONSTRAINT transform_configurations_revision CHECK (revision >= 1),
  input_definition_id uuid,
  input_version integer,
  output_definition_id uuid,
  output_version integer,
  -- The draft's output properties and properties set aside, as Orbit's model writes them: lists of
  -- { name, source }. Their meaning is Orbit's to judge (the assessment); only the shape is held here.
  properties jsonb NOT NULL CONSTRAINT transform_configurations_properties CHECK (jsonb_typeof(properties) = 'array'),
  aside jsonb NOT NULL DEFAULT '[]' CONSTRAINT transform_configurations_aside CHECK (jsonb_typeof(aside) = 'array'),
  -- Who saved the draft's current revision, and when (the database's time).
  updated_by uuid NOT NULL REFERENCES orbit.users (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- What the step has applied: a version of one of its own Mappings, or nothing yet.
  applied_mapping_id uuid,
  applied_version integer,
  CONSTRAINT transform_configurations_input CHECK ((input_definition_id IS NULL) = (input_version IS NULL)),
  CONSTRAINT transform_configurations_output CHECK ((output_definition_id IS NULL) = (output_version IS NULL)),
  CONSTRAINT transform_configurations_applied CHECK ((applied_mapping_id IS NULL) = (applied_version IS NULL)),
  CONSTRAINT transform_configurations_step UNIQUE (workflow_id, step_id),
  CONSTRAINT transform_configurations_workspace_identity UNIQUE (workspace_id, id),
  CONSTRAINT transform_configurations_workflow FOREIGN KEY (workspace_id, workflow_id) REFERENCES orbit.workflows (workspace_id, id),
  CONSTRAINT transform_configurations_input_version FOREIGN KEY (workspace_id, input_definition_id, input_version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version),
  CONSTRAINT transform_configurations_output_version FOREIGN KEY (workspace_id, output_definition_id, output_version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version)
);
CREATE INDEX transform_configurations_workspace_idx ON orbit.transform_configurations (workspace_id, workflow_id);

CREATE TABLE orbit.mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  configuration_id uuid NOT NULL,
  input_definition_id uuid NOT NULL,
  input_version integer NOT NULL,
  output_definition_id uuid NOT NULL,
  output_version integer NOT NULL,
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT mappings_contracts UNIQUE (configuration_id, input_definition_id, input_version, output_definition_id, output_version),
  CONSTRAINT mappings_configuration_identity UNIQUE (configuration_id, id),
  CONSTRAINT mappings_workspace_identity UNIQUE (workspace_id, id),
  CONSTRAINT mappings_configuration FOREIGN KEY (workspace_id, configuration_id) REFERENCES orbit.transform_configurations (workspace_id, id),
  CONSTRAINT mappings_input_version FOREIGN KEY (workspace_id, input_definition_id, input_version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version),
  CONSTRAINT mappings_output_version FOREIGN KEY (workspace_id, output_definition_id, output_version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version)
);

CREATE TABLE orbit.mapping_versions (
  mapping_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  version integer NOT NULL CONSTRAINT mapping_versions_version CHECK (version >= 1),
  -- The exact Feature version these properties were assessed for and applied with (featureCatalogue.ts).
  feature_id text NOT NULL CONSTRAINT mapping_versions_feature_id CHECK (feature_id ~ '^[a-z][a-z0-9]*(\.[a-z][a-z0-9-]*)+$' AND char_length(feature_id) <= 100),
  feature_version integer NOT NULL CONSTRAINT mapping_versions_feature_version CHECK (feature_version >= 1),
  properties jsonb NOT NULL CONSTRAINT mapping_versions_properties CHECK (jsonb_typeof(properties) = 'array'),
  applied_by uuid NOT NULL REFERENCES orbit.users (id),
  applied_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (mapping_id, version),
  CONSTRAINT mapping_versions_mapping FOREIGN KEY (workspace_id, mapping_id) REFERENCES orbit.mappings (workspace_id, id)
);

-- What a step has applied is a version of one of its own Mappings.
ALTER TABLE orbit.transform_configurations
  ADD CONSTRAINT transform_configurations_applied_mapping FOREIGN KEY (id, applied_mapping_id) REFERENCES orbit.mappings (configuration_id, id),
  ADD CONSTRAINT transform_configurations_applied_version FOREIGN KEY (applied_mapping_id, applied_version) REFERENCES orbit.mapping_versions (mapping_id, version);

-- A draft: starts at revision 1; each change to it is exactly the next revision and changes something.
-- Changing only what's applied keeps the draft's revision. Once something is applied, never nothing.
CREATE FUNCTION orbit.transform_configurations_revise() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  draft_changed boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'The Mapping draft of step % starts at revision 1, not %', NEW.step_id, NEW.revision
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF (NEW.id, NEW.workspace_id, NEW.workflow_id, NEW.step_id, NEW.created_by, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.workspace_id, OLD.workflow_id, OLD.step_id, OLD.created_by, OLD.created_at) THEN
    RAISE EXCEPTION 'The configuration of step % belongs to it for good', OLD.step_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD.applied_mapping_id IS NOT NULL AND NEW.applied_mapping_id IS NULL THEN
    RAISE EXCEPTION 'Step % has a Mapping applied: it can be replaced by another version, never removed', OLD.step_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  draft_changed := (NEW.input_definition_id, NEW.input_version, NEW.output_definition_id, NEW.output_version, NEW.properties, NEW.aside)
    IS DISTINCT FROM (OLD.input_definition_id, OLD.input_version, OLD.output_definition_id, OLD.output_version, OLD.properties, OLD.aside);
  IF NEW.revision = OLD.revision THEN
    IF draft_changed OR NEW.updated_by IS DISTINCT FROM OLD.updated_by THEN
      RAISE EXCEPTION 'A change to the Mapping draft of step % is its next revision, %', OLD.step_id, OLD.revision + 1
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW.updated_at := OLD.updated_at;
    RETURN NEW;
  END IF;
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'The Mapping draft of step % is at revision %: the next one is %, not %', OLD.step_id, OLD.revision, OLD.revision + 1, NEW.revision
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT draft_changed THEN
    RAISE EXCEPTION 'Revision % of the Mapping draft of step % would change nothing', NEW.revision, OLD.step_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER transform_configurations_revise BEFORE INSERT OR UPDATE ON orbit.transform_configurations
  FOR EACH ROW EXECUTE FUNCTION orbit.transform_configurations_revise();

-- Versions follow each other, each different from the one before it; the time of each is the database's.
CREATE FUNCTION orbit.mapping_versions_in_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous orbit.mapping_versions%ROWTYPE;
BEGIN
  SELECT * INTO previous FROM orbit.mapping_versions v WHERE v.mapping_id = NEW.mapping_id ORDER BY v.version DESC LIMIT 1;
  IF NEW.version <> coalesce(previous.version, 0) + 1 THEN
    RAISE EXCEPTION 'Mapping % can''t have version % now: the next version is %', NEW.mapping_id, NEW.version, coalesce(previous.version, 0) + 1
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF previous.version IS NOT NULL AND NEW.properties = previous.properties
     AND NEW.feature_id = previous.feature_id AND NEW.feature_version = previous.feature_version THEN
    RAISE EXCEPTION 'Version % of Mapping % would change nothing', NEW.version, NEW.mapping_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.applied_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER mapping_versions_in_sequence BEFORE INSERT ON orbit.mapping_versions
  FOR EACH ROW EXECUTE FUNCTION orbit.mapping_versions_in_sequence();

-- Applied versions are forever: no change and no deletion, whoever asks.
CREATE FUNCTION orbit.mapping_versions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Version % of Mapping % is applied: it can''t be changed or deleted', OLD.version, OLD.mapping_id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER mapping_versions_immutable BEFORE UPDATE OR DELETE ON orbit.mapping_versions
  FOR EACH ROW EXECUTE FUNCTION orbit.mapping_versions_immutable();

-- A Mapping exists only with its first version: checked at commit, so both land together.
CREATE FUNCTION orbit.mappings_have_a_first_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orbit.mapping_versions v WHERE v.mapping_id = NEW.id AND v.version = 1) THEN
    RAISE EXCEPTION 'Mapping % was made without its first version', NEW.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER mappings_have_a_first_version AFTER INSERT ON orbit.mappings
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.mappings_have_a_first_version();

-- Least privilege: read; make a configuration, a Mapping and its versions with only what isn't the
-- database's to decide; change a draft (by revision) and what's applied. Never an identity, a workspace,
-- a step, a contract of a Mapping, a version, or a time.
REVOKE ALL ON orbit.transform_configurations, orbit.mappings, orbit.mapping_versions FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.transform_configurations_revise(), orbit.mapping_versions_in_sequence(), orbit.mapping_versions_immutable(), orbit.mappings_have_a_first_version() FROM PUBLIC;
GRANT SELECT ON orbit.transform_configurations, orbit.mappings, orbit.mapping_versions TO orbit_app;
GRANT INSERT (workspace_id, workflow_id, step_id, created_by, input_definition_id, input_version, output_definition_id, output_version, properties, aside, updated_by)
  ON orbit.transform_configurations TO orbit_app;
GRANT UPDATE (revision, input_definition_id, input_version, output_definition_id, output_version, properties, aside, updated_by, applied_mapping_id, applied_version)
  ON orbit.transform_configurations TO orbit_app;
GRANT INSERT (workspace_id, configuration_id, input_definition_id, input_version, output_definition_id, output_version, created_by) ON orbit.mappings TO orbit_app;
GRANT INSERT (mapping_id, workspace_id, version, feature_id, feature_version, properties, applied_by) ON orbit.mapping_versions TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.transform_configurations, orbit.mappings, orbit.mapping_versions FROM %I', r);
    END IF;
  END LOOP;
END
$$;
