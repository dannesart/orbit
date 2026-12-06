-- Definition metadata: a Definition's current name, an optional description, and its appearance (an
-- icon and a colour), for people to recognise it by. They describe the identity, never a contract:
-- they live on orbit.definitions only, so changing them makes no version and touches no version, no
-- version's frozen name, no reference and no dependency.
--
-- Additive: three columns with defaults, so every existing Definition is valid as it is (no
-- description, the Definition icon in neutral slate) without anyone configuring anything. Existing
-- rows, versions and references are untouched; the application already deployed keeps working.
--
-- What the database holds:
--   * A description is at most 280 characters, without surrounding spaces (empty: none).
--   * An icon and a colour are identifiers, never markup: lowercase names only. Which identifiers
--     exist is Orbit's server's to decide (shared/features/definitionAppearance.ts), so a new icon
--     needs no migration; the app shows anything it doesn't know as the default.
--   * A name stays 1-64 characters, trimmed (009's definitions_name).
--
-- Privileges: orbit_app may now set the description and appearance when making a Definition, and
-- change the name, description and appearance later. Who may (the owner and stewards) is checked by
-- Orbit's server before and inside the statement that writes. orbit_app still can't change a
-- Definition's identity, workspace, creator or creation time, or anything about a version.

ALTER TABLE orbit.definitions
  ADD COLUMN description text NOT NULL DEFAULT ''
    CONSTRAINT definitions_description CHECK (char_length(description) <= 280 AND description = btrim(description)),
  ADD COLUMN icon text NOT NULL DEFAULT 'definition'
    CONSTRAINT definitions_icon CHECK (icon ~ '^[a-z][a-z0-9-]{0,31}$'),
  ADD COLUMN color text NOT NULL DEFAULT 'slate'
    CONSTRAINT definitions_color CHECK (color ~ '^[a-z][a-z0-9-]{0,31}$');

GRANT INSERT (description, icon, color) ON orbit.definitions TO orbit_app;
GRANT UPDATE (name, description, icon, color) ON orbit.definitions TO orbit_app;
