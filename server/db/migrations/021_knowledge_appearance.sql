-- Knowledge document appearance (#465): an icon and a colour people choose to tell documents apart, as
-- they do for Definitions (011). Presentation metadata on the document itself, beside its revisions and
-- never in one: setting or changing it makes no revision and touches no content or history. Additive:
-- nothing existing changes, every existing document keeps no appearance (shown as the neutral book it
-- has today) until someone chooses one, and the application already deployed never reads or writes
-- these columns.
--
--   * Both or neither: an icon and a colour together, or no appearance at all.
--   * Identifiers only, never markup: lowercase names. Which identifiers exist is Orbit's server's to
--     decide (shared/features/definitionAppearance.ts, the same set as Definitions'), so a new one
--     needs no migration.
--
-- Privileges: orbit_app may set the appearance when making a document, and change it later. Who may
-- (the owner and stewards, as for revisions) is checked by Orbit's server, again in the statement that
-- writes (server/utils/knowledge.ts).

ALTER TABLE orbit.knowledge_documents
  ADD COLUMN icon text CONSTRAINT knowledge_documents_icon CHECK (icon ~ '^[a-z][a-z0-9-]{0,31}$'),
  ADD COLUMN color text CONSTRAINT knowledge_documents_color CHECK (color ~ '^[a-z][a-z0-9-]{0,31}$'),
  ADD CONSTRAINT knowledge_documents_appearance CHECK ((icon IS NULL) = (color IS NULL));

GRANT INSERT (icon, color) ON orbit.knowledge_documents TO orbit_app;
GRANT UPDATE (icon, color) ON orbit.knowledge_documents TO orbit_app;
