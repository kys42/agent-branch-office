import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { OfficeEvent } from '../../src/shared/types';

const para = (label: string, n: number) => `${label} ${'가나다라마바사 '.repeat(n)}`.trim();

async function card(
  page: Page,
  opts: { latestLen: number; latestOpen?: boolean; latestText?: string },
) {
  await page.setViewportSize({ width: 480, height: 900 });
  const snapshot = demoSnapshot();
  const at = Date.now();
  const events: OfficeEvent[] = [
    { id: 'u0', kind: 'user', at: at - 5000, text: '요청', sourceRef: 'f' },
    {
      id: 'a1',
      kind: 'assistant',
      phase: 'final',
      at: at - 4000,
      text: para('OLD1', 120),
      sourceRef: 'f',
    },
    { id: 'u1', kind: 'user', at: at - 3000, text: '한 번 더', sourceRef: 'f' },
    {
      id: 'a2',
      kind: 'assistant',
      phase: 'final',
      at: at - 2000,
      text: opts.latestText ?? para('LATEST', opts.latestLen),
      sourceRef: 'f',
    },
  ];
  snapshot.notices = [];
  snapshot.sessions[0].events = events;
  snapshot.sessions[0].activity = undefined;
  if (opts.latestOpen === false) snapshot.preferences.latestOpen = false;
  await page.addInitScript(
    ({ snapshot, events }) => {
      const w = window as any;
      w.events = events;
      w.office = {
        snapshot: async () => structuredClone(snapshot),
        detail: async (id: string) => {
          const s = snapshot.sessions.find((s) => s.id === id)!;
          return structuredClone({ ...s, events: w.events, olderEvents: false, notices: [] });
        },
        visit: async () => structuredClone(snapshot),
        artifacts: async () => [],
        subscribe: (cb: any) => {
          w.push = (text: string) => {
            w.events.push({
              id: `n${w.events.length}`,
              kind: 'assistant',
              phase: 'final',
              at: Date.now(),
              text,
              sourceRef: 'f',
            });
            snapshot.sessions[0].events = [...w.events];
            snapshot.sessions[0].updatedAt = Date.now();
            snapshot.version++;
            cb(structuredClone(snapshot));
          };
          return () => {};
        },
        onCard: (cb: any) => {
          setTimeout(() => cb({ id: snapshot.sessions[0].id }), 20);
          return () => {};
        },
      };
    },
    { snapshot, events },
  );
  await page.goto('/#card');
  await expect(page.locator('[data-event-id="a2"]')).toBeVisible();
}

const msg = (page: Page, id: string) => page.locator(`[data-event-id="${id}"]`);
const toggle = (page: Page, id: string) => msg(page, id).locator('.message-expand');

test('the newest message opens, older ones stay folded', async ({ page }) => {
  await card(page, { latestLen: 40 });
  await expect(toggle(page, 'a1')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, 'a2')).toHaveAttribute('aria-expanded', 'true');
  await expect(msg(page, 'a2')).toContainText('LATEST');
  const full = (await msg(page, 'a2').locator('.message-text').innerText()).length;
  expect(full).toBeGreaterThan(300);
  await page.screenshot({ path: 'test-results/latest-expanded.png' });
});

test('a very long newest message folds with a longer preview', async ({ page }) => {
  await card(page, { latestLen: 400 });
  await expect(toggle(page, 'a2')).toHaveAttribute('aria-expanded', 'false');
  const preview = (await msg(page, 'a2').locator('.message-text').innerText()).length;
  const old = (await msg(page, 'a1').locator('.message-text').innerText()).length;
  expect(preview).toBeGreaterThan(old * 2);
});

test('the setting off keeps the old behaviour', async ({ page }) => {
  await card(page, { latestLen: 40, latestOpen: false });
  await expect(toggle(page, 'a2')).toHaveAttribute('aria-expanded', 'false');
});

test('a new message folds the previous latest unless the person toggled it', async ({ page }) => {
  await card(page, { latestLen: 40 });
  await page.evaluate(() => (window as any).push('새 답 ' + '라마바 '.repeat(150)));
  await expect(msg(page, 'n4')).toBeVisible();
  await expect(toggle(page, 'n4')).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle(page, 'a2')).toHaveAttribute('aria-expanded', 'false');

  // A manual fold of the newest is kept when the next one arrives; a manual open too.
  await toggle(page, 'n4').click();
  await expect(toggle(page, 'n4')).toHaveAttribute('aria-expanded', 'false');
  await toggle(page, 'a1').click();
  await page.evaluate(() => (window as any).push('다음 답 ' + '라마바 '.repeat(150)));
  await expect(toggle(page, 'n5')).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle(page, 'n4')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, 'a1')).toHaveAttribute('aria-expanded', 'true');
});

test('an open newest message still follows the bottom', async ({ page }) => {
  await card(page, { latestLen: 40 });
  const scroll = page.locator('.inspector-scroll');
  await page.evaluate(() => (window as any).push('끝 ' + '라마바 '.repeat(150)));
  await expect(toggle(page, 'n4')).toHaveAttribute('aria-expanded', 'true');
  await expect
    .poll(() => scroll.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
    .toBeLessThan(2);
});

test('a very long multiline newest message keeps more lines in its preview', async ({ page }) => {
  const list = Array.from({ length: 80 }, (_, i) => `- 항목 ${i} 가나다라마바사`).join('\n');
  await card(page, { latestLen: 0, latestText: list });
  await expect(toggle(page, 'a2')).toHaveAttribute('aria-expanded', 'false');
  expect(await msg(page, 'a2').locator('li').count()).toBeGreaterThan(12);
});
