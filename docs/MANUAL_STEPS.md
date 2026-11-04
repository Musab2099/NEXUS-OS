# Manual steps

Everything in this file has to be done by hand. The repository cannot do it from
the terminal, and nothing here is applied automatically.

## 1. Apply the Supabase migrations (in order)

Open the Supabase project → **SQL Editor** → run each file from
`supabase/migrations/` in this order, oldest first:

1. `20260805120000_add_auth_user_scoping.sql`
2. `20260805130000_create_workout_logs.sql`
3. `20260928120000_add_nexus_user_scoping.sql`
4. `20261007000000_rls_passphrase_events.sql`
5. `20261012000000_server_only_state.sql`

The last one is the one that matters for the current transport: it drops every
anonymous policy, revokes `anon`/`authenticated` access to `nexus_state`,
`nexus_events` and the state/event RPCs, and leaves `service_role` as the only
caller. Existing rows are kept. It is wrapped in a transaction, so a failure
rolls back.

Verify in the SQL editor after applying:

```sql
-- expect zero rows
select schemaname, tablename, policyname
from pg_policies
where schemaname = 'public' and tablename in ('nexus_state', 'nexus_events');

-- expect no anon/authenticated grants on the two tables
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('nexus_state', 'nexus_events')
order by table_name, grantee;
```

There is no passphrase to initialize for the current transport. `set_passphrase`
stays in the database for compatibility but the gateway no longer uses it.

## 2. Generate the device key

```bash
openssl rand -hex 32
```

Use the result as `NEXUS_SECRET` in step 3. Every device enters the same value
once in the app's sync prompt; it is stored locally as `nexus_passphrase_v1`.
Treat it like a password: anyone with it can read and write NEXUS cloud data.

## 3. Configure Vercel environment variables

Vercel → Project → **Settings → Environment Variables**, for Production and
Preview:

| Variable | Value |
| --- | --- |
| `NEXUS_SECRET` | the value from step 2 |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → **Settings → API → `service_role` secret** |

`SUPABASE_SERVICE_ROLE_KEY` must never be exposed to the browser, committed, or
prefixed with `NEXT_PUBLIC_`/`VITE_`. The build does not inject it into any
asset (see `docs/SECURITY_NOTES.md`).

Then redeploy so the function picks up the new variables.

## 4. Verify the deployed gateway

```bash
# 401 without the key
curl -i -X POST https://<deployment>/api/state \
  -H 'Content-Type: application/json' \
  -d '{"action":"read","key":"ping"}'

# 200 { data: [] } with the key
curl -i -X POST https://<deployment>/api/state \
  -H 'Content-Type: application/json' \
  -H "X-Nexus-Key: $NEXUS_SECRET" \
  -d '{"action":"read","key":"ping"}'
```

A `503 {"error":"Sync is not configured"}` means an environment variable is
missing on that deployment. A `502` means Vercel reached Supabase but Supabase
rejected the call — usually a migration that has not been applied.

## 5. Local development

`npm run dev` serves `dist/` with a plain static server, which does **not**
execute `api/state.js`. Without a gateway the app runs local-first and the
topbar shows the sync status as offline/pending; nothing is lost, writes stay
queued.

For real sync locally, use a Vercel development runtime (`vercel dev`) with the
same three environment variables in `.env.local`, then open the app through
that runtime's URL.

## 6. Deployed-preview test run

The browser suite targets `http://127.0.0.1:3100` and its own mocked gateway by
default. To smoke-test a real deployment instead:

```bash
BASE_URL=https://<preview-url> npm --prefix tests test
```

A local pass is not proof of Vercel routing or real Supabase behaviour.
