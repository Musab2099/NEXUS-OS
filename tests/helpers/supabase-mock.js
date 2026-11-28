/**
 * In-memory test backend for the real same-origin /api/state sync transport.
 * The browser sends X-Nexus-Key only; server-role credentials never enter the client.
 */
export function createStateGatewayMock() {
  const state = new Map();
  const events = [];
  const brainEvents = new Map();
  let brainSeq = 0;
  let brainState = null;
  const writes = [];
  const reads = [];
  const scenario = {
    mode: 'ok', // 'ok' | 'network-error' | 'http-401' | 'http-403' | 'http-500' | 'timeout' | 'slow'
    slowMs: 3000,
    key: 'correct-test-key',
    rejectPassphrase: false,
  };
  const operations = {
    read: 'get_state', write: 'set_state', probe: 'nexus_state_updated_at', events_read: 'get_events', events_append: 'append_events',
    brain_identity: 'nexus_brain_identity', brain_push_events: 'nexus_brain_push_events', brain_push_deletes: 'nexus_brain_push_deletes',
    brain_pull_events: 'nexus_brain_pull_events', brain_pull_state: 'nexus_brain_pull_state', brain_push_state: 'nexus_brain_push_state'
  };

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
    if (fn === 'nexus_brain_identity') return route.fulfill({ json: { data: 'nexus-single-user-gateway' } });
    if (fn === 'nexus_brain_push_events') {
      for (const event of payload.events || []) {
        if (!brainEvents.has(event.id)) brainEvents.set(event.id, { ...event, deleted_at: null, seq: ++brainSeq });
      }
      return route.fulfill({ json: { data: (payload.events || []).length } });
    }
    if (fn === 'nexus_brain_push_deletes') {
      for (const id of payload.ids || []) {
        const row = brainEvents.get(id);
        if (row && !row.deleted_at) brainEvents.set(id, { ...row, deleted_at: new Date().toISOString(), seq: ++brainSeq });
      }
      return route.fulfill({ json: { data: (payload.ids || []).length } });
    }
    if (fn === 'nexus_brain_pull_events') {
      const rows = [...brainEvents.values()].filter(row => row.seq > payload.since).sort((a, b) => a.seq - b.seq).slice(0, payload.limit);
      return route.fulfill({ json: { data: rows } });
    }
    if (fn === 'nexus_brain_pull_state') return route.fulfill({ json: { data: brainState ? [brainState] : [] } });
    if (fn === 'nexus_brain_push_state') {
      const incoming = payload.state;
      if (!brainState || Date.parse(incoming.updated_at) > Date.parse(brainState.updated_at)) brainState = incoming;
      return route.fulfill({ json: { data: [brainState] } });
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
