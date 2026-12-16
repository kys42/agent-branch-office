import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import type { Preferences, Session } from '../../src/shared/types';

/** The web bridge, hiding and saving preferences like the service. Returns the calls. */
async function serve(
  page: Page,
  patch: Record<string, Partial<Session>> = {},
  preferences: Partial<Preferences> = {},
) {
  let snapshot = demoSnapshot();
  snapshot = {
    ...snapshot,
    preferences: { ...snapshot.preferences, ...preferences },
    sessions: snapshot.sessions.map((x) => ({ ...x, ...patch[x.id] })),
  };
  const veils: [string[], boolean][] = [];
  const prefs: Partial<Preferences>[] = [];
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
    if (method === 'preferences') {
      prefs.push(args[0]);
      snapshot = { ...snapshot, preferences: { ...snapshot.preferences, ...args[0] } };
    }
    if (method === 'detail')
      return route.fulfill({ json: { result: snapshot.sessions.find((x) => x.id === args[0]) } });
    if (method === 'artifacts') return route.fulfill({ json: { result: [] } });
    return route.fulfill({ json: { result: snapshot } });
  });
  // A change on the service's side, seen at the next poll.
  const set = (change: (s: typeof snapshot) => typeof snapshot) => {
    snapshot = change(snapshot);
  };
  return { veils, prefs, set };
}

const sign = (page: Page, name: string) =>
  page.getByRole('button', { name: new RegExp(`^${name} 프로젝트`) });
const panelOf = (page: Page, name: string) =>
  page.getByRole('dialog', { name: `${name} 프로젝트` });

test('The zone sign opens its project panel beside it; Esc, outside or the sign close it', async ({
  page,
}) => {
  await serve(page);
  await page.goto('/');
  const button = sign(page, 'api-server');
  await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
  await button.click();
  const panel = panelOf(page, 'api-server');
  await expect(panel).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  // Beside the sign, inside the window.
  const at = (await button.boundingBox())!;
  const box = (await panel.boundingBox())!;
  expect(Math.abs(box.y - at.y)).toBeLessThan(60);
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  // Keys: the first item has focus, arrows move.
  const items = panel.locator('.project-panel-item');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  // Esc closes this layer only and gives the keys back to the sign.
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
  await expect(page.locator('.office-card')).not.toHaveClass(/is-zone-focus/);
  // Enter opens it again; a click outside closes it.
  await page.keyboard.press('Enter');
  await expect(panel).toBeVisible();
  await page.mouse.click(700, 940);
  await expect(panel).toHaveCount(0);
  // The sign toggles it.
  await button.click();
  await expect(panel).toBeVisible();
  await button.click();
  await expect(panel).toHaveCount(0);
});

test('Hiding the project from its panel takes those waiting for the person too (#540)', async ({
  page,
}) => {
  const { veils } = await serve(page);
  await page.goto('/');
  const zone = page.locator('.project-area', { hasText: 'my-notes' });
  await expect(zone.locator('.desk-station')).toHaveCount(1);
  await sign(page, 'my-notes').click();
  const panel = panelOf(page, 'my-notes');
  // It says the waiting one goes too.
  const hide = panel.getByRole('button', { name: /모두 가리기/ });
  await expect(hide).toContainText('나를 기다리는 1명도 함께 가려요');
  await hide.click();
  await expect.poll(() => veils.at(-1)).toEqual([['demo:3'], true]);
  await expect(zone).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('다음 대화');
  // Its old question does not bring it back.
  await page.waitForTimeout(600);
  await expect(page.locator('.project-area', { hasText: 'my-notes' })).toHaveCount(0);
});

test("The panel shows the project's hidden colleagues again", async ({ page }) => {
  const { veils } = await serve(page, { 'demo:1': { hiddenAt: Date.now() } });
  await page.goto('/');
  const zone = page.locator('.project-area', { hasText: 'agent-office' });
  await expect(zone.locator('.desk-station')).toHaveCount(1);
  await sign(page, 'agent-office').click();
  await panelOf(page, 'agent-office')
    .getByRole('button', { name: /가린 동료 1명 다시 보기/ })
    .click();
  await expect.poll(() => veils.at(-1)).toEqual([['demo:1'], false]);
  await expect(zone.locator('.desk-station')).toHaveCount(2);
});

test("The panel decorates the zone's desks and excludes the project after asking", async ({
  page,
}) => {
  const { prefs } = await serve(page);
  await page.goto('/');
  await sign(page, 'api-server').click();
  // Desk looks open on this project's own layer.
  await panelOf(page, 'api-server')
    .getByRole('button', { name: /책상 꾸미기/ })
    .click();
  const modal = page.locator('.desk-customizer');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.desk-scope button[aria-pressed="true"]')).toHaveCount(1);
  await expect(modal.locator('.desk-zone-pick')).toHaveValue(/api-server/);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  // Excluding asks first and says how to undo it; cancel changes nothing.
  await sign(page, 'api-server').click();
  const panel = panelOf(page, 'api-server');
  await panel.getByRole('button', { name: /프로젝트 제외/ }).click();
  await expect(panel).toContainText('api-server 제외할까요?');
  await expect(panel).toContainText('설정 › 기록에서 제외할 프로젝트에서 언제든 되돌릴 수 있어요');
  await panel.getByRole('button', { name: '취소' }).click();
  await expect(panel.getByRole('button', { name: /프로젝트 제외/ })).toBeFocused();
  expect(prefs).toEqual([]);
  await panel.getByRole('button', { name: /프로젝트 제외/ }).click();
  await panel.getByRole('button', { name: '제외', exact: true }).click();
  await expect.poll(() => prefs.at(-1)).toEqual({ excludedProjects: ['api-server'] });
  await expect(page.locator('.toast')).toContainText('api-server 제외했어요');
});

test('Hiding from the panel by keys hands focus to the next zone sign (#540)', async ({ page }) => {
  await serve(page);
  await page.goto('/');
  await sign(page, 'my-notes').focus();
  await page.keyboard.press('Enter');
  const panel = panelOf(page, 'my-notes');
  await expect(panel).toBeVisible();
  // Down to "모두 가리기" and press it with the keyboard.
  const hide = panel.getByRole('button', { name: /모두 가리기/ });
  while (!(await hide.evaluate((el) => el === document.activeElement)))
    await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('.project-area', { hasText: 'my-notes' })).toHaveCount(0);
  // The keys are not lost on the removed sign: another zone's sign has them.
  const focused = page.locator('.zone-mark-focus:focus');
  await expect(focused).toHaveCount(1);
  await expect(focused).not.toHaveAttribute('aria-label', /my-notes/);
});

test('A short window: the panel scrolls inside instead of leaving the screen', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 220 });
  await serve(page, { 'demo:1': { hiddenAt: Date.now() } });
  await page.goto('/');
  await sign(page, 'agent-office').click();
  const panel = panelOf(page, 'agent-office');
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(220);
  await expect(panel).toHaveCSS('overflow-y', 'auto');
  expect(await panel.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
});

test('While the screen is shared the panel does not offer excluding', async ({ page }) => {
  await serve(page, {}, { privacy: true });
  await page.goto('/');
  const area = page.locator('.project-area').first();
  await area.locator('.zone-mark-focus').click();
  const panel = page.locator('.project-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: /모두 가리기/ })).toHaveCount(1);
  await expect(panel.getByRole('button', { name: /프로젝트 제외/ })).toHaveCount(0);
});

test('The dock row eye says a waiting colleague goes too (#540)', async ({ page }) => {
  await serve(page);
  await page.goto('/#mini=row');
  await page.reload();
  const zone = page.locator('.desk-row .row-zone', { hasText: 'my-notes' });
  await zone.locator('.row-zone-mark').hover();
  const eye = zone.getByRole('button', { name: 'my-notes 모두 가리기' });
  await eye.hover();
  await expect(eye.locator('.veil-tip')).toContainText('나를 기다리는 1명도 함께 가려요.');
  // A zone where nobody waits says nothing of it.
  const quiet = page.locator('.desk-row .row-zone', { hasText: 'daily-brief' });
  await quiet.locator('.row-zone-mark').hover();
  const other = quiet.getByRole('button', { name: 'daily-brief 모두 가리기' });
  await other.hover();
  await expect(other.locator('.veil-tip')).toBeVisible();
  await expect(other.locator('.veil-tip-waiting')).toHaveCount(0);
});

test('Sharing the screen while the exclude question is open closes it without excluding', async ({
  page,
}) => {
  const { prefs, set } = await serve(page);
  await page.goto('/');
  await sign(page, 'api-server').click();
  const panel = panelOf(page, 'api-server');
  await panel.getByRole('button', { name: /프로젝트 제외/ }).click();
  await expect(panel).toContainText('api-server 제외할까요?');
  // The screen is shared now (another window, the shortcut): folders may no longer be named.
  set((s) => ({ ...s, preferences: { ...s.preferences, privacy: true } }));
  await expect(page.locator('.project-panel-confirm')).toHaveCount(0, { timeout: 12_000 });
  await expect(page.locator('.project-panel [data-action="exclude"]')).toHaveCount(0);
  expect(prefs).toEqual([]);
});

test('Tab past the last item, or Shift+Tab before the first, closes the panel onto its sign', async ({
  page,
}) => {
  await serve(page);
  await page.goto('/');
  const button = sign(page, 'api-server');
  await button.focus();
  await page.keyboard.press('Enter');
  const panel = panelOf(page, 'api-server');
  const items = panel.locator('.project-panel-item');
  await expect(items.first()).toBeFocused();
  // Tab moves inside; past the last it leaves.
  await page.keyboard.press('Tab');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
  // Shift+Tab before the first.
  await page.keyboard.press('Enter');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('Excluding a name used by another folder says every folder it takes (#540)', async ({
  page,
}) => {
  // Another client's folder of the same name sits in its own zone.
  const { prefs } = await serve(page, {
    'demo:5': { project: 'api-server', cwd: '~/Clients/acme/api-server' },
  });
  await page.goto('/');
  await sign(page, 'api-server').first().click();
  const panel = page.locator('.project-panel');
  await panel.getByRole('button', { name: /프로젝트 제외/ }).click();
  await expect(panel).toContainText('api-server 이름을 쓰는 폴더 2곳이 모두 빠져요');
  await expect(panel).toContainText('acme/api-server');
  await expect(panel).toContainText('Projects/api-server');
  const others = panel.locator('.project-panel-others');
  await expect(others).toContainText('사무실의 다른 구역도 함께 빠져요');
  await expect(others).toHaveAttribute('role', 'alert');
  await panel.getByRole('button', { name: '제외', exact: true }).click();
  await expect.poll(() => prefs.at(-1)).toEqual({ excludedProjects: ['api-server'] });
});
