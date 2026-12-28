/**
 * Phase 2 — Wellness part A regression tests.
 *
 * Covers recovery preselection, sleep validation/preload, journal save/delete
 * state, Intel demo refresh and modal stacking, dream toggle state, mobile tab
 * fit and 44x44 targets, and delete confirmation + reload + sync round trips.
 */

import { test, expect, openPage } from '../helpers/deterministic.js';
import { VIEWPORTS } from '../helpers/index.js';

const TODAY = '2026-03-15';
const YESTERDAY = '2026-03-14';

async function waitSynced(page) {
  await expect.poll(() => page.evaluate(() => window.NexusSync?.getStatus?.() ?? 'synced'), { timeout: 10_000 }).toBe('synced');
}

async function acceptDelete(page, messagePattern = /delete/i) {
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toMatch(messagePattern);
    await dialog.accept();
  });
}

async function dismissDelete(page, messagePattern = /delete/i) {
  page.once('dialog', async (dialog) => {
    expect(dialog.message()).toMatch(messagePattern);
    await dialog.dismiss();
  });
}

test.describe('Phase 2 Wellness — recovery and sleep', () => {
  test('recovery starts with no Energy or Stress pill selected', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="recovery"]').click();

    const initial = await page.evaluate(() => ({
      energyOn: document.querySelectorAll('#energyPills .r-pill.on').length,
      energyPressed: document.querySelectorAll('#energyPills .r-pill[aria-pressed="true"]').length,
      stressOn: document.querySelectorAll('#stressPills .r-pill.on').length,
      stressPressed: document.querySelectorAll('#stressPills .r-pill[aria-pressed="true"]').length,
    }));
    expect(initial).toEqual({ energyOn: 0, energyPressed: 0, stressOn: 0, stressPressed: 0 });

    await page.locator('#energyPills .r-pill[data-v="4"]').click();
    expect(await page.locator('#energyPills .r-pill[aria-pressed="true"]').count()).toBe(1);
    expect(await page.locator('#stressPills .r-pill[aria-pressed="true"]').count()).toBe(0);
  });

  test('equal bed and wake times are rejected with a clear message', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('#slBed').fill('23:00');
    await page.locator('#slWake').fill('23:00');
    await page.locator('#slLogBtn').click();

    expect(await page.locator('#slError').count()).toBe(1);
    await expect(page.locator('#slError')).toHaveText(/bed.*wake.*differ/i);
    expect(await page.evaluate(() => localStorage.getItem('wellness:sleep'))).toBeNull();
    await expect(page.locator('#sleepList')).toContainText('No sleep logged yet.');
  });

  test('re-logging today preloads the existing sleep rating and notes', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('sleep-preload-seed')) return;
      sessionStorage.setItem('sleep-preload-seed', '1');
      localStorage.setItem('wellness:sleep', JSON.stringify([
        { id: 77, date: '2026-03-15', bed: '22:30', wake: '06:15', dur: 7.75, q: 5, notes: 'Woke once' },
      ]));
    });
    await openPage({ page }, '/health');

    expect(await page.locator('#slBed').inputValue()).toBe('22:30');
    expect(await page.locator('#slWake').inputValue()).toBe('06:15');
    expect(await page.locator('#slNotes').inputValue()).toBe('Woke once');
    expect(await page.locator('.star.lit').count()).toBe(5);

    await page.locator('#slLogBtn').click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('wellness:sleep') || '[]').length)).toBe(1);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('wellness:sleep'))[0]);
    expect(saved).toMatchObject({ date: TODAY, bed: '22:30', wake: '06:15', q: 5, notes: 'Woke once' });
  });
});

test.describe('Phase 2 Wellness — journal state', () => {
  test('empty journal disables Save, has no stuck autosave, and Save does not claim success', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="journal"]').click();

    expect(await page.locator('#jSaveBtn').isDisabled()).toBe(true);
    await page.locator('#journalTA').fill('   ');
    expect(await page.locator('#jSaveBtn').isDisabled()).toBe(true);
    expect((await page.locator('#jAutosave').textContent()).trim()).toBe('');
    await page.locator('#jSaveBtn').evaluate((el) => el.click());
    await page.waitForTimeout(50);
    expect(await page.locator('#jSaveBtn').textContent()).not.toMatch(/Saved/);
    expect(await page.evaluate(() => localStorage.getItem('wellness:journal'))).toBeNull();

    await page.locator('#journalTA').fill('A real entry');
    expect(await page.locator('#jSaveBtn').isDisabled()).toBe(false);
    await expect(page.locator('#jAutosave')).toHaveText(/saving|saved/i);
    await page.locator('#jSaveBtn').click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('wellness:journal') || '[]').length)).toBe(1);
  });

  test('journal editor clears stale text and mood when the entry is deleted elsewhere', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('journal-stale-seed')) return;
      sessionStorage.setItem('journal-stale-seed', '1');
      localStorage.setItem('wellness:journal', JSON.stringify([
        { date: '2026-03-15', mood: '😊', content: 'Entry from today', ts: 1 },
      ]));
    });
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="journal"]').click();
    await expect(page.locator('#journalTA')).toHaveValue('Entry from today');
    await expect(page.locator('.mood-btn[aria-pressed="true"]')).toHaveCount(1);

    // Another device deletes the whole journal key.
    await expect.poll(() => gateway.state.get('wellness:journal')?.length || 0).toBe(1);
    const deletedAt = await page.evaluate(() => Date.now() + 60000);
    gateway.state.delete('wellness:journal');
    gateway.seed('nexus_deletions_v1', { 'wellness:journal': deletedAt });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));

    await expect(page.locator('#journalTA')).toHaveValue('', { timeout: 5_000 });
    await expect(page.locator('.mood-btn[aria-pressed="true"]')).toHaveCount(0);
    expect(await page.locator('#jSaveBtn').isDisabled()).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem('wellness:journal'))).toBeNull();
  });
});

test.describe('Phase 2 Wellness — Intel', () => {
  test('Refresh after Demo clears the demo status and shows the connect state', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="intel"]').click();
    await page.locator('#ghDemo').click();
    await expect(page.locator('#ghDashboard .gh-headline')).toBeVisible();
    await expect(page.locator('#ghStatus')).toContainText('Demo data loaded');

    await page.locator('#ghRefresh').click();
    await expect(page.locator('#ghDashboard .gh-empty h3')).toHaveText('Connect your health repo');
    const status = await page.evaluate(() => {
      const el = document.getElementById('ghStatus');
      return { hidden: el.hidden, text: el.textContent.trim() };
    });
    expect(status).toEqual({ hidden: true, text: '' });
  });

  test('Intel modal backdrop sits above the navbar', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="intel"]').click();
    await page.locator('#ghConfigure').click();
    await expect(page.locator('#ghModal')).toHaveClass(/open/);

    const hit = await page.evaluate(() => {
      const nav = document.querySelector('header.navbar').getBoundingClientRect();
      const x = Math.max(1, Math.min(innerWidth - 2, nav.left + nav.width / 2));
      const y = Math.max(1, Math.min(innerHeight - 2, nav.top + nav.height / 2));
      const el = document.elementFromPoint(x, y);
      return {
        inModal: !!(el && el.closest('#ghModal')),
        inNavbar: !!(el && el.closest('header.navbar')),
        tag: el ? el.tagName : null,
      };
    });
    expect(hit.inNavbar).toBe(false);
    expect(hit.inModal).toBe(true);
  });
});

test.describe('Phase 2 Wellness — dreams', () => {
  test('dream type and technique toggles expose initial aria-pressed state', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');
    await page.locator('.tab-btn[data-tab="dreams"]').click();

    for (const selector of ['.type-btn', '.tech-btn']) {
      const state = await page.evaluate((sel) => {
        const buttons = Array.from(document.querySelectorAll(sel));
        return buttons.map((b) => ({
          text: b.textContent.trim(),
          on: b.classList.contains('on'),
          pressed: b.getAttribute('aria-pressed'),
        }));
      }, selector);
      expect(state.length).toBeGreaterThan(1);
      expect(state.every((b) => b.pressed === 'true' || b.pressed === 'false'), `${selector} aria-pressed missing`).toBe(true);
      expect(state.filter((b) => b.pressed === 'true').length).toBe(1);
      expect(state.find((b) => b.pressed === 'true').on).toBe(true);
    }
  });
});

test.describe('Phase 2 Wellness — mobile layout at 390px', () => {
  test.use({ viewport: VIEWPORTS.mobile });

  test('all six Wellness tabs are visible without clipping or horizontal scroll', async ({ deterministic }) => {
    const { page } = deterministic;
    await openPage({ page }, '/health');

    const report = await page.evaluate(() => {
      const nav = document.querySelector('.tab-nav');
      const navRect = nav.getBoundingClientRect();
      const tabs = Array.from(document.querySelectorAll('.tab-nav .tab-btn')).map((b) => {
        const r = b.getBoundingClientRect();
        return { text: b.textContent.trim(), left: r.left, right: r.right, width: r.width };
      });
      return {
        count: tabs.length,
        scrollWidth: nav.scrollWidth,
        clientWidth: nav.clientWidth,
        navLeft: navRect.left,
        navRight: navRect.right,
        tabs,
      };
    });
    expect(report.count).toBe(6);
    expect(report.scrollWidth).toBeLessThanOrEqual(report.clientWidth + 1);
    for (const tab of report.tabs) {
      expect(tab.width).toBeGreaterThan(0);
      expect(tab.left).toBeGreaterThanOrEqual(report.navLeft - 1);
      expect(tab.right).toBeLessThanOrEqual(report.navRight + 1);
    }
  });

  test('all visible Wellness controls meet 44x44 touch targets', async ({ deterministic }) => {
    const { page } = deterministic;
    await page.addInitScript(() => {
      if (sessionStorage.getItem('wellness-targets-seed')) return;
      sessionStorage.setItem('wellness-targets-seed', '1');
      localStorage.setItem('wellness:sleep', JSON.stringify([
        { id: 11, date: '2026-03-15', bed: '23:00', wake: '07:00', dur: 8, q: 4, notes: 'Rest' },
      ]));
      localStorage.setItem('wellness:dreams', JSON.stringify([
        { id: 12, date: '2026-03-15', title: 'Dream', type: 'lucid', tech: 'none', desc: 'Remembered' },
      ]));
      localStorage.setItem('wellness:journal', JSON.stringify([
        { date: '2026-03-15', mood: '😊', content: 'Today entry', ts: 2 },
        { date: '2026-03-14', mood: '😊', content: 'Past entry', ts: 1 },
      ]));
    });
    await openPage({ page }, '/health');

    const audit = async (scopeSelector) => page.evaluate((scopeSel) => {
      const scope = document.querySelector(scopeSel);
      if (!scope) return [{ label: scopeSel, width: 0, height: 0 }];
      const selector = 'a, button, input:not([type="hidden"]), select, textarea, [role="button"], [tabindex], .star, label.btn-ghost[for]';
      const failures = [];
      for (const el of scope.querySelectorAll(selector)) {
        if (el.closest('p') && el.tagName === 'A') continue;
        const cs = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
        if (cs.pointerEvents === 'none' || el.closest('[aria-hidden="true"]')) continue;
        if (rect.width === 0 || rect.height === 0) continue;
        if (el.closest('[hidden]')) continue;
        const min = Math.min(rect.width, rect.height);
        if (min < 43.5) {
          const label = `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''} ${Math.round(rect.width)}x${Math.round(rect.height)} "${(el.textContent || '').trim().slice(0, 24)}"`;
          failures.push({ label, width: rect.width, height: rect.height });
        }
      }
      return failures;
    }, scopeSelector);

    const tabs = ['sleep', 'habits', 'recovery', 'dreams', 'journal', 'intel'];
    for (const tab of tabs) {
      await page.locator(`.tab-btn[data-tab="${tab}"]`).click();
      await page.waitForTimeout(30);
      expect(await audit('.wellness-main'), `under-44 targets in ${tab} tab`).toEqual([]);
    }

    await page.locator('#ghConfigure').click();
    await expect(page.locator('#ghModal')).toHaveClass(/open/);
    expect(await audit('#ghModal'), 'under-44 targets in Intel modal').toEqual([]);
  });
});

test.describe('Phase 2 Wellness — delete confirmation, reload, and sync round trip', () => {
  test('sleep delete needs confirmation, stays gone after reload and sync', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    const row = page.locator('#sleepList .sleep-row');
    const del = page.locator('#sleepList .del-btn');
    await openPage({ page }, '/health');
    await waitSynced(page);

    await page.locator('#slNotes').fill('Delete me');
    await page.locator('#slLogBtn').click();
    await expect(row).toHaveCount(1);
    await expect.poll(() => gateway.state.get('wellness:sleep')?.length || 0).toBe(1);
    await waitSynced(page);

    await dismissDelete(page);
    await del.click();
    await expect(row).toHaveCount(1);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('wellness:sleep') || '[]').length)).toBe(1);

    await acceptDelete(page);
    await del.click();
    await expect(row).toHaveCount(0);
    await waitSynced(page);
    await expect.poll(() => gateway.state.get('wellness:sleep')?.length ?? -1).toBe(0);

    await page.reload({ waitUntil: 'load' });
    await waitSynced(page);
    await expect(page.locator('#sleepList .sleep-row')).toHaveCount(0);
    await expect(page.locator('#sleepList')).toContainText('No sleep logged yet.');
  });

  test('habit delete needs confirmation, stays gone after reload and sync', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    const rows = page.locator('#habitList .habit-row');
    await openPage({ page }, '/health');
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="habits"]').click();
    await page.locator('.habit-check').first().click();
    await expect(rows).toHaveCount(6);
    await expect.poll(() => gateway.state.get('wellness:habits')?.length || 0).toBe(6);
    await waitSynced(page);

    await dismissDelete(page);
    await rows.first().locator('.del-btn').click();
    await expect(rows).toHaveCount(6);

    await acceptDelete(page);
    await rows.first().locator('.del-btn').click();
    await expect(rows).toHaveCount(5);
    await waitSynced(page);
    await expect.poll(() => gateway.state.get('wellness:habits')?.length ?? -1).toBe(5);

    await page.reload({ waitUntil: 'load' });
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="habits"]').click();
    await expect(page.locator('#habitList .habit-row')).toHaveCount(5);
  });

  test('dream delete needs confirmation, stays gone after reload and sync', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    const rows = page.locator('#dreamList .dream-item');
    await openPage({ page }, '/health');
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="dreams"]').click();
    await page.locator('#dreamTitle').fill('Delete me');
    await page.locator('#dreamDesc').fill('Temporary dream');
    await page.locator('#dreamLogBtn').click();
    await expect(rows).toHaveCount(1);
    await expect.poll(() => gateway.state.get('wellness:dreams')?.length || 0).toBe(1);
    await waitSynced(page);

    await dismissDelete(page);
    await rows.first().locator('.del-btn').click();
    await expect(rows).toHaveCount(1);

    await acceptDelete(page);
    await rows.first().locator('.del-btn').click();
    await expect(rows).toHaveCount(0);
    await waitSynced(page);
    await expect.poll(() => gateway.state.get('wellness:dreams')?.length ?? -1).toBe(0);

    await page.reload({ waitUntil: 'load' });
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="dreams"]').click();
    await expect(page.locator('#dreamList .dream-item')).toHaveCount(0);
    await expect(page.locator('#dreamList')).toContainText('No dreams logged yet.');
  });

  test('past journal delete needs confirmation, stays gone after reload and sync', async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    const pastRows = page.locator('#jHist .j-entry');
    await openPage({ page }, '/health');
    await waitSynced(page);
    await page.evaluate(async () => {
      await window.NexusSync.save('wellness:journal', [
        { date: '2026-03-15', mood: '😐', content: 'Today entry', ts: 2 },
        { date: '2026-03-14', mood: '😊', content: 'Past entry', ts: 1 },
      ]);
    });
    await waitSynced(page);
    await expect.poll(() => gateway.state.get('wellness:journal')?.length || 0).toBe(2);

    await page.reload({ waitUntil: 'load' });
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="journal"]').click();
    await expect(pastRows).toHaveCount(1);

    await dismissDelete(page);
    await pastRows.first().locator('.del-btn').click();
    await expect(pastRows).toHaveCount(1);

    await acceptDelete(page);
    await pastRows.first().locator('.del-btn').click();
    await expect(pastRows).toHaveCount(0);
    await waitSynced(page);
    await expect.poll(() => gateway.state.get('wellness:journal')?.map((e) => e.date)).toEqual([TODAY]);

    await page.reload({ waitUntil: 'load' });
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="journal"]').click();
    await expect(page.locator('#jHist .j-entry')).toHaveCount(0);
    await expect(page.locator('#journalTA')).toHaveValue('Today entry');
  });

  test("today's journal Delete needs confirmation, clears the editor, and stays gone", async ({ deterministic }) => {
    const { page, gateway } = deterministic;
    await openPage({ page }, '/health');
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="journal"]').click();
    await page.locator('#journalTA').fill('Today draft');
    await page.locator('.mood-btn[data-mood="😊"]').click();
    await page.locator('#jSaveBtn').click();
    await expect.poll(() => gateway.state.get('wellness:journal')?.length || 0).toBe(1);
    await waitSynced(page);

    expect(await page.locator('#jDeleteBtn').count()).toBe(1);
    expect(await page.locator('#jDeleteBtn').isDisabled()).toBe(false);

    await dismissDelete(page);
    await page.locator('#jDeleteBtn').click();
    await expect(page.locator('#journalTA')).toHaveValue('Today draft');
    await expect.poll(() => gateway.state.get('wellness:journal')?.length ?? 0).toBe(1);

    await acceptDelete(page);
    await page.locator('#jDeleteBtn').click();
    await expect(page.locator('#journalTA')).toHaveValue('');
    await expect(page.locator('.mood-btn[aria-pressed="true"]')).toHaveCount(0);
    expect(await page.locator('#jSaveBtn').isDisabled()).toBe(true);
    expect(await page.locator('#jDeleteBtn').isDisabled()).toBe(true);
    await waitSynced(page);
    await expect.poll(() => gateway.state.get('wellness:journal')?.length ?? -1).toBe(0);

    await page.reload({ waitUntil: 'load' });
    await waitSynced(page);
    await page.locator('.tab-btn[data-tab="journal"]').click();
    await expect(page.locator('#journalTA')).toHaveValue('');
    await expect(page.locator('#jHist .j-entry')).toHaveCount(0);
    await expect(page.locator('#jAutosave')).toHaveText('');
    expect(await page.evaluate(() => localStorage.getItem('wellness:journal'))).toBe('[]');
  });
});
