// For tests of migrations from before Save history (028), which make their data with this release's code:
// just enough of what that code writes through, on a database that doesn't have 028. It keeps nothing
// and enforces nothing: what 028 itself does is workflow-saves-migration.test.ts's. Called again after the
// migration under test, it covers the tables that one added.
import type postgres from 'postgres'

export async function standInForSaveHistory(sql: postgres.Sql) {
  await sql.unsafe(`
    ALTER TABLE orbit.workflow_drafts
      ADD COLUMN IF NOT EXISTS id uuid NOT NULL DEFAULT gen_random_uuid(),
      ADD COLUMN IF NOT EXISTS design_revision integer NOT NULL DEFAULT 1;
    CREATE TABLE IF NOT EXISTS orbit.workflow_saves (
      id uuid NOT NULL DEFAULT gen_random_uuid(), draft_id uuid, draft_revision integer, comment text, mappings jsonb, saved_by uuid, saved_at timestamptz);
    ALTER TABLE IF EXISTS orbit.executions ADD COLUMN IF NOT EXISTS save_id uuid;
    ALTER TABLE IF EXISTS orbit.test_runs ADD COLUMN IF NOT EXISTS save_id uuid;
    CREATE OR REPLACE FUNCTION orbit.workflow_drafts_revise() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_OP = 'UPDATE' AND NEW.graph <> OLD.graph THEN NEW.design_revision := NEW.revision; END IF;
      NEW.updated_at := now();
      RETURN NEW;
    END $$;
  `)
}

/** Takes the stand-in away again, leaving the database as the release before 028 had it (`workflows`: migration 012's own text). */
export async function removeStandIn(sql: postgres.Sql, workflows: string) {
  const revise = /CREATE FUNCTION (orbit\.workflow_drafts_revise\(\)[\s\S]*?\$\$;)/.exec(workflows)![1]!
  await sql.unsafe(`
    ALTER TABLE orbit.workflow_drafts DROP COLUMN id, DROP COLUMN design_revision;
    DROP TABLE orbit.workflow_saves;
    ALTER TABLE orbit.executions DROP COLUMN save_id;
    ALTER TABLE orbit.test_runs DROP COLUMN save_id;
    CREATE OR REPLACE FUNCTION ${revise}
  `)
}
