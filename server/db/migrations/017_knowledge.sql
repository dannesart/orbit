-- Knowledge (K1): a workspace's documents, each a permanent identity with immutable revisions. A revision
-- is a saved understanding (a title, a short description and Markdown content), never a contract:
-- nothing executes or validates against it. Additive: nothing existing changes, and the application
-- already deployed never reads or writes these tables. The domain: docs/domain/knowledge.md.
--
-- Two tables, two kinds of fact:
--   * orbit.knowledge_documents is the identity: a server-issued id, the one workspace it belongs to,
--     and who made it when. Permanent: orbit_app can't change or delete any of it.
--   * orbit.knowledge_revisions is each saved revision, numbered 1, 2, 3, ... per document: its title,
--     description and content, who saved it and when. The current revision is the latest. Revisions
--     are never changed or deleted.
--
-- Invariants the database holds, whatever code writes:
--   * A document belongs to exactly one workspace, and its revisions to the same one (a composite
--     foreign key on (workspace_id, document_id)), so a revision can't be filed under another
--     workspace's document.
--   * A document exists only with its first revision: checked at commit (deferred), so both land
--     together or not at all.
--   * Revisions follow each other: revision n only after n - 1 (1 first), with no gaps or repeats.
--     Two saves of the same next revision at once collide on the primary key: the second waits for
--     the first, then is refused (Orbit's server answers it as a stale save).
--   * A revision records something new: one with exactly the previous revision's title, description
--     and content is refused.
--   * Revisions are immutable and never deleted, by anyone.
--   * Identities and times are the database's: orbit_app can't choose an id or a timestamp.
--   * Titles are 1-120 characters and descriptions at most 280, both trimmed, with no control
--     characters (a line break included). Content is Markdown text of at most 100,000 characters, with
--     line endings as line feeds only (\n), so the same text is always stored the same way.
--
-- What the database does NOT decide: who may make or change a document (the owner and stewards; every
-- member may read), or which revision a save started from. Orbit's server owns both
-- (server/utils/knowledge.ts), checked before and inside the statement that writes.
--
-- Deletion and archiving: there is none, as for Definitions and Workflows. No ON DELETE CASCADE from a
-- workspace or an account.

CREATE TABLE orbit.knowledge_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES orbit.workspaces (id),
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT knowledge_documents_workspace_identity UNIQUE (workspace_id, id)
);
CREATE INDEX knowledge_documents_workspace_created_idx ON orbit.knowledge_documents (workspace_id, created_at);

CREATE TABLE orbit.knowledge_revisions (
  document_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  revision integer NOT NULL CONSTRAINT knowledge_revisions_revision CHECK (revision >= 1),
  title text NOT NULL CONSTRAINT knowledge_revisions_title
    CHECK (char_length(title) BETWEEN 1 AND 120 AND title = btrim(title) AND title !~ '[[:cntrl:]]'),
  description text NOT NULL DEFAULT '' CONSTRAINT knowledge_revisions_description
    CHECK (char_length(description) <= 280 AND description = btrim(description) AND description !~ '[[:cntrl:]]'),
  content text NOT NULL DEFAULT '' CONSTRAINT knowledge_revisions_content
    CHECK (char_length(content) <= 100000 AND position(E'\r' IN content) = 0),
  created_by uuid NOT NULL REFERENCES orbit.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (document_id, revision),
  CONSTRAINT knowledge_revisions_document FOREIGN KEY (workspace_id, document_id) REFERENCES orbit.knowledge_documents (workspace_id, id)
);
CREATE INDEX knowledge_revisions_workspace_idx ON orbit.knowledge_revisions (workspace_id, document_id, revision DESC);

-- Revisions follow each other, each records something new, and the time of each is the database's.
CREATE FUNCTION orbit.knowledge_revisions_in_sequence() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous orbit.knowledge_revisions%ROWTYPE;
BEGIN
  SELECT * INTO previous FROM orbit.knowledge_revisions r WHERE r.document_id = NEW.document_id ORDER BY r.revision DESC LIMIT 1;
  IF NEW.revision <> coalesce(previous.revision, 0) + 1 THEN
    RAISE EXCEPTION 'Knowledge document % can''t have revision % now: the next revision is %', NEW.document_id, NEW.revision, coalesce(previous.revision, 0) + 1
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF previous.revision IS NOT NULL
     AND NEW.title = previous.title AND NEW.description = previous.description AND NEW.content = previous.content THEN
    RAISE EXCEPTION 'Revision % of knowledge document % would change nothing', NEW.revision, NEW.document_id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END
$$;
CREATE TRIGGER knowledge_revisions_in_sequence BEFORE INSERT ON orbit.knowledge_revisions
  FOR EACH ROW EXECUTE FUNCTION orbit.knowledge_revisions_in_sequence();

-- Revisions are forever: no change and no deletion, whoever asks.
CREATE FUNCTION orbit.knowledge_revisions_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Revision % of knowledge document % is saved: it can''t be changed or deleted', OLD.revision, OLD.document_id
    USING ERRCODE = 'object_not_in_prerequisite_state';
END
$$;
CREATE TRIGGER knowledge_revisions_immutable BEFORE UPDATE OR DELETE ON orbit.knowledge_revisions
  FOR EACH ROW EXECUTE FUNCTION orbit.knowledge_revisions_immutable();

-- A document exists only with its first revision: checked at commit, so both land together.
CREATE FUNCTION orbit.knowledge_documents_have_a_first_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM orbit.knowledge_revisions r WHERE r.document_id = NEW.id AND r.revision = 1) THEN
    RAISE EXCEPTION 'Knowledge document % was made without its first revision', NEW.id
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END
$$;
CREATE CONSTRAINT TRIGGER knowledge_documents_have_a_first_revision AFTER INSERT ON orbit.knowledge_documents
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION orbit.knowledge_documents_have_a_first_revision();

-- Least privilege: read, and create with only what isn't the database's to decide. No updates or
-- deletes of either table: a change is a new revision.
REVOKE ALL ON orbit.knowledge_documents, orbit.knowledge_revisions FROM PUBLIC;
REVOKE ALL ON FUNCTION orbit.knowledge_revisions_in_sequence(), orbit.knowledge_revisions_immutable(), orbit.knowledge_documents_have_a_first_revision() FROM PUBLIC;
GRANT SELECT ON orbit.knowledge_documents, orbit.knowledge_revisions TO orbit_app;
GRANT INSERT (workspace_id, created_by) ON orbit.knowledge_documents TO orbit_app;
GRANT INSERT (document_id, workspace_id, revision, title, description, content, created_by) ON orbit.knowledge_revisions TO orbit_app;

-- As in 001: Supabase's API roles get nothing here, even if the schema were ever exposed.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON orbit.knowledge_documents, orbit.knowledge_revisions FROM %I', r);
    END IF;
  END LOOP;
END
$$;
