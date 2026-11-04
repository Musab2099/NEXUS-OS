/**
 * In-memory test backend for the real same-origin /api/state sync transport.
 * The browser sends X-Nexus-Key only; server-role credentials never enter the client.
 */
export function createStateGatewayMock() {
  const state = new Map();
  const events = [];
  const writes = [];
  const reads = [];
  const scenario = {
    mode: 'ok', // 'ok' | 'network-error' | 'http-401' | 'http-403' | 'http-500' | 'timeout' | 'slow'
    slowMs: 3000,
    key: 'correct-test-key',
    rejectPassphrase: false,
  };
  const operations = { read: 'get_state', write: 'set_state', probe: 'nexus_state_updated_at', events_read: 'get_events', events_append: 'append_events' };

  async function handle(route) {
    const request = route.request();
    const url = new URL(request.url());
    reads.push({ url: request.url(), at: Date.now() });
    if (url.pathname !== '/api/state') return route.fallback();
    if (scenario.mode === 'network-error') return route.abort('connectionrefused');
    if (scenario.mode === 'timeout') return;
    if (scenario.mode === 'slow') await new Promise(resolve => setTimeout(resolve, scenario.slowMs));
    if (['http-401', 'http-403', 'http-500'].includes(scenario.mode)) {
      const status = Number(scenario.mode.split('-')[1]);
      return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify({ error: 'mock ' + status }) });
    }
    let payload;
    try { payload = request.postDataJSON(); }
    catch (_) { return route.fulfill({ status: 400, json: { error: 'Invalid JSON' } }); }
    const fn = operations[payload.action];
    if (!fn) return route.fulfill({ status: 400, json: { error: 'Invalid action' } });
    const body = { p_key: payload.key, p_data: payload.data, p_insert_only: payload.insertOnly, p_since: payload.since, events: payload.events };
    const key = request.headers()['x-nexus-key'] || '';
    if (scenario.rejectPassphrase || key !== scenario.key) {
      writes.push({ key: fn + ':rejected', at: Date.now() });
      return route.fulfill({ status: 401, json: { error: 'NEXUS key required' } });
    }
    if (fn === 'get_state') {
      const row = state.has(body.p_key) ? [{ key: body.p_key, data: state.get(body.p_key), updated_at: '2026-01-01T00:00:00Z' }] : [];
      return route.fulfill({ json: { data: row } });
    }
    if (fn === 'set_state') {
      writes.push({ key: body.p_key, at: Date.now() });
      if (body.p_data === null) state.delete(body.p_key);
      else if (!body.p_insert_only || !state.has(body.p_key)) state.set(body.p_key, body.p_data);
      return route.fulfill({ json: { data: '2026-01-01T00:00:00Z' } });
    }
    if (fn === 'nexus_state_updated_at') return route.fulfill({ json: { data: null } });
    if (fn === 'get_events') return route.fulfill({ json: { data: events.slice() } });
    if (fn === 'append_events') {
      const known = new Set(events.map(event => event.id));
      for (const event of (Array.isArray(body.events) ? body.events : [])) {
        if (event && !known.has(event.id)) { events.push(event); known.add(event.id); }
      }
      return route.fulfill({ json: { data: events.length } });
    }
    return route.fulfill({ status: 400, json: { error: 'Unsupported operation' } });
  }

  return {
    state, events, writes, reads, scenario,
    seed(key, data) { state.set(key, data); },
    seedEvent(event) { events.push(event); },
    unlockKey(value = 'correct-test-key') { scenario.key = value; scenario.rejectPassphrase = false; },
    async attach(pageOrContext) { await pageOrContext.route('**/api/state', route => handle(route)); },
  };
}
