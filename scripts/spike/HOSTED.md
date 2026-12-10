# Hosted experiment (A1.2b): procedure for approval

**Status:** prepared, not approved. Nothing below has been created or deployed.

**Purpose:** one isolated hosted deployment for two kinds of evidence:

- Orbit's built Netlify function running on **Netlify's real runtime**;
- a **real Claude connection**, through a stable HTTPS issuer.

**Not this:** production assistant functionality. It's the compatibility spike, behind its allowlist.

**Standing constraints:**

- No public tunnels from a personal computer.
- No Codespaces.
- Nothing touches Orbit's production site, its settings or its Supabase project.

## The pieces

| Piece | What | Created by |
|---|---|---|
| Disposable database | A **new, empty Supabase project**, ideally in a **separate Supabase account** used only for this experiment, in Orbit's production region | Daniel, in the dashboard |
| Throwaway site | A **new Netlify site in a separate Netlify account**, **not linked to Git**, at `https://<name>.netlify.app` | Daniel |
| Runtime settings | A private file written by `setup-hosted-db.mjs` outside the repository, then imported into the site | Daniel runs the script |
| Deployment artifact | `.spike-artifact/` (function + `robots.txt` + `MANIFEST.json`) from a committed state | Claude (`package-hosted.mjs`) |
| Deploy | `netlify deploy --prod --no-build` of that artifact | Daniel, in his own terminal |
| Verification | `hosted-check.test.ts` against the issuer: public checks need no secret | Claude (public checks); Daniel (full journey, with the code) |

### Why a separate Supabase project rather than Neon

Orbit already runs on Supabase. A disposable Supabase project exercises what production uses:

- the Supavisor transaction pooler on port 6543 (`prepare: false`);
- `orbit_app.<ref>` user names;
- the `extensions` schema;
- the provider's certificate chain;
- the region;
- the SCRAM-only password procedure.

Neon's only meaningful advantages are a separate provider and more free-tier headroom. Neither is decisive:

- **Separation:** the database is positively identified, and the setup refuses any database that has ever held Orbit. Mistaking one database for the other fails closed.
- **Headroom:** a separate Supabase account gives the experiment its own free quota. Supabase allows 2 active free projects per user, counted across all their organizations.

## Isolation: what protects what

**Every request (stateless, so it holds on every serverless invocation):**

- The route allowlist: only the spike's routes; Orbit's pages, `/api` and static files are 404.
- Host and `X-Forwarded-*` are overwritten from the configured issuer before any library reads them. Without this, oidc-provider published endpoints at a forged host; a test shows both behaviours.
- The 64 KiB body cap, checked before authentication.
- Origin refusal on `/mcp`.
- Token validation. Grants and tokens are read from the database.

**Each instance (process-local, re-established by every cold start):**

- The isolation decision (`spikeState`): settings, issuer, the **verified TLS connection to the approved host**, and the **database's identity**. Each new instance proves these again on its first request; a running instance keeps its decision.
- The CIMD document cache (oidc-provider's, in memory).
- The registration fast path. It's a cheap pre-check; the database is the authority.
- One database connection.

**Database (durable, shared by all instances and invocations):**

- **The client registration ceiling:** a trigger on every insert, serialized by an advisory lock. Proven on real PostgreSQL with 40 concurrent sessions, and in deterministic interleavings.
- **The login shortcut's lockout:** the count of wrong codes.
- Authorization codes and their consumption, tokens, refresh rotation and reuse detection, grants and revocation.
- Orbit sessions created by the shortcut.
- The registration limit's value, and the database's identity.

**The platform:**

- Netlify's request payload limit (6 MB).
- TLS to the public.

**Not protected (accepted for a short experiment):**

- **No per-IP rate limiting.** Only the total of 25 registered clients is capped.
- **Unbounded protocol rows.** Interactions and sessions grow with authorization attempts (each expires by TTL, but rows are never cleaned up).
- **The function contains Orbit's server bundle.** That includes its page renderer and `/api` handlers, unreachable behind the allowlist.

## The Netlify token: never in Claude Code's reach

- **No scopes:** a Netlify personal access token acts as its user, on every site that user can reach.
- **`netlify login` is avoided:** it stores a token in the user's profile, which any program running as that user can read, Claude Code included.
- **Instead:**
  1. Use a **separate Netlify account** that owns only the throwaway site, so a token reaches nothing else.
  2. Create a personal access token there, with the shortest expiry offered. Whether Netlify tokens can expire is unverified.
  3. Put it in **one terminal session only**: `$env:NETLIFY_AUTH_TOKEN = '<token>'` in PowerShell. Don't save it in a file and don't run `netlify login`.
  4. Run the Netlify commands **yourself** in that terminal. Claude prepares them and never runs them.
  5. **Revoke the token** right after the deploy and the settings import. Close the terminal.
- **Alternatives rejected:**
  - A Git-linked site would give the throwaway account's Netlify app access to the repository.
  - Netlify's deploy API needs the same token, plus custom code.
- **Download:** the CLI comes through `npx netlify-cli@<pinned version>`, which needs your approval.

## Procedure

**0. Approvals (you).** Agree to:

- a separate Supabase account and a new free project;
- a separate Netlify account and site;
- downloading `netlify-cli` with `npx`;
- a personal access token used as described above.

**1. Artifact (Claude, local).** From the pushed commit:

```sh
NITRO_PRESET=netlify npx nuxt build
node scripts/spike/package-hosted.mjs
```

Report the manifest: commit, file count, checks.

**2. Database (you, Supabase dashboard).**

1. Create the project in the new account, named e.g. `orbit-spike-<date>`, in the production region.
2. Let Supabase generate the database password.
3. Copy the **transaction pooler** URI (port 6543, user `postgres.<ref>`) into your terminal only.
4. If verification needs it, download the CA certificate: Database settings → SSL. It's public, not a secret.

**3. Site (you, in your token terminal).**

```powershell
npx netlify-cli@<pinned> sites:create --name orbit-spike-<random>
```

Note the site id and URL. The issuer is exactly `https://orbit-spike-<random>.netlify.app`.

**4. Provision (you, same terminal).** The database URL comes from that terminal's environment only:

```powershell
$env:SPIKE_SETUP_DATABASE_URL = '<pooler URI>'
node scripts/spike/setup-hosted-db.mjs --approved-host <pooler host> --confirm-disposable <pooler host> `
  --issuer https://orbit-spike-<random>.netlify.app --out $HOME\orbit-spike\spike-hosted.env [--ca-file <ca.crt>]
Remove-Item Env:SPIKE_SETUP_DATABASE_URL
npx netlify-cli@<pinned> env:import $HOME\orbit-spike\spike-hosted.env --site <site id>
```

- **Prints:** the database identity and the names of the settings written. Nothing secret.
- **Refuses:** any database that already holds `orbit` or `orbit_spike`.

**5. Pre-deployment checklist (you).** See below.

**6. Deploy (you, same terminal).**

```powershell
npx netlify-cli@<pinned> deploy --prod --no-build --dir .spike-artifact/publish --functions .spike-artifact/functions --site <site id>
```

Then revoke the personal access token and close the terminal.

**7. Hosted checks.**

- **Public (Claude, outbound only):**
  ```sh
  SPIKE_HOSTED_ISSUER=https://orbit-spike-<random>.netlify.app npx vitest run --config vitest.spike.config.ts test/spike/hosted-check.test.ts
  ```
- **Full journey (you):** the same command with `SPIKE_SHORTCUT_CODE` set in your terminal, from your settings file.

**8. Claude (you).**

1. In Claude, go to Settings → Connectors → Add custom connector, and enter `https://orbit-spike-<random>.netlify.app/mcp`.
2. On Orbit's experimental page, enter the run's access code (`ORBIT_SPIKE_LOGIN_SHORTCUT_CODE` in your settings file) and choose a test account. Check the details, then press **Allow**.
3. **Check:** connected, with an empty catalogue.
4. **Revoke:** use `/spike/connections`, then check that Claude can't use the connector.

**9. Teardown (you, with Claude checking).** See below.

## Pre-deployment isolation checklist

- [ ] **The Supabase project is new and disposable:** created for this experiment, in the separate account, with "spike" in its name. Its project ref is not production's; compare them in the dashboards and paste neither anywhere.
- [ ] **Setup succeeded:** `setup-hosted-db.mjs` printed "Provisioned the disposable database (identity …)". It refuses any database holding `orbit`.
- [ ] **The Netlify site is in the separate account and not linked to Git:** Site configuration → Build & deploy shows no repository, and there are no build hooks.
- [ ] **Exactly the expected variable names, and nothing else:**
  - `ORBIT_ASSISTANT_SPIKE`, `ORBIT_SPIKE_ISSUER`;
  - `ORBIT_SPIKE_DATABASE_URL`, `ORBIT_SPIKE_DATABASE_ID`, `ORBIT_SPIKE_DATABASE_HOST`, and `ORBIT_SPIKE_DATABASE_CA` if used;
  - `ORBIT_SPIKE_COOKIE_KEYS`, `ORBIT_SPIKE_JWKS`;
  - `ORBIT_SPIKE_LOGIN_SHORTCUT`, `ORBIT_SPIKE_LOGIN_SHORTCUT_CODE`;
  - `ORBIT_SPIKE_PROBE_TOOL`.

  Nothing named `NUXT_*`, `SUPABASE_*` or `DATABASE_URL` (the spike refuses to run if those are present). The team's shared variables are empty.
- [ ] **Issuer and host match:** `ORBIT_SPIKE_ISSUER` is exactly the site's https URL, and `ORBIT_SPIKE_DATABASE_HOST` is exactly the pooler host.
- [ ] **The artifact is the pushed commit:** `MANIFEST.json` names it, `dirty` is false, and all checks are listed.
- [ ] **The token is confined:** it's in one terminal session only, not saved, and `netlify login` wasn't used.
- [ ] **The settings file is outside the repository,** and only you can read it.
- [ ] **Production is untouched:** no change to the production Netlify site, its variables, or the production Supabase project.

## Teardown checklist

- [ ] **Claude:** remove the custom connector.
- [ ] **Netlify:** delete the site. That removes its deploys, function and variables. Then check that `https://orbit-spike-<random>.netlify.app/mcp` no longer answers.
- [ ] **Netlify:** revoke the personal access token if not yet done. Delete the experiment account, or keep it empty.
- [ ] **Supabase:** delete the project (Project settings → General). Delete the experiment account, or keep it empty.
- [ ] **Local:**
  - delete the settings file (it holds the database password, keys and the access code);
  - delete `.spike-artifact/`, and any `.netlify/state.json` the CLI wrote;
  - close the token terminal.
- [ ] **Report back (no secrets):** what was deleted, and any errors. Claude records the evidence.

## Known gaps to verify on the first deploy

- **Function packaging:** whether `netlify deploy --no-build --functions` packages the Nitro function as built (`nodeBundler: "none"`, `includedFiles`). The manifest records exactly what was handed over.
- **Static files:** whether a publish folder holding only `robots.txt` deploys as expected.
- **TLS:** whether Supabase's pooler certificate verifies against the system's roots, or needs `--ca-file`. The setup script verifies before writing anything.
- **Settings import:** whether `env:import` takes the single-quoted values literally (the setup's format).
