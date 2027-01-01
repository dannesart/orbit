// Features: Orbit's one catalogue of them. Shared by the server (the draft parser decides which
// Features a step may invoke), the Designer (what can be added, and what a step is called) and the
// Feature Library (what each one is and does). Pure, in memory, and nothing else describes a Feature.
//
// A Feature is a capability, independent of any Workflow. A Workflow's step uses an exact version of
// one (its id and version): never "the latest", and nothing upgrades a step by itself.
//
// Each version is its specification: what it's for, its contract, what it needs configured, how it
// behaves, how it fails and what effects it has. A published version's specification never changes:
// changing how a version behaves, or what it accepts, means a new version, and the earlier one stays
// exactly as it is, under its own identity, for as long as anything names it. Regression tests pin
// each version's specification (test/feature-catalogue.test.ts), which catches an edit; source code
// can't make it impossible.
//
// Three separate questions, each answered on its own (never one overloaded status):
//
//   resolvable      Every version ever published is here and resolves by its exact identity, for as
//                   long as anything may name it. A draft's step naming one stays valid.
//   offered         Whether a version is offered for new steps. Withdrawing one from new steps never
//                   makes an existing reference invalid: it stays resolvable.
//   implementation  What Orbit can do with it today: configure it, run it. A specification is not
//                   evidence that anything has run, and a known Feature isn't necessarily
//                   configurable or executable.
//
// Contracts. Features don't all have fixed input and output Definitions, and none is forced to:
//
//   pass-through  What it hands on is exactly what it received, with the same Definition version
//                 (Orbit.Console).
//   configured    Its configuration gives its contracts (Orbit.Transform: its Mapping names the exact
//                 input and output Definition versions).
//
// Fixed contracts (a Feature that always takes and makes the same Definition versions) are an agreed
// direction for later; they're added when a Feature needs one, not before.
//
// Origin. Every Feature says where it comes from. Today that is Orbit itself; others (installed
// Providers, published reusable Workflows) are later work and take part through this same model.
//
// Names. A Feature's name here is its current one, for people; each version keeps the name it was
// published with. Identity is the id and version, never a name.
//
// Example data is not a Feature: it's a step that starts a flow (workflowGraph.ts).
//
// One Feature, one authoritative home: everything about a Feature version lives with it, and every
// part of Orbit that needs to know reads it from here. The domain rules, including how configuration
// and server-only execution join this registration: docs/domain/features.md.
//
// Console v1 and Transform v1 are the approved experiment's Console v2 and Transform v4 behaviours
// (d166c65, never merged), taken as the first published versions. Their knowledge is taken from it,
// not their implementation: nothing here runs.

/** A Feature version, by its exact identity. */
export interface FeatureRef {
  readonly id: string
  readonly version: number
}

/** Where a Feature comes from. Only Orbit's own exist. */
export type FeatureOrigin = { readonly kind: 'orbit' }

export type FeatureContract =
  | {
      readonly kind: 'pass-through'
      /** What it takes, in words. */
      readonly input: string
      /** What it hands on, in words. */
      readonly output: string
    }
  | {
      readonly kind: 'configured'
      /** What gives its contracts. */
      readonly by: 'mapping'
      readonly input: string
      readonly output: string
    }

/** What has to be configured before it could run; null when there's nothing to configure. */
export interface FeatureConfiguration {
  /** What it's configured with, named. */
  readonly name: string
  /** What that configuration must say, each a requirement. */
  readonly requirements: readonly string[]
}

/** One operation a version owns (configured Features with a function table: Transform). */
export interface FeatureOperation {
  readonly name: string
  /** Its parameters and result, in words: "text → text". */
  readonly signature: string
  readonly text: string
}

/** One way it can end without a result: when, by its code, and in words. */
export interface FeatureFailure {
  readonly code: string
  /** 'before': refused before it runs (nothing it could do happened). 'during': it ran, and its result went nowhere. */
  readonly when: 'before' | 'during'
  readonly text: string
}

/** An illustration, worked from the specification by hand: never evidence of a run. */
export interface FeatureExample {
  readonly title: string
  readonly input: { readonly definition: string; readonly data: Readonly<Record<string, unknown>> }
  /** What it's configured with, in lines; absent when there's nothing to configure. */
  readonly configuration?: readonly string[]
  readonly output: { readonly definition: string; readonly data: Readonly<Record<string, unknown>> }
  readonly note?: string
}

/** What Orbit can do with a version today. Separate from what the version specifies. */
export interface FeatureImplementation {
  /** 'none-needed' when it has nothing to configure. */
  readonly configuration: 'available' | 'not-built' | 'none-needed'
  readonly execution: 'available' | 'not-built'
}

export interface FeatureVersion extends FeatureRef {
  /** The name it was published with. */
  readonly name: string
  readonly purpose: string
  readonly contract: FeatureContract
  /** What it accepts as contracts, beyond flat ones. */
  readonly accepts: readonly string[]
  readonly configuration: FeatureConfiguration | null
  readonly behaviour: readonly string[]
  readonly operations: readonly FeatureOperation[]
  readonly failures: readonly FeatureFailure[]
  readonly effects: readonly string[]
  readonly examples: readonly FeatureExample[]
  /** Offered for new steps. A version that isn't stays resolvable. */
  readonly offered: boolean
  readonly implementation: FeatureImplementation
}

export interface Feature {
  readonly id: string
  /** Its current name, for people. */
  readonly name: string
  /** What it is, in a few words. */
  readonly summary: string
  readonly origin: FeatureOrigin
  /** How it's drawn: its glyph. */
  readonly glyph: 'console' | 'transform'
  /**
   * What each version does, said inside a sentence about a Workflow (its journey, app/workflows/story.ts):
   * plain words, by version. {input} and {output} stand for what reaches it and what it makes; [...] holds
   * the words that lead to the step. Presentation, like its name and glyph: it may be reworded, is no part
   * of a version's specification, and never says more than that specification does. Orbit decides how it's
   * rendered and what every reference means.
   */
  readonly phrases: Readonly<Record<number, string>>
  /** Every published version, oldest first. */
  readonly versions: readonly FeatureVersion[]
}

// --- Failures shared by every Feature: Orbit's execution boundary, around it ---

const NOT_FOUND: FeatureFailure = {
  code: 'not_found',
  when: 'before',
  text: 'What it’s given doesn’t resolve in this workspace: the Record, or the exact Definition version it claims. Another workspace’s is never found.',
}
const INVALID_CONTRACT: FeatureFailure = {
  code: 'invalid_contract',
  when: 'before',
  text: 'A Definition version doesn’t resolve as a whole contract here: a reference is missing, unavailable to this workspace, makes a cycle or goes deeper than Orbit allows.',
}
const INVALID_INPUT: FeatureFailure = {
  code: 'invalid_input',
  when: 'before',
  text: 'What it’s given doesn’t satisfy its own Definition version, whoever made it.',
}
const THREW: FeatureFailure = {
  code: 'threw',
  when: 'during',
  text: 'It stopped with an error. Only the error’s kind is kept, never its message: a message can quote the data.',
}

const consoleV1: FeatureVersion = {
  id: 'orbit.console',
  version: 1,
  name: 'Console',
  purpose: 'Shows exactly what reaches it, so a person can see what a flow carries at that point, and hands it on unchanged.',
  contract: {
    kind: 'pass-through',
    input: 'Any Definition version, as long as the data satisfies it.',
    output: 'Exactly what it received, with the same Definition version.',
  },
  accepts: [
    'Flat Definitions, and composed ones: local objects and references to other Definition versions, at any depth Orbit allows.',
  ],
  configuration: null,
  behaviour: [
    'What it receives has already been resolved and checked against its complete, exactly pinned Definition version before it runs.',
    'It shows that data to whoever is running the flow, exactly as received.',
    'It hands on the same data, with the same Definition version. Orbit checks that it did, rather than trusting it.',
    'Nothing is flattened, normalised or filled in: an absent optional property stays absent, and an empty object stays empty.',
  ],
  operations: [],
  failures: [
    NOT_FOUND,
    INVALID_CONTRACT,
    INVALID_INPUT,
    THREW,
    { code: 'pass_through_broken', when: 'during', text: 'What it handed on isn’t exactly what it received. Nothing is handed on.' },
  ],
  effects: [
    'Shows what it receives to whoever is running the flow. What it shows isn’t stored.',
    'Changes nothing else: no Records, nothing outside the run.',
  ],
  examples: [
    {
      title: 'A person, shown and handed on',
      input: { definition: 'Person v1', data: { name: 'Ada Lovelace', email: 'ada@example.com' } },
      output: { definition: 'Person v1', data: { name: 'Ada Lovelace', email: 'ada@example.com' } },
      note: 'It shows the person exactly as above, and the next step receives the very same Person v1.',
    },
    {
      title: 'An optional property that’s absent stays absent',
      input: { definition: 'Contact v2', data: { name: 'Grace Hopper', address: {} } },
      output: { definition: 'Contact v2', data: { name: 'Grace Hopper', address: {} } },
      note: 'Its optional phone isn’t made up, and its empty address isn’t removed.',
    },
  ],
  offered: true,
  implementation: { configuration: 'none-needed', execution: 'available' },
}

const transformV1: FeatureVersion = {
  id: 'orbit.transform',
  version: 1,
  name: 'Transform',
  purpose: 'Makes new information from what reaches it: an object of another Definition version, built property by property as its Mapping says.',
  contract: {
    kind: 'configured',
    by: 'mapping',
    input: 'Exactly the Definition version its Mapping reads from.',
    output: 'Exactly the Definition version its Mapping builds.',
  },
  accepts: [
    'Flat Definitions, and composed ones on both sides: local objects and references to other Definition versions.',
  ],
  configuration: {
    name: 'A Mapping',
    requirements: [
      'The exact Definition version it reads from, and the exact Definition version it builds.',
      'For each property it builds, a source: a fixed value, a property of what it receives, a value inside a local object or referenced Definition (by exact path), or a call to one of its operations.',
      'An object it builds is made property by property, always or only while a chosen source object is present. A required one is always made.',
      'A value of a referenced Definition version may be copied whole, only from exactly that Definition version.',
      'Every required property of what it builds is made, at every level, by something that can’t be absent there, and of the right type; nothing it doesn’t have is made.',
      'Only operations this version owns. One it doesn’t own is refused, whichever version owns it.',
    ],
  },
  behaviour: [
    'Before it runs, Orbit checks that what it receives is exactly the Definition version its Mapping reads from, and that it accepts the Mapping. Problems are found before it runs, never afterwards.',
    'It builds each property from its source. Each is built on its own: the order of a Mapping’s properties is presentation only.',
    'Absence is never filled in. A source that reads an absent optional property has no value, and its output property is left out; a required property can’t be fed that way.',
    'Absent, empty and incomplete stay different: an object is never left out because it ended up empty.',
    'A value copied whole is copied exactly as received: nested values, absent optional properties and empty objects as they are.',
    'It’s pure: the same input and Mapping always make the same output.',
    'What it makes is checked against the Definition version it builds before it’s handed on.',
  ],
  operations: [
    { name: 'trim', signature: 'text → text', text: 'Removes whitespace from both ends.' },
    { name: 'join', signature: 'list of text, separator → text', text: 'Joins texts, with the separator between each two.' },
    { name: 'firstCharacter', signature: 'text → text', text: 'The first character (its first Unicode code point, after NFC normalisation), or empty text for empty text.' },
    { name: 'uppercase', signature: 'text → text', text: 'Unicode’s default upper case, never a locale’s. Text may grow: “ß” becomes “SS”.' },
    { name: 'lowercase', signature: 'text → text', text: 'Unicode’s default lower case, never a locale’s.' },
  ],
  failures: [
    { code: 'not_configured', when: 'before', text: 'It has no Mapping: there’s nothing to run, and nothing is made up to run it with.' },
    NOT_FOUND,
    INVALID_CONTRACT,
    INVALID_INPUT,
    { code: 'contract_mismatch', when: 'before', text: 'What it receives isn’t exactly the Definition version its Mapping reads from. Alike isn’t enough.' },
    { code: 'invalid_mapping', when: 'before', text: 'It doesn’t accept the Mapping: an operation it doesn’t own, a source it can’t read, a required property that may be absent or isn’t made, a wrong type, or something the built Definition doesn’t have.' },
    THREW,
    { code: 'invalid_output', when: 'during', text: 'What it made doesn’t satisfy the Definition version it builds. Nothing is handed on.' },
  ],
  effects: [
    'None: it only makes its output. Nothing is stored, sent or changed.',
  ],
  examples: [
    {
      title: 'A badge from a person',
      input: { definition: 'Person v1', data: { firstName: '  ada ', lastName: 'Lovelace' } },
      configuration: [
        'Reads Person v1, builds Badge v1',
        'initials ← join([firstCharacter(trim(firstName)), firstCharacter(lastName)], "")',
        'displayName ← join([trim(firstName), uppercase(lastName)], " ")',
      ],
      output: { definition: 'Badge v1', data: { initials: 'aL', displayName: 'ada LOVELACE' } },
    },
    {
      title: 'An absent optional property is left out',
      input: { definition: 'Person v2', data: { firstName: 'Grace' } },
      configuration: [
        'Reads Person v2, builds Greeting v1',
        'hello ← join(["Hello", firstName], " ")',
        'nickname ← nickname (optional on both sides)',
      ],
      output: { definition: 'Greeting v1', data: { hello: 'Hello Grace' } },
      note: 'nickname is absent in the input, so it’s left out of the output, never filled in.',
    },
  ],
  offered: true,
  implementation: { configuration: 'available', execution: 'available' },
}

const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) freeze(inner)
    Object.freeze(value)
  }
  return value
}

/** Every Feature Orbit has, in the order they're offered. */
export const FEATURES: readonly Feature[] = freeze([
  { id: 'orbit.console', name: 'Console', summary: 'Shows what reaches it', origin: { kind: 'orbit' }, glyph: 'console', phrases: { 1: '[displays {input}]' }, versions: [consoleV1] },
  { id: 'orbit.transform', name: 'Transform', summary: 'Makes new information from what reaches it', origin: { kind: 'orbit' }, glyph: 'transform', phrases: { 1: '[transforms] {input} into {output}' }, versions: [transformV1] },
] satisfies Feature[])

export const featureKey = (ref: FeatureRef) => `${ref.id}@${ref.version}`

/** A Feature, by its exact id. */
export const featureById = (id: unknown, features: readonly Feature[] = FEATURES): Feature | null => features.find((f) => f.id === id) ?? null

/** A version, by its exact identity: resolvable whether or not it's offered. Null for anything else. */
export function resolveFeature(ref: { id: unknown; version: unknown }, features: readonly Feature[] = FEATURES): { feature: Feature; version: FeatureVersion } | null {
  const feature = featureById(ref.id, features)
  const version = feature?.versions.find((v) => v.version === ref.version)
  return feature && version ? { feature, version } : null
}

/** The versions offered for new steps, each with its Feature. */
export const offeredVersions = (features: readonly Feature[] = FEATURES): { feature: Feature; version: FeatureVersion }[] =>
  features.flatMap((feature) => feature.versions.filter((v) => v.offered).map((version) => ({ feature, version })))

/** A version's latest sibling: for saying which is newest, never for choosing one. */
export const latestVersion = (feature: Feature): FeatureVersion => feature.versions.at(-1)!

/** Where a Feature comes from, in words. */
export const originWords = (origin: FeatureOrigin) => (origin.kind === 'orbit' ? 'Orbit' : 'Unknown')

/** Every resolvable version, in words: "Console v1 or Transform v1". */
export function resolvableWords(): string {
  const all = FEATURES.flatMap((f) => f.versions.map((v) => `${v.name} v${v.version}`))
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} or ${all.at(-1)}` : all.join('')
}
