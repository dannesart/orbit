-- Read Knowledge (K2): a third ordinary read capability a workspace may permit to assistants. As 016 did
-- for Read Features, only the policy's capability CHECK gains the new value; nothing else changes.
--
-- Disabled by default, as every capability: no policy row, no permission, and no existing row covers it.
-- Participations (015) name no capability, so they need nothing: once a workspace's owner permits Read
-- Knowledge, every participation in force there covers it, within each person's own permissions
-- (server/utils/authority.ts). 014's authorizations are history and stay as they are.
--
-- Safe to apply before the code that uses it is deployed: the running app never writes the new value,
-- and every existing row already satisfies the wider CHECK.

ALTER TABLE orbit.workspace_assistant_policies DROP CONSTRAINT workspace_assistant_policies_capability_check;
ALTER TABLE orbit.workspace_assistant_policies ADD CONSTRAINT workspace_assistant_policies_capability_check
  CHECK (capability IN ('read_definitions', 'read_features', 'read_knowledge'));
