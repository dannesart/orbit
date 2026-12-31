<script setup lang="ts">
import { homeSummary, waitingTotal } from '~/attention/words'
import type { NovaPose } from '~/utils/nova'

// Its quiet lines say what's waiting: entering the workspace here, the layout gives Attention's answer a
// short grace, so they usually show it at once (pages/w/[id].vue). No other page waits for it.
definePageMeta({ waitsForAttention: true })

const route = useRoute()
const account = useAccount()
const { workspace: ws, canManage, save } = useCurrentWorkspace()

const justCreated = route.query.welcome === '1'
useHead({ title: () => `${ws.value.name} · Orbit` })

// The local hour is only known in the browser, so the greeting and Nova (the dog) arrive with the page, from
// the same hour. Until then her place is kept, and no other pose is ever shown in it.
const hello = ref('')
const nova = shallowRef<NovaPose>()
onMounted(() => {
  const hour = new Date().getHours()
  hello.value = greeting(account.value?.name ?? 'there', hour)
  nova.value = novaAt(hour)
  // "Brand new" belongs to the first view only: drop the marker so reloads don't repeat it.
  if (justCreated) useRouter().replace({ query: {} })
})

// What's waiting for this person here (Attention, the same answers as the bell's): calm only when that's
// known; otherwise a short summary with the way to it (the bell's panel), or that Orbit couldn't check.
const attention = useAttention()
const panel = useAttentionPanel()
const waiting = computed(() => attention.entry(ws.value.id))
const retrying = ref(false)
async function checkAgain() {
  retrying.value = true
  await attention.refresh(ws.value.id, 'retry')
  retrying.value = false
}
</script>

<template>
  <!--
    Arrival, while nothing here needs anyone: one quiet scene, sitting straight on the page. Its words
    (left-aligned) and Nova, the dog, side by side, centred in the room the navigation leaves; from lg
    up, at least 64 px from the rail's edge (the stage keeps 42 px, this page adds 22 px) and more as the
    screen widens. Where that room runs short, the dog gets a little smaller first, then moves below the
    words, toward the right. The room is measured, not the screen (a container query), so the rail's
    width is already accounted for.
  -->
  <main class="@container overflow-x-clip px-4 pt-12 pb-16 sm:px-6 sm:pt-16 lg:grid lg:min-h-[calc(100dvh-4.0625rem)] lg:place-items-center lg:py-16 lg:pr-0 lg:pl-[1.375rem]">
    <div
      class="mx-auto grid w-full max-w-80 grid-cols-1
             @min-[35.625rem]:w-fit @min-[35.625rem]:max-w-none @min-[35.625rem]:grid-cols-[20rem_minmax(12.5rem,16.25rem)] @min-[35.625rem]:items-end @min-[35.625rem]:gap-x-[50px]
             lg:-translate-y-[4vh]"
    >
      <div class="min-w-0">
        <!-- The badge sits beside the name: centred against shorter words, at the top of longer ones. -->
        <div class="flex animate-rise items-start gap-4">
          <WorkspaceAvatar :name="ws.name" class="size-13 shrink-0 text-2xl" />
          <div class="flex min-h-13 min-w-0 flex-col justify-center">
            <h1 class="text-xl font-semibold tracking-tight wrap-break-word text-slate-900">{{ ws.name }}</h1>
            <p v-if="justCreated" class="text-sm text-slate-500">Brand new. Nothing’s out of place yet.</p>
            <WorkspacePurpose :description="ws.description" :editable="canManage" :save="save" />
          </div>
        </div>

        <!-- The greeting's line is kept from the start, so the words below don't move when it arrives. -->
        <p class="mt-9 min-h-9 text-3xl font-semibold tracking-tight text-slate-900">
          <span v-if="hello" class="inline-block animate-rise">{{ hello }}</span>
        </p>
        <!-- Two lines, whatever they say, so nothing moves when they change (and the dog stays level with them). -->
        <div class="mt-3.5 min-h-12 animate-rise text-slate-500 [animation-delay:250ms]" data-home-attention :data-attention-state="waiting.status">
          <template v-if="waiting.status === 'ready' && waitingTotal(waiting.view) === 0">
            <p>It’s calm in here — and that’s fine.</p>
            <p>Nothing here is waiting on you.</p>
          </template>
          <template v-else-if="waiting.status === 'ready'">
            <p class="text-slate-600" data-home-attention-summary>{{ homeSummary(waiting.view) }}</p>
            <p>
              <button type="button" class="link inline-flex items-center gap-1" aria-haspopup="true" :aria-expanded="panel.open.value" data-home-attention-open @click="panel.show($event.currentTarget as HTMLElement)">
                See what’s waiting
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" class="size-3.5" aria-hidden="true"><path d="m6 3.5 4.5 4.5L6 12.5" /></svg>
              </button>
            </p>
          </template>
          <template v-else-if="waiting.status === 'failed'">
            <p>We couldn’t check what’s waiting.</p>
            <p><button type="button" class="link" :disabled="retrying" data-home-attention-retry @click="checkAgain">{{ retrying ? 'Trying again…' : 'Try again' }}</button></p>
          </template>
          <p v-else role="status" data-home-attention-checking>Checking what’s waiting for you…</p>
        </div>
      </div>

      <!-- She's level with the last line: her feet are 12 of the image's 640 px above its bottom edge, in every pose. -->
      <div class="relative mt-10 w-[min(16.25rem,80%)] animate-rise justify-self-end [animation-delay:400ms] @min-[35.625rem]:mt-0 @min-[35.625rem]:w-full" aria-hidden="true">
        <!-- A faint warm glow and a quiet orbit, behind her. -->
        <div class="absolute inset-x-[4%] top-[2%] bottom-[-6%] rounded-full bg-amber-100/70 blur-2xl" />
        <div class="absolute inset-x-[-9%] top-[-16%] bottom-[-14%] animate-[halo-in_1.2s_ease-out_500ms_both] -rotate-[7deg]">
          <div class="absolute inset-0 rounded-[50%] border border-accent-100" />
          <span class="absolute top-[29%] left-[4.5%] size-2 -translate-1/2 rounded-full bg-accent-300 shadow-[0_0_10px] shadow-accent-200" />
        </div>
        <!-- Her place is the same whatever the pose: a taller one reaches above it and moves nothing. -->
        <div class="relative mb-[-1.875%] aspect-2/1" data-home-nova>
          <img
            v-if="nova"
            :src="nova.src"
            alt=""
            :width="nova.width"
            :height="nova.height"
            decoding="async"
            draggable="false"
            class="absolute bottom-0 left-0 block h-auto w-full select-none"
          >
        </div>
      </div>
    </div>
  </main>
</template>
