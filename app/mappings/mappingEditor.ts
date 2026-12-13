// Working on a Transform step's Mapping draft in Mapping Studio, apart from its components so it can
// be tested without a browser. In the Designer's way (workflows/draftEditor.ts), with Apply and Undo.
//
// Three things are kept apart, always:
//   - the applied Mapping: the version the step has applied (the server's answer, `saved.applied`).
//     Nothing in the draft changes it until Apply, and nothing about the draft (unfinished, wrong)
//     makes it any less applied.
//   - the saved draft (`saved.draft`, the server's answer), by revision.
//   - the edits here, not saved yet. Nothing is saved without Save draft or Apply: no autosave.
//
// Assessment: the shared one (assessMappingDraft), of what's on screen, with the step's own Transform
// version and this workspace's Definitions: the same function, contracts and Mappings the server uses,
// so what the Studio says is what the server would say. The server's own assessment still decides,
// whenever it saves or applies.
//
// Apply saves any unsaved changes first, then applies exactly that saved revision. If saving works and
// applying doesn't, the saved draft stays saved, and the Studio says so. A save or Apply from an
// earlier revision than the latest is refused (someone else saved meanwhile): the edits stay here,
// nothing is merged, and the person chooses to load the latest instead.
//
// Undo: every change to the draft here can be undone (and redone), while the Studio is open. Typing
// in one box counts as one change. It's local to this editor: nothing about it is kept or sent.
import { computed, ref, shallowRef } from 'vue'
import type { DefinitionRef, Resolve } from '#shared/features/definitions'
import type { MappingImplementation } from '#shared/features/featureImplementations'
import {
  type MappingAssessment, type MappingDraft, assessMappingDraft, emptyMappingDraft, existingMappings, mayApply, parseMappingDraft, sameMappingDraft,
} from '#shared/features/mappingDrafts'
import type { TransformConfigurationView } from '~~/server/utils/mappings'
import { statusOf } from '../definitions/library'

export type MappingRequest = MappingDraft & { basedOn: number | null }
export interface MappingAnswer { changed: boolean; configuration: TransformConfigurationView }

/** A plain copy (never a reactive proxy). */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const draftOf = (view: TransformConfigurationView): MappingDraft | null =>
  (view.draft ? copy({ input: view.draft.input, output: view.draft.output, properties: view.draft.properties, aside: view.draft.aside }) : null)

export interface MappingEditorOptions {
  saved: TransformConfigurationView
  implementation: MappingImplementation
  /** This workspace's Definitions, exactly (the same ones the server resolves with). */
  resolve: Resolve
  label: (ref: DefinitionRef) => string
  /** What arrives at the step, when it's known: where a brand-new Mapping's input starts. */
  incoming: DefinitionRef | null
  save: (request: MappingRequest) => Promise<MappingAnswer>
  apply: (request: { basedOn: number }) => Promise<MappingAnswer>
}

/** What happened last, for the Studio to say briefly. */
export type MappingNotice =
  | { kind: 'saved'; revision: number }
  | { kind: 'applied'; version: number; changed: boolean }
  | { kind: 'saved_not_applied'; revision: number }

/** How long a burst of typing in one box stays one change for Undo. */
const COALESCE_MS = 800
const HISTORY_MAX = 100

export function createMappingEditor(options: MappingEditorOptions) {
  const saved = ref<TransformConfigurationView>(options.saved)
  /**
   * Where editing started: the saved draft, or for a step with nothing saved yet, an empty draft that
   * reads what arrives (when that's known). Only a brand-new Mapping is ever pre-filled, and only
   * until it's first saved: a saved draft is never changed by what arrives.
   */
  const fresh = (): MappingDraft => ({ ...emptyMappingDraft(), input: options.incoming ? { id: options.incoming.id, version: options.incoming.version } : null })
  const start = ref<MappingDraft>(draftOf(options.saved) ?? fresh())
  const draft = shallowRef<MappingDraft>(copy(start.value))
  const saving = ref(false)
  const applying = ref(false)
  /** The server's refusal, as it said it; cleared by any change (except a stale one, until the latest is loaded). */
  const refused = ref<string[]>([])
  /** Someone else saved a later revision (this one): saving and applying are refused until the latest is loaded. */
  const stale = ref<number | null>(null)
  const notice = ref<MappingNotice | null>(null)

  // --- Undo ---
  const past = shallowRef<MappingDraft[]>([])
  const future = shallowRef<MappingDraft[]>([])
  let lastKey: string | null = null
  let lastAt = 0

  /** The draft as saved (empty for a step with nothing saved). */
  const savedDraft = computed<MappingDraft>(() => draftOf(saved.value) ?? emptyMappingDraft())
  /** Something the server doesn't have: Save draft has something to save. */
  const dirty = computed(() => !sameMappingDraft(draft.value, savedDraft.value))
  /** Work that would be lost by leaving: anything changed since editing started. */
  const unsaved = computed(() => dirty.value && !sameMappingDraft(draft.value, start.value))
  /** The draft is a shape the server keeps (bounded sizes; its contents may be unfinished). */
  const keepable = computed(() => parseMappingDraft(draft.value))

  const assessment = computed<MappingAssessment>(() => assessMappingDraft(draft.value, {
    implementation: options.implementation,
    resolve: options.resolve,
    label: options.label,
    existing: existingMappings(draft.value, saved.value.mappings, saved.value.applied),
  }))
  const busy = computed(() => saving.value || applying.value)
  const mayEdit = computed(() => saved.value.mayEdit)
  const canSave = computed(() => mayEdit.value && dirty.value && keepable.value.ok && !busy.value && stale.value === null)
  /** Apply is offered only when the shared assessment says the draft may be applied (the server decides again). */
  const canApply = computed(() => mayEdit.value && mayApply(assessment.value) && keepable.value.ok && !busy.value && stale.value === null)
  const problems = computed(() => [...(keepable.value.ok ? [] : keepable.value.problems), ...refused.value])

  /**
   * One change to the draft. `coalesce`: a key for a burst of typing in one place; changes with the
   * same key in quick succession are one Undo step.
   */
  function edit(next: MappingDraft, coalesce?: string) {
    if (!mayEdit.value) return
    const now = Date.now()
    const joined = !!coalesce && coalesce === lastKey && now - lastAt < COALESCE_MS && past.value.length > 0
    if (!joined) past.value = [...past.value, draft.value].slice(-HISTORY_MAX)
    future.value = []
    lastKey = coalesce ?? null
    lastAt = now
    draft.value = next
    notice.value = null
    if (stale.value === null) refused.value = []
  }
  const canUndo = computed(() => past.value.length > 0)
  const canRedo = computed(() => future.value.length > 0)
  function undo() {
    const previous = past.value.at(-1)
    if (!previous) return
    past.value = past.value.slice(0, -1)
    future.value = [...future.value, draft.value]
    lastKey = null
    draft.value = previous
    notice.value = null
  }
  function redo() {
    const next = future.value.at(-1)
    if (!next) return
    future.value = future.value.slice(0, -1)
    past.value = [...past.value, draft.value]
    lastKey = null
    draft.value = next
    notice.value = null
  }
  /** Back to the draft as saved (as one change, so Undo brings the edits back). */
  function revert() {
    edit(copy(savedDraft.value))
  }

  /** The configuration as the server has it now, replacing what's here (to load the latest). History starts again. */
  function reset(view: TransformConfigurationView) {
    saved.value = view
    start.value = draftOf(view) ?? fresh()
    draft.value = copy(start.value)
    past.value = []
    future.value = []
    lastKey = null
    refused.value = []
    stale.value = null
    notice.value = null
  }

  /** What a refusal says, and whether it's because someone else saved meanwhile. */
  function refusal(error: unknown, what: 'save' | 'apply'): string[] {
    const data = (error as { data?: { data?: { reason?: unknown; latest?: unknown; problems?: unknown }; statusMessage?: string } } | null)?.data
    if (statusOf(error) === 409 && data?.data?.reason === 'stale' && typeof data.data.latest === 'number') stale.value = data.data.latest
    const problems = data?.data?.problems
    if (Array.isArray(problems) && problems.length && problems.every((p) => typeof p === 'string')) return problems as string[]
    const nothing = what === 'save' ? 'nothing was saved' : 'nothing was applied'
    switch (statusOf(error)) {
      case 401: return [`You’ve been signed out, and ${nothing}. Sign in again, then try once more.`]
      case 403: return [data?.statusMessage || `You can’t change this step’s Mapping, and ${nothing}.`]
      case 404: return [data?.statusMessage || `This step can’t be found any more, and ${nothing}.`]
      default: return [`That didn’t work, and ${nothing}. Please try again.`]
    }
  }

  /** Saves the draft: true once the server has it (edits made meanwhile stay unsaved). */
  async function save(): Promise<boolean> {
    if (!canSave.value) return !dirty.value && stale.value === null
    saving.value = true
    refused.value = []
    notice.value = null
    const sent = copy(draft.value)
    try {
      const answer = await options.save({ basedOn: saved.value.draft?.revision ?? null, ...sent })
      saved.value = answer.configuration
      // Saved: this is where editing now stands (edits made while saving stay as they are).
      start.value = draftOf(answer.configuration) ?? fresh()
      notice.value = { kind: 'saved', revision: answer.configuration.draft?.revision ?? 0 }
      return true
    } catch (error) {
      refused.value = refusal(error, 'save')
      return false
    } finally {
      saving.value = false
    }
  }

  /** Saves any unsaved changes, then applies exactly that saved revision. True once applied. */
  async function apply(): Promise<boolean> {
    if (!canApply.value) return false
    if (dirty.value && !(await save())) return false
    const revision = saved.value.draft?.revision
    if (!revision) return false
    applying.value = true
    refused.value = []
    try {
      const answer = await options.apply({ basedOn: revision })
      saved.value = answer.configuration
      const applied = answer.configuration.applied
      notice.value = applied ? { kind: 'applied', version: applied.version, changed: answer.changed } : null
      return true
    } catch (error) {
      refused.value = refusal(error, 'apply')
      // The draft is saved either way: say so, apart from why it wasn't applied.
      if (saved.value.draft) notice.value = { kind: 'saved_not_applied', revision: saved.value.draft.revision }
      return false
    } finally {
      applying.value = false
    }
  }

  return {
    saved, draft, savedDraft, assessment, saving, applying, busy, refused, stale, notice, problems,
    dirty, unsaved, mayEdit, canSave, canApply, canUndo, canRedo,
    edit, undo, redo, revert, reset, save, apply,
  }
}
export type MappingEditor = ReturnType<typeof createMappingEditor>
