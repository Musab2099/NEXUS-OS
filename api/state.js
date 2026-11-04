'use strict';
const { createHash, timingSafeEqual } = require('node:crypto');

const OPERATIONS = {
  read: 'get_state', write: 'set_state', probe: 'nexus_state_updated_at',
  events_read: 'get_events', events_append: 'append_events'
};
const MAX_BYTES = 1024 * 1024;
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
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(args)
    });
    if (!remote.ok) return send(502, { error: 'Remote sync failed' });
    const data = await remote.json();
    return send(200, { data });
  } catch (error) {
    return send(error.name === 'AbortError' ? 504 : 502, { error: 'Remote sync unavailable' });
  } finally { clearTimeout(timer); }
};
