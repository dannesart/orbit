-- Workflow Input (M9.2): every Workflow draft that still starts with Example data now starts with the
-- Input it has become. Data only: no table, column, constraint, trigger or privilege changes.
--
-- A Workflow says what information it expects (its Input: an exact Definition version), never where it
-- comes from: the Value is supplied when a run starts. Example data, which held one fixed set of
-- information inside the draft and ran with it, is superseded. Each Example data step becomes an Input
-- exactly as Orbit's model turns it (shared/features/workflowGraph.ts, inputFromExample):
--   * the same identity and position, so every connection, and every Transform step's configuration
--     and applied Mapping (keyed by the Transform step), stays exactly as it is;
--   * its exact Definition version, when it had one (unconfigured stays unconfigured);
--   * its authored values, when there were any, as the Input's sample: illustrative only, never what a
--     run starts with unless someone deliberately uses it. Nothing authored is lost.
--
-- Each changed draft moves to its next revision (the database's revision rule, migration 012), so a
-- save made from before this change, by anyone, is refused as stale: never written over it. Its
-- updated_by stays who saved it last; updated_at is the database's time of this change.
--
-- Staged: applied only after the application that reads Input (and still accepts Example data) is
-- deployed, so no deployed code ever meets a kind of step it doesn't know. A later release stops
-- accepting Example data in drafts. Recorded runs (orbit.executions) aren't touched: runs that started
-- from Example data stay exactly as recorded, and readable for good.

UPDATE orbit.workflow_drafts d
SET revision = d.revision + 1,
    graph = jsonb_set(d.graph, '{steps}', (
      SELECT jsonb_agg(
        CASE WHEN step ->> 'kind' = 'example' THEN
          jsonb_build_object('id', step -> 'id', 'kind', 'input', 'position', step -> 'position')
          || CASE WHEN step ? 'example' THEN jsonb_build_object('definition', step -> 'example' -> 'definition') ELSE '{}'::jsonb END
          || CASE WHEN step ? 'example' AND step -> 'example' -> 'values' <> '{}'::jsonb
               THEN jsonb_build_object('sample', step -> 'example' -> 'values') ELSE '{}'::jsonb END
        ELSE step END
        ORDER BY place)
      FROM jsonb_array_elements(d.graph -> 'steps') WITH ORDINALITY AS steps(step, place)))
WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(d.graph -> 'steps') AS s(step) WHERE s.step ->> 'kind' = 'example');
