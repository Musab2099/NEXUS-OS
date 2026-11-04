# Security notes — NEXUS cloud sync

**Scope:** the `/api/state` transport, the Supabase tables, and the device key.
Written to describe what exists today, not what would be ideal.

## Current design

```
browser ──POST /api/state (X-Nexus-Key)──▶ Vercel function ──service_role──▶ Supabase
```

- No user accounts. There is exactly one data owner (`user_id = 'nexus-ibrahim'`).
- `api/state.js` is the only path to the tables. It compares `X-Nexus-Key` to
  `NEXUS_SECRET` with SHA-256 + `timingSafeEqual`, validates the request shape,
  rejects payloads over 1 MB, and calls the RPCs with `SUPABASE_SERVICE_ROLE_KEY`.
- The service key never reaches the browser. The build does not read or inject
  Supabase credentials; `sync.js` only knows its own origin and the device key.
- RLS is enabled on `nexus_state` and `nexus_events` with **no allow policies**,
  and `anon`/`authenticated` have no table or function grants. Only
  `service_role` (which bypasses RLS by design) can read or write.
- Responses are `Cache-Control: no-store`; the service worker never intercepts
  `/api/`.
- Rejected device keys are cleared locally, writes stay queued, and the UI shows
  **Locked** instead of silently discarding data.

## What this does protect

- Casual discovery: the anon key and the database URL are not in shipped assets,
  and direct PostgREST access from the browser is denied.
- Cross-user access: there is no multi-user surface to reach.
- Data loss on a wrong key: a rejected key never overwrites cloud rows.
- Duplicate activity from replays: event IDs are deterministic per source
  activity and the events table has a unique source index.

## What this does NOT protect

- **Anyone with the device key has full read/write access to all NEXUS data.**
  The key is a single shared bearer secret, not per-device or per-user. There is
  no revocation list and no per-device attribution.
- **Same-origin scripts can read the key.** It lives in `localStorage`
  (`nexus_passphrase_v1`). Any XSS in a NEXUS page, or any script served from the
  same origin, can exfiltrate it and the data. There is no CSP configured.
- **No brute-force throttling.** Failed attempts are not counted or rate limited.
  A 64-hex-character secret makes guessing impractical; a short secret does not.
- **No encryption at the application layer.** Data is protected by Supabase's
  storage encryption and Vercel TLS only; the operator of either can read it.
- **No audit trail of who changed what.** Events have IDs, not authors.
- **The device key is typed by hand.** A mistyped value produces a locked client,
  not a helpful error.
- **Deletion is logical.** `set_state` with `p_data: null` deletes the row, and
  tombstones prevent clients from restoring it, but Supabase backups may retain
  older copies for their retention window.
- **The Supabase project itself is the trust boundary.** Anyone with the service
  role or dashboard access has full access, regardless of this application.

## Recommended future work (not implemented)

1. **Re-introduce authentication** (Supabase Auth or any OIDC provider) and scope
   rows per user, replacing the shared key with a session token. This is the only
   change that gives real per-user isolation.
2. If auth stays out of scope, move to **per-device tokens** stored hashed
   server-side, with revocation and last-seen metadata, so a lost device can be
   cut off without rotating the whole secret.
3. **Rate limit** `/api/state` (per IP and per key) at the edge, and log failed
   attempts.
4. **Add a Content-Security-Policy** without `unsafe-inline` (requires moving the
   inline page scripts into files) to make key theft via XSS materially harder.
5. **Encrypt payloads client-side** with a passphrase-derived key if the data
   should be unreadable to the database operator.
6. **Add a signed audit log** for mutations if provenance matters.

Do not implement these silently: each changes the sync contract or the page
bootstrapping, and needs its own migration and test pass.
