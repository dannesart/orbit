-- Save history (Mission 12.1, #138): every save of a Workflow's Draft is kept, as an immutable checkpoint,
-- and applying a different Mapping version is a save too. The domain: docs/domain/workflows.md, "Save history".
--
-- Why: a Draft's row is written over by each save, and applying a Mapping changed what a Workflow does
-- without advancing anything on its Draft. So what an earlier Draft held was lost, and one Draft revision
-- could have run as several compositions. From here on, each checkpoint holds one exact composition.
--
-- What changes:
--   * orbit.workflow_drafts gains two columns:
--       id               the Draft's own identity, from its creation. Saves belong to a Draft, not only to a Workflow.
--       design_revision  the revision at which its name, description or graph (its sample included) last changed.
--                        A save started before that is refused; one started before only a Mapping was applied isn't.
--     `revision` stays what it was, an internal counter: it finds conflicts, and is never a version of anything.
--   * orbit.workflow_saves: the checkpoints. Each holds the Draft's name, description and graph WITHOUT its
--     Input's sample, and the exact Mapping version each Transform step in it had applied. Definition and
--     Feature versions are named exactly in the graph, and through the Mapping version; all are immutable, so
--     nothing is copied that a reference can say. An optional comment is the words of whoever saved.
--   * orbit.executions and orbit.test_runs gain save_id: the checkpoint that ran. A reference, recorded with the
--     run, never worked out later from times.
--
-- Existing information:
--   * Every Draft keeps its content, revision, author and times exactly, and gets an identity.
--   * Each Draft's present content, with the Mappings its steps have applied now, becomes its first checkpoint.
--     Nobody made that checkpoint: its saved_by is NULL, which is how "History starts here" is known. Nothing
--     earlier is reconstructed.
--   * Recorded runs aren't touched: their save_id is NULL, which says they're from before Save history. What
--     each ran stays in its own frozen composition. (They can't be assigned to a checkpoint truthfully: one
--     revision may have run as several compositions.)
--
-- Invariants the database holds, whatever code writes:
--   * A checkpoint says exactly what its Draft held: the database writes its content from the Draft (and its
--     steps' applied Mappings) itself. Code may only say which Draft, and the comment.
--   * No change without its checkpoint: a transaction that changes a Draft's name, description or graph, or what
--     a step has applied, and doesn't keep it, is refused at commit. So a Mapping's application and its
--     checkpoint land together or not at all. A change to only the sample needs none (and may have none).
--   * Each checkpoint differs from the one before it, and none is ever changed or deleted.
--   * A run names the Draft's latest checkpoint at or before the revision it ran. Only sample changes advance a
--     Draft without a checkpoint, and a sample never runs, so that checkpoint is exactly what ran. The run's
--     composition must agree: every Mapping version it names is the checkpoint's, and none is left out that the
--     checkpoint has applied to a step connected from its Input.
--
-- Code deployed before this can read and run Workflows as before, but its saves and Applies are refused at
-- commit (it keeps no checkpoint), changing nothing. Apply this together with the application that does.

-- The Draft's own identity, and when its design last changed.
ALTER TABLE orbit.workflow_drafts
  ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN design_revision integer;
-- (Straight to the column: this changes nothing about any Draft, so it isn't a revision.)
ALTER TABLE orbit.workflow_drafts DISABLE TRIGGER workflow_drafts_revise;
UPDATE orbit.workflow_drafts SET design_revision = revision;
ALTER TABLE orbit.workflow_drafts ENABLE TRIGGER workflow_drafts_revise;
ALTER TABLE orbit.workflow_drafts
  ALTER COLUMN design_revision SET NOT NULL,
  ALTER COLUMN design_revision SET DEFAULT 1,
  ADD CONSTRAINT workflow_drafts_identity UNIQUE (id),
  ADD CONSTRAINT workflow_drafts_workspace_identity UNIQUE (workspace_id, workflow_id, id),
  ADD CONSTRAINT workflow_drafts_design_revision CHECK (design_revision BETWEEN 1 AND revision);

-- A graph without its Input's sample (or, in one saved before the Input, its Example data's values): what history keeps.
CREATE FUNCTION orbit.workflow_graph_without_sample(graph jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_set(graph, '{steps}', coalesce((
    SELECT jsonb_agg(CASE step ->> 'kind' WHEN 'input' THEN step - 'sample' WHEN 'example' THEN step #- '{example,values}' ELSE step END ORDER BY place)
    FROM jsonb_array_elements(graph -> 'steps') WITH ORDINALITY AS steps(step, place)), '[]'::jsonb))
$$;

-- The exact Mapping version each step of a graph has applied now: [{"stepId", "mappingId", "version"}], by step.
CREATE FUNCTION orbit.workflow_applied_mappings(of_workflow uuid, graph jsonb) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('stepId', c.step_id, 'mappingId', c.applied_mapping_id, 'version', c.applied_version) ORDER BY c.step_id), '[]'::jsonb)
  FROM orbit.transform_configurations c
  WHERE c.workflow_id = of_workflow AND c.applied_mapping_id IS NOT NULL
    AND EXISTS (SELECT 1 FROM jsonb_array_elements(graph -> 'steps') s WHERE s ->> 'id' = c.step_id::text)
$$;

CREATE TABLE orbit.workflow_saves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  draft_id uuid NOT NULL,
  -- The Draft's internal revision when it was kept: their order. Never shown; not consecutive (sample changes advance it too).
  draft_revision integer NOT NULL CONSTRAINT workflow_saves_draft_revision CHECK (draft_revision >= 1),
  name text NOT NULL,
  description text NOT NULL,
  graph jsonb NOT NULL,
  mappings jsonb NOT NULL CONSTRAINT workflow_saves_mappings CHECK (jsonb_typeof(mappings) = 'array'),
  -- What whoever saved said about it, if anything.
  comment text CONSTRAINT workflow_saves_comment CHECK (char_length(comment) BETWEEN 1 AND 280 AND comment = btrim(comment)),
  -- Who saved. NULL only where Save history starts for a Draft that was there before it: nobody saved that one.
  saved_by uuid REFERENCES orbit.users (id),
  saved_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workflow_saves_order UNIQUE (draft_id, draft_revision),
  CONSTRAINT workflow_saves_workflow_identity UNIQUE (workspace_id, workflow_id, id),
  CONSTRAINT workflow_saves_draft FOREIGN KEY (workspace_id, workflow_id, draft_id) REFERENCES orbit.workflow_drafts (workspace_id, workflow_id, id)
);
CREATE INDEX workflow_saves_workflow_idx ON orbit.workflow_saves (workflow_id, draft_revision DESC);

-- History starts here: every Draft as it is now.
INSERT INTO orbit.workflow_saves (workspace_id, workflow_id, draft_id, draft_revision, name, description, graph, mappings, saved_by)
SELECT d.workspace_id, d.workflow_id, d.id, d.revision, d.name, d.description,
  orbit.workflow_graph_without_sample(d.graph), orbit.workflow_applied_mappings(d.workflow_id, d.graph), NULL
FROM orbit.workflow_drafts d;

-- A checkpoint is written from its Draft, by the database: what code sends is only which Draft, and the comment.
CREATE FUNCTION orbit.workflow_saves_keep() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d orbit.workflow_drafts%ROWTYPE;
  previous orbit.workflow_saves%ROWTYPE;
BEGIN
  SELECT * INTO d FROM orbit.workflow_drafts x WHERE x.id = NEW.draft_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'There is no Draft % to keep', NEW.draft_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.workspace_id := d.workspace_id;
  NEW.workflow_id := d.workflow_id;
  NEW.draft_revision := d.revision;
  NEW.name := d.name;
  NEW.description := d.description;
  NEW.graph := orbit.workflow_graph_without_sample(d.graph);
  NEW.mappings := orbit.workflow_applied_mappings(d.workflow_id, d.graph);
  NEW.saved_by := d.updated_by;
  NEW.saved_at := now();
  SELECT * INTO previous FROM orbit.workflow_saves s WHERE s.draft_id = d.id ORDER BY s.draft_revision DESC LIMIT 1;
  IF previous.id IS NOT NULL AND (previous.name, previous.description, previous.graph, previous.mappings) IS NOT DISTINCT FROM (NEW.name, NEW.description, NEW.graph, NEW.mappings) THEN
    RAISE EXCEPTION 'Draft % has nothing new to keep', d.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER workflow_saves_keep BEFORE INSERT ON orbit.workflow_saves
  FOR EACH ROW EXECUTE FUNCTION orbit.workflow_saves_keep();

-- Checkpoints are forever: no change and no deletion, whoever asks.
CREATE FUNCTION orbit.workflow_saves_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Save % is kept: it can''t be changed or deleted', OLD.id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER workflow_saves_immutable BEFORE UPDATE OR DELETE ON orbit.workflow_saves
  FOR EACH ROW EXECUTE FUNCTION orbit.workflow_saves_immutable();

-- A Draft's revisions, as migration 012 has them, and: its identity is its own for good; its design_revision is
-- the database's to say; and a revision may also record that a step applied another Mapping version (which
-- isn't in the Draft's row), never nothing.
CREATE OR REPLACE FUNCTION orbit.workflow_drafts_revise() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'The draft of Workflow % starts at revision 1, not %', NEW.workflow_id, NEW.revision
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW.design_revision := 1;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.workflow_id <> OLD.workflow_id OR NEW.workspace_id <> OLD.workspace_id OR NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'The draft of Workflow % belongs to it for good', OLD.workflow_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'The draft of Workflow % is at revision %: the next one is %, not %', OLD.workflow_id, OLD.revision, OLD.revision + 1, NEW.revision
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.name = OLD.name AND NEW.description = OLD.description AND NEW.graph = OLD.graph THEN
    IF orbit.workflow_applied_mappings(OLD.workflow_id, OLD.graph) IS NOT DISTINCT FROM
       (SELECT s.mappings FROM orbit.workflow_saves s WHERE s.draft_id = OLD.id ORDER BY s.draft_revision DESC LIMIT 1) THEN
      RAISE EXCEPTION 'Revision % of the draft of Workflow % would change nothing', NEW.revision, OLD.workflow_id
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW.design_revision := OLD.design_revision;
  ELSE
    NEW.design_revision := NEW.revision;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;

-- No change without its checkpoint: at commit, a Draft's latest checkpoint says exactly what the Draft holds
-- (apart from its sample) and what its steps have applied.
CREATE FUNCTION orbit.workflow_drafts_are_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM orbit.workflow_drafts d
    LEFT JOIN LATERAL (SELECT * FROM orbit.workflow_saves x WHERE x.draft_id = d.id ORDER BY x.draft_revision DESC LIMIT 1) s ON true
    WHERE d.workflow_id = NEW.workflow_id
      AND (s.id IS NULL OR (s.name, s.description, s.graph, s.mappings) IS DISTINCT FROM
        (d.name, d.description, orbit.workflow_graph_without_sample(d.graph), orbit.workflow_applied_mappings(d.workflow_id, d.graph)))
  ) THEN
    RAISE EXCEPTION 'The draft of Workflow % changed without being kept in its Save history', NEW.workflow_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER workflow_drafts_are_kept AFTER INSERT OR UPDATE ON orbit.workflow_drafts
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.workflow_drafts_are_kept();
CREATE CONSTRAINT TRIGGER transform_configurations_are_kept AFTER INSERT OR UPDATE OF applied_mapping_id, applied_version ON orbit.transform_configurations
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.workflow_drafts_are_kept();

-- The checkpoint that ran. NULL: recorded before Save history.
ALTER TABLE orbit.executions ADD COLUMN save_id uuid,
  ADD CONSTRAINT executions_save FOREIGN KEY (workspace_id, workflow_id, save_id) REFERENCES orbit.workflow_saves (workspace_id, workflow_id, id);
ALTER TABLE orbit.test_runs ADD COLUMN save_id uuid,
  ADD CONSTRAINT test_runs_save FOREIGN KEY (workspace_id, workflow_id, save_id) REFERENCES orbit.workflow_saves (workspace_id, workflow_id, id);

-- Every run from here on names its checkpoint, found by the database in the run's own snapshot.
CREATE FUNCTION orbit.runs_name_their_save() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  s orbit.workflow_saves%ROWTYPE;
BEGIN
  SELECT * INTO s FROM orbit.workflow_saves x
  WHERE x.workflow_id = NEW.workflow_id AND x.workspace_id = NEW.workspace_id AND x.draft_revision <= NEW.workflow_revision
  ORDER BY x.draft_revision DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workflow % has no save that a run of its revision % could have run', NEW.workflow_id, NEW.workflow_revision
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- Every Mapping version it ran is the checkpoint's. (A malformed composition is its own table's to refuse.)
  IF jsonb_typeof(NEW.composition) = 'array' AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.composition) c
    WHERE jsonb_typeof(c -> 'mapping') = 'object'
      AND NOT s.mappings @> jsonb_build_array(jsonb_build_object('stepId', c -> 'id', 'mappingId', c -> 'mapping' -> 'mappingId', 'version', c -> 'mapping' -> 'version'))
  ) THEN
    RAISE EXCEPTION 'What ran isn''t what save % of Workflow % holds', s.id, NEW.workflow_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- And none is left out: each Mapping version the checkpoint applied to a step that runs, following its own
  -- connections from its Input, is in the composition. (A step that isn't connected doesn't run, so isn't asked for.)
  IF jsonb_typeof(NEW.composition) = 'array' AND EXISTS (
    WITH RECURSIVE reached(id) AS (
      SELECT step ->> 'id' FROM jsonb_array_elements(s.graph -> 'steps') step WHERE step ->> 'kind' IN ('input', 'example')
      UNION
      SELECT c ->> 'target' FROM reached JOIN jsonb_array_elements(s.graph -> 'connections') c ON c ->> 'source' = reached.id
    )
    SELECT 1 FROM jsonb_array_elements(s.mappings) m JOIN reached ON reached.id = m ->> 'stepId'
    WHERE NOT NEW.composition @> jsonb_build_array(jsonb_build_object('id', m -> 'stepId', 'mapping', jsonb_build_object('mappingId', m -> 'mappingId', 'version', m -> 'version')))
  ) THEN
    RAISE EXCEPTION 'What ran leaves out a Mapping that save % of Workflow % applies', s.id, NEW.workflow_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.save_id := s.id;
  RETURN NEW;
END
$$;
CREATE TRIGGER executions_name_their_save BEFORE INSERT ON orbit.executions
  FOR EACH ROW EXECUTE FUNCTION orbit.runs_name_their_save();
CREATE TRIGGER test_runs_name_their_save BEFORE INSERT ON orbit.test_runs
  FOR EACH ROW EXECUTE FUNCTION orbit.runs_name_their_save();

-- Least privilege: read, and keep a Draft with a comment. Never a checkpoint's content, author or time; never a
-- change; never which save a run ran; never a Draft's identity or design_revision (012's grants stand).
REVOKE ALL ON orbit.workflow_saves FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.workflow_graph_without_sample(jsonb), orbit.workflow_applied_mappings(uuid, jsonb), orbit.workflow_saves_keep(),
  orbit.workflow_saves_immutable(), orbit.workflow_drafts_are_kept(), orbit.runs_name_their_save() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION orbit.workflow_graph_without_sample(jsonb), orbit.workflow_applied_mappings(uuid, jsonb) TO orbit_app;
GRANT SELECT ON orbit.workflow_saves TO orbit_app;
GRANT INSERT (draft_id, comment) ON orbit.workflow_saves TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.workflow_saves FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION orbit.workflow_graph_without_sample(jsonb), orbit.workflow_applied_mappings(uuid, jsonb) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
