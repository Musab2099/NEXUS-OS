import { createBrainSync } from './brain-sync.js';
import { brainStore } from './brain-store.js';

const GATEWAY_USER_ID = 'nexus-single-user-gateway';

function defaultGetKey() {
  const nexusSync = typeof window !== 'undefined' && window.NexusSync;
  const current = nexusSync && typeof nexusSync.getPassphrase === 'function' ? nexusSync.getPassphrase() : null;
  if (current) return current;
  if (typeof window !== 'undefined' && typeof window.prompt === 'function' && nexusSync && typeof nexusSync.setPassphrase === 'function') {
    const answer = window.prompt('Enter your NEXUS sync key (stored on this device):');
    if (typeof answer === 'string' && nexusSync.setPassphrase(answer)) return answer;
  }
  try { return JSON.parse(localStorage.getItem('nexus_passphrase_v1')) || null; } catch { return null; }
}

function makeError(payload, status) {
  const error = new Error(payload && payload.error || 'NEXUS sync request failed');
  error.status = status;
  if (status === 401 || status === 403) error.kind = 'auth';
  return error;
}

export function createGatewayTransport(options = {}) {
  const fetcher = options.fetch || ((...args) => fetch(...args));
  const getKey = options.getKey || defaultGetKey;

  async function request(action, fields = {}) {
    const key = await getKey();
    if (typeof key !== 'string' || key.length < 8) {
      const error = new Error('NEXUS sync key is not set on this device');
      error.kind = 'auth';
      error.status = 401;
      throw error;
    }
    let response;
    try {
      response = await fetcher('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Nexus-Key': key },
        cache: 'no-store',
        body: JSON.stringify({ action, ...fields })
      });
    } catch (cause) {
      const error = new Error(cause && cause.message || 'NEXUS gateway is unavailable');
      error.kind = 'offline';
      throw error;
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw makeError(payload, response.status);
    return payload.data;
  }

  return {
    async getUserId() { await request('brain_identity'); return GATEWAY_USER_ID; },
    async pushEvents(_userId, events) { await request('brain_push_events', { events }); },
    async pushDeletes(_userId, ids) { await request('brain_push_deletes', { ids }); },
    async pullEvents(_userId, since, limit) {
      const rows = await request('brain_pull_events', { since, limit });
      return Array.isArray(rows) ? rows : [];
    },
    async pullState() {
      const rows = await request('brain_pull_state');
      return Array.isArray(rows) ? rows[0] || null : rows || null;
    },
    async pushState(_userId, state) {
      await request('brain_push_state', { state });
    }
  };
}

export function startBrainSyncGateway(options = {}) {
  const { store = brainStore, ...rest } = options;
  const sync = createBrainSync({ store, transport: createGatewayTransport(rest), ...rest });
  sync.start();
  return sync;
}
