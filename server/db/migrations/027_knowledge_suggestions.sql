-- Knowledge suggestions (Mission 10.4.2a): a person's connected assistant may prepare a revision of an existing
-- Knowledge document, for that person to review in Orbit. A suggestion is not a revision: no reader, search or
-- history shows it. It waits, privately, for its person, who saves what they choose of it as an ordinary
-- revision, theirs, or dismisses it. Additive: nothing existing changes, and the application already deployed
-- never reads or writes what's new here. The domain: docs/domain/knowledge.md and assistant-authority.md.
--
-- Four parts:
--   1. Suggest Knowledge changes, a capability: only the policy's capability CHECK gains the value, as 016, 018,
--      025 and 026 did. Disabled by default, as every capability: no policy row, no permission.
--   2. orbit.assistant_knowledge_suggestion_consents: the person's own explicit consent, per participation. Apart
--      from 026's consents on purpose: people were told those cover Test cases and nothing else, and the
--      application already deployed reads any of them as exactly that. So no consent in force covers Knowledge,
--      and every existing connection gains nothing until its person updates its access.
--   3. orbit.knowledge_suggestions: the suggestions waiting for their person. Apart from revisions on purpose:
--      nothing that reads Knowledge reads this table. Each holds the whole proposed revision, the exact revision
--      it was prepared from, and why.
--   4. knowledge_revisions.suggested_by: which assistant's suggestion a saved revision came from, for everyone who
--      can read it. Null for every other revision, and for every one saved before. Never the suggestion itself.
--
-- Invariants the database holds, whatever code writes:
--   * A suggestion and the document revision it was prepared from belong to one workspace (foreign keys).
--   * It is made under its person's membership, by a participation of theirs in force with this consent in force.
--     Which assistant made it, and in which deployment, are read from that participation's connection, never
--     taken from the writer. They stay when the connection ends, so the same assistant, connected again, still
--     has one place per document.
--   * At most one waits per assistant, person and document (in a deployment): a unique index. At most 20 wait
--     for one person in one workspace (in a deployment): checked under a transaction-scoped advisory lock.
--   * Never changed: kept exactly as made until it's saved from, dismissed or replaced (deleted each time), or
--     its person's membership ends (deleted with it).
--   * Its title, description and content are what a revision may hold (017's checks).
--   * A revision says it came from an assistant's suggestion only if one, from that assistant, for the person
--     saving it, prepared from the revision before it, is waiting at that moment.
--   * Its identity and time are the database's.
--
-- What the database does NOT decide: whether the workspace permits it now, whether the connection is live,
-- whether the person may write Knowledge here, and that a suggestion saved from is removed with the save.
-- Orbit's server owns those (server/utils/knowledgeSuggestions.ts), in the transaction that writes.
--
-- Safe to apply before the code that uses it is deployed, and needed before it: every existing row already
-- satisfies the wider CHECK, the new column is empty, and the running app names its own columns when it writes.

-- 1. The capability.
ALTER TABLE orbit.workspace_assistant_policies DROP CONSTRAINT workspace_assistant_policies_capability_check;
ALTER TABLE orbit.workspace_assistant_policies ADD CONSTRAINT workspace_assistant_policies_capability_check
  CHECK (capability IN ('read_definitions', 'read_features', 'read_knowledge', 'read_workflows', 'suggest_test_cases', 'suggest_knowledge_changes'));

-- 2. The person's consent to Knowledge suggestions, per participation. History, as 026's: given, then ended once.
CREATE TABLE orbit.assistant_knowledge_suggestion_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  participation_id uuid NOT NULL REFERENCES orbit.assistant_workspace_participations (id) ON DELETE CASCADE,
  granted_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  ended_reason text CHECK (ended_reason IN ('revoked', 'participation_ended')),
  CHECK ((ended_at IS NULL) = (ended_reason IS NULL))
);
CREATE UNIQUE INDEX assistant_knowledge_suggestion_consents_in_force
  ON orbit.assistant_knowledge_suggestion_consents (participation_id) WHERE ended_at IS NULL;

-- 026's rules for a consent hold for this one as they are (given only for a participation in force; only ever
-- ends, once; times are the database's): the same trigger functions, which name no table of their own.
CREATE TRIGGER assistant_knowledge_suggestion_consent_check BEFORE INSERT ON orbit.assistant_knowledge_suggestion_consents
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_suggestion_consent_check();
CREATE TRIGGER assistant_knowledge_suggestion_consent_only_ends BEFORE UPDATE ON orbit.assistant_knowledge_suggestion_consents
  FOR EACH ROW EXECUTE FUNCTION orbit.assistant_suggestion_consent_only_ends();

-- A participation ending ends this consent too, in the same transaction, whatever code caused it.
CREATE FUNCTION orbit.assistant_knowledge_suggestion_consent_end() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE orbit.assistant_knowledge_suggestion_consents SET ended_at = now(), ended_reason = 'participation_ended'
   WHERE participation_id = NEW.id AND ended_at IS NULL;
  RETURN NULL;
END
$$;
CREATE TRIGGER assistant_knowledge_suggestion_consent_participation_ended AFTER UPDATE OF ended_at ON orbit.assistant_workspace_participations
  FOR EACH ROW WHEN (OLD.ended_at IS NULL AND NEW.ended_at IS NOT NULL) EXECUTE FUNCTION orbit.assistant_knowledge_suggestion_consent_end();

-- 3. The suggestions waiting for their person.
CREATE TABLE orbit.knowledge_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  -- The exact revision it was prepared from.
  base_revision integer NOT NULL,
  -- Whom it's for: the person whose assistant made it, under this membership (it goes when that ends).
  user_id uuid NOT NULL REFERENCES orbit.users (id),
  membership_id uuid NOT NULL REFERENCES orbit.memberships (id) ON DELETE CASCADE,
  participation_id uuid NOT NULL REFERENCES orbit.assistant_workspace_participations (id) ON DELETE CASCADE,
  -- The deployment and the assistant (its verified web address) that made it: the database's, from the connection.
  issuer text NOT NULL,
  assistant text NOT NULL,
  title text NOT NULL CONSTRAINT knowledge_suggestions_title
    CHECK (char_length(title) BETWEEN 1 AND 120 AND title = btrim(title) AND title !~ '[[:cntrl:]]'),
  description text NOT NULL CONSTRAINT knowledge_suggestions_description
    CHECK (char_length(description) <= 280 AND description = btrim(description) AND description !~ '[[:cntrl:]]'),
  content text NOT NULL CONSTRAINT knowledge_suggestions_content
    CHECK (char_length(content) <= 100000 AND position(E'\r' IN content) = 0),
  -- Why, in the assistant's words, for the person only.
  reason text NOT NULL CONSTRAINT knowledge_suggestions_reason
    CHECK (char_length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason) AND position(E'\r' IN reason) = 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT knowledge_suggestions_document FOREIGN KEY (workspace_id, document_id) REFERENCES orbit.knowledge_documents (workspace_id, id),
  CONSTRAINT knowledge_suggestions_base FOREIGN KEY (document_id, base_revision) REFERENCES orbit.knowledge_revisions (document_id, revision)
);
-- One place per assistant, person and document, in a deployment. (Also how a person's are found.)
CREATE UNIQUE INDEX knowledge_suggestions_one_waiting ON orbit.knowledge_suggestions (user_id, workspace_id, issuer, document_id, assistant);
CREATE INDEX knowledge_suggestions_membership ON orbit.knowledge_suggestions (membership_id);
CREATE INDEX knowledge_suggestions_participation ON orbit.knowledge_suggestions (participation_id);

CREATE FUNCTION orbit.knowledge_suggestions_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM orbit.memberships m
     WHERE m.id = NEW.membership_id AND m.user_id = NEW.user_id AND m.workspace_id = NEW.workspace_id
  ) THEN
    RAISE EXCEPTION 'A Knowledge suggestion needs its person''s membership of the workspace'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT c.issuer, c.client_host INTO NEW.issuer, NEW.assistant
    FROM orbit.assistant_workspace_participations a
    JOIN orbit.assistant_knowledge_suggestion_consents s ON s.participation_id = a.id AND s.ended_at IS NULL
    JOIN orbit.assistant_connections c ON c.id = a.connection_id AND c.user_id = a.user_id
   WHERE a.id = NEW.participation_id AND a.ended_at IS NULL
     AND a.user_id = NEW.user_id AND a.workspace_id = NEW.workspace_id AND a.membership_id = NEW.membership_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A Knowledge suggestion needs its person''s participation in force, with their consent to Knowledge suggestions'
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- Makers for one person and workspace take turns until commit, so each counts the others'.
  PERFORM pg_advisory_xact_lock(hashtext('orbit.knowledge-suggestions:' || NEW.user_id::text || ':' || NEW.workspace_id::text));
  IF (SELECT count(*) FROM orbit.knowledge_suggestions t
       WHERE t.user_id = NEW.user_id AND t.workspace_id = NEW.workspace_id AND t.issuer = NEW.issuer) >= 20 THEN
    RAISE EXCEPTION 'At most 20 Knowledge suggestions wait for one person in one workspace'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER knowledge_suggestions_check BEFORE INSERT ON orbit.knowledge_suggestions
  FOR EACH ROW EXECUTE FUNCTION orbit.knowledge_suggestions_check();

CREATE FUNCTION orbit.knowledge_suggestions_unchanged() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Knowledge suggestion % is kept as it was made: it can''t be changed', OLD.id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER knowledge_suggestions_unchanged BEFORE UPDATE ON orbit.knowledge_suggestions
  FOR EACH ROW EXECUTE FUNCTION orbit.knowledge_suggestions_unchanged();

-- 4. Which assistant's suggestion a revision came from: its verified web address, as a connection holds it.
ALTER TABLE orbit.knowledge_revisions ADD COLUMN suggested_by text
  CONSTRAINT knowledge_revisions_suggested_by CHECK (char_length(suggested_by) BETWEEN 1 AND 253);

CREATE FUNCTION orbit.knowledge_revisions_provenance() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM orbit.knowledge_suggestions s
     WHERE s.document_id = NEW.document_id AND s.workspace_id = NEW.workspace_id AND s.user_id = NEW.created_by
       AND s.assistant = NEW.suggested_by AND s.base_revision = NEW.revision - 1
  ) THEN
    RAISE EXCEPTION 'Revision % of knowledge document % names a suggestion that isn''t waiting', NEW.revision, NEW.document_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER knowledge_revisions_provenance BEFORE INSERT ON orbit.knowledge_revisions
  FOR EACH ROW WHEN (NEW.suggested_by IS NOT NULL) EXECUTE FUNCTION orbit.knowledge_revisions_provenance();

-- Least privilege. Consents: given and ended, never deleted or rewritten by the app. Suggestions: read, made with
-- only what isn't the database's to decide, and deleted. A revision's provenance: written with it, once.
REVOKE ALL ON orbit.assistant_knowledge_suggestion_consents, orbit.knowledge_suggestions FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.assistant_knowledge_suggestion_consent_end(), orbit.knowledge_suggestions_check(),
  orbit.knowledge_suggestions_unchanged(), orbit.knowledge_revisions_provenance() FROM PUBLIC;
GRANT SELECT ON orbit.assistant_knowledge_suggestion_consents TO orbit_app;
GRANT INSERT (participation_id) ON orbit.assistant_knowledge_suggestion_consents TO orbit_app;
GRANT UPDATE (ended_at, ended_reason) ON orbit.assistant_knowledge_suggestion_consents TO orbit_app;
GRANT SELECT, DELETE ON orbit.knowledge_suggestions TO orbit_app;
GRANT INSERT (workspace_id, document_id, base_revision, user_id, membership_id, participation_id, title, description, content, reason)
  ON orbit.knowledge_suggestions TO orbit_app;
GRANT INSERT (suggested_by) ON orbit.knowledge_revisions TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.assistant_knowledge_suggestion_consents, orbit.knowledge_suggestions FROM %I', r);
    END IF;
  END LOOP;
END
$$;
