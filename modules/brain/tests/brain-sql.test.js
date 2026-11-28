import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); }
catch { console.log('brain-sql: SKIPPED (install modules/brain dev dependencies to run the SQL test)'); }

if (PGlite) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const migration = readFileSync(path.join(here, '../../../supabase/migrations/20261125000000_brain_sync.sql'), 'utf8');
  const db = new PGlite();
  await db.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;');
  await db.exec(migration);

  async function as(role, fn) {
    await db.exec(`reset role; set role ${role}`);
    try { return await fn(); } finally { await db.exec('reset role'); }
  }
  const q = (sql, params = []) => db.query(sql, params).then(result => result.rows);
  const event = { id: '00000000-0000-4000-8000-000000000001', region: 'focus', note: 'sync row', weight: 2, source: 'manual', created_at: '2026-11-25T12:00:00.000Z' };

  test('migration is repeatable and server-only without auth.users or auth.uid', async () => {
    await db.exec(migration);
    assert.doesNotMatch(migration, /auth\.users|auth\.uid\(\)/);
    assert.equal(await as('service_role', async () => (await q('select public.nexus_brain_identity() as id'))[0].id), 'nexus-single-user-gateway');
    await assert.rejects(as('anon', () => q('select public.nexus_brain_identity()')));
    await assert.rejects(as('anon', () => q('select * from public.brain_events')));
  });

  test('event upsert is idempotent and incremental pull includes delete tombstones', async () => {
    await as('service_role', () => q('select public.nexus_brain_push_events($1::jsonb)', [JSON.stringify([event])]));
    const first = await as('service_role', () => q('select * from public.nexus_brain_pull_events($1, $2)', [0, 20]));
    assert.equal(first.length, 1);
    await as('service_role', () => q('select public.nexus_brain_push_events($1::jsonb)', [JSON.stringify([{ ...event, note: 'duplicate' }])]));
    assert.equal((await as('service_role', () => q('select * from public.brain_events')))[0].note, 'sync row');
    await as('service_role', () => q('select public.nexus_brain_push_deletes($1::uuid[])', [[event.id]]));
    const after = await as('service_role', () => q('select * from public.nexus_brain_pull_events($1, $2)', [first[0].seq, 20]));
    assert.equal(after.length, 1);
    assert.ok(after[0].deleted_at);
    assert.ok(Number(after[0].seq) > Number(first[0].seq));
  });

  test('Brain state keeps the newest updated_at value', async () => {
    await as('service_role', () => q('select * from public.nexus_brain_push_state($1,$2,$3)', [4, '2026-11-25', '2026-11-25T12:00:00Z']));
    await as('service_role', () => q('select * from public.nexus_brain_push_state($1,$2,$3)', [1, '2026-11-24', '2026-11-24T12:00:00Z']));
    const [state] = await as('service_role', () => q('select * from public.nexus_brain_pull_state()'));
    assert.equal(state.streak, 4);
    await db.close();
  });
}
