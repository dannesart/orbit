-- Executions (M9.1): the record of one run of a Workflow, as it happened. Additive: nothing existing
-- changes, and the application already deployed never reads or writes this table.
--
-- One table, one kind of fact: orbit.executions. Each row is a finished run, recorded once, never
-- changed or deleted. It holds:
--   * what ran: the Workflow and the exact revision of its saved draft, and the frozen composition:
--     its steps in the order they ran, each with the exact Feature version, the exact Definition
--     version its Example data says it is, and the exact Mapping version it had applied (drafts never
--     run). References only: Example data's information isn't kept here;
--   * what happened at each step, as Orbit's execution boundary saw it (server/execution/run.ts): its
--     outcome (succeeded, not attempted with why, failed with why), the exact Definition versions it
--     was handed and handed on, and which properties those had. Kinds, paths and references only,
--     never the data itself: no input or output values are kept;
--   * who started it, and when it started and finished (the database's times).
--
-- A run is recorded in the transaction that read what it ran (one snapshot): Orbit's Features today
-- are pure and run in Orbit's own process, so a run either is recorded whole, or, if anything fails
-- before commit, never happened anywhere. A "running" state arrives with the first run that can outlive
-- its request or reach outside Orbit.
--
-- Invariants the database holds, whatever code writes:
--   * A run belongs to its Workflow's workspace (composite foreign key), and names an existing account.
--   * Its outcome is one of two, and it has evidence for exactly as many steps as its composition has.
--   * Identity and times are the database's. Nothing is ever changed or deleted.
--
-- What the database does NOT decide: who may start or read runs (every member of the workspace),
-- whether the composition is what the Workflow was, or whether the evidence is true. Orbit's server
-- owns those (server/utils/executions.ts).
--
-- Deletion: there is none. No ON DELETE CASCADE from a workspace, a Workflow or an account.

CREATE TABLE orbit.executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  -- The revision of the Workflow's saved draft that ran, and its name then.
  workflow_revision integer NOT NULL CONSTRAINT executions_workflow_revision CHECK (workflow_revision >= 1),
  workflow_name text NOT NULL CONSTRAINT executions_workflow_name CHECK (char_length(workflow_name) BETWEEN 1 AND 200),
  started_by uuid NOT NULL REFERENCES orbit.users (id),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz NOT NULL DEFAULT now(),
  outcome text NOT NULL CONSTRAINT executions_outcome CHECK (outcome IN ('succeeded', 'failed')),
  -- The frozen composition and the evidence, as Orbit's model writes them: lists, one entry per step.
  composition jsonb NOT NULL CONSTRAINT executions_composition CHECK (jsonb_typeof(composition) = 'array' AND jsonb_array_length(composition) BETWEEN 1 AND 100),
  steps jsonb NOT NULL CONSTRAINT executions_steps CHECK (jsonb_typeof(steps) = 'array'),
  CONSTRAINT executions_evidence_for_every_step CHECK (jsonb_array_length(steps) = jsonb_array_length(composition)),
  CONSTRAINT executions_finished_after_started CHECK (finished_at >= started_at),
  CONSTRAINT executions_workspace_identity UNIQUE (workspace_id, id),
  CONSTRAINT executions_workflow FOREIGN KEY (workspace_id, workflow_id) REFERENCES orbit.workflows (workspace_id, id)
);
CREATE INDEX executions_workspace_idx ON orbit.executions (workspace_id, started_at DESC, id);

-- The database's times: started when the transaction that ran it began, finished when it's recorded.
CREATE FUNCTION orbit.executions_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.started_at := now();
  NEW.finished_at := clock_timestamp();
  RETURN NEW;
END
$$;
CREATE TRIGGER executions_record BEFORE INSERT ON orbit.executions
  FOR EACH ROW EXECUTE FUNCTION orbit.executions_record();

-- A run's record is forever: no change and no deletion, whoever asks.
CREATE FUNCTION orbit.executions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Execution % is recorded: it can''t be changed or deleted', OLD.id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER executions_immutable BEFORE UPDATE OR DELETE ON orbit.executions
  FOR EACH ROW EXECUTE FUNCTION orbit.executions_immutable();

-- Least privilege: read, and record a run with only what isn't the database's to decide. Never an
-- identity or a time; never a change.
REVOKE ALL ON orbit.executions FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.executions_record(), orbit.executions_immutable() FROM PUBLIC;
GRANT SELECT ON orbit.executions TO orbit_app;
GRANT INSERT (workspace_id, workflow_id, workflow_revision, workflow_name, started_by, outcome, composition, steps) ON orbit.executions TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.executions FROM %I', r);
    END IF;
  END LOOP;
END
$$;
