'use strict';
const { createHash, timingSafeEqual } = require('node:crypto');

const OPERATIONS = {
  read: 'get_state', write: 'set_state', probe: 'nexus_state_updated_at',
  events_read: 'get_events', events_append: 'append_events',
  brain_identity: 'nexus_brain_identity',
  brain_push_events: 'nexus_brain_push_events', brain_push_deletes: 'nexus_brain_push_deletes',
  brain_pull_events: 'nexus_brain_pull_events', brain_pull_state: 'nexus_brain_pull_state',
  brain_push_state: 'nexus_brain_push_state'
};
const MAX_BYTES = 1024 * 1024;
const PUBLISHABLE_PREFIX = 'sb_publishable_';
// Supabase sends API keys in `apikey`. Legacy service_role keys are JWTs and
// also work as a Bearer token; new sb_secret_ keys are not JWTs and must not
// be sent as a Bearer token.
function buildSupabaseHeaders(serviceKey, extra) {
  const key = typeof serviceKey === 'string' ? serviceKey.trim() : '';
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is missing');
  if (key.startsWith(PUBLISHABLE_PREFIX)) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY contains a publishable key (sb_publishable_...). Use a secret key (sb_secret_...) or the legacy service_role JWT.');
  }
  const headers = Object.assign({ apikey: key }, extra || {});
  if (key.startsWith('eyJ')) headers.Authorization = 'Bearer ' + key;
  return headers;
}
function matchesSecret(candidate, secret) {
  if (typeof candidate !== 'string' || typeof secret !== 'string') return false;
  return timingSafeEqual(createHash('sha256').update(candidate).digest(), createHash('sha256').update(secret).digest());
}
function invalid(message) { return Object.assign(new Error(message), { status: 400 }); }
function parameters(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.hasOwn(OPERATIONS, body.action)) throw invalid('Invalid action');
  if (['read', 'write', 'probe'].includes(body.action)) {
    if (typeof body.key !== 'string' || !body.key.trim() || body.key.length > 256) throw invalid('Invalid key');
    if (body.action !== 'write') return { p_key: body.key };
    if (!Object.hasOwn(body, 'data')) throw invalid('Data is required');
    if (body.insertOnly != null && typeof body.insertOnly !== 'boolean') throw invalid('Invalid insertOnly');
    return { p_key: body.key, p_data: body.data, p_insert_only: body.insertOnly === true };
  }
  if (body.action === 'events_read') {
    if (body.since != null && (typeof body.since !== 'string' || !Number.isFinite(Date.parse(body.since)))) throw invalid('Invalid since');
    return { p_since: body.since || null };
  }
  if (body.action === 'brain_identity') return {};
  if (body.action === 'brain_push_events') {
    if (!Array.isArray(body.events) || body.events.length > 200) throw invalid('Invalid Brain events');
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    const regions = new Set(['focus', 'body', 'people', 'create', 'habits']);
    const sources = new Set(['manual', 'import', 'module', 'api']);
    for (const event of body.events) {
      if (!event || !uuid.test(event.id || '') || !regions.has(event.region) || typeof event.note !== 'string' || event.note.length > 500 || !Number.isInteger(event.weight) || event.weight < 1 || event.weight > 100 || !sources.has(event.source) || typeof event.created_at !== 'string' || !Number.isFinite(Date.parse(event.created_at))) throw invalid('Invalid Brain event');
    }
    return { p_events: body.events.map(({ id, region, note, weight, source, created_at }) => ({ id, region, note, weight, source, created_at })) };
  }
  if (body.action === 'brain_push_deletes') {
    if (!Array.isArray(body.ids) || body.ids.length > 50 || body.ids.some(id => typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) throw invalid('Invalid Brain delete ids');
    return { p_ids: body.ids };
  }
  if (body.action === 'brain_pull_events') {
    if (!Number.isSafeInteger(body.since) || body.since < 0 || !Number.isInteger(body.limit) || body.limit < 1 || body.limit > 500) throw invalid('Invalid Brain cursor');
    return { p_since: body.since, p_limit: body.limit };
  }
  if (body.action === 'brain_pull_state') return {};
  if (body.action === 'brain_push_state') {
    const state = body.state;
    if (!state || !Number.isInteger(state.streak) || state.streak < 0 || !(state.last_completed === null || /^\d{4}-\d{2}-\d{2}$/.test(state.last_completed)) || typeof state.updated_at !== 'string' || !Number.isFinite(Date.parse(state.updated_at))) throw invalid('Invalid Brain state');
    return { p_streak: state.streak, p_last_completed: state.last_completed, p_updated_at: state.updated_at };
  }
  if (!Array.isArray(body.events) || body.events.length > 1000) throw invalid('Invalid events');
  const types = { gym: ['workout_done', 'workout_bonus', 'session'], grind: ['xp', 'workout_bonus', 'habit_bonus'], skills: ['session'], habits: ['habit_done', 'habit_bonus', 'habit_defined'] };
  for (const event of body.events) {
    if (!event || typeof event.id !== 'string' || !event.id || event.id.length > 256 || !types[event.module]?.includes(event.type) || typeof event.ts !== 'string' || !Number.isFinite(Date.parse(event.ts))) throw invalid('Invalid event');
    for (const field of ['value', 'meta']) if (event[field] != null && (typeof event[field] !== 'object' || Array.isArray(event[field]))) throw invalid('Invalid event payload');
  }
  // Do not allow clients to set the migration-only sourceKey field.
  return { events: body.events.map(({ id, ts, module, type, value, meta }) => ({ id, ts, module, type, value: value || {}, meta: meta || {} })) };
}

module.exports = async function state(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json');
  const send = (status, payload) => res.status(status).json(payload);
  const secret = process.env.NEXUS_SECRET;
  if (!secret) return send(503, { error: 'Sync is not configured' });
  if (!matchesSecret(req.headers['x-nexus-key'], secret)) return send(401, { error: 'NEXUS key required' });
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(405, { error: 'Method not allowed' });
  }
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return send(503, { error: 'Sync is not configured' });
  let supabaseHeaders;
  try {
    supabaseHeaders = buildSupabaseHeaders(serviceKey, { 'Content-Type': 'application/json' });
  } catch (error) {
    console.error('[NEXUS sync] ' + error.message);
    return send(503, { error: 'Sync is misconfigured: ' + error.message });
  }
  let body, args;
  try {
    const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    if (!raw || Buffer.byteLength(raw) > MAX_BYTES) return send(413, { error: 'Payload too large' });
    body = JSON.parse(raw);
    args = parameters(body);
  } catch (error) { return send(400, { error: error.status === 400 ? error.message : 'Invalid JSON' }); }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const remote = await fetch(new URL('/rest/v1/rpc/' + OPERATIONS[body.action], url), {
      method: 'POST', signal: controller.signal,
      headers: supabaseHeaders,
      body: JSON.stringify(args)
    });
    if (!remote.ok) return send(502, { error: 'Remote sync failed' });
    const data = await remote.json();
    return send(200, { data });
  } catch (error) {
    return send(error.name === 'AbortError' ? 504 : 502, { error: 'Remote sync unavailable' });
  } finally { clearTimeout(timer); }
};
module.exports.buildSupabaseHeaders = buildSupabaseHeaders;
