# Assistant connection spike (A1.2b): experimental, never merged

Experimental compatibility spike for #49 and #50, on `exp/assistant-connection-spike` only.

**Isolation.** The endpoints exist only when all of these hold (see `server/spike/isolation.ts`):

- `ORBIT_ASSISTANT_SPIKE=on`.
- None of Orbit's own settings is visible to the process: `NUXT_DATABASE_URL`, `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `NUXT_SUPABASE_*` or `SUPABASE_*`.
- The issuer is configured explicitly: https, or http on loopback for local runs.
- The database is **positively identified** (`server/spike/database.ts`):
  - It's on loopback (local), or exactly at the approved host `ORBIT_SPIKE_DATABASE_HOST` (hosted). A hosted database is reached over TLS with a **verified certificate and host name**, against the system's roots or `ORBIT_SPIKE_DATABASE_CA`.
  - It holds the spike's marker **with the exact random database id** (`ORBIT_SPIKE_DATABASE_ID`) that the spike's setup minted for it.
  - Connection options in the URL (such as `sslmode`) are refused.
  - There is no deny-list: a database that isn't positively identified is refused.
- Keys are set.
- If the login shortcut is on, it has a strong access code.

Otherwise every experimental path answers 404. The spike never uses Orbit's own database connection.

**A spike process is spike-only** (`server/plugins/assistant-spike.ts`, ahead of Nitro's static handler):

- **Allowlist:** with the spike on, only an explicit allowlist of routes is answered. Orbit's pages, `/api` and static files are 404, even when the isolation checks fail.
- **Issuer from configuration only:** Host and `X-Forwarded-*` are overwritten from the configured issuer before any library reads them, so a forged header can't change the published endpoints.
- **Body cap:** request bodies are capped at 64 KiB, declared or streamed, before authentication.
- **Registration ceiling:** open client registration stops at the database's limit (`orbit_spike.limits`, 25 by default). It's enforced by a database trigger, so concurrent requests on any number of instances can't exceed it.
- **Login shortcut:** it needs the run's access code, and locks after 5 wrong codes. The count is in the database, shared by all instances.

**Process isolation (local).** The launcher and the tests start spike processes with a minimal environment (`isolatedProcessEnv`): `PATH`, `SystemRoot`, `TEMP` and `TMP` only, plus the spike's own settings. They are bound to `127.0.0.1`. On Windows, libuv also adds a fixed set of identity and path variables.

**No public tunnels.** Never expose a spike process, or any service on a personal computer, through Cloudflare Tunnel or another public tunnelling service. This is a standing Orbit constraint, and Codespaces aren't used either. Real-client testing happens only in the approved isolated hosted deployment: see [HOSTED.md](HOSTED.md). That page covers the procedure, both checklists, and which protections are per request, per instance, or in the database.

## Automated evidence

```sh
npx nuxt build && NITRO_PRESET=netlify npx nuxt build
npm run test:spike
```

| File | Covers |
|---|---|
| `compat.test.ts` | The built Node server and the built Netlify function handler, each as two instances behind a load balancer over one disposable database |
| `database-tls.test.ts` | Verified TLS, with a throwaway CA from Git's OpenSSL |
| `client-limit.pg.test.ts` | The registration ceiling under real PostgreSQL 17 concurrency (embedded-postgres) |
| `hosted-setup.test.ts` | The hosted setup script and the deployment artifact |
| `hosted-check.test.ts` | The post-deployment check, against a local Netlify function |

Everything runs on loopback. Run Vitest from an upper-case `C:\` working directory on Windows: a lower-case `c:\` makes Vitest load two copies of its runner.

## Local manual check (loopback only)

```sh
node scripts/spike/start-isolated.mjs [--netlify] [--probe] [--shortcut]
```

This serves `http://127.0.0.1:3917` to this computer only. With `--shortcut`, the terminal prints a one-run access code that the consent page asks for. The server never logs it.
