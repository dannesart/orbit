# Assistant connection spike (A1.2b): experimental, never merged

Experimental compatibility spike for #49 and #50, on `exp/assistant-connection-spike` only.

**Isolation.** The endpoints exist only when all of these hold:

- `ORBIT_ASSISTANT_SPIKE=on`;
- a **loopback** `ORBIT_SPIKE_DATABASE_URL`;
- that database holds the spike's isolation marker;
- keys and an issuer are set;
- none of Orbit's own settings (`NUXT_DATABASE_URL`, `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `NUXT_SUPABASE_*`, `SUPABASE_*`) is visible to the process;
- if the login shortcut is on, it has a strong access code.

Otherwise every experimental path answers 404 (see `server/spike/isolation.ts`). The spike never uses Orbit's own database connection. Nothing here can reach the shared hosted database.

**A spike process is spike-only** (`server/plugins/assistant-spike.ts`, `server/spike/guard.ts`):

- With `ORBIT_ASSISTANT_SPIKE=on`, only an explicit allowlist of routes is answered. Orbit's pages, `/api` and static files are 404, even when the isolation checks fail.
- Request bodies are capped at 64 KiB, whether declared or streamed.
- Open client registration stops at 25 clients (`ORBIT_SPIKE_MAX_CLIENTS`).
- The login shortcut needs the run's access code. It locks after 5 wrong codes.

**Process isolation.** The launcher and the tests start spike processes with a minimal environment (`isolatedProcessEnv`): `PATH`, `SystemRoot`, `TEMP` and `TMP` only, plus the spike's own settings. The processes are bound to `127.0.0.1`.

**No public tunnels.** Never expose a spike process, or any service on a personal computer, through Cloudflare Tunnel or another public tunnelling service. This is a standing Orbit constraint. Real-client testing (Claude) happens only in an approved, isolated hosted environment.

## Automated evidence

```sh
npx nuxt build && NITRO_PRESET=netlify npx nuxt build
npm run test:spike
```

The suite exercises the built Node server and the built Netlify function handler, each as two instances behind a load balancer over one disposable database, all on loopback.

## Local manual check (loopback only)

```sh
node scripts/spike/start-isolated.mjs [--netlify] [--probe] [--shortcut]
```

This serves `http://127.0.0.1:3917` to this computer only. With `--shortcut`, the terminal prints a one-run access code that the consent page asks for. The server never logs it.
