/**
 * Mocked Supabase backend for the shared sync engine.
 *
 * sync.js dynamically imports the supabase-js ESM bundle from jsdelivr; we
 * swap that module for a stub that talks to https://supabase.test/state, and
 * intercept those requests with an in-memory row store. Scenarios are
 * controlled by mutating `scenario` from the test between actions.
 */

export const SUPABASE_CDN = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm';
export const SUPABASE_ORIGIN = 'https://supabase.test';

export const SUPABASE_STUB_MODULE = `
export function createClient() {
  return { from() {
    return {
      upsert(rows, options) {
        return fetch('https://supabase.test/state', { method: 'POST', body: JSON.stringify({ rows, options }) }).then(r => r.json());
      },
      select() {
        let key;
        const query = { eq(field, value) { if (field === 'key') key = value; return query; }, maybeSingle() {
          return fetch('https://supabase.test/state?key=' + encodeURIComponent(key)).then(r => r.json());
        } };
        return query;
      },
    };
  } };
}`;

export function createSupabaseMock() {
  const remote = new Map();
  const writes = [];
  const reads = [];
  const scenario = {
    mode: 'ok', // 'ok' | 'network-error' | 'http-401' | 'http-403' | 'http-500' | 'timeout' | 'slow'
    slowMs: 3000,
  };

  async function handle(route) {
    const request = route.request();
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
    if (request.method() === 'POST') {
      const { rows, options } = request.postDataJSON();
      for (const row of rows) {
        writes.push({ key: row.key, at: Date.now() });
        if (!options?.ignoreDuplicates || !remote.has(row.key)) remote.set(row.key, row.data);
      }
      return route.fulfill({ json: { error: null } });
    }
    const key = new URL(request.url()).searchParams.get('key');
    return route.fulfill({ json: { data: remote.has(key) ? { data: remote.get(key) } : null, error: null } });
  }

  return {
    remote,
    writes,
    reads,
    scenario,
    /** Seed a key's remote value before the app ever reads it. */
    seed(key, data) { remote.set(key, data); },
    /** Reinstall as a fresh route handler bound to the current page/context. */
    async attach(pageOrContext) {
      await pageOrContext.route(`${SUPABASE_ORIGIN}/**`, (route) => handle(route));
    },
  };
}

/** Routes the supabase-js CDN import to the offline stub module. */
export async function stubSupabaseModule(page) {
  await page.route(SUPABASE_CDN, (route) => route.fulfill({ contentType: 'application/javascript', body: SUPABASE_STUB_MODULE }));
}
