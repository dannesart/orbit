<!--
  The workspace layout: everything under /w/:id (Arrival, People, Settings) renders inside it.
  It loads the workspace once and shares it with those pages (useCurrentWorkspace), and keeps
  the header and the navigation mounted while you move between them, so the navigation's moon
  glides instead of starting over. Moving to another workspace starts a fresh layout.

  Loading, "out of reach" and failures are decided here, by useWorkspace, exactly as each page
  decided them before: signed out → sign-in, not a member → 404, anything else → honest 503.

  An immersive page (definePageMeta({ immersive: true }): a Workflow's Designer) has the whole
  screen: no header or navigation of the workspace's, and its own way back. The workspace is still
  loaded and decided here first, so it's only ever shown to a member.
-->
<script setup lang="ts">
const route = useRoute()
const workspaceId = String(route.params.id)

// Attention (what's waiting for this person here: useAttention), asked as the workspace is entered and
// alongside its own load. Only Home waits for it (definePageMeta({ waitsForAttention: true })), so its quiet
// lines usually know it when the page first shows: once the workspace is here, the answer gets a short grace
// and no more; Home then says it's checking, in the room the answer takes. Every other page shows at once,
// its bell checking until answered (and the server doesn't ask for those: the page asks once it's here).
// A workspace visited before shows what it last knew while it's asked again. While the page is hydrating,
// it shows what the server showed (its answer, or "checking" while it's asked again here).
const ATTENTION_GRACE_MS = 400
const attention = useAttention()
const hydrating = import.meta.client && useNuxtApp().isHydrating
const waits = route.meta.waitsForAttention === true
let arriving: Promise<void> | null = null
if (attention.entry(workspaceId).status === 'loading') {
  if (waits || import.meta.client) arriving = attention.refresh(workspaceId, 'arrive') // nothing known yet: alongside
} else if (!hydrating) void attention.refresh(workspaceId, 'arrive') // known from before: shown while asked again
const context = await useWorkspace(workspaceId)
if (arriving && waits && !hydrating) {
  let grace: ReturnType<typeof setTimeout> | undefined
  const answered = await Promise.race([arriving.then(() => true), new Promise<boolean>((resolve) => { grace = setTimeout(resolve, ATTENTION_GRACE_MS, false) })]) // never throws
  clearTimeout(grace)
  // The server's render goes on without it, and what it renders ("checking") is what it sends: an answer
  // landing later must not change that. In the browser, a later answer simply takes its place.
  if (!answered && import.meta.server) attention.stopWaiting(workspaceId)
}
provideCurrentWorkspace(context)

// One panel at a time, for this workspace only.
useAttentionPanel().close(false)
// Back in this tab (from an assistant, another tab or window): asked again, at once.
if (import.meta.client) {
  const ask = () => { if (document.visibilityState === 'visible') attention.refresh(workspaceId, 'return') }
  onMounted(() => {
    document.addEventListener('visibilitychange', ask)
    window.addEventListener('focus', ask)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', ask)
    window.removeEventListener('focus', ask)
  })
}
const { workspace: ws, canManage } = context
const immersive = computed(() => route.meta.immersive === true)

// Let workspace pages reach under a phone's safe areas, so the bottom pill can clear them itself.
useHead({ meta: [{ name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' }] })
</script>

<template>
  <NuxtPage v-if="immersive" />
  <div v-else class="min-h-dvh">
    <WorkspaceHeader :workspace="ws" />
    <div class="workspace-stage relative">
      <WorkspaceNav variant="rail" :workspace-id="ws.id" :can-manage="canManage" />
      <NuxtPage />
      <WorkspaceNav variant="pill" :workspace-id="ws.id" :can-manage="canManage" />
    </div>
  </div>
</template>
