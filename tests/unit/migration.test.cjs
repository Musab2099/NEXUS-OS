const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { PGlite } = require('@electric-sql/pglite');
const { pgcrypto } = require('@electric-sql/pglite/contrib/pgcrypto');

test('migration preserves legacy data, gates every RPC and accepts idempotent client events', async () => {
  const db = new PGlite({ extensions: { pgcrypto } });
  try {
    await db.exec('create role anon; create role authenticated;');
    await db.exec(fs.readFileSync('supabase/migrations/20260928120000_add_nexus_user_scoping.sql', 'utf8'));
    const legacy = {
      grind_log_v1: { logs: [{ name: 'Deep work 💎', xp: 55, cat: 'focus', date: '2026-10-01', ts: 1790867045000 }] },
      cali_skills_v1: { planche: { sessions: [{ date: '2026-10-01', value: 12, ts: 1790867045000, level: 0, unit: 'sec' }] } },
      'wellness:done:2026-10-01': ['water'],
      ibrahim_gym_done: { '2026-10-01': 1 },
      'wellness:sleep': [{ date: '2026-10-01', dur: 8 }]
    };
    for (const [key, value] of Object.entries(legacy)) await db.query('insert into nexus_state(key,data) values ($1,$2)', [key, value]);
    const migration = fs.readFileSync('supabase/migrations/20261007000000_rls_passphrase_events.sql', 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    assert.equal((await db.query('select count(*)::int as n from nexus_events')).rows[0].n, 4);
    for (const [key, value] of Object.entries(legacy)) assert.deepEqual((await db.query('select data from nexus_state where key=$1', [key])).rows[0].data, value);
    await db.query('select set_passphrase(null,$1)', ['legacy-passphrase']);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from nexus_state'), /permission denied/);
    await assert.rejects(db.query('select * from nexus_passphrase'), /permission denied/);
    await assert.rejects(db.query("select set_passphrase(null,'attacker-passphrase')"), /permission denied/);
    for (const query of ["select * from get_state('grind_log_v1')", "select set_state('probe','{}')", 'select * from get_events()', "select append_events('[]')", "select nexus_state_updated_at('grind_log_v1')"]) {
      await assert.rejects(db.query(query), error => error.code === 'P1001');
    }
    await db.query("select set_config('request.headers',$1,false)", [JSON.stringify({ 'x-nexus-passphrase': 'legacy-passphrase' })]);
    await db.query("select set_state('probe','{\"count\":1}')");
    await db.query("select set_state('probe','{\"count\":2}',true)");
    assert.deepEqual((await db.query("select data from get_state('probe')")).rows[0].data, { count: 1 });
    const context = { window: { addEventListener() {} }, localStorage: { getItem: () => null }, console };
    vm.runInNewContext(fs.readFileSync('src/scripts/events.js', 'utf8'), context);
    const events = context.window.NexusEvents;
    const clientEvents = [events.eventFromLog(legacy.grind_log_v1.logs[0]), events.eventFromSession('planche', legacy.cali_skills_v1.planche.sessions[0]), events.eventFromHabit('water', '2026-10-01')];
    const payload = clientEvents.map(e => ({ ...e, ts: new Date(e.ts).toISOString() }));
    assert.equal((await db.query('select append_events($1) as n', [JSON.stringify(payload)])).rows[0].n, 0);
    const fresh = { ...payload[0], id: 'client-new-event' };
    assert.equal((await db.query('select append_events($1) as n', [JSON.stringify([fresh])])).rows[0].n, 1);
    assert.equal((await db.query('select append_events($1) as n', [JSON.stringify([fresh])])).rows[0].n, 0);
    assert.equal((await db.query('select * from get_events()')).rows.length, 5);
    await db.exec('reset role; create role service_role bypassrls;');
    const serverMigration = fs.readFileSync('supabase/migrations/20261012000000_server_only_state.sql', 'utf8');
    await db.exec(serverMigration);
    await db.exec(serverMigration);
    assert.equal((await db.query("select count(*)::int as n from pg_policies where schemaname='public' and tablename in ('nexus_state','nexus_events')")).rows[0].n, 0);
    assert.equal((await db.query("select relrowsecurity from pg_class where oid='public.nexus_state'::regclass")).rows[0].relrowsecurity, true);
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      for (const query of ["select * from nexus_state", "select * from nexus_events", "select * from get_state('probe')", "select set_state('probe','{}')", "select * from get_events()", "select append_events('[]')"]) await assert.rejects(db.query(query), /permission denied/);
      await db.exec('reset role');
    }
    await db.query("select set_config('request.headers',$1,false)", [JSON.stringify({ 'x-nexus-passphrase': 'legacy-passphrase' })]);
    await db.exec('set role service_role');
    await db.query("select set_state('server-probe','{\"count\":3}')");
    await db.query("select set_state('server-probe','{\"count\":4}',true)");
    assert.deepEqual((await db.query("select data from get_state('server-probe')")).rows[0].data, { count: 3 });
    assert.equal((await db.query('select * from get_events()')).rows.length, 5);
    assert.equal((await db.query('select append_events($1) as n', [JSON.stringify([fresh])])).rows[0].n, 0);
  } finally { await db.close(); }
});
