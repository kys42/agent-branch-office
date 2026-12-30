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

/** ao-1 (running, still attaching) is shown; main's answer to a wake or a resume is held. */
async function attaching(page: Page) {
  await setup(page, { attach: 'hold', selected: 'ao-1' });
  await page.waitForFunction(() => (window as any).releaseAttach);
  await page.evaluate(() => {
    const w = window as any;
    w.onAct = () => new Promise((done, fail) => Object.assign(w, { acted: done, refused: fail }));
    w.rows.push(
      w.row('ao-31', 'shop', '어제 하던 일', 400, {
        reopen: true,
        exit: { code: 0, signal: null, at: Date.now() },
      }),
    );
    /** What was shown attaches now; what comes next attaches at once. */
    w.attachNow = () => {
      w.attach = undefined;
      w.releaseAttach();
    };
  });
  await expect(item(page, 'ao-31')).toBeVisible({ timeout: 8_000 });
}
const live = (page: Page) =>
  expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
/** The conversation goes on in a new session: main selects it in the manager, then answers. */
const wokenAs = (page: Page, session: string) =>
  page.evaluate((id) => {
    const w = window as any;
    w.rows.unshift(w.row(id, 'shop', '이어서 하는 일', 0));
    w.mainSelects(id);
    w.acted();
  }, session);

for (const what of ['wake', 'reopen'] as const)
  test(`the session shown, attached only while another is on its way (${what}), takes no keys`, async ({
    page,
  }) => {
    await attaching(page);
    if (what === 'wake') {
      await project(page, 'repo:docs').locator('.term-manager-fold-line').click();
      await item(page, 'ao-6').locator('.term-manager-row').click();
    } else {
      await item(page, 'ao-31').hover();
      await item(page, 'ao-31').getByRole('button', { name: '이어서 다시 열기' }).click();
    }
    const asked = [[what === 'wake' ? 'ao-6' : 'ao-31', what]];
    await expect.poll(() => acts(page)).toEqual(asked);
    await page.evaluate(() => (window as any).attachNow());
    await live(page);
    await command(page, 'ls');
    // Nor once the list was drawn again.
    await refreshed(page);
    await command(page, 'ls');
    expect(await typed(page)).toEqual([]);
    expect(await acts(page)).toEqual(asked);
    await wokenAs(page, 'ao-21');
    await expect(page.locator('.xterm-rows')).toContainText('restored-ao-21');
    await expect(typing(page)).toBeFocused();
    await page.keyboard.type('w');
    expect(await typed(page)).toEqual([['view-ao-21', 'w']]);
  });

test('a wake that failed holds nothing back: the session chosen next takes the keyboard', async ({
  page,
}) => {
  await attaching(page);
  await project(page, 'repo:docs').locator('.term-manager-fold-line').click();
  await item(page, 'ao-6').locator('.term-manager-row').click();
  await expect.poll(() => acts(page)).toEqual([['ao-6', 'wake']]);
  await page.evaluate(() => (window as any).refused(new Error('깨우지 못했어요')));
  await expect(page.getByRole('status')).toHaveText('깨우지 못했어요');
  await page.evaluate(() => (window as any).attachNow());
  await live(page);
  await expect(typing(page)).toBeFocused();
  await page.keyboard.type('w');
  expect(await typed(page)).toEqual([['view-ao-1', 'w']]);
});

for (const how of ['chosen', 'pressed'] as const)
  test(`a session the person goes to while another wakes has the keyboard (${how})`, async ({
    page,
  }) => {
    await attaching(page);
    await project(page, 'repo:docs').locator('.term-manager-fold-line').click();
    await item(page, 'ao-6').locator('.term-manager-row').click();
    await expect.poll(() => acts(page)).toEqual([['ao-6', 'wake']]);
    if (how === 'chosen') {
      await page.evaluate(() => ((window as any).attach = undefined));
      await item(page, 'ao-3').locator('.term-manager-row').click();
    } else {
      // On its terminal, still attaching, then on nothing: it is the person's choice again.
      await page.locator('.mini-shell-state').click();
      await page.locator('.term-manager-bar b').click();
      await page.evaluate(() => (window as any).attachNow());
    }
    await live(page);
    await expect(typing(page)).toBeFocused();
    await page.keyboard.type('w');
    expect(await typed(page)).toEqual([[how === 'chosen' ? 'view-ao-3' : 'view-ao-1', 'w']]);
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

// ─── A session nobody asked for (#573) ─────────────────────────────────────────────────────────

/** The session shown, with the keyboard in its terminal, leaves the list; the next one shows. */
async function leaves(page: Page) {
  await setup(page);
  await expect(typing(page)).toBeFocused();
  await page.evaluate(() => {
    const w = window as any;
    w.rows = w.rows.filter((r: any) => r.id !== 'ao-1');
  });
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2', { timeout: 8_000 });
  await live(page);
}

test('the session shown leaves the list: the next one is shown, the keyboard waits in the list', async ({
  page,
}) => {
  await leaves(page);
  await expect(nav(page)).toBeFocused();
  await command(page, 'ls');
  await refreshed(page);
  await command(page, 'ls');
  expect(await typed(page)).toEqual([]);
  expect(await selects(page)).toEqual(['ao-1', 'ao-2']);
  // Nor when the window is hidden and shown again, or after a search.
  await page.evaluate(() => (window as any).setHidden(true));
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'away');
  await page.evaluate(() => (window as any).setHidden(false));
  await live(page);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+p' : 'Control+Shift+p');
  await page.keyboard.press('Escape');
  await expect(nav(page)).toBeFocused();
});

for (const how of ['its row', 'its terminal', 'a key', 'a notification'] as const)
  test(`one shown by itself has the keyboard once the person goes to it (${how})`, async ({
    page,
  }) => {
    await leaves(page);
    await expect(nav(page)).toBeFocused();
    if (how === 'its row')
      await item(page, 'ao-2')
        .locator('.term-manager-row')
        .click({ position: { x: 40, y: 10 } });
    else if (how === 'its terminal') await page.locator('.xterm-screen').click();
    else if (how === 'a notification')
      await page.evaluate(() => (window as any).mainSelects('ao-2'));
    else {
      // Away and back: a session gone to by a key is asked for.
      await page.keyboard.press('Control+Tab');
      await expect(typing(page)).toBeFocused();
      await page.keyboard.press('Control+Shift+Tab');
      await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2');
    }
    await expect(typing(page)).toBeFocused();
    await page.keyboard.type('w');
    expect(await typed(page)).toEqual([['view-ao-2', 'w']]);
  });

test('closing the ended ones takes the one shown along: Enter then goes nowhere else', async ({
  page,
}) => {
  await setup(page);
  await expect(typing(page)).toBeFocused();
  await page.evaluate(() => {
    const w = window as any;
    w.rows.find((r: any) => r.id === 'ao-1').exit = { code: 0, signal: null, at: Date.now() };
    w.onEach = (ids: string[]) => void (w.rows = w.rows.filter((r: any) => !ids.includes(r.id)));
  });
  await expect(item(page, 'ao-1')).toHaveAttribute('data-state', 'ended', { timeout: 8_000 });
  const more = page.getByRole('button', { name: 'shop 메뉴' });
  await more.focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: '끝난 세션 모두 닫기' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2');
  await live(page);
  await expect(more).toBeFocused();
  await command(page, 'ls');
  expect(await typed(page)).toEqual([]);
  expect(await selects(page)).toEqual(['ao-1', 'ao-2']);
});

test('the conversation shown moves to a new session: the keyboard goes along, if it was there', async ({
  page,
}) => {
  const moves = (from: string, to: string) =>
    page.evaluate(
      ([from, to]) => {
        const w = window as any;
        w.rows = w.rows.map((r: any) => (r.id === from ? { ...r, id: to } : r));
        w.mainSelects(to, from);
      },
      [from, to],
    );
  await leaves(page);
  // Shown by itself, it is no more asked for under another id.
  await moves('ao-2', 'ao-22');
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-22');
  await live(page);
  await expect(nav(page)).toBeFocused();
  await page.locator('.xterm-screen').click();
  await moves('ao-22', 'ao-23');
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-23');
  await expect(typing(page)).toBeFocused();
});

test('a session that comes to an empty manager by itself is shown without the keyboard', async ({
  page,
}) => {
  await setup(page, { only: ['none'] });
  await refreshed(page);
  await page.evaluate(() => {
    const w = window as any;
    w.rows.push(w.row('ao-1', 'shop', '새로 온 일', 0));
  });
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1', { timeout: 8_000 });
  await live(page);
  await expect(typing(page)).not.toBeFocused();
  await command(page, 'ls');
  expect(await typed(page)).toEqual([]);
});
