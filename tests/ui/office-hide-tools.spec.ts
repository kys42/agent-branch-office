import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { Snapshot } from '../../src/shared/types';

/** The web bridge, hiding and pinning like the service. Returns the hide calls. */
async function serve(page: Page, edit: (s: Snapshot) => void = () => {}) {
  let snapshot = demoSnapshot();
  edit(snapshot);
  const veils: [string[], boolean][] = [];
  await page.route('**/api/rpc', (route) => {
    const { method, args } = route.request().postDataJSON();
    if (method === 'veil') {
      veils.push([args[0], args[1]]);
      snapshot = {
        ...snapshot,
        sessions: snapshot.sessions.map((x) =>
          args[0].includes(x.id) ? { ...x, hiddenAt: args[1] ? Date.now() : null } : x,
        ),
      };
    }
    if (method === 'pin')
      snapshot = {
        ...snapshot,
        sessions: snapshot.sessions.map((x) =>
          args[0].includes(x.id) ? { ...x, pinned: args[1] } : x,
        ),
      };
    if (method === 'detail')
      return route.fulfill({ json: { result: snapshot.sessions.find((x) => x.id === args[0]) } });
    if (method === 'artifacts') return route.fulfill({ json: { result: [] } });
    return route.fulfill({ json: { result: snapshot } });
  });
  return veils;
}

const listView = (page: Page) =>
  page.locator('.office-view-switch').getByRole('button', { name: '리스트' }).click();

test('The big office list hides a colleague from its row and shows them again there', async ({
  page,
}) => {
  const veils = await serve(page);
  await page.goto('/');
  await listView(page);
  const row = page.locator('.office-list li', { has: page.locator('[data-session-id="demo:1"]') });
  const hide = row.getByRole('button', { name: '네모 가리기' });
  // Unseen until the row is pointed at; then the same explanation as the desk's eye.
  await page.mouse.move(0, 0);
  await expect(row.locator('.row-tools')).toHaveCSS('opacity', '0');
  await row.hover();
  await expect(row.locator('.row-tools')).toHaveCSS('opacity', '1');
  await hide.hover();
  await expect(row.locator('.row-veil .veil-tip')).toContainText('다음 대화(새 요청·최종 응답)');
  await page.screenshot({ path: '.local/office-list-hide-tools.png' });
  await hide.click();
  await expect.poll(() => veils.at(-1)).toEqual([['demo:1'], true]);
  // Still listed (the list keeps everyone), marked hidden, with the way back on the same spot.
  await expect(row.locator('[aria-label="가린 동료"]')).toBeVisible();
  await expect(page.locator('.veiled-records')).toContainText('가린 동료 1');
  await row.hover();
  await row.getByRole('button', { name: '네모 다시 보기' }).click();
  await expect.poll(() => veils.at(-1)).toEqual([['demo:1'], false]);
  await expect(page.locator('.veiled-records')).toHaveCount(0);
  // Someone waiting for the person cannot be hidden: no eye, but the pin stays.
  const caller = page.locator('.office-list li', {
    has: page.locator('[data-session-id="demo:3"]'),
  });
  await caller.hover();
  await expect(caller.getByRole('button', { name: /가리기$/ })).toHaveCount(0);
  await expect(caller.getByRole('button', { name: '당근 고정' })).toBeVisible();
  // Other rooms are not the office: no desk tools there.
  await page.getByRole('tab', { name: /대기 라운지/ }).click();
  await expect(page.locator('.office-list .row-tools')).toHaveCount(0);
});

test('A project heading in the list hides the whole project, like the zone sign', async ({
  page,
}) => {
  const veils = await serve(page);
  await page.goto('/');
  await listView(page);
  await page.getByRole('combobox', { name: '사무실 리스트 정렬' }).selectOption('project');
  // A search that leaves one of the two still hides the whole project.
  await page.locator('.office-list').getByRole('textbox').fill('네모');
  await expect(page.locator('.office-list-row')).toHaveCount(1);
  // The heading says the search shows part of the project the eye would hide.
  await expect(page.locator('.office-list-group h3 small')).toHaveText('1 / 전체 2');
  const heading = page.locator('.office-list-group h3', { hasText: 'agent-office' });
  await heading.hover();
  const eye = heading.getByRole('button', { name: 'agent-office 모두 가리기' });
  await expect(eye).toHaveCSS('opacity', '1');
  await eye.click();
  await expect.poll(() => veils.at(-1)).toEqual([['demo:0', 'demo:1'], true]);
  await expect(page.locator('.veiled-records')).toContainText('가린 동료 2');
  // Nothing left to hide there: no eye.
  await heading.hover();
  await expect(eye).toHaveCount(0);
});

test('Roster rows beside the floor hide and pin like the desks', async ({ page }) => {
  const veils = await serve(page);
  await page.goto('/');
  const desk = page.locator('.office-map [data-station-id="demo:4"]');
  await expect(desk).toHaveCount(1);
  const item = page.locator('.roster .session-row-item', {
    has: page.locator('[data-session-id="demo:4"]'),
  });
  await item.hover();
  await item.getByRole('button', { name: '삑삑 가리기' }).click();
  await expect.poll(() => veils.at(-1)).toEqual([['demo:4'], true]);
  await expect(desk).toHaveCount(0);
  await expect(item.locator('[aria-label="가린 동료"]')).toBeVisible();
  await item.hover();
  await item.getByRole('button', { name: '삑삑 다시 보기' }).click();
  await expect(desk).toHaveCount(1);
  await item.hover();
  await item.getByRole('button', { name: '삑삑 고정' }).click();
  await expect(item.getByRole('button', { name: '삑삑 고정 풀기' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('Privacy mode keeps names out of the row tools', async ({ page }) => {
  await serve(page, (s) => {
    s.preferences.privacy = true;
  });
  await page.goto('/');
  await listView(page);
  const row = page.locator('.office-list li', { has: page.locator('[data-session-id="demo:1"]') });
  await row.hover();
  await expect(row.locator('.row-tools')).toBeVisible();
  await expect(row.getByRole('button', { name: /네모/ })).toHaveCount(0);
  await expect(row.getByRole('button', { name: /가리기$/ })).toHaveCount(1);
});

test('Light and dark: the row tools read on both', async ({ page }) => {
  await serve(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/');
    await listView(page);
    const row = page.locator('.office-list li', {
      has: page.locator('[data-session-id="demo:1"]'),
    });
    await row.hover();
    await row.getByRole('button', { name: '네모 고정' }).hover();
    await expect(row.locator('.row-pin .veil-tip')).toBeVisible();
    await page
      .locator('.office-list')
      .screenshot({ path: `.local/office-list-tools-${scheme}.png` });
    await page.locator('.office-view-switch').getByRole('button', { name: '그래픽' }).click();
    const item = page.locator('.roster .session-row-item', {
      has: page.locator('[data-session-id="demo:4"]'),
    });
    await item.hover();
    await item.getByRole('button', { name: '삑삑 가리기' }).hover();
    await page.locator('.roster').screenshot({ path: `.local/roster-tools-${scheme}.png` });
  }
});

test('Big office desks go to the terminal like the desk row, when it can', async ({ page }) => {
  await page.addInitScript((s) => {
    const w = window as any;
    w.fixture = s;
    w.jumps = [];
    w.office = {
      snapshot: async () => structuredClone(w.fixture),
      detail: async (id: string) =>
        structuredClone(w.fixture.sessions.find((x: any) => x.id === id)),
      visit: async () => structuredClone(w.fixture),
      artifacts: async () => [],
      subscribe: () => () => {},
      notices: async () => structuredClone(w.fixture),
      jump: async (id: string) => {
        w.jumps.push(id);
        return { action: 'focused', text: '네모 터미널로 왔어요' };
      },
      terminals: async (ids: string[]) =>
        (w.asked = [...new Set([...(w.asked ?? []), ...ids])]) &&
        Object.fromEntries(
          ids.map((id) => [
            id,
            id === 'demo:4'
              ? null
              : { kind: 'tmux', label: 'tmux', status: 'idle', canSend: true, canFocus: true },
          ]),
        ),
    };
  }, demoSnapshot());
  await page.goto('/');
  const desk = page.locator('.office-map [data-station-id="demo:1"]');
  await desk.hover();
  const jump = desk.getByRole('button', { name: '네모 터미널로 이동' });
  await expect(jump).toBeVisible();
  await jump.hover();
  await expect(desk.locator('.jump-button .veil-tip')).toBeVisible();
  await page.locator('.office-map').screenshot({ path: '.local/office-desk-jump.png' });
  await jump.click();
  await expect.poll(() => page.evaluate(() => (window as any).jumps)).toEqual(['demo:1']);
  await expect(page.locator('.toast')).toContainText('네모 터미널로 왔어요');
  // Asked, but no terminal found: no jump tool on that desk.
  expect(await page.evaluate(() => (window as any).asked)).toContain('demo:4');
  const other = page.locator('.office-map [data-station-id="demo:4"]');
  await other.hover();
  await expect(other.getByRole('button', { name: /터미널로 이동/ })).toHaveCount(0);
});
