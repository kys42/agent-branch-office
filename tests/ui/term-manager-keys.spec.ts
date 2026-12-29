import { test, expect, type Page } from '@playwright/test';
import './korean';
import { item, nav, project, refreshed, selects, setup } from './term-manager-fixture';

// #572: what the person types never reaches another session than the one they were in or the one
// shown, whatever goes from under the keyboard. Synthetic rows (term-manager-fixture.ts).

const current = (page: Page) => nav(page).locator('li[aria-current="true"]');
const typing = (page: Page) => page.locator('.xterm-helper-textarea');
const typed = (page: Page) => page.evaluate(() => (window as any).typed as [string, string][]);
const acts = (page: Page) => page.evaluate(() => (window as any).acts as string[][]);
const plus = (page: Page) => page.getByRole('button', { name: 'shop에 세션 추가' });
const headerPlus = (page: Page) => page.getByRole('button', { name: '새 세션', exact: true });
const menu = (page: Page) => page.getByRole('menu');
/** An empty terminal asked for in shop, from its "+" or with ⌘N; it does not open yet. */
async function ask(page: Page, how: '+' | '⌘N') {
  if (how === '+') await plus(page).click();
  else await page.keyboard.press('Meta+n');
  await menu(page).getByRole('menuitem', { name: '빈 터미널' }).click();
  if (how === '⌘N') await menu(page).getByRole('menuitem', { name: '~/work/shop' }).click();
  await expect(plus(page)).toBeDisabled();
}
/** Types a command, and gives whatever it might reach the time to take it. */
async function command(page: Page, text: string) {
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
}
/** It opened: main selects it in the manager, then answers. */
const opened = (page: Page) =>
  page.evaluate(() => {
    const w = window as any;
    w.rows.unshift(w.row('ao-21', 'shop', 'zsh', 0, { program: 'zsh', agents: [] }));
    w.mainSelects('ao-21');
    w.shellOpened('ao-21');
  });

for (const how of ['+', '⌘N'] as const)
  test(`typed while an empty terminal opens (${how}): it reaches no session, then the new one`, async ({
    page,
  }) => {
    await setup(page);
    await expect(typing(page)).toBeFocused();
    await ask(page, how);
    await command(page, 'ls');
    // Nor once the list was drawn again.
    await refreshed(page);
    await command(page, 'ls');
    expect(await typed(page)).toEqual([]);
    expect(await selects(page)).toEqual(['ao-1']);
    expect(await acts(page)).toEqual([]);
    await opened(page);
    await expect(current(page)).toHaveAttribute('data-term-session', 'ao-21');
    await expect(page.locator('.xterm-rows')).toContainText('restored-ao-21');
    await expect(typing(page)).toBeFocused();
    await page.keyboard.type('w');
    expect(await typed(page)).toEqual([['view-ao-21', 'w']]);
  });

test('typed while an empty terminal opens, beside an ended session shown: it is not resumed', async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as any).endAll = () =>
      Object.assign(
        (window as any).rows.find((r: any) => r.id === 'ao-1'),
        { reopen: true, exit: { code: 0, signal: null, at: Date.now() } },
      );
  });
  await setup(page, { selected: 'ao-1' });
  await page.evaluate(() => (window as any).endAll());
  await expect(item(page, 'ao-1')).toHaveAttribute('data-state', 'ended', { timeout: 8_000 });
  await ask(page, '+');
  await command(page, 'ls');
  // Nor after a press on nothing, which leaves the keyboard on the page itself.
  await page.locator('.term-manager-bar b').click();
  await command(page, 'ls');
  expect(await acts(page)).toEqual([]);
  expect(await selects(page)).toEqual(['ao-1']);
});

for (const until of ['it opens', 'it is chosen'])
  test(`the session shown, attached only while an empty terminal is on its way (until ${until}), takes no keys`, async ({
    page,
  }) => {
    await setup(page, { attach: 'hold' });
    await page.waitForFunction(() => (window as any).releaseAttach);
    await ask(page, '+');
    if (until === 'it is chosen') {
      await page.evaluate(() => ((window as any).holdSelect = true));
      await opened(page);
      await expect(plus(page)).toBeEnabled();
    }
    await page.evaluate(() => {
      const w = window as any;
      w.attach = undefined;
      w.releaseAttach();
    });
    await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
    await command(page, 'ls');
    expect(await typed(page)).toEqual([]);
    if (until === 'it opens') await opened(page);
    else await page.evaluate(() => (window as any).releaseSelect());
    await expect(page.locator('.xterm-rows')).toContainText('restored-ao-21');
    await expect(typing(page)).toBeFocused();
  });

for (const how of ['+', '⌘N'] as const)
  test(`an empty terminal that did not open (${how}): the keyboard goes to the "+", not to a session`, async ({
    page,
  }) => {
    await setup(page);
    await expect(typing(page)).toBeFocused();
    await ask(page, how);
    await page.evaluate(() => (window as any).shellFailed(new Error('열지 못했어요')));
    await expect(page.getByRole('status')).toHaveText('열지 못했어요');
    await expect(how === '+' ? plus(page) : headerPlus(page)).toBeFocused();
    await page.keyboard.type('ls');
    expect(await typed(page)).toEqual([]);
    // Unless the person moved it meanwhile.
    await ask(page, how);
    await item(page, 'ao-3').locator('.term-manager-row').focus();
    await page.evaluate(() => (window as any).shellFailed(new Error('또 열지 못했어요')));
    await expect(page.getByRole('status')).toHaveText('또 열지 못했어요');
    await expect(plus(page)).toBeEnabled();
    await expect(item(page, 'ao-3').locator('.term-manager-row')).toBeFocused();
  });

test('a 잠듦 line that goes from under the keyboard: Enter chooses no other session', async ({
  page,
}) => {
  await setup(page);
  await expect(typing(page)).toBeFocused();
  const line = project(page, 'repo:docs').locator('.term-manager-fold-line');
  await line.focus();
  await page.evaluate(() => {
    const w = window as any;
    w.rows = w.rows.filter((r: any) => !r.asleep);
  });
  await expect(line).toHaveCount(0, { timeout: 8_000 });
  await command(page, 'ls');
  expect(await typed(page)).toEqual([]);
  expect(await selects(page)).toEqual(['ao-1']);
  await expect(item(page, 'ao-1').locator('.term-manager-row')).toBeFocused();
});

test('with no session shown the keyboard stays on the list, where Enter does nothing', async ({
  page,
}) => {
  await setup(page, { privacy: true });
  await item(page, 'ao-2').locator('.term-manager-row').focus();
  await page.evaluate(() => {
    const w = window as any;
    w.rows = w.rows.filter((r: any) => r.id !== 'ao-2');
  });
  await expect(item(page, 'ao-2')).toHaveCount(0, { timeout: 8_000 });
  await expect(nav(page)).toBeFocused();
  await command(page, 'ls');
  expect(await selects(page)).toEqual([]);
  expect(await acts(page)).toEqual([]);
});
