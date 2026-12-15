-- Test cases (Mission 9.3.2): a Workflow's Test suite is its Test cases, each a permanent identity with
-- immutable revisions. A revision is what a person states about the Workflow (what we're testing, what
-- we're giving it, what should happen), never evidence: nothing here runs, and nothing here says that
-- anything happened. Additive: nothing existing changes, and the application already deployed never
-- reads or writes these tables. The domain: docs/domain/test-cases.md.
--
-- Two tables, two kinds of fact (as Knowledge's, 017):
--   * orbit.test_cases is the identity: a server-issued id, the workspace and the Workflow it belongs
--     to, and who made it when. Permanent: no one can change or delete it.
--   * orbit.test_case_revisions is each saved revision, numbered 1, 2, 3, ... per Test case: its name,
--     its Input (an exact Definition version and a Value) and its expectation, who saved it and when.
--     The current revision is the latest. Revisions are never changed or deleted, so what was expected
--     when a Test case was challenged can always be said exactly, later, without evidence ever holding
--     a Value.
-- A Test suite has no table: it's the Workflow's Test cases. And nothing here touches a Workflow's
-- draft: saving a Test case never changes a Workflow's composition or its revision.
--
-- Invariants the database holds, whatever code writes:
--   * A Test case, its Workflow, its revisions and the Definition version each revision's Input names
--     all belong to one workspace (composite foreign keys): nothing is filed under, or pinned to,
--     another workspace's.
--   * The Input names an exact Definition version that exists (a foreign key): never "the latest", and
--     never upgraded. A Workflow whose Input changes keeps its Test cases exactly as they were.
--   * A Test case exists only with its first revision: checked at commit (deferred), so both land
--     together or not at all.
--   * Revisions follow each other: revision n only after n - 1 (1 first), with no gaps or repeats. Two
--     saves of the same next revision at once collide on the primary key: the second waits for the
--     first, then is refused (Orbit's server answers it as a stale save).
--   * A revision records something new: one with exactly the previous revision's name, Input and
--     expectation is refused (jsonb equality: whitespace and key order are never information).
--   * Identities and revisions are immutable and never deleted, by anyone.
--   * Identities and times are the database's: orbit_app can't choose an id or a timestamp.
--   * A name is 1-64 characters, trimmed, with no control characters.
--   * A Value is any JSON (deliberately invalid Values are what some Test cases are for), at most
--     512 KiB as jsonb text: a backstop, above the server's own bound (256 KiB of compact JSON), which
--     is itself above the execution boundary's, so "too large" can be expected.
--   * An expectation is exactly one of what Orbit's boundary can say (test_case_expectation_is_sound):
--       {"kind":"succeeds"}
--       {"kind":"refused","reason":"invalid_value","issues":[{"problem":…,"path":[…]}, …]}  1-50 issues,
--         each problem one of missing, unexpected, wrong_type, not_an_object; a path of property names
--         (1-16; none for not_an_object); no issue twice
--       {"kind":"refused","reason":"too_large","limit":"text"|"properties"}
--     with nothing else in it, at most 1 MiB as jsonb text (a backstop, above the server's own bound
--     of 512 KiB of compact JSON). A missing or null kind, or any other shape, is refused: the check
--     is false, never unknown.
--     A path's names are of two kinds, as the boundary reports them. A property of the Definition
--     (every name of a missing or wrong_type place, and those leading to an unexpected property)
--     follows Definitions' naming rule: never empty, no whitespace around it. The unexpected property
--     itself is a key of the Value, whatever it is: empty, only spaces, a line break. Any key a Value
--     can hold can be expected exactly.
--
-- What the database does NOT decide: who may make or change a Test case (whoever may change the
-- Workflow's draft: its maker while they belong, the owner and stewards; every member may read), or
-- which revision a save started from. Orbit's server owns both (server/utils/testCases.ts), checked
-- before and inside the statement that writes.
--
-- Deletion, retirement and archiving: there are none, as for Definitions, Workflows and Knowledge. No
-- ON DELETE CASCADE from a workspace, a Workflow or an account. Test data is illustrative and visible
-- to the workspace; every revision keeps it.

CREATE FUNCTION orbit.test_case_expectation_is_sound(e jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  issue jsonb;
  name text;
  names integer;
  seen text[] := '{}';
  keys text[];
  -- Whitespace as Definitions' naming rule means it (JavaScript's \s: its white space and line
  -- terminators), as code points: tab, line feed, vertical tab, form feed, carriage return, space,
  -- U+00A0, U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF. Compared as numbers
  -- (ascii(): a character's code point in UTF8), never made into characters, so the check never fails
  -- in a database whose encoding couldn't hold them.
  ws CONSTANT integer[] := ARRAY[9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202,
    8232, 8233, 8239, 8287, 12288, 65279];
BEGIN
  IF e IS NULL OR jsonb_typeof(e) IS DISTINCT FROM 'object' OR jsonb_typeof(e -> 'kind') IS DISTINCT FROM 'string' THEN
    RETURN false;
  END IF;
  IF octet_length(e::text) > 1048576 THEN
    RETURN false;
  END IF;
  IF e ->> 'kind' = 'succeeds' THEN
    RETURN e = '{"kind": "succeeds"}'::jsonb;
  END IF;
  IF e ->> 'kind' <> 'refused' OR jsonb_typeof(e -> 'reason') IS DISTINCT FROM 'string' THEN
    RETURN false;
  END IF;
  SELECT array_agg(k ORDER BY k) INTO keys FROM jsonb_object_keys(e) k;
  IF e ->> 'reason' = 'too_large' THEN
    RETURN keys = ARRAY['kind', 'limit', 'reason']
      AND jsonb_typeof(e -> 'limit') = 'string' AND e ->> 'limit' IN ('text', 'properties');
  END IF;
  IF e ->> 'reason' <> 'invalid_value' OR keys IS DISTINCT FROM ARRAY['issues', 'kind', 'reason'] THEN
    RETURN false;
  END IF;
  IF jsonb_typeof(e -> 'issues') IS DISTINCT FROM 'array' OR jsonb_array_length(e -> 'issues') NOT BETWEEN 1 AND 50 THEN
    RETURN false;
  END IF;
  FOR issue IN SELECT value FROM jsonb_array_elements(e -> 'issues') LOOP
    IF jsonb_typeof(issue) IS DISTINCT FROM 'object' THEN
      RETURN false;
    END IF;
    SELECT array_agg(k ORDER BY k) INTO keys FROM jsonb_object_keys(issue) k;
    IF keys IS DISTINCT FROM ARRAY['path', 'problem']
       OR jsonb_typeof(issue -> 'problem') IS DISTINCT FROM 'string'
       OR NOT (issue ->> 'problem' IN ('missing', 'unexpected', 'wrong_type', 'not_an_object'))
       OR jsonb_typeof(issue -> 'path') IS DISTINCT FROM 'array' THEN
      RETURN false;
    END IF;
    names := jsonb_array_length(issue -> 'path');
    IF issue ->> 'problem' = 'not_an_object' THEN
      IF names <> 0 THEN RETURN false; END IF;
    ELSIF names NOT BETWEEN 1 AND 16 THEN
      RETURN false;
    END IF;
    FOR i IN 0 .. names - 1 LOOP
      IF jsonb_typeof(issue -> 'path' -> i) IS DISTINCT FROM 'string' THEN RETURN false; END IF;
      name := issue -> 'path' ->> i;
      -- Every name is a Definition's property, by its naming rule (never empty, no whitespace around
      -- it), except an unexpected property's own: a key of the Value, whatever it is.
      IF NOT (issue ->> 'problem' = 'unexpected' AND i = names - 1)
         AND (name = '' OR ascii(left(name, 1)) = ANY (ws) OR ascii(right(name, 1)) = ANY (ws)) THEN
        RETURN false;
      END IF;
    END LOOP;
    IF issue::text = ANY (seen) THEN RETURN false; END IF;
    seen := seen || issue::text;
  END LOOP;
  RETURN true;
END
$$;

CREATE TABLE orbit.test_cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT test_cases_workspace_identity UNIQUE (workspace_id, id),
  CONSTRAINT test_cases_workflow FOREIGN KEY (workspace_id, workflow_id) REFERENCES orbit.workflows (workspace_id, id)
);
CREATE INDEX test_cases_workflow_idx ON orbit.test_cases (workspace_id, workflow_id, created_at);

CREATE TABLE orbit.test_case_revisions (
  test_case_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  revision integer NOT NULL CONSTRAINT test_case_revisions_revision CHECK (revision >= 1),
  name text NOT NULL CONSTRAINT test_case_revisions_name
    CHECK (char_length(name) BETWEEN 1 AND 64 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
  input_definition_id uuid NOT NULL,
  input_definition_version integer NOT NULL,
  input_value jsonb NOT NULL CONSTRAINT test_case_revisions_input_value CHECK (octet_length(input_value::text) <= 524288),
  expectation jsonb NOT NULL CONSTRAINT test_case_revisions_expectation CHECK (orbit.test_case_expectation_is_sound(expectation)),
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (test_case_id, revision),
  CONSTRAINT test_case_revisions_test_case FOREIGN KEY (workspace_id, test_case_id) REFERENCES orbit.test_cases (workspace_id, id),
  CONSTRAINT test_case_revisions_input_definition FOREIGN KEY (workspace_id, input_definition_id, input_definition_version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version)
);
CREATE INDEX test_case_revisions_workspace_idx ON orbit.test_case_revisions (workspace_id, test_case_id, revision DESC);

-- Revisions follow each other, each records something new, and the time of each is the database's.
CREATE FUNCTION orbit.test_case_revisions_in_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous orbit.test_case_revisions%ROWTYPE;
BEGIN
  SELECT * INTO previous FROM orbit.test_case_revisions r WHERE r.test_case_id = NEW.test_case_id ORDER BY r.revision DESC LIMIT 1;
  IF NEW.revision <> coalesce(previous.revision, 0) + 1 THEN
    RAISE EXCEPTION 'Test case % can''t have revision % now: the next revision is %', NEW.test_case_id, NEW.revision, coalesce(previous.revision, 0) + 1
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF previous.revision IS NOT NULL
     AND NEW.name = previous.name
     AND NEW.input_definition_id = previous.input_definition_id AND NEW.input_definition_version = previous.input_definition_version
     AND NEW.input_value = previous.input_value AND NEW.expectation = previous.expectation THEN
    RAISE EXCEPTION 'Revision % of test case % would change nothing', NEW.revision, NEW.test_case_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER test_case_revisions_in_sequence BEFORE INSERT ON orbit.test_case_revisions
  FOR EACH ROW EXECUTE FUNCTION orbit.test_case_revisions_in_sequence();

-- Identities and revisions are forever: no change and no deletion, whoever asks.
CREATE FUNCTION orbit.test_cases_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'test_cases' THEN
    RAISE EXCEPTION 'Test case % is permanent: it can''t be changed or deleted', OLD.id
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  RAISE EXCEPTION 'Revision % of test case % is saved: it can''t be changed or deleted', OLD.revision, OLD.test_case_id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER test_cases_immutable BEFORE UPDATE OR DELETE ON orbit.test_cases
  FOR EACH ROW EXECUTE FUNCTION orbit.test_cases_immutable();
CREATE TRIGGER test_case_revisions_immutable BEFORE UPDATE OR DELETE ON orbit.test_case_revisions
  FOR EACH ROW EXECUTE FUNCTION orbit.test_cases_immutable();

-- A Test case exists only with its first revision: checked at commit, so both land together.
CREATE FUNCTION orbit.test_cases_have_a_first_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orbit.test_case_revisions r WHERE r.test_case_id = NEW.id AND r.revision = 1) THEN
    RAISE EXCEPTION 'Test case % was made without its first revision', NEW.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER test_cases_have_a_first_revision AFTER INSERT ON orbit.test_cases
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.test_cases_have_a_first_revision();

-- Least privilege: read, and create with only what isn't the database's to decide. No updates or
-- deletes of either table: a change is a new revision.
REVOKE ALL ON orbit.test_cases, orbit.test_case_revisions FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.test_case_revisions_in_sequence(), orbit.test_cases_immutable(), orbit.test_cases_have_a_first_revision(), orbit.test_case_expectation_is_sound(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION orbit.test_case_expectation_is_sound(jsonb) TO orbit_app;
GRANT SELECT ON orbit.test_cases, orbit.test_case_revisions TO orbit_app;
GRANT INSERT (workspace_id, workflow_id, created_by) ON orbit.test_cases TO orbit_app;
GRANT INSERT (test_case_id, workspace_id, revision, name, input_definition_id, input_definition_version, input_value, expectation, created_by)
  ON orbit.test_case_revisions TO orbit_app;
-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.test_cases, orbit.test_case_revisions FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION orbit.test_case_expectation_is_sound(jsonb) FROM %I', r);
    END IF;
  END LOOP;
END
$$;
