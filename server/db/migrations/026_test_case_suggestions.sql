-- Test case suggestions (Mission 10.2): a person's connected assistant may prepare Test cases for a
-- Workflow, for that person to review in Orbit. A suggestion is not a Test case: it isn't in any Test
-- suite, nothing runs it, and nothing records it as tested. It waits, privately, for its person, who adds
-- it to the suite through Orbit's ordinary Test case editor (that makes the Test case, as theirs) or
-- dismisses it. Additive: nothing existing changes, and the application already deployed never reads or
-- writes what's new here. The domain: docs/domain/assistant-authority.md and docs/domain/test-cases.md.
--
-- Three parts:
--   1. Suggest Test cases, a capability of a new class (suggestions): only the policy's capability CHECK
--      gains the value, as 016, 018 and 025 did. Disabled by default, as every capability: no policy row,
--      no permission. Only the workspace's owner permits it (server/utils/authority.ts).
--   2. orbit.assistant_suggestion_consents: the person's own explicit consent, per participation, that
--      their assistant may make suggestions there. Participation covers ordinary reads only, and people
--      were told so when they gave it: no participation in force covers suggestions, so every existing
--      connection gains nothing until its person turns this on. History, as participation's: a consent is
--      given, then ends once (the person turns it off, or the participation it belongs to ends), and
--      never changes otherwise. Times are the database's.
--   3. orbit.test_case_suggestions: the suggestions waiting for their person. Apart from Test cases on
--      purpose: nothing that reads a suite, runs one or judges one reads this table, so a suggestion can't
--      be run, counted or judged. It holds what a Test case revision holds (a name, an Input: an exact
--      Definition version and a Value, and an expectation), checked as a revision is, plus whom it's for,
--      which participation made it, and what the Workflow's Input started with when it was made (so a
--      later change can be explained at review; the suggestion itself is never retargeted).
--
-- Invariants the database holds for suggestions, whatever code writes:
--   * A suggestion, its Workflow and the Definition version its Input names belong to one workspace
--     (composite foreign keys).
--   * It is made under its person's membership of that workspace, and by a participation of theirs there
--     that is in force with a suggestion consent in force (checked when it's made).
--   * Never changed: a suggestion is kept exactly as made until it's added to the suite or dismissed
--     (deleted), or its person's membership ends (deleted with it). Edits happen in the editor, and only
--     what the person adds becomes a Test case.
--   * At most 20 wait for one person in one Workflow, and never two identical ones (the same name, Input
--     and expectation; jsonb equality, as revisions compare): checked under a transaction-scoped advisory
--     lock per person and Workflow, so concurrent makers take turns and a retry finds the first.
--   * A name is 1-64 characters, trimmed, with no control characters. A Value and an expectation are at
--     most 128 KiB together as jsonb text: a backstop above the server's own bound (64 KiB of compact JSON
--     for the whole suggestion). The expectation is one Orbit's boundary can say (023's check).
--   * Its identity and time are the database's.
--
-- What the database does NOT decide: whether the workspace permits suggestions now, whether the
-- connection is live, and whether the person may write this Workflow's Test cases. Orbit's server owns
-- those (server/utils/testCaseSuggestions.ts), checked before and inside the statement that writes.
--
-- Safe to apply before the code that uses it is deployed: the running app never writes the new capability
-- value or the new tables, and every existing row already satisfies the wider CHECK.

-- 1. The capability.
ALTER TABLE orbit.workspace_assistant_policies DROP CONSTRAINT workspace_assistant_policies_capability_check;
ALTER TABLE orbit.workspace_assistant_policies ADD CONSTRAINT workspace_assistant_policies_capability_check
  CHECK (capability IN ('read_definitions', 'read_features', 'read_knowledge', 'read_workflows', 'suggest_test_cases'));

-- 2. The person's consent to suggestions, per participation.
CREATE TABLE orbit.assistant_suggestion_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participation_id uuid NOT NULL REFERENCES orbit.assistant_workspace_participations (id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IN ('revoked', 'participation_ended')),
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL))
);
-- At most one consent in force per participation.
CREATE UNIQUE INDEX assistant_suggestion_consents_in_force ON orbit.assistant_suggestion_consents (participation_id) WHERE ended_at IS NULL;

-- Given only for a participation in force. Times are the database's.
CREATE FUNCTION orbit.assistant_suggestion_consent_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orbit.assistant_workspace_participations a WHERE a.id = NEW.participation_id AND a.ended_at IS NULL) THEN
    RAISE EXCEPTION 'A suggestion consent needs a workspace participation in force'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.granted_at := now();
  NEW.ended_at := NULL;
  NEW.ended_reason := NULL;
  RETURN NEW;
END
$$;
CREATE TRIGGER assistant_suggestion_consent_check BEFORE INSERT ON orbit.assistant_suggestion_consents
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_suggestion_consent_check();

-- History is fixed: a consent only ever ends, once; what it named never changes.
CREATE FUNCTION orbit.assistant_suggestion_consent_only_ends() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ended_at IS NOT NULL THEN
    RAISE EXCEPTION 'Suggestion consent % has ended; its history can''t change', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF (NEW.participation_id, NEW.granted_at) IS DISTINCT FROM (OLD.participation_id, OLD.granted_at) THEN
    RAISE EXCEPTION 'Suggestion consent % can only end', OLD.id USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF NEW.ended_at IS NOT NULL THEN NEW.ended_at := now(); END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER assistant_suggestion_consent_only_ends BEFORE UPDATE ON orbit.assistant_suggestion_consents
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_suggestion_consent_only_ends();

-- A participation ending (turned off, membership or connection ended) ends its suggestion consent, in the
-- same transaction, whatever code caused it.
CREATE FUNCTION orbit.assistant_suggestion_consent_end() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE orbit.assistant_suggestion_consents SET ended_at = now(), ended_reason = 'participation_ended'
   WHERE participation_id = NEW.id AND ended_at IS NULL;
  RETURN NULL;
END
$$;
CREATE TRIGGER assistant_suggestion_consent_participation_ended AFTER UPDATE OF ended_at ON orbit.assistant_workspace_participations
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) EXECUTE FUNCTION orbit.assistant_suggestion_consent_end();

-- 3. The suggestions waiting for their person.
CREATE TABLE orbit.test_case_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  workflow_id uuid NOT NULL,
  -- Whom it's for: the person whose assistant made it, under this membership (it goes when that ends).
  user_id uuid NOT NULL REFERENCES orbit.users (id),
  membership_id uuid NOT NULL REFERENCES orbit.memberships (id) ON DELETE CASCADE,
  -- The participation (so the connection, the assistant) that made it.
  participation_id uuid NOT NULL REFERENCES orbit.assistant_workspace_participations (id) ON DELETE CASCADE,
  name text NOT NULL CONSTRAINT test_case_suggestions_name
    CHECK (char_length(name) BETWEEN 1 AND 64 AND name = btrim(name) AND name !~ '[[:cntrl:]]'),
  input_definition_id uuid NOT NULL,
  input_definition_version integer NOT NULL,
  input_value jsonb NOT NULL,
  expectation jsonb NOT NULL CONSTRAINT test_case_suggestions_expectation CHECK (orbit.test_case_expectation_is_sound(expectation)),
  -- What the Workflow's Input started with when it was made: a record, not a pin (null: no Definition yet).
  prepared_for_definition_id uuid,
  prepared_for_definition_version integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT test_case_suggestions_size CHECK (octet_length(input_value::text) + octet_length(expectation::text) <= 131072),
  CONSTRAINT test_case_suggestions_prepared_for CHECK (
    (prepared_for_definition_id IS NULL AND prepared_for_definition_version IS NULL)
    OR (prepared_for_definition_id IS NOT NULL AND prepared_for_definition_version >= 1)),
  CONSTRAINT test_case_suggestions_workflow FOREIGN KEY (workspace_id, workflow_id) REFERENCES orbit.workflows (workspace_id, id),
  CONSTRAINT test_case_suggestions_input_definition FOREIGN KEY (workspace_id, input_definition_id, input_definition_version)
    REFERENCES orbit.definition_versions (workspace_id, definition_id, version)
);
CREATE INDEX test_case_suggestions_waiting ON orbit.test_case_suggestions (workspace_id, workflow_id, user_id, created_at);
CREATE INDEX test_case_suggestions_membership ON orbit.test_case_suggestions (membership_id);
CREATE INDEX test_case_suggestions_participation ON orbit.test_case_suggestions (participation_id);

-- Made only as stated above: under its person's membership, by their participation in force there with a
-- suggestion consent in force; at most 20 waiting per person and Workflow, never two identical. Concurrent
-- makers for one person and Workflow take turns (the lock is held until commit), so each sees the others.
CREATE FUNCTION orbit.test_case_suggestions_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM orbit.memberships m
     WHERE m.id = NEW.membership_id AND m.user_id = NEW.user_id AND m.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'A Test case suggestion needs its person''s membership of the workspace'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM orbit.assistant_workspace_participations a
      JOIN orbit.assistant_suggestion_consents s ON s.participation_id = a.id AND s.ended_at IS NULL
     WHERE a.id = NEW.participation_id AND a.ended_at IS NULL
       AND a.user_id = NEW.user_id AND a.workspace_id = NEW.workspace_id AND a.membership_id = NEW.membership_id
  ) THEN
    RAISE EXCEPTION 'A Test case suggestion needs its person''s participation in force, with their consent to suggestions'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('orbit.test-case-suggestions:' || NEW.user_id::text || ':' || NEW.workflow_id::text));
  IF EXISTS (
    SELECT 1 FROM orbit.test_case_suggestions t
     WHERE t.user_id = NEW.user_id AND t.workflow_id = NEW.workflow_id AND t.workspace_id = NEW.workspace_id
       AND t.name = NEW.name AND t.input_definition_id = NEW.input_definition_id AND t.input_definition_version = NEW.input_definition_version
       AND t.input_value = NEW.input_value AND t.expectation = NEW.expectation
  ) THEN
    RAISE EXCEPTION 'That Test case suggestion is already waiting'
      USING ERRCODE = 'unique_violation';
  END IF;
  IF (SELECT count(*) FROM orbit.test_case_suggestions t WHERE t.user_id = NEW.user_id AND t.workflow_id = NEW.workflow_id AND t.workspace_id = NEW.workspace_id) >= 20 THEN
    RAISE EXCEPTION 'At most 20 Test case suggestions wait for one person in one Workflow'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER test_case_suggestions_check BEFORE INSERT ON orbit.test_case_suggestions
  FOR EACH ROW EXECUTE FUNCTION orbit.test_case_suggestions_check();

-- Never changed: added to the suite or dismissed, it's deleted; until then it stays exactly as made.
CREATE FUNCTION orbit.test_case_suggestions_unchanged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Test case suggestion % is kept as it was made: it can''t be changed', OLD.id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER test_case_suggestions_unchanged BEFORE UPDATE ON orbit.test_case_suggestions
  FOR EACH ROW EXECUTE FUNCTION orbit.test_case_suggestions_unchanged();

-- Least privilege. Consents: given and ended, never deleted or rewritten by the app. Suggestions: read,
-- made with only what isn't the database's to decide, and deleted (added to the suite, or dismissed).
REVOKE ALL ON orbit.assistant_suggestion_consents, orbit.test_case_suggestions FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.assistant_suggestion_consent_check(), orbit.assistant_suggestion_consent_only_ends(),
  orbit.assistant_suggestion_consent_end(), orbit.test_case_suggestions_check(), orbit.test_case_suggestions_unchanged() FROM PUBLIC;
GRANT SELECT ON orbit.assistant_suggestion_consents TO orbit_app;
GRANT INSERT (participation_id) ON orbit.assistant_suggestion_consents TO orbit_app;
GRANT UPDATE (ended_at, ended_reason) ON orbit.assistant_suggestion_consents TO orbit_app;
GRANT SELECT, DELETE ON orbit.test_case_suggestions TO orbit_app;
GRANT INSERT (workspace_id, workflow_id, user_id, membership_id, participation_id, name, input_definition_id, input_definition_version,
  input_value, expectation, prepared_for_definition_id, prepared_for_definition_version) ON orbit.test_case_suggestions TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.assistant_suggestion_consents, orbit.test_case_suggestions FROM %I', r);
    END IF;
  END LOOP;
END
$$;
