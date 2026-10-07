import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const chart = fs.readFileSync(path.join(__dirname, '../fixtures/chart.umd.min.js'), 'utf8');
const supabaseModule = `
export function createClient() {
  return { from() {
    return {
      upsert(rows, options) { return fetch('https://supabase.test/state', {method:'POST', body:JSON.stringify({rows, options})}).then(r=>r.json()); },
      select() { let key; const query = {eq(field,value) {if(field==='key')key=value;return query;}, maybeSingle() {return fetch('https://supabase.test/state?key='+encodeURIComponent(key)).then(r=>r.json());}};return query; }
    };
  }};
}`;

export const test = base.extend({
  deterministicRuntime: [async ({ page }, use) => {
    await page.clock.setFixedTime(new Date('2026-10-06T12:00:00Z'));
    const remote = new Map();
    await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('https://cdn.jsdelivr.net/npm/chart.js@4.4.0/**', r => r.fulfill({ contentType: 'application/javascript', body: chart }));
    await page.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js/+esm', r => r.fulfill({ contentType: 'application/javascript', body: supabaseModule }));
    await page.route('https://supabase.test/**', async r => {
      const request = r.request();
      if (request.method() === 'POST') {
        const { rows, options } = request.postDataJSON();
        for (const row of rows) if (!options?.ignoreDuplicates || !remote.has(row.key)) remote.set(row.key, row.data);
        await r.fulfill({ json: { error: null } });
      } else {
        const key = new URL(request.url()).searchParams.get('key');
        await r.fulfill({ json: { data: remote.has(key) ? { data: remote.get(key) } : null, error: null } });
      }
    });
    await page.route('**/scripts/sync.js', async r => {
      const response = await r.fetch();
      const source = (await response.text()).replace(/const URL = '[^']*';/, "const URL = 'https://supabase.test';").replace(/const KEY = '[^']*';/, "const KEY = 'test-anon-key';");
      await r.fulfill({ response, body: source });
    });
    await use();
  }, { auto: true }],
});
export { expect };
