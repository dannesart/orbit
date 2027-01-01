# Features

What a Feature is in Orbit, how its versions behave over time, and where everything about a Feature belongs. These are the domain's rules; the last sections say how Orbit applies them today and as configuration and execution arrive.

## Concepts

**Feature.** A capability, independent of any Workflow: Orbit.Console shows what reaches it, Orbit.Transform makes new information from it. A Feature has an identity (`orbit.console`), a current name for people, and an **origin**: where it comes from. Today every Feature is Orbit's own. Installed Providers and published reusable Workflows are later origins, and they take part through this same model.

**Feature version.** One exact, fixed behaviour of a Feature, identified by its id and version together (`orbit.transform@1`). A version is its **specification**:
- its purpose;
- its contract;
- what it must be configured with;
- how it behaves;
- how it fails;
- what effects it has;
- examples of it.

Identity is never a name. Each version keeps the name it was published with.

**Step.** A configured use of one exact Feature version in a Workflow. A Workflow's Input is a step that says what it starts with ([workflow-input.md](workflow-input.md)). It is not a Feature.

**Contract kinds.** Features don't all have fixed input and output Definitions, and none is forced to:
- **pass-through:** what it hands on is exactly what it received, with the same Definition version (Console);
- **configured:** its configuration gives its contracts (Transform: its Mapping names the exact Definition versions it reads and builds).

Fixed contracts are an agreed direction for later. They are added when a Feature needs one.

**Selectable.** Whether a version is offered for new steps. Every published version stays **resolvable** by its exact identity, offered or not, for as long as anything names it.

**Implementation availability.** What Orbit can do with a version today: configure it, and run it. These are facts separate from the specification and from each other. A known Feature isn't necessarily configurable or executable, and a specification is never evidence that anything has run.

## One Feature, one authoritative home

Everything that makes a Feature version what it is lives with that version, in one registration:
- its specification;
- its configuration requirements, and the validation of a configuration against them;
- its execution behaviour.

Everything that needs to know about a Feature reads that registration, and keeps no description of its own:
- the Feature Library;
- the Designer;
- the server (the draft parser, and later configuration and execution);
- assistant capabilities.

So adding or updating a Feature means changing its registration, not maintaining independent descriptions, capability lists or behaviour rules across unrelated parts of the application.

**Feature-specific logic belongs with the Feature.** Something true of one Feature, or decided by which Feature a step uses, is said by that Feature's registration.

**Shared domain infrastructure remains shared.** Some rules hold for every Feature, and they're decided from what a registration says, never from which Feature it is:
- Definitions and their exact resolution within a workspace;
- the Workflow graph and its connection rules;
- the execution boundary that resolves and validates input, checks contracts, and records what happened;
- the failure model around every run;
- authority and workspace isolation.

For example, whether a step passes on what reaches it is decided by its version's contract kind, never by testing for `orbit.console`.

## Versions keep their behaviour

- A published version's specification and behaviour never change, by anyone, for any reason.
- A **behavioural change introduces a new version**. That includes accepting something the version used to refuse, a new operation, or different handling of absence. The earlier version stays exactly as it was, under its own identity.
- Nothing upgrades a step by itself. Which version a step uses changes only when someone chooses another.
- Withdrawing a version from new steps never invalidates an existing reference: it stays resolvable.
- Evidence of a run, when runs exist, names the exact version that ran, never a "current" one.

## Server-only execution and credentials

A Feature's single registration doesn't mean a single file shipped everywhere.

**What the Designer and the Library need is safe to run anywhere,** so it lives in shared code:
- the specification;
- configuration requirements and their validation, so the Designer can explain a problem before the server decides it, as with Definitions.

**Execution behaviour, and anything that reaches outside Orbit, is server-only.** That includes credentials, Provider connections and external calls.
- It is registered under the same exact identity as the version it implements, and lives where client code can't import it.
- A credential is never part of a Feature's registration or specification.
- Installing a Provider and authorising a connection to an external system are separate concepts, with their own authority.

**Completeness is checked, not assumed.**
- Every version whose implementation says it can run has exactly one server implementation.
- No server implementation exists for a version the registration doesn't have.
- The implementation's identity matches its registration exactly.

## How Orbit applies this today

- **The registration** is Orbit's Feature catalogue, [`shared/features/featureCatalogue.ts`](../../shared/features/featureCatalogue.ts). It holds Console v1 and Transform v1 with:
  - full specifications;
  - their contract kinds;
  - whether each is offered;
  - their implementation availability (both run; Transform v1 is configured in Mapping Studio: see [Mappings](mappings.md) and [Executions](executions.md)).
- **The catalogue's consumers:**
  - the server's draft parser, which accepts any resolvable version and refuses anything else, using the catalogue's own words;
  - the Designer (what can be added, what a step is called, what it would receive, what it needs);
  - the Feature Library;
  - assistants, through the Read Features capability ([assistant-authority.md](assistant-authority.md)). Its two tools map the registration as it is, by exact identity, and keep no description of their own ([`server/assistant/feature-tools.ts`](../../server/assistant/feature-tools.ts)).
- **Pinned specifications.** Regression tests pin each published version's specification ([`test/feature-catalogue.test.ts`](../../test/feature-catalogue.test.ts)). That catches an edit, though source code can't make one impossible. A failing pin means publishing a new version, never updating the pin.
  - The pin covers every field of the specification, and only the specification.
  - Implementation availability is a separate fact, pinned by its own test. It changes as Orbit builds things, never as a new version.
- **Implementations** ([`shared/features/featureImplementations.ts`](../../shared/features/featureImplementations.ts)): what Orbit has built to fulfil an exact published version, under that version's identity.
  - Today that's Transform v1's operation signatures: the types of the five operations its specification lists.
  - They fulfil the specification without becoming a second one. A test holds them to it: the same operations, in order, with the same arity and results.
  - The Mapping checker uses them, and so does the execution boundary when it checks a Mapping before running it.
  - The Mapping model and its checks are shared infrastructure, outside any Feature ([mappings.md](mappings.md)).
- **Phrases.** Each Feature says what each of its versions does inside a sentence, for a Workflow's journey ([workflows.md](workflows.md)): "[displays {input}]", "[transforms] {input} into {output}".
  - A phrase is plain presentation data, like the Feature's name and glyph. It's no part of a version's immutable specification, so rewording it makes no new version, and it never says more than that specification does.
  - Orbit renders it and decides what each reference means and where it leads. A phrase holds no markup and no addresses.
- **The one Feature-specific thing outside the catalogue** is each Feature's glyph drawing (`StepIcon.vue`). The catalogue names the glyph. The drawing is presentation, not a rule.

- **Execution** (server-only, [`server/execution/`](../../server/execution/)): Console v1 and Transform v1 run, each implementation registered under its version's exact identity, with Transform v1's operation behaviour beside it. A completeness check (and a test) holds every version that says it runs to exactly one implementation, and nothing else. The execution boundary around them is shared infrastructure ([executions.md](executions.md)).

## Applying it as configuration and execution arrive

Each part arrives with the version that needs it, never as an empty module ahead of it.
- **Configuration.** A version's configuration requirements gain their validation alongside its specification, in shared code. The Designer and the server use that one validation; neither keeps rules of its own.
- **Execution.** A version's run arrives as a server-only implementation under its exact identity, with the completeness check above. Its implementation availability becomes `available` only when that implementation exists and is tested.
- **Assistants.** Assistants already discover Features from this registration (Read Features). Anything that later recommends Features reads the same registration. Recommendations are based on actual availability, contracts, behaviour and compatibility, never simply the latest version, and assistants keep no list of their own.
- **New origins.** Providers and published reusable Workflows register their Features through this same model, with their origin stated. Persistence arrives only when such an origin needs it.

## Not covered here

Provider installation, reusable Workflows and assistant Feature recommendations don't exist yet. Each arrives as its own change, following these rules.
