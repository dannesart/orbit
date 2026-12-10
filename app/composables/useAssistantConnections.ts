import { type AssistantConnections, sortConnections } from '~/utils/assistantConnections'

const sorted = (answer: AssistantConnections): AssistantConnections => ({ ...answer, connections: sortConnections(answer.connections) })

/**
 * The person's assistant connections in this deployment (GET /api/assistant-connections), read during
 * server rendering and carried into hydration. One request and one state, shared by the personal
 * area's frame (which offers Assistants only when this isn't a 404: not available here) and the
 * catalogue itself. Same key, same options, wherever it's used.
 */
export const useAssistantConnections = () =>
  useFetch<AssistantConnections>('/api/assistant-connections', {
    key: 'assistant-connections',
    transform: sorted,
  })
