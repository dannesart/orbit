<script setup lang="ts">
// The Transform's input, where its three contracts don't simply agree (Mission #55A, contextual.ts):
// what arrives, what the applied Mapping reads and what the draft reads, each named for what it is,
// so a draft's input never reads as applied. Then the one way to reconcile them, explicitly:
// "Configure for …" (the draft only), or why it can't be. When they agree, nothing is shown here:
// the caller keeps it simple. Shared by the Designer's inspector and Mapping Studio's General.
import type { DefinitionRef } from '#shared/features/definitions'
import type { InputContracts } from './contextual'
import DesignerIcon from './DesignerIcon.vue'
import type { IncomingView } from './studio'

const props = defineProps<{
  contracts: InputContracts
  /** The step it arrives from, in words ("Console · Step 1"); null when nothing is connected. */
  from: string | null
  label: (ref: DefinitionRef) => string
  configure: IncomingView['configure']
}>()
const emit = defineEmits<{ configure: [] }>()
const row = 'flex min-w-0 items-baseline gap-2'
const term = 'w-36 shrink-0 text-slate-500'
</script>

<template>
  <div v-if="contracts.situation !== 'agree'" class="text-xs" :data-input-contracts="contracts.situation">
    <p v-if="contracts.situation === 'none'" class="text-slate-600">
      Nothing is connected into the Transform, so nothing known arrives. Its configuration is kept as it is.
    </p>
    <p v-else-if="contracts.situation === 'unknown'" class="flex items-start gap-1.5 text-slate-600">
      <DesignerIcon name="clock" class="mt-px size-3.5 shrink-0 text-slate-400" />
      <span>Nothing known reaches {{ from }} yet, so what arrives isn’t known.</span>
    </p>
    <template v-else>
      <dl class="flex flex-col gap-1 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200/70">
        <div :class="row" data-contract="incoming">
          <dt :class="term">Receives</dt>
          <!-- Red only against an applied Mapping it doesn't fit; with nothing applied, it isn't a mismatch -->
          <dd class="min-w-0 [overflow-wrap:anywhere] font-medium" :class="!contracts.applied || contracts.incomingFitsApplied ? 'text-slate-800' : 'text-red-700'">
            {{ label(contracts.incoming!) }}<span class="font-normal text-slate-500"> from {{ from }}</span>
          </dd>
        </div>
        <div :class="row" data-contract="applied">
          <dt :class="term">Applied Mapping reads</dt>
          <dd v-if="contracts.applied" class="min-w-0 [overflow-wrap:anywhere] font-medium text-slate-800">{{ label(contracts.applied) }}</dd>
          <dd v-else class="min-w-0 text-slate-500" data-contract-none>Nothing applied yet</dd>
        </div>
        <div v-if="contracts.draftChanged && contracts.draft" :class="row" data-contract="draft">
          <dt :class="term">Draft reads</dt>
          <dd class="min-w-0 [overflow-wrap:anywhere] font-medium text-slate-800">{{ label(contracts.draft) }} <span class="font-normal text-amber-700">· not applied</span></dd>
        </div>
      </dl>
      <!-- "Can't get past": a run may stop earlier, at a step before the Transform that can't take its input -->
      <p v-if="!contracts.incomingFitsApplied && contracts.incomingFitsDraft" class="mt-2 text-slate-600">The draft reads what arrives. Apply it to use it; until then a run can’t get past the Transform.</p>
      <p v-else-if="!contracts.incomingFitsApplied" class="mt-2 text-slate-600">A run can’t get past the Transform until a Mapping that reads what arrives is applied.</p>
      <template v-if="configure">
        <button v-if="configure.ok" type="button" class="mt-2 rounded-full bg-accent-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-accent-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2" data-configure-input @click="emit('configure')">
          Configure for {{ configure.label }}
        </button>
        <p v-else class="mt-2 [overflow-wrap:anywhere] text-slate-600" data-configure-unavailable>{{ configure.reason }}</p>
      </template>
    </template>
  </div>
</template>
