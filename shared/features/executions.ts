/**
 * How many runs an Executions list shows, newest first (the workspace's, or one Workflow's): the server
 * reads no more (server/utils/executions.ts), and a list that holds this many says it's the latest, never a
 * total (app/executions/words.ts).
 */
export const EXECUTIONS_SHOWN = 50
