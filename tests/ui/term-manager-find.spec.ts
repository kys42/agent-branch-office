import { test, expect, type Page } from '@playwright/test';
import './korean';
import {
  drawn,
  item,
  nav,
  numbers,
  project,
  refreshed,
  selects,
  setup,
} from './term-manager-fixture';

// #573: finding a session in the manager's list, by what the list knows of it. Synthetic rows
// (term-manager-fixture.ts).

const isMac = process.platform === 'darwin';
const KEY = isMac ? 'Meta+p' : 'Control+Shift+P';
const field = (page: Page) => page.getByRole('textbox', { name: '세션 찾기' });
const typing = (page: Page) => page.locator('.xterm-helper-textarea');
const typed = (page: Page) => page.evaluate(() => (window as any).typed as [string, string][]);
const acts = (page: Page) => page.evaluate(() => (window as any).acts as string[][]);
const current = (page: Page) => nav(page).locator('li[aria-current="true"]');
const marked = (page: Page) => nav(page).locator('li[data-found="true"]');
const said = (page: Page) => page.locator('[data-term-found]');
const change = (page: Page, how: string) =>
  page.evaluate((how) => new Function('w', how)(window), how);

async function open(page: Page, text = '') {
  await page.keyboard.press(KEY);
  await expect(field(page)).toBeFocused();
  if (text) await field(page).fill(text);
}
const ready = async (page: Page) => {
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await expect(typing(page)).toBeFocused();
};

test('finds by name, project, branch, path and last message, a session in a closed fold too', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  const all = await drawn(page);
  const badges = Object.fromEntries(await numbers(page));
  // Asleep sessions are behind their closed line.
  expect(all).not.toContain('ao-6');
  await open(page);
  expect(await drawn(page)).toEqual(all);

  await field(page).fill('번역');
  await expect.poll(() => drawn(page)).toEqual(['ao-6']);
  await expect(item(page, 'ao-6').locator('mark')).toHaveText('번역');
  await expect(item(page, 'ao-6').locator('.term-asleep-badge')).toBeVisible();
  await expect(said(page)).toHaveText('1개 찾음 · 번역 여우');

  await field(page).fill('docs');
  await expect.poll(() => drawn(page)).toEqual(['ao-8', 'ao-4', 'ao-6', 'ao-7']);

  await field(page).fill('payment-timeout');
  await expect.poll(() => drawn(page)).toEqual(['ao-2']);

  // Its folder is not on its line: the row says why it is listed.
  await field(page).fill('shop/web');
  await expect.poll(() => drawn(page)).toEqual(['ao-5']);
  await expect(item(page, 'ao-5').locator('.term-manager-found')).toContainText('/work/shop/web');

  await field(page).fill('실행해도');
  await expect.poll(() => drawn(page)).toEqual(['ao-2']);
  await expect(item(page, 'ao-2').locator('.term-manager-found mark')).toHaveText('실행해도');
  // A session keeps its number, whatever else is listed.
  expect(Object.fromEntries(await numbers(page))).toEqual({ 'ao-2': badges['ao-2'] });

  await field(page).fill('없는 말');
  await expect(nav(page).getByText('찾는 세션이 없어요.').first()).toBeVisible();
  expect(await drawn(page)).toEqual([]);
  await page.keyboard.press('Enter');

  // Closed: the whole list, its fold as it was, and nothing was chosen or woken.
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  expect(await drawn(page)).toEqual(all);
  expect(await selects(page)).toEqual(['ao-1']);
  expect(await acts(page)).toEqual([]);
});

test('the arrows move the mark and Enter goes to that session; what is typed next is for it', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await open(page, 'shop');
  await expect.poll(() => drawn(page)).toEqual(['ao-5', 'ao-3', 'ao-2', 'ao-1']);
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-5');
  await page.keyboard.press('ArrowUp');
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-5');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-2');
  await expect(field(page)).toBeFocused();
  // Until its terminal shows, the keyboard is on its own row: the old one gets nothing.
  await page.evaluate(() => ((window as any).holdSelect = true));
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveCount(0);
  await expect(item(page, 'ao-2').locator('.term-manager-row')).toBeFocused();
  await page.keyboard.type('ls');
  await page.keyboard.press('Enter');
  expect(await typed(page)).toEqual([]);
  await page.evaluate(() => (window as any).releaseSelect());
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2');
  await expect(typing(page)).toBeFocused();
  await page.keyboard.type('w');
  expect(await typed(page)).toEqual([['view-ao-2', 'w']]);
  expect(await selects(page)).toEqual(['ao-1', 'ao-2']);
});

test('Enter on the session shown already goes to its terminal', async ({ page }) => {
  await setup(page);
  await ready(page);
  await open(page, '장바구니');
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-1');
  await page.keyboard.press('Enter');
  await expect(typing(page)).toBeFocused();
  expect(await selects(page)).toEqual(['ao-1']);
});

test('Enter on an asleep session found in a fold wakes it, once', async ({ page }) => {
  await setup(page);
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    w.onAct = (id: string) =>
      new Promise<void>((done) => {
        w.woken = () => {
          w.rows = w.rows.filter((r: any) => r.id !== id);
          w.rows.unshift(w.row('ao-21', 'docs', '번역 여우', 0));
          w.mainSelects('ao-21');
          done();
        };
      });
  });
  await open(page, '번역');
  await page.keyboard.press('Enter');
  await expect.poll(() => acts(page)).toEqual([['ao-6', 'wake']]);
  await expect(item(page, 'ao-6').locator('.term-manager-row')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.evaluate(() => (window as any).woken());
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-21');
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-21');
  await expect(typing(page)).toBeFocused();
  expect(await acts(page)).toEqual([['ao-6', 'wake']]);
  expect(await typed(page)).toEqual([]);
});

test('with waking off, choosing an asleep one says so and the search stays', async ({ page }) => {
  await page.addInitScript(() => ((window as any).listed = { wakeOff: true }));
  await setup(page);
  await ready(page);
  await open(page, '번역');
  await page.keyboard.press('Enter');
  await expect(page.locator('.mini-shell-note[role="status"]')).toContainText('깨울 수 있어요');
  await expect(field(page)).toBeFocused();
  expect(await acts(page)).toEqual([]);
});

test('Escape gives the keyboard back to what had it: the terminal, a row, a fold line', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await open(page, 'docs');
  await page.keyboard.press('Escape');
  await expect(typing(page)).toBeFocused();
  // The magnifier too: a press on it is no place to go back to.
  await nav(page).getByRole('button', { name: '세션 찾기' }).click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(typing(page)).toBeFocused();
  // Rows the search took away are drawn anew.
  for (const place of [
    item(page, 'ao-3').locator('.term-manager-row'),
    project(page, 'repo:docs').locator('.term-manager-fold-line'),
    project(page, 'repo:shop').getByRole('button', { name: 'shop에 세션 추가' }),
  ]) {
    await place.focus();
    await open(page, '안내서');
    await expect.poll(() => drawn(page)).toEqual(['ao-4']);
    await page.keyboard.press('Escape');
    await expect(place).toBeFocused();
  }
  expect(await selects(page)).toEqual(['ao-1']);
});

test('Escape while another session is on its way: the list has the keyboard, not the one shown', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await open(page, 'shop');
  await page.evaluate(() => {
    (window as any).holdSelect = true;
    (window as any).mainSelects('ao-4');
  });
  await page.keyboard.press('Escape');
  await expect(nav(page)).toBeFocused();
  await page.keyboard.type('ls');
  await page.keyboard.press('Enter');
  expect(await typed(page)).toEqual([]);
  await page.evaluate(() => (window as any).releaseSelect());
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-4');
  await expect(typing(page)).toBeFocused();
});

test('a terminal that attaches while the person types in the search leaves them the keyboard', async ({
  page,
}) => {
  await setup(page, { attach: 'hold' });
  await page.waitForFunction(() => (window as any).releaseAttach);
  await open(page, 'do');
  await page.evaluate(() => (window as any).releaseAttach());
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
  await page.keyboard.type('cs');
  await expect(field(page)).toHaveValue('docs');
  expect(await typed(page)).toEqual([]);
});

for (const under of ['a running session', 'an asleep one'] as const)
  test(`a double click on a session found goes to that one only, whatever stands there then (${under})`, async ({
    page,
  }) => {
    await setup(page, { unfolded: true });
    await ready(page);
    if (under === 'an asleep one') {
      await change(
        page,
        `for (const id of ['ao-2', 'ao-3', 'ao-5'])
           w.rows.find((r) => r.id === id).asleep = { at: Date.now() - 60_000 };`,
      );
      await refreshed(page);
    }
    await open(page, '안내서');
    await expect.poll(() => drawn(page)).toEqual(['ao-4']);
    const box = (await item(page, 'ao-4').boundingBox())!;
    await page.mouse.move(box.x + 60, box.y + box.height - 8);
    await page.mouse.down({ clickCount: 1 });
    await page.mouse.up({ clickCount: 1 });
    await expect(field(page)).toHaveCount(0);
    // Another row is under the pointer now.
    const there = await page.evaluate(
      ([x, y]) =>
        document
          .elementFromPoint(x, y)
          ?.closest('[data-term-session]')
          ?.getAttribute('data-term-session'),
      [box.x + 60, box.y + box.height - 8],
    );
    expect(there).toBeTruthy();
    expect(there).not.toBe('ao-4');
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await expect(page.locator('.xterm-rows')).toContainText('restored-ao-4');
    await expect(typing(page)).toBeFocused();
    await page.keyboard.type('w');
    expect(await typed(page)).toEqual([['view-ao-4', 'w']]);
    expect(await selects(page)).toEqual(['ao-1', 'ao-4']);
    expect(await acts(page)).toEqual([]);
    // A click of its own there is as good as ever.
    await item(page, there!).locator('.term-manager-row').click();
    if (under === 'an asleep one') await expect.poll(() => acts(page)).toEqual([[there, 'wake']]);
    else await expect.poll(() => selects(page)).toEqual(['ao-1', 'ao-4', there]);
  });

test('Escape after the session searched from has left: the one shown since takes no keys', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await open(page, 'shop');
  await change(page, `w.rows = w.rows.filter((r) => r.id !== 'ao-1')`);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2', { timeout: 8_000 });
  await page.keyboard.press('Escape');
  await expect(nav(page)).toBeFocused();
  await page.keyboard.type('ls');
  await page.keyboard.press('Enter');
  expect(await typed(page)).toEqual([]);
  expect(await selects(page)).toEqual(['ao-1', 'ao-2']);
});

test('the marked session stays under Enter as the list changes; gone, nothing is marked', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await open(page, '실행해도');
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-2');
  // Its message went on, and another session says those words now.
  await change(
    page,
    `const by = (id) => w.rows.find((r) => r.id === id).agents[0];
     by('ao-2').said = '마쳤어요.'; by('ao-3').said = '실행해도 돼요.';`,
  );
  await expect.poll(() => drawn(page), { timeout: 8_000 }).toEqual(['ao-3', 'ao-2']);
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-2');
  await change(page, `w.rows = w.rows.filter((r) => r.id !== 'ao-2')`);
  await expect.poll(() => drawn(page), { timeout: 8_000 }).toEqual(['ao-3']);
  await expect(marked(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();
  expect(await selects(page)).toEqual(['ao-1']);
  await page.keyboard.press('ArrowDown');
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-3');
});

test('a ⌘ number goes to its own session while others are listed, and ends the search', async ({
  page,
}) => {
  test.skip(!isMac, 'badges are drawn on macOS only');
  await setup(page);
  await ready(page);
  const badges = Object.fromEntries(await numbers(page));
  await open(page, 'docs');
  await expect(item(page, 'ao-3')).toHaveCount(0);
  await page.keyboard.press('Meta+' + badges['ao-3'].slice(1));
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-3');
  await expect(field(page)).toHaveCount(0);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-3');
  await expect(typing(page)).toBeFocused();
});

test('keys an input method composes with stay in the field', async ({ page }) => {
  await setup(page);
  await ready(page);
  await open(page, 'shop');
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-5');
  for (const key of ['ArrowDown', 'Enter', 'Escape'])
    await field(page).dispatchEvent('keydown', { key, isComposing: true, keyCode: 229 });
  await expect(marked(page)).toHaveAttribute('data-term-session', 'ao-5');
  await expect(field(page)).toHaveValue('shop');
  expect(await selects(page)).toEqual(['ao-1']);
});

test('while screen content is hidden there is no search, and one under way ends', async ({
  page,
}) => {
  await setup(page, { privacy: true });
  await expect(nav(page).getByRole('button', { name: '세션 찾기' })).toBeDisabled();
  await page.keyboard.press(KEY);
  await expect(page.locator('.mini-shell-note[role="status"]')).toContainText('숨기는 동안');
  await expect(field(page)).toHaveCount(0);
});

test('hiding turned on while searching clears it', async ({ page }) => {
  await setup(page);
  await ready(page);
  await open(page, 'docs');
  await page.evaluate(() => ((window as any).listed = { hidden: true }));
  await expect(field(page)).toHaveCount(0, { timeout: 8_000 });
  await expect(nav(page).locator('mark')).toHaveCount(0);
  await page.evaluate(() => ((window as any).listed = {}));
  await refreshed(page);
  // Not back by itself with what was typed.
  await expect(field(page)).toHaveCount(0);
});
