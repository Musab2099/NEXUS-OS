import { createBrainSync } from './brain-sync.js';
import { brainStore } from './brain-store.js';

function toError(error, status) {
  const err = new Error((error && error.message) || 'Supabase request failed');
  err.code = error && error.code;
  err.status = status !== undefined && status !== null ? status : error && error.status;
  err.details = error && error.details;
  return err;
}

function check(res) {
  if (res && res.error) throw toError(res.error, res.status);
  return res;
}

export function createSupabaseTransport(getClient) {
  async function client() {
    const c = await getClient();
    if (!c) {
      const err = new Error('Supabase client is not available yet');
      err.kind = 'transient';
      throw err;
    }
    return c;
  }

  return {
    async getUserId() {
      const c = await client();
      const { data, error } = await c.auth.getSession();
      if (error) throw toError(error, error.status);
      return (data && data.session && data.session.user && data.session.user.id) || null;
    },

    async pushEvents(userId, events) {
      const c = await client();
      const rows = events.map((e) => ({
        id: e.id,
        user_id: userId,
        region: e.region,
        note: e.note,
        weight: e.weight,
        source: e.source,
        created_at: e.created_at
      }));
      check(await c.from('brain_events').upsert(rows, { onConflict: 'id', ignoreDuplicates: true }));
    },

    async pushDeletes(userId, ids) {
      const c = await client();
      check(await c.from('brain_events')
        .update({ deleted_at: new Date().toISOString() })
        .in('id', ids)
        .eq('user_id', userId)
        .is('deleted_at', null));
    },

    async pullEvents(userId, sinceSeq, limit) {
      const c = await client();
      const res = check(await c.from('brain_events')
        .select('id,region,note,weight,source,created_at,deleted_at,seq')
        .eq('user_id', userId)
        .gt('seq', sinceSeq)
        .order('seq', { ascending: true })
        .limit(limit));
      return res.data || [];
    },

    async pullState(userId) {
      const c = await client();
      const res = check(await c.from('brain_state')
        .select('streak,last_completed,updated_at')
        .eq('user_id', userId)
        .maybeSingle());
      return res.data || null;
    },

    async pushState(userId, state) {
      const c = await client();
      check(await c.from('brain_state').upsert(
        { user_id: userId, streak: state.streak, last_completed: state.last_completed, updated_at: state.updated_at },
        { onConflict: 'user_id' }
      ));
    },

    async onAuthChange(cb) {
      const c = await client();
      const { data } = c.auth.onAuthStateChange((event) => {
        const mapped = event === 'SIGNED_IN' || event === 'INITIAL_SESSION' ? 'signed-in' : event === 'SIGNED_OUT' ? 'signed-out' : null;
        if (mapped) setTimeout(() => cb(mapped), 0);
      });
      return () => data.subscription.unsubscribe();
    }
  };
}

export function startBrainSync(getClient, options = {}) {
  const { store = brainStore, ...rest } = options;
  const sync = createBrainSync({ store, transport: createSupabaseTransport(getClient), ...rest });
  sync.start();
  return sync;
}
