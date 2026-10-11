/**
 * Mocked Supabase backend for the shared sync engine.
 *
 * sync.js dynamically imports the supabase-js ESM bundle from jsdelivr; we
 * swap that module for a stub that calls the passphrase-gated RPCs
 * (get_state / set_state / get_events / append_events /
 * nexus_state_updated_at) over https://supabase.test/rpc/<fn>, and intercept
 * those requests with an in-memory store mirroring the SQL migration
 * semantics (supabase/migrations/20261007000000_rls_passphrase_events.sql).
 * Every RPC rejects missing or incorrect passphrase headers with P1001.
 * Scenarios are controlled by mutating `scenario` from the test.
 */

export const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';
export const SUPABASE_ORIGIN = 'https://supabase.test';

export const SUPABASE_STUB_MODULE = `
export function createClient(url, key, options) {
  const headers = (options && options.global && options.global.headers) || {};
  const transport = options?.global?.fetch || fetch;
  async function rpc(fn, args = {}) {
    const response = await transport('https://supabase.test/rpc/' + fn, {
      method: 'POST',
      body: JSON.stringify(args),
      headers: { 'x-nexus-passphrase': headers['x-nexus-passphrase'] || '' }
    });
    const payload = await response.json();
    return response.ok ? { data: payload.data, error: payload.error } : { data: null, error: { message: payload.message || 'RPC failed', code: String(response.status) } };
  }
  return { rpc };
}`;

export function createSupabaseMock() {
  const state = new Map();
  const events = [];
  const writes = [];
  const reads = [];
  const scenario = {
    mode: 'ok', // 'ok' | 'network-error' | 'http-401' | 'http-403' | 'http-500' | 'timeout' | 'slow'
    slowMs: 3000,
    passphrase: 'correct-passphrase', // passphrase the mock accepts
    rejectPassphrase: false, // force P1001 regardless of the sent header
  };

  function reject(route, code, message) {
    return route.fulfill({ json: { data: null, error: { code, message } } });
  }

  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    reads.push({ url: request.url(), at: Date.now() });
    if (scenario.mode === 'network-error') return route.abort('connectionrefused');
    if (scenario.mode === 'timeout') return; // never fulfilled → client's 10s timeout hits
    if (scenario.mode === 'slow') {
      await new Promise((resolve) => setTimeout(resolve, scenario.slowMs));
    }
    if (['http-401', 'http-403', 'http-500'].includes(scenario.mode)) {
      const status = Number(scenario.mode.split('-')[1]);
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ message: 'mock ' + status }) });
    }

    if (url.pathname.startsWith('/rpc/') || url.pathname.includes('/rest/v1/rpc/')) {
      const fn = url.pathname.split('/rpc/')[1] || url.pathname.split('/rest/v1/rpc/')[1];
      const body = request.postData() ? JSON.parse(request.postData()) : {};
      const passphrase = request.headers()['x-nexus-passphrase'] || '';
      if (scenario.rejectPassphrase || passphrase !== scenario.passphrase) {
        writes.push({ key: fn + ':rejected', at: Date.now() });
        return reject(route, 'P1001', 'Passphrase required');
      }
      if (fn === 'get_state') {
        const row = state.has(body.p_key)
          ? [{ key: body.p_key, data: state.get(body.p_key), updated_at: '2026-01-01T00:00:00Z' }]
          : [];
        return route.fulfill({ json: { data: row, error: null } });
      }
      if (fn === 'set_state') {
        writes.push({ key: body.p_key, at: Date.now() });
        if (body.p_data === null) state.delete(body.p_key);
        else if (!body.p_insert_only || !state.has(body.p_key)) state.set(body.p_key, body.p_data);
        return route.fulfill({ json: { data: '2026-01-01T00:00:00Z', error: null } });
      }
      if (fn === 'nexus_state_updated_at') {
        return route.fulfill({ json: { data: null, error: null } });
      }
      if (fn === 'get_events') {
        return route.fulfill({ json: { data: events.slice(), error: null } });
      }
      if (fn === 'append_events') {
        const known = new Set(events.map((event) => event.id));
        for (const event of (Array.isArray(body.events) ? body.events : [])) {
          if (event && !known.has(event.id)) { events.push(event); known.add(event.id); }
        }
        return route.fulfill({ json: { data: events.length, error: null } });
      }
      return route.fulfill({ json: { data: null, error: null } });
    }

    // Legacy table protocol (nexus_state direct access was removed by the
    // migration; kept only so old specs fail loudly instead of silently).
    if (request.method() === 'POST') {
      const { rows, options } = request.postDataJSON();
      for (const row of rows) {
        writes.push({ key: row.key, at: Date.now() });
        if (!options?.ignoreDuplicates || !state.has(row.key)) state.set(row.key, row.data);
      }
      return route.fulfill({ json: { error: null } });
    }
    const key = url.searchParams.get('key');
    return route.fulfill({ json: { data: state.has(key) ? { data: state.get(key) } : null, error: null } });
  }

  return {
    state,
    events,
    writes,
    reads,
    scenario,
    /** Seed a key's remote value before the app ever reads it. */
    seed(key, data) { state.set(key, data); },
    /** Seed a remote event before the app pulls. */
    seedEvent(event) { events.push(event); },
    /** Simulate the user completing the once-per-device passphrase unlock. */
    unlockPassphrase(passphrase = 'correct-passphrase') { scenario.passphrase = passphrase; scenario.rejectPassphrase = false; },
    /** Reinstall as a fresh route handler bound to the current page/context. */
    async attach(pageOrContext) {
      await pageOrContext.route(`${SUPABASE_ORIGIN}/**`, (route) => handle(route));
    },
  };
}

/** Routes the supabase-js CDN import to the offline stub module.
 * The real ESM bundle lazily imports @supabase/{postgrest,realtime,storage,
 * auth,functions}-js and phoenix chunks; stub every one of them so no real
 * network request ever leaves the test. */
export async function stubSupabaseModule(page) {
  await page.route(SUPABASE_CDN, (route) => route.fulfill({ contentType: 'application/javascript', body: SUPABASE_STUB_MODULE }));
  await page.route('https://cdn.jsdelivr.net/npm/@supabase/**', (route) => {
    if (route.request().url().startsWith(SUPABASE_CDN.replace('+esm', ''))) return route.fallback();
    return route.fulfill({ contentType: 'application/javascript', body: 'export default {};' });
  });
  await page.route('https://cdn.jsdelivr.net/npm/@supabase/phoenix@**', (route) => route.fulfill({ contentType: 'application/javascript', body: 'export default {};' }));
}
