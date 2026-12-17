# Orbit

Nuxt 4 · TypeScript · Tailwind v4 · Supabase (Auth + PostgreSQL). Requires Node ≥ 22.22.

```sh
npm install
npm run dev                       # http://localhost:3100
npm run build && npm run preview  # production build, also on :3100
npm test                          # unit + HTTP tests on an in-process Postgres (no network)
npm run typecheck
npm run db:migrate                # apply pending migrations (needs MIGRATION_DATABASE_URL)
npm run db:password               # new orbit_app password: prints SQL with a verifier only
```

A production build trusts only the origins it is configured with, so for a local `npm run preview` set
`NUXT_TRUSTED_ORIGINS=http://localhost:3100`; without it, every request that changes something is refused.

Copy `.env.example` to `.env` and fill in the values it describes. Local development and Netlify
use the same Supabase project.

## Data (Supabase PostgreSQL)

Orbit's tables live in a private `orbit` schema that Supabase's Data API does not expose.
Only the server talks to the database:

- **The app** connects as `orbit_app` (`NUXT_DATABASE_URL`, transaction pooler, port 6543).
  That role can only read and write Orbit's tables.
- **Migrations** (`server/db/migrations/*.sql`) are applied explicitly with `npm run db:migrate`,
  as the `postgres` role (`MIGRATION_DATABASE_URL`, session pooler, port 5432). They run once each,
  in order, in one transaction. Netlify never holds these credentials.

Both URLs use Supabase's pooler host (Database → Connect); the direct `db.<ref>.supabase.co` host
is IPv6-only.

**TLS: the database's identity is verified, not only encrypted** (`server/db/tls.ts`). The app and
the migration runner trust only Supabase's own database CA roots, bundled in that file, and check
that the server's certificate is for the host connected to. Anything else is refused before any
credentials are sent. There's no fallback and no setting to weaken it: an `sslmode` in a
connection URL is ignored. System trust stores don't include Supabase's private CA, which is why the
roots are bundled. A database on this machine (`localhost`, `127.0.0.1`, `::1`) is reached
without TLS, for local development and tests.

*Certificate rotation:* when Supabase publishes a new root, add it to `SUPABASE_DATABASE_CA` in
`server/db/tls.ts` (keeping the current ones until they're no longer used) after checking its
SHA-256 fingerprint against Database settings → SSL configuration → Download certificate. The
2021 root and its 2025 re-issue are both trusted today. A connection refused with
`SELF_SIGNED_CERT_IN_CHAIN` or `UNABLE_TO_GET_ISSUER_CERT` means a root is missing; one refused with
`ERR_TLS_CERT_ALTNAME_INVALID` means the URL's host isn't one the certificate names (use the pooler
host name, never an IP address).

First-time setup:

1. `npm run db:migrate` creates the schema and the `orbit_app` role (without a password).
2. `npm run db:password` generates a password locally and prints an `ALTER ROLE` statement that
   carries only its SCRAM verifier. Run that statement in the Supabase SQL editor, then store the
   printed connection URL as `NUXT_DATABASE_URL` in `.env` and in Netlify. Never set the password
   with a plaintext `ALTER ROLE … PASSWORD '…'`: Supabase logs DDL statements, so it would end up
   in the database logs.

## Sign-in (Supabase Auth, email codes)

In Supabase, enable Email sign-in and put `{{ .Token }}` (not `{{ .ConfirmationURL }}`) in both
the **Magic Link** and **Confirm signup** templates: new addresses receive the latter.

Supabase only proves the email address. Orbit then issues its own session cookie, and
workspace access is decided solely by Orbit's memberships.

## Netlify

Nuxt deploys without extra configuration. In Site configuration → Environment variables, set
`NUXT_SUPABASE_URL`, `NUXT_SUPABASE_KEY` and `NUXT_DATABASE_URL`. Deploy previews share the same
database.
