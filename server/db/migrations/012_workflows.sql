-- Workflows: a Workflow's identity and its draft (shared/features/workflows.ts). Additive: nothing
-- existing changes, and the application already deployed never reads or writes these tables.
--
-- Two tables, two kinds of fact:
--   * orbit.workflows is the identity: a server-issued id, the one workspace it belongs to, and who
--     made it when. Permanent: orbit_app can't change or delete any of it.
--   * orbit.workflow_drafts is what's being worked on: its name, optional description and graph,
--     with a revision. Exactly one per Workflow, made with it, never deleted. Each change makes the
--     next revision.
-- Published versions and the evidence of what ran are later, separate decisions: nothing here is
-- either, and saving a draft publishes nothing.
--
-- Invariants the database holds, whatever code writes:
--   * A Workflow belongs to exactly one workspace, and its draft to the same one (a composite
--     foreign key on (workspace_id, workflow_id)), so a draft can't be filed under another
--     workspace's Workflow.
--   * A Workflow exists only with its draft: checked at commit (deferred), so both land together or
--     not at all. A draft can't be removed afterwards.
--   * Revisions: a draft starts at revision 1, and each change is exactly the next one (n to n + 1),
--     never a jump, a repeat or a step back. A change that changes nothing is refused: a revision
--     always records something new. Two saves from the same revision can't both land: the second
--     finds the revision moved on.
--   * Identities and times are the database's: orbit_app can't choose an id, a revision to start
--     from, or a timestamp (a draft's updated_at is set here on every change).
--   * Names are 1-64 characters and descriptions at most 280, both without surrounding spaces; the
--     graph is an object with lists of steps and connections.
--
-- What the database does NOT decide: who may make or change a Workflow (any member may make one;
-- its maker, the owner and stewards may change its draft), or whether a graph is sound. Orbit's
-- server owns both (server/utils/workflows.ts), checked before and inside the statement that writes.
--
-- Deletion: there is none, as for Definitions. No ON DELETE CASCADE from a workspace.

CREATE TABLE orbit.workflows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES orbit.workspaces (id),
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workflows_workspace_identity UNIQUE (workspace_id, id)
);
CREATE INDEX workflows_workspace_created_idx ON orbit.workflows (workspace_id, created_at);

CREATE TABLE orbit.workflow_drafts (
  workflow_id uuid PRIMARY KEY,
  workspace_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CONSTRAINT workflow_drafts_revision CHECK (revision >= 1),
  name text NOT NULL CONSTRAINT workflow_drafts_name CHECK (char_length(name) BETWEEN 1 AND 64 AND name = btrim(name)),
  description text NOT NULL DEFAULT ''
    CONSTRAINT workflow_drafts_description CHECK (char_length(description) <= 280 AND description = btrim(description)),
  -- Its steps and connections, as Orbit's model writes them: an object with both lists, always. Only
  -- that shape is held here; what may be in the lists is Orbit's to check. (A missing key reads as
  -- SQL NULL, which a CHECK would let through: coalesce makes it a refusal.)
  graph jsonb NOT NULL CONSTRAINT workflow_drafts_graph CHECK (
    jsonb_typeof(graph) = 'object'
    AND coalesce(jsonb_typeof(graph -> 'steps'), '') = 'array'
    AND coalesce(jsonb_typeof(graph -> 'connections'), '') = 'array'
  ),
  -- Who saved the current revision, and when (the database's time).
  updated_by uuid NOT NULL REFERENCES orbit.users (id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workflow_drafts_workflow FOREIGN KEY (workspace_id, workflow_id) REFERENCES orbit.workflows (workspace_id, id)
);

-- Revisions follow each other: a draft starts at 1, and each change is exactly the next revision,
-- records something new, and keeps the draft where it is. The time of each is the database's.
CREATE FUNCTION orbit.workflow_drafts_revise() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'The draft of Workflow % starts at revision 1, not %', NEW.workflow_id, NEW.revision
        USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF NEW.workflow_id <> OLD.workflow_id OR NEW.workspace_id <> OLD.workspace_id THEN
    RAISE EXCEPTION 'The draft of Workflow % belongs to it for good', OLD.workflow_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.revision <> OLD.revision + 1 THEN
    RAISE EXCEPTION 'The draft of Workflow % is at revision %: the next one is %, not %', OLD.workflow_id, OLD.revision, OLD.revision + 1, NEW.revision
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.name = OLD.name AND NEW.description = OLD.description AND NEW.graph = OLD.graph THEN
    RAISE EXCEPTION 'Revision % of the draft of Workflow % would change nothing', NEW.revision, OLD.workflow_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER workflow_drafts_revise BEFORE INSERT OR UPDATE ON orbit.workflow_drafts
  FOR EACH ROW EXECUTE FUNCTION orbit.workflow_drafts_revise();

-- A Workflow always has its draft: never removed, whoever asks.
CREATE FUNCTION orbit.workflow_drafts_kept() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'The draft of Workflow % can''t be removed', OLD.workflow_id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER workflow_drafts_kept BEFORE DELETE ON orbit.workflow_drafts
  FOR EACH ROW EXECUTE FUNCTION orbit.workflow_drafts_kept();

-- A Workflow exists only with its draft: checked at commit, so both land together.
CREATE FUNCTION orbit.workflows_have_a_draft() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orbit.workflow_drafts d WHERE d.workflow_id = NEW.id) THEN
    RAISE EXCEPTION 'Workflow % was made without its draft', NEW.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER workflows_have_a_draft AFTER INSERT ON orbit.workflows
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.workflows_have_a_draft();

-- Least privilege: read; make a Workflow and its draft with only what isn't the database's to
-- decide; and change a draft's content (and who saved it) by revision. Never an identity, a
-- workspace, a maker, or a time.
REVOKE ALL ON orbit.workflows, orbit.workflow_drafts FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.workflow_drafts_revise(), orbit.workflow_drafts_kept(), orbit.workflows_have_a_draft() FROM PUBLIC;
GRANT SELECT ON orbit.workflows, orbit.workflow_drafts TO orbit_app;
GRANT INSERT (workspace_id, created_by) ON orbit.workflows TO orbit_app;
GRANT INSERT (workflow_id, workspace_id, name, description, graph, updated_by) ON orbit.workflow_drafts TO orbit_app;
GRANT UPDATE (revision, name, description, graph, updated_by) ON orbit.workflow_drafts TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.workflows, orbit.workflow_drafts FROM %I', r);
    END IF;
  END LOOP;
END
$$;
