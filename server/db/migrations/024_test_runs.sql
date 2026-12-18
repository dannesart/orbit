-- Test runs and Test results (Mission 9.3.3): challenging a Workflow with its Test cases, through the real
-- execution boundary, and the record of how each Test case fared. Additive: two new tables, and on two
-- existing tables only a unique constraint each (for composite foreign keys) and, on Executions, one
-- check at commit that touches only runs started by a Test case. No existing row, column, constraint or
-- privilege changes, and the application already deployed never reads or writes the new tables. The
-- domain: docs/domain/test-runs.md.
--
-- Two tables, two kinds of fact, both recorded once and never changed:
--   * orbit.test_runs is one challenge of a Workflow: its whole Test suite ('suite') or one Test case
--     ('case'), against the Workflow as it was saved (its draft revision and name then) and the frozen
--     composition that was challenged, by whom and when, and how many Test cases it set out to run.
--   * orbit.test_results is how one of those Test cases fared: the exact Test case revision that ran,
--     what the boundary did with its Input (observed), its verdict, and, for an expected refusal for
--     invalid_value, whether each expected reason occurred (expected_met: one flag per reason of that
--     revision's expectation, in its order; the reasons themselves stay in the immutable revision).
--     When the boundary accepted the Input, the genuine Execution that ran it is linked. When it refused
--     the Input, there is no Execution: a refused Input never makes one, and the refusal's evidence lives
--     here instead.
-- Neither keeps a Value. Observations are references, kinds and the boundary's reasons (problems and
-- property paths) only, bounded in number and in bytes. The Value stays in its Test case revision.
--
-- A run is recorded whole, in the one transaction that read what it ran (one snapshot), with its
-- results and the Executions they link: nothing of it exists unless all of it does. So a run is never
-- partly recorded, and an interrupted one never happened anywhere (today's Features are pure and run in
-- Orbit's own process; a "running" state arrives with the first run that can outlive its request).
--
-- Invariants the database holds, whatever code writes:
--   * One workspace and one Workflow: a run, its results, their Test cases and their Executions all
--     belong to the run's Workflow in the run's workspace (composite foreign keys).
--   * A run challenges a composition whose Input is supplied by a Test case, and sets out to run at
--     least one Test case; a single-case run exactly one.
--   * A run has exactly as many results as it set out to run, numbered 1..n, each Test case once
--     (checked at commit), and results are recorded only in the transaction that recorded their run:
--     never added to a run afterwards. "The same transaction" is the transaction's own identity (the
--     run row's xmin is the inserting transaction's id), never a coincidence of timestamps. Runs, results
--     and their Executions are recorded at the transaction's top level, as Orbit's server records them.
--   * A result names an exact Test case revision, the current one as its transaction sees it.
--   * A result's observation and verdict agree with each other and with that revision's expectation:
--       - a Test case written for another Definition version than the challenged Input expects, and a
--         refusal the boundary gives before judging the Value (not_found, invalid_contract), are
--         "not_run": it couldn't run, which is never "failed";
--       - otherwise "passed" exactly when what was observed meets the expectation, and "failed"
--         when it doesn't: success means a genuine Execution that succeeded; an expected refusal is
--         met only by a refusal for that reason (too_large: that limit; invalid_value: every expected
--         reason occurred, whatever else did).
--     Whether each expected reason occurred is judged on all of the boundary's reasons; the observation
--     keeps only the first of them (at most 200, and at most 8 KiB of them as compact JSON, as Orbit's
--     server writes them; the database holds a backstop above that) and how many there were.
--   * A linked Execution is one this run made: the same Workflow, draft revision, frozen composition
--     and person, recorded by the same transaction (its xmin), with the outcome observed, linked to one
--     result only. An Execution whose Input was supplied by a Test case exists only linked to a result.
--   * Every shape check is false, never unknown: malformed or missing JSON is refused, never let through
--     by a NULL.
--   * Identities and times are the database's; nothing is ever changed or deleted, by anyone.
--
-- What the database does NOT decide: who may run Test cases (every member of the workspace, as for any
-- run), that a suite run set out to run every Test case the Workflow had, that the composition is what
-- the Workflow was, or that the boundary's reasons are what it said. Orbit's server owns those
-- (server/utils/testRuns.ts), as it does for Executions.
--
-- Deletion: there is none. No ON DELETE CASCADE from a workspace, a Workflow, a Test case or an account.

-- Composite identities, so a result can be held to its run's Workflow (additive: id is already unique).
ALTER TABLE orbit.test_cases ADD CONSTRAINT test_cases_workflow_identity UNIQUE (workspace_id, workflow_id, id);
ALTER TABLE orbit.executions ADD CONSTRAINT executions_workflow_identity UNIQUE (workspace_id, workflow_id, id);

-- Each shape check below returns true or false, never NULL, and never raises on a malformed shape: every
-- condition is tested in order, and anything unknown counts as false.

-- An object's keys, sorted; NULL for anything that isn't an object.
CREATE FUNCTION orbit.test_keys(o jsonb) RETURNS text[] LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(o) IS DISTINCT FROM 'object' THEN
    RETURN NULL;
  END IF;
  RETURN coalesce((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(o) k), '{}');
END
$$;

-- An exact Definition version, as Orbit writes one: {"id": <uuid>, "version": <n >= 1>}, nothing else.
CREATE FUNCTION orbit.test_definition_ref_is_sound(r jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF orbit.test_keys(r) IS DISTINCT FROM ARRAY['id', 'version'] THEN RETURN false; END IF;
  IF jsonb_typeof(r -> 'id') IS DISTINCT FROM 'string' OR jsonb_typeof(r -> 'version') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  RETURN coalesce((r ->> 'id') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND (r ->> 'version') ~ '^[1-9][0-9]{0,8}$', false);
END
$$;

-- A property path, as the boundary reports one: a list of at most 32 names (none for the Value itself).
CREATE FUNCTION orbit.test_path_is_sound(p jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p) > 32 THEN RETURN false; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p) n WHERE jsonb_typeof(n) IS DISTINCT FROM 'string');
END
$$;

-- What the boundary did with a Test case's Input, exactly one of (anything else is false):
--   {"kind":"input_mismatch","expected":<ref>,"actual":<ref>}          written for another version: not judged
--   {"kind":"refused","reason":"invalid_value","issues":[...],"total":n}  the first 0..200 of its n >= 1 reasons
--   {"kind":"refused","reason":"too_large","limit":"text"|"properties"}
--   {"kind":"refused","reason":"not_found"}
--   {"kind":"refused","reason":"invalid_contract","definition":<ref>}
--   {"kind":"executed","outcome":"succeeded"|"failed"}                    a genuine Execution ran it
-- An issue is the boundary's own: {"problem", "path"} and, by problem, the kinds it names ("expected",
-- "actual"), never a value. At most 64 KiB as jsonb text: a backstop above the server's own bound.
CREATE FUNCTION orbit.test_observation_is_sound(o jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  issue jsonb;
  keys text[] := orbit.test_keys(o);
  shape text[];
BEGIN
  IF keys IS NULL OR jsonb_typeof(o -> 'kind') IS DISTINCT FROM 'string' OR octet_length(o::text) > 65536 THEN RETURN false; END IF;
  IF o ->> 'kind' = 'input_mismatch' THEN
    RETURN keys = ARRAY['actual', 'expected', 'kind'] AND orbit.test_definition_ref_is_sound(o -> 'expected') AND orbit.test_definition_ref_is_sound(o -> 'actual');
  END IF;
  IF o ->> 'kind' = 'executed' THEN
    RETURN keys = ARRAY['kind', 'outcome'] AND jsonb_typeof(o -> 'outcome') = 'string' AND (o ->> 'outcome') IN ('succeeded', 'failed');
  END IF;
  IF o ->> 'kind' <> 'refused' OR jsonb_typeof(o -> 'reason') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
  IF o ->> 'reason' = 'not_found' THEN RETURN keys = ARRAY['kind', 'reason']; END IF;
  IF o ->> 'reason' = 'invalid_contract' THEN RETURN keys = ARRAY['definition', 'kind', 'reason'] AND orbit.test_definition_ref_is_sound(o -> 'definition'); END IF;
  IF o ->> 'reason' = 'too_large' THEN
    RETURN keys = ARRAY['kind', 'limit', 'reason'] AND jsonb_typeof(o -> 'limit') = 'string' AND (o ->> 'limit') IN ('text', 'properties');
  END IF;
  IF o ->> 'reason' <> 'invalid_value' OR keys <> ARRAY['issues', 'kind', 'reason', 'total'] THEN RETURN false; END IF;
  IF jsonb_typeof(o -> 'issues') IS DISTINCT FROM 'array' OR jsonb_typeof(o -> 'total') IS DISTINCT FROM 'number' THEN RETURN false; END IF;
  IF jsonb_array_length(o -> 'issues') > 200 OR (o ->> 'total') !~ '^[1-9][0-9]{0,8}$' THEN RETURN false; END IF;
  IF (o ->> 'total')::integer < jsonb_array_length(o -> 'issues') THEN RETURN false; END IF;
  FOR issue IN SELECT value FROM jsonb_array_elements(o -> 'issues') LOOP
    shape := orbit.test_keys(issue);
    IF shape IS NULL OR jsonb_typeof(issue -> 'problem') IS DISTINCT FROM 'string' OR NOT orbit.test_path_is_sound(issue -> 'path') THEN RETURN false; END IF;
    IF issue ->> 'problem' = 'unexpected' THEN
      IF shape <> ARRAY['path', 'problem'] THEN RETURN false; END IF;
    ELSIF issue ->> 'problem' = 'not_an_object' THEN
      IF shape <> ARRAY['actual', 'path', 'problem'] OR jsonb_typeof(issue -> 'actual') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    ELSIF issue ->> 'problem' = 'missing' THEN
      IF shape <> ARRAY['expected', 'path', 'problem'] OR jsonb_typeof(issue -> 'expected') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    ELSIF issue ->> 'problem' = 'wrong_type' THEN
      IF shape <> ARRAY['actual', 'expected', 'path', 'problem'] OR jsonb_typeof(issue -> 'expected') IS DISTINCT FROM 'string' OR jsonb_typeof(issue -> 'actual') IS DISTINCT FROM 'string' THEN RETURN false; END IF;
    ELSE
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END
$$;

-- For an expected refusal for invalid_value: whether each expected reason occurred, one flag per reason
-- of the revision's expectation (1..50 of them), in its order: [true, false, ...].
CREATE FUNCTION orbit.test_expected_met_is_sound(m jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(m) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(m) NOT BETWEEN 1 AND 50 THEN RETURN false; END IF;
  RETURN NOT EXISTS (SELECT 1 FROM jsonb_array_elements(m) f WHERE jsonb_typeof(f) IS DISTINCT FROM 'boolean');
END
$$;

-- A frozen composition, as Orbit's model writes one (as an Execution's): a list of 1..100 steps, its
-- Input supplied by a Test case.
CREATE FUNCTION orbit.test_composition_is_sound(c jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF jsonb_typeof(c) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(c) NOT BETWEEN 1 AND 100 THEN RETURN false; END IF;
  RETURN coalesce(jsonb_path_exists(c, '$[*] ? (@.kind == "input" && @.source == "test_case")'), false);
END
$$;

-- Whether a row was written by this very transaction, at its top level: the row's xmin is the
-- transaction's own id (the low 32 bits of its full id). Never a coincidence of timestamps.
CREATE FUNCTION orbit.test_written_by_this_transaction(row_xmin xid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(row_xmin::text = (pg_current_xact_id()::text::bigint % 4294967296)::text, false)
$$;

CREATE TABLE orbit.test_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  -- The whole Test suite, or one Test case.
  scope text NOT NULL CONSTRAINT test_runs_scope CHECK (scope IN ('suite', 'case')),
  -- The revision of the Workflow's saved draft that was challenged, and its name then.
  workflow_revision integer NOT NULL CONSTRAINT test_runs_workflow_revision CHECK (workflow_revision >= 1),
  workflow_name text NOT NULL CONSTRAINT test_runs_workflow_name CHECK (char_length(workflow_name) BETWEEN 1 AND 200),
  -- The frozen composition challenged, as Orbit's model writes it (as an Execution's), its Input supplied by a Test case.
  composition jsonb NOT NULL CONSTRAINT test_runs_composition CHECK (orbit.test_composition_is_sound(composition)),
  -- How many Test cases it set out to run: at least one; a single-case run exactly one. A backstop
  -- above the server's own limit on one run.
  intended integer NOT NULL CONSTRAINT test_runs_intended CHECK (intended BETWEEN 1 AND 1000 AND (scope = 'suite' OR intended = 1)),
  started_by uuid NOT NULL REFERENCES orbit.users (id),
  started_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT test_runs_workspace_identity UNIQUE (workspace_id, id),
  CONSTRAINT test_runs_workflow_identity UNIQUE (workspace_id, workflow_id, id),
  CONSTRAINT test_runs_workflow FOREIGN KEY (workspace_id, workflow_id) REFERENCES orbit.workflows (workspace_id, id)
);
CREATE INDEX test_runs_workflow_idx ON orbit.test_runs (workspace_id, workflow_id, started_at DESC, id);

CREATE TABLE orbit.test_results (
  test_run_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  -- Its place in the run: 1..intended.
  position integer NOT NULL CONSTRAINT test_results_position CHECK (position >= 1),
  test_case_id uuid NOT NULL,
  test_case_revision integer NOT NULL,
  verdict text NOT NULL CONSTRAINT test_results_verdict CHECK (verdict IN ('passed', 'failed', 'not_run')),
  observed jsonb NOT NULL CONSTRAINT test_results_observed CHECK (orbit.test_observation_is_sound(observed)),
  expected_met jsonb CONSTRAINT test_results_expected_met CHECK (expected_met IS NULL OR orbit.test_expected_met_is_sound(expected_met)),
  execution_id uuid,
  PRIMARY KEY (test_run_id, position),
  CONSTRAINT test_results_once_per_run UNIQUE (test_run_id, test_case_id),
  CONSTRAINT test_results_execution_once UNIQUE (execution_id),
  -- An Execution exactly when the boundary accepted the Input and a run happened.
  CONSTRAINT test_results_execution_when_executed CHECK ((observed ->> 'kind' IS NOT DISTINCT FROM 'executed') = (execution_id IS NOT NULL)),
  CONSTRAINT test_results_run FOREIGN KEY (workspace_id, workflow_id, test_run_id) REFERENCES orbit.test_runs (workspace_id, workflow_id, id),
  CONSTRAINT test_results_test_case FOREIGN KEY (workspace_id, workflow_id, test_case_id) REFERENCES orbit.test_cases (workspace_id, workflow_id, id),
  CONSTRAINT test_results_test_case_revision FOREIGN KEY (test_case_id, test_case_revision) REFERENCES orbit.test_case_revisions (test_case_id, revision),
  CONSTRAINT test_results_execution FOREIGN KEY (workspace_id, workflow_id, execution_id) REFERENCES orbit.executions (workspace_id, workflow_id, id)
);
CREATE INDEX test_results_test_case_idx ON orbit.test_results (workspace_id, test_case_id);

-- The database's time: a run started when the transaction that ran it began.
CREATE FUNCTION orbit.test_runs_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.started_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER test_runs_record BEFORE INSERT ON orbit.test_runs
  FOR EACH ROW EXECUTE FUNCTION orbit.test_runs_record();

-- A result is true to its run, its Test case revision and what it observed, or it isn't recorded.
-- (It runs before the table's CHECKs, so it first refuses anything unsound itself, and reasons only
-- about sound shapes.)
CREATE FUNCTION orbit.test_results_are_true() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  run orbit.test_runs%ROWTYPE;
  run_xmin xid;
  rev orbit.test_case_revisions%ROWTYPE;
  ex orbit.executions%ROWTYPE;
  ex_xmin xid;
  o jsonb := NEW.observed;
  e jsonb;
  input_expects jsonb;
  written_for jsonb;
  expected jsonb;
  is_value_refusal boolean;
  complete boolean;
  kept boolean;
  met boolean;
  all_met boolean := true;
  verdict text;
BEGIN
  IF NOT orbit.test_observation_is_sound(o) THEN
    RAISE EXCEPTION 'A Test result''s observation isn''t one Orbit records' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.expected_met IS NOT NULL AND NOT orbit.test_expected_met_is_sound(NEW.expected_met) THEN
    RAISE EXCEPTION 'A Test result''s expected reasons aren''t one flag per reason' USING ERRCODE = 'check_violation';
  END IF;

  SELECT r.xmin INTO run_xmin FROM orbit.test_runs r WHERE r.id = NEW.test_run_id AND r.workspace_id = NEW.workspace_id AND r.workflow_id = NEW.workflow_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test run % isn''t this Workflow''s', NEW.test_run_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT * INTO run FROM orbit.test_runs r WHERE r.id = NEW.test_run_id;
  -- Recorded by the transaction that recorded its run: never added to a run afterwards.
  IF NOT orbit.test_written_by_this_transaction(run_xmin) THEN
    RAISE EXCEPTION 'Test run % is recorded: results can''t be added to it', run.id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NEW.position > run.intended THEN
    RAISE EXCEPTION 'Test run % set out to run % Test cases: there''s no place %', run.id, run.intended, NEW.position USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- The exact revision that ran: the Test case's current one, as this transaction sees it.
  SELECT * INTO rev FROM orbit.test_case_revisions r WHERE r.test_case_id = NEW.test_case_id AND r.revision = NEW.test_case_revision AND r.workspace_id = NEW.workspace_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test case % has no revision % here', NEW.test_case_id, NEW.test_case_revision USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM orbit.test_case_revisions r WHERE r.test_case_id = NEW.test_case_id AND r.revision > NEW.test_case_revision) THEN
    RAISE EXCEPTION 'Revision % of test case % isn''t its current one', NEW.test_case_revision, NEW.test_case_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  e := rev.expectation;

  -- Written for the version the challenged Input expects, or said not to be.
  SELECT s -> 'expects' INTO input_expects FROM jsonb_array_elements(run.composition) s WHERE s ->> 'kind' = 'input' LIMIT 1;
  written_for := jsonb_build_object('id', rev.input_definition_id::text, 'version', rev.input_definition_version);
  IF o ->> 'kind' = 'input_mismatch' THEN
    IF input_expects IS NOT DISTINCT FROM written_for OR o -> 'expected' IS DISTINCT FROM input_expects OR o -> 'actual' IS DISTINCT FROM written_for THEN
      RAISE EXCEPTION 'Test case % (revision %) fits the challenged Input as it is: it isn''t a mismatch', NEW.test_case_id, NEW.test_case_revision USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSIF input_expects IS DISTINCT FROM written_for THEN
    RAISE EXCEPTION 'Test case % (revision %) was written for another version than the challenged Input expects: it can''t have been judged', NEW.test_case_id, NEW.test_case_revision USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- Couldn't run: never passed or failed.
  IF o ->> 'kind' = 'input_mismatch' OR (o ->> 'kind' = 'refused' AND o ->> 'reason' IN ('not_found', 'invalid_contract')) THEN
    IF NEW.verdict IS DISTINCT FROM 'not_run' OR NEW.expected_met IS NOT NULL THEN
      RAISE EXCEPTION 'A Test case that couldn''t run has no verdict but not_run' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;

  -- A linked Execution is this run's: recorded by this transaction, of its Workflow, revision, composition and person, with the outcome observed.
  IF o ->> 'kind' = 'executed' THEN
    SELECT x.xmin INTO ex_xmin FROM orbit.executions x WHERE x.id = NEW.execution_id;
    SELECT * INTO ex FROM orbit.executions x WHERE x.id = NEW.execution_id;
    IF NOT FOUND OR NOT orbit.test_written_by_this_transaction(ex_xmin)
       OR ex.workspace_id IS DISTINCT FROM run.workspace_id OR ex.workflow_id IS DISTINCT FROM run.workflow_id OR ex.workflow_revision IS DISTINCT FROM run.workflow_revision
       OR ex.composition IS DISTINCT FROM run.composition OR ex.started_by IS DISTINCT FROM run.started_by OR ex.outcome IS DISTINCT FROM o ->> 'outcome' THEN
      RAISE EXCEPTION 'Execution % isn''t one this test run made of what it challenged', NEW.execution_id USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;

  -- The verdict the expectation and the observation give.
  IF e ->> 'kind' = 'succeeds' THEN
    IF NEW.expected_met IS NOT NULL THEN
      RAISE EXCEPTION 'An expected success has no expected reasons' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    verdict := CASE WHEN o = '{"kind": "executed", "outcome": "succeeded"}'::jsonb THEN 'passed' ELSE 'failed' END;
  ELSIF e ->> 'reason' = 'too_large' THEN
    IF NEW.expected_met IS NOT NULL THEN
      RAISE EXCEPTION 'An expected refusal for size has no expected reasons' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    verdict := CASE WHEN o ->> 'kind' = 'refused' AND o ->> 'reason' = 'too_large' AND o ->> 'limit' = e ->> 'limit' THEN 'passed' ELSE 'failed' END;
  ELSE
    -- invalid_value: a flag for every expected reason, in order; passed when all occurred.
    IF NEW.expected_met IS NULL OR jsonb_array_length(NEW.expected_met) <> jsonb_array_length(e -> 'issues') THEN
      RAISE EXCEPTION 'An expected refusal says, for every reason it expects, whether it occurred' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    is_value_refusal := o ->> 'kind' = 'refused' AND o ->> 'reason' = 'invalid_value';
    complete := is_value_refusal AND (o ->> 'total')::integer = jsonb_array_length(o -> 'issues');
    FOR i IN 0 .. jsonb_array_length(e -> 'issues') - 1 LOOP
      expected := e -> 'issues' -> i;
      met := (NEW.expected_met ->> i)::boolean;
      kept := is_value_refusal AND EXISTS (SELECT 1 FROM jsonb_array_elements(o -> 'issues') a WHERE a -> 'problem' = expected -> 'problem' AND a -> 'path' = expected -> 'path');
      -- It occurred only in a refusal for what the Value is; when it's among the reasons kept it did;
      -- and when every reason was kept, it occurred only if it's among them.
      IF (met AND NOT is_value_refusal) OR (kept AND NOT met) OR (complete AND met AND NOT kept) THEN
        RAISE EXCEPTION 'Whether expected reason % occurred isn''t what was observed', i + 1 USING ERRCODE = 'integrity_constraint_violation';
      END IF;
      all_met := all_met AND met;
    END LOOP;
    verdict := CASE WHEN is_value_refusal AND all_met THEN 'passed' ELSE 'failed' END;
  END IF;
  IF NEW.verdict IS DISTINCT FROM verdict THEN
    RAISE EXCEPTION 'Test case % (revision %) %: its verdict is %, not %', NEW.test_case_id, NEW.test_case_revision,
      CASE WHEN verdict = 'passed' THEN 'met its expectation' ELSE 'didn''t meet its expectation' END, verdict, NEW.verdict
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER test_results_are_true BEFORE INSERT ON orbit.test_results
  FOR EACH ROW EXECUTE FUNCTION orbit.test_results_are_true();

-- A run has a result for every Test case it set out to run, 1..n: checked at commit.
CREATE FUNCTION orbit.test_runs_are_complete() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  results integer;
BEGIN
  SELECT count(*) INTO results FROM orbit.test_results r WHERE r.test_run_id = NEW.id;
  IF results <> NEW.intended THEN
    RAISE EXCEPTION 'Test run % set out to run % Test cases, and has % results', NEW.id, NEW.intended, results
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER test_runs_are_complete AFTER INSERT ON orbit.test_runs
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.test_runs_are_complete();

-- An Execution whose Input a Test case supplied exists only as that Test case's result: checked at
-- commit. Every other Execution (given by hand) is untouched by this.
CREATE FUNCTION orbit.executions_from_tests_are_results() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(jsonb_path_exists(NEW.composition, '$[*] ? (@.kind == "input" && @.source == "test_case")'), false)
     AND NOT EXISTS (SELECT 1 FROM orbit.test_results r WHERE r.execution_id = NEW.id) THEN
    RAISE EXCEPTION 'Execution % ran a Test case''s Input, and no Test result records it', NEW.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER executions_from_tests_are_results AFTER INSERT ON orbit.executions
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.executions_from_tests_are_results();

-- Runs and results are forever: no change and no deletion, whoever asks.
CREATE FUNCTION orbit.test_runs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'test_runs' THEN
    RAISE EXCEPTION 'Test run % is recorded: it can''t be changed or deleted', OLD.id
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RAISE EXCEPTION 'Result % of test run % is recorded: it can''t be changed or deleted', OLD.position, OLD.test_run_id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER test_runs_immutable BEFORE UPDATE OR DELETE ON orbit.test_runs
  FOR EACH ROW EXECUTE FUNCTION orbit.test_runs_immutable();
CREATE TRIGGER test_results_immutable BEFORE UPDATE OR DELETE ON orbit.test_results
  FOR EACH ROW EXECUTE FUNCTION orbit.test_runs_immutable();

-- Least privilege: read, and record with only what isn't the database's to decide. Never an identity
-- or a time; never a change.
REVOKE ALL ON orbit.test_runs, orbit.test_results FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.test_keys(jsonb), orbit.test_definition_ref_is_sound(jsonb), orbit.test_path_is_sound(jsonb),
  orbit.test_observation_is_sound(jsonb), orbit.test_expected_met_is_sound(jsonb), orbit.test_composition_is_sound(jsonb), orbit.test_written_by_this_transaction(xid),
  orbit.test_runs_record(), orbit.test_results_are_true(), orbit.test_runs_are_complete(), orbit.executions_from_tests_are_results(),
  orbit.test_runs_immutable() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION orbit.test_keys(jsonb), orbit.test_definition_ref_is_sound(jsonb), orbit.test_path_is_sound(jsonb),
  orbit.test_observation_is_sound(jsonb), orbit.test_expected_met_is_sound(jsonb), orbit.test_composition_is_sound(jsonb), orbit.test_written_by_this_transaction(xid) TO orbit_app;
GRANT SELECT ON orbit.test_runs, orbit.test_results TO orbit_app;
GRANT INSERT (workspace_id, workflow_id, scope, workflow_revision, workflow_name, composition, intended, started_by) ON orbit.test_runs TO orbit_app;
GRANT INSERT (test_run_id, workspace_id, workflow_id, position, test_case_id, test_case_revision, verdict, observed, expected_met, execution_id)
  ON orbit.test_results TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.test_runs, orbit.test_results FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION orbit.test_keys(jsonb), orbit.test_definition_ref_is_sound(jsonb), orbit.test_path_is_sound(jsonb), orbit.test_observation_is_sound(jsonb), orbit.test_expected_met_is_sound(jsonb), orbit.test_composition_is_sound(jsonb), orbit.test_written_by_this_transaction(xid) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
