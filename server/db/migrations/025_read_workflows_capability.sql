-- Read Workflows (Mission 10.1): a fourth ordinary read capability a workspace may permit to assistants:
-- its Workflows with their applied Mappings, their Executions, and their Test suites, runs and results.
-- As 016 and 018 did, only the policy's capability CHECK gains the new value; nothing else changes.
--
-- Disabled by default, as every capability: no policy row, no permission, and no existing row covers it.
-- Only the workspace's owner can permit it (server/utils/authority.ts). Participations (015) name no
-- capability, so they need nothing: once an owner permits Read Workflows, the participations in force
-- there cover it, within each person's own permissions. Until then, no assistant connection gains anything.
--
-- Safe to apply before the code that uses it is deployed: the running app never writes the new value,
-- and every existing row already satisfies the wider CHECK.

ALTER TABLE orbit.workspace_assistant_policies DROP CONSTRAINT workspace_assistant_policies_capability_check;
ALTER TABLE orbit.workspace_assistant_policies ADD CONSTRAINT workspace_assistant_policies_capability_check
  CHECK (capability IN ('read_definitions', 'read_features', 'read_knowledge', 'read_workflows'));
