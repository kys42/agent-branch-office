import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import {
  drawn,
  heads,
  item,
  nav,
  numbers,
  project,
  refreshed,
  selects,
  setup,
} from './term-manager-fixture';

// #572: a ⌘ number belongs to a session, and the keyboard stays with the session it was on,
// whatever the list does by itself. Synthetic rows (term-manager-fixture.ts).

const isMac = process.platform === 'darwin';
const current = (page: Page) => nav(page).locator('li[aria-current="true"]');
/** Changes the rows as main would tell them, and waits until a list has them. */
async function change<T>(page: Page, what: (w: any, arg: T) => void, arg?: T) {
  await page.evaluate(`(${what.toString()})(window, ${JSON.stringify(arg)})`);
  await refreshed(page);
}
const sleep = (page: Page, id: string) =>
  change(
    page,
    (w, id) =>
      Object.assign(
        w.rows.find((r: any) => r.id === id),
        { pid: 0, asleep: { at: 1 } },
      ),
    id,
  );
/** The keyboard on one of a row's own buttons (they show while the row has it). */
const onButton = async (page: Page, id: string, name: string) => {
  await item(page, id).locator('.term-manager-row').focus();
  const button = item(page, id).getByRole('button', { name, exact: true });
  await button.focus();
  await expect(button).toBeFocused();
};
const press = (page: Page, n: number) => page.keyboard.press(`Meta+${n}`);
const badges = async (page: Page) =>
  Object.fromEntries((await numbers(page)).filter(([, n]) => n).map(([id, n]) => [id, n]));

for (const unfolded of [false, true])
  test(`the top session falls asleep by itself: every other keeps its number (folding ${unfolded ? 'off' : 'on'})`, async ({
    page,
  }) => {
    test.skip(!isMac, 'badges are drawn on macOS only');
    await setup(page, { unfolded });
    await expect(current(page)).toHaveAttribute('data-term-session', 'ao-1');
    const first = {
      'ao-5': '⌘1',
      'ao-3': '⌘2',
      'ao-2': '⌘3',
      'ao-1': '⌘4',
      'ao-8': '⌘5',
      'ao-4': '⌘6',
    };
    await expect.poll(() => badges(page)).toEqual(first);
    await sleep(page, 'ao-5');
    const { 'ao-5': _slept, ...rest } = first;
    expect(await badges(page)).toEqual(rest);
    // Its number is nobody's: pressed, it says so and goes nowhere, and wakes nothing.
    await press(page, 1);
    await expect(page.getByRole('status')).toHaveText('⌘1 번호를 쓰는 세션이 없어요.');
    await expect(current(page)).toHaveAttribute('data-term-session', 'ao-1');
    await press(page, 3);
    await expect(current(page)).toHaveAttribute('data-term-session', 'ao-2');
    expect(await selects(page)).toEqual(['ao-1', 'ao-2']);
    expect(await page.evaluate(() => (window as any).acts)).toEqual([]);
  });

test('an ended session keeps its number while listed; dropped, no other gets it', async ({
  page,
}) => {
  test.skip(!isMac, 'badges are drawn on macOS only');
  await setup(page);
  await expect.poll(() => badges(page)).toMatchObject({ 'ao-3': '⌘2', 'ao-4': '⌘6' });
  await change(page, (w) => {
    w.rows.find((r: any) => r.id === 'ao-3').exit = { code: 0, signal: null, at: Date.now() };
  });
  // Drawn at its project's end now, with the number it had.
  expect((await drawn(page)).indexOf('ao-3')).toBeGreaterThan((await drawn(page)).indexOf('ao-1'));
  expect(await badges(page)).toMatchObject({ 'ao-3': '⌘2', 'ao-2': '⌘3', 'ao-4': '⌘6' });
  await change(page, (w) => {
    w.rows = w.rows.filter((r: any) => r.id !== 'ao-3');
  });
  expect(await badges(page)).toEqual({
    'ao-5': '⌘1',
    'ao-2': '⌘3',
    'ao-1': '⌘4',
    'ao-8': '⌘5',
    'ao-4': '⌘6',
  });
});

test('a free number goes to a session made here; the rest fill in when the window opens again', async ({
  page,
}) => {
  test.skip(!isMac, 'badges are drawn on macOS only');
  await setup(page);
  await expect.poll(() => badges(page)).toMatchObject({ 'ao-5': '⌘1', 'ao-3': '⌘2' });
  await sleep(page, 'ao-5');
  await sleep(page, 'ao-3');
  // Started elsewhere: listed, but nobody's act here.
  await change(page, (w) => w.rows.unshift(w.row('ao-20', 'shop', '밖에서 시작', 0)));
  await expect(item(page, 'ao-20')).toBeVisible();
  expect(await badges(page)).not.toHaveProperty('ao-20');
  // Woken here: main resumes it as a new session and selects that one.
  await page.evaluate(() => {
    const w = window as any;
    w.onAct = (id: string) => {
      const old = w.rows.find((r: any) => r.id === id);
      w.rows = w.rows.filter((r: any) => r !== old);
      w.rows.unshift(w.row('ao-21', 'shop', old.agents[0].name, 0));
      w.mainSelects('ao-21');
    };
  });
  await project(page, 'repo:shop').locator('.term-manager-fold-line').click();
  await item(page, 'ao-3').locator('.term-manager-row').click();
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-21');
  await expect.poll(() => badges(page)).toMatchObject({ 'ao-21': '⌘1', 'ao-2': '⌘3' });
  expect(await badges(page)).not.toHaveProperty('ao-20');
  const rows = await page.evaluate(() => JSON.stringify((window as any).rows));
  // Closed and opened again: those with a number keep it, the others take the free ones.
  await page.addInitScript((rows) => {
    // (After the fixture's own script, which runs first.)
    (window as any).rows = JSON.parse(rows);
  }, rows);
  await page.reload();
  await expect
    .poll(() => badges(page))
    .toEqual({
      'ao-21': '⌘1',
      'ao-20': '⌘2',
      'ao-2': '⌘3',
      'ao-1': '⌘4',
      'ao-8': '⌘5',
      'ao-4': '⌘6',
    });
});

test('a list from before, answered late, takes no number and no selection from a new session', async ({
  page,
}) => {
  test.skip(!isMac, 'badges are drawn on macOS only');
  await setup(page);
  await expect.poll(() => badges(page)).toMatchObject({ 'ao-5': '⌘1' });
  await sleep(page, 'ao-5');
  // Asked now, answered only when the spec says so.
  await page.evaluate(() => {
    const w = window as any;
    const tm = w.office.termManager;
    const list = tm.list;
    tm.list = async () => {
      tm.list = list;
      const answer = await list();
      await new Promise<void>((done) => (w.answerOld = done));
      return answer;
    };
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => (window as any).answerOld);
  // Meanwhile a session is started here and shown.
  await page.evaluate(() => {
    const w = window as any;
    w.rows.unshift(w.row('ao-21', 'shop', '새 일', 0));
    w.mainSelects('ao-21');
  });
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-21');
  await expect.poll(() => badges(page)).toMatchObject({ 'ao-21': '⌘1' });
  await page.evaluate(() => (window as any).answerOld());
  // Its row never goes, and a later list finds everything as it was.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
  await expect(item(page, 'ao-21')).toBeVisible();
  await refreshed(page);
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-21');
  expect(await badges(page)).toMatchObject({ 'ao-21': '⌘1' });
  expect(await selects(page)).toEqual(['ao-1', 'ao-21']);
});

test('the daemon is replaced: a session that goes on as another keeps its number, or its having none', async ({
  page,
}) => {
  test.skip(!isMac, 'badges are drawn on macOS only');
  await setup(page, { selected: 'ao-2' });
  await expect
    .poll(() => badges(page))
    .toMatchObject({ 'ao-5': '⌘1', 'ao-3': '⌘2', 'ao-2': '⌘3', 'ao-4': '⌘6' });
  // They are listed asleep as they move (one from elsewhere has no number); ⌘1 is free.
  await change(page, (w) => {
    w.rows.unshift(w.row('ao-20', 'shop', '밖에서 시작', 0));
    for (const r of w.rows)
      if (['ao-5', 'ao-2', 'ao-4', 'ao-20'].includes(r.id)) r.asleep = { at: 1 };
  });
  const moved = (from: string, to: string, shown: boolean) =>
    page.evaluate(
      ([from, to, shown]) => {
        const w = window as any;
        const old = w.rows.find((r: any) => r.id === from);
        const { asleep: _asleep, ...rest } = old;
        w.rows = w.rows.map((r: any) => (r === old ? { ...rest, id: to, pid: 5000 } : r));
        // As main tells them: every one that moved, then the one to show in the old one's place.
        w.mainReplaced(to, from);
        if (shown) w.mainSelects(to, from);
      },
      [from, to, shown] as const,
    );
  await moved('ao-20', 'ao-40', false);
  await moved('ao-2', 'ao-42', true);
  await moved('ao-4', 'ao-44', false);
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-42');
  await refreshed(page);
  expect(await badges(page)).toEqual({
    'ao-3': '⌘2',
    'ao-42': '⌘3',
    'ao-1': '⌘4',
    'ao-8': '⌘5',
    'ao-44': '⌘6',
  });
  // One without a number, shown: nobody pressed anything, so it still has none.
  await moved('ao-40', 'ao-50', true);
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-50');
  await refreshed(page);
  expect(await badges(page)).not.toHaveProperty('ao-50');
});

for (const listed of [{ early: true }, { error: '데몬이 답하지 않아요' }])
  test(`an asleep session never answers to a kept number (${Object.keys(listed)[0]} list)`, async ({
    page,
  }) => {
    test.skip(!isMac, 'badges are drawn on macOS only');
    // Such a list changes no numbers; it fell asleep since they were kept.
    await page.addInitScript((listed) => {
      localStorage.setItem('office:term-manager:numbers', '{"ao-1":1,"ao-6":3}');
      (window as any).listed = listed;
    }, listed);
    await setup(page, { unfolded: true });
    await expect(item(page, 'ao-6')).toHaveAttribute('data-state', 'asleep');
    await expect.poll(() => badges(page)).toEqual({ 'ao-1': '⌘1' });
    await press(page, 3);
    await expect(page.getByRole('status')).toHaveText('⌘3 번호를 쓰는 세션이 없어요.');
    expect(await page.evaluate(() => (window as any).acts)).toEqual([]);
  });

test('the keyboard stays on a session’s row as it moves to another project and back', async ({
  page,
}) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  const row = item(page, 'ao-2').locator('.term-manager-row');
  await row.focus();
  await change(page, (w) => {
    w.rows.find((r: any) => r.id === 'ao-2').project = { key: 'zone:pay', name: 'pay' };
  });
  await expect(project(page, 'zone:pay').locator('[data-term-session="ao-2"]')).toBeVisible();
  await expect(row).toBeFocused();
  // Moving a row chooses nothing.
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-1');
  expect(await selects(page)).toEqual(['ao-1']);
});

test('asleep into the fold: the keyboard goes to its line; out of an open one it stays', async ({
  page,
}) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  const row = item(page, 'ao-2').locator('.term-manager-row');
  const line = project(page, 'repo:shop').locator('.term-manager-fold-line');
  await row.focus();
  await sleep(page, 'ao-2');
  await expect(row).toHaveCount(0);
  await expect(line).toBeFocused();
  // Opened there, the row is reached again; main waking it keeps the same button.
  await page.keyboard.press('Enter');
  await row.focus();
  await change(page, (w) => {
    w.rows.find((r: any) => r.id === 'ao-2').asleep.waking = true;
  });
  await expect(item(page, 'ao-2')).not.toHaveAttribute('data-folded', 'true');
  await expect(row).toBeFocused();
  // The line went with it.
  await change(page, (w) => delete w.rows.find((r: any) => r.id === 'ao-2').asleep.waking);
  await line.focus();
  await change(page, (w) => delete w.rows.find((r: any) => r.id === 'ao-2').asleep);
  await expect(line).toHaveCount(0);
  // To the session shown, never to one that happens to be near: Enter would choose that.
  await expect(item(page, 'ao-1').locator('.term-manager-row')).toBeFocused();
});

test('woken as a new session: the keyboard goes to the one now shown', async ({ page }) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  // The new session's view never attaches here, so it cannot take the keyboard by itself.
  await page.evaluate(() => {
    const w = window as any;
    w.attach = 'fail';
    w.onAct = (id: string) => {
      const old = w.rows.find((r: any) => r.id === id);
      w.rows = w.rows.filter((r: any) => r !== old);
      w.rows.unshift(w.row('ao-21', 'docs', old.agents[0].name, 0));
      w.mainSelects('ao-21');
    };
  });
  await project(page, 'repo:docs').locator('.term-manager-fold-line').click();
  await item(page, 'ao-6').locator('.term-manager-row').focus();
  await page.keyboard.press('Enter');
  await expect(item(page, 'ao-6')).toHaveCount(0);
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-21');
  await expect(item(page, 'ao-21').locator('.term-manager-row')).toBeFocused();
});

test('a session ends under the keyboard: its row, not another button; dropped, the one shown', async ({
  page,
}) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  // On 종료 when it ends by itself: the buttons of an ended one are others.
  await onButton(page, 'ao-2', '종료');
  await change(page, (w) => {
    w.rows.find((r: any) => r.id === 'ao-2').exit = { code: 0, signal: null, at: Date.now() };
  });
  const row = item(page, 'ao-2').locator('.term-manager-row');
  await expect(item(page, 'ao-2')).toHaveAttribute('data-state', 'ended');
  await expect(row).toBeFocused();
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-1');
  await change(page, (w) => {
    w.rows = w.rows.filter((r: any) => r.id !== 'ao-2');
  });
  await expect(item(page, 'ao-1').locator('.term-manager-row')).toBeFocused();
  expect(await page.evaluate(() => (window as any).acts)).toEqual([]);
});

test('a pressed button that turns off leaves the keyboard on its row', async ({ page }) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await page.evaluate(() => {
    const w = window as any;
    w.onAct = () => new Promise((done) => (w.finishAct = done));
  });
  await onButton(page, 'ao-2', '개별 창');
  await page.keyboard.press('Enter');
  await expect(item(page, 'ao-2').locator('.term-manager-row')).toBeFocused();
  await page.evaluate(() => (window as any).finishAct());
  await expect(item(page, 'ao-2').locator('.term-manager-row')).toBeFocused();
});

test('the list never takes the keyboard from the terminal, or once the person left it', async ({
  page,
}) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  const typing = page.locator('.xterm-helper-textarea');
  await expect(typing).toBeFocused();
  await sleep(page, 'ao-2');
  await expect(typing).toBeFocused();
  // Left by a press on nothing: the row going later brings no focus back.
  await item(page, 'ao-3').locator('.term-manager-row').focus();
  await page.locator('.term-manager-bar b').click();
  await expect(page.locator('body')).toBeFocused();
  await sleep(page, 'ao-3');
  await expect(item(page, 'ao-3')).toHaveCount(0);
  await expect(page.locator('body')).toBeFocused();
});

test('the manager and Settings place projects at the same moment: none is lost, nobody renumbered', async ({
  page,
  context,
}) => {
  test.skip(!isMac, 'badges are drawn on macOS only');
  await setup(page, { only: ['ao-1', 'ao-2', 'ao-4'] });
  await expect.poll(() => heads(page)).toEqual(['repo:shop', 'repo:docs']);
  const before = await badges(page);
  const settings = await context.newPage();
  // Settings over the same storage, its list stubbed with the same rows.
  await setup(settings, { only: ['ao-1', 'ao-2', 'ao-4'] });
  const s = demoSnapshot();
  s.preferences.locale = 'ko';
  s.preferences.builtinTerminal = true;
  await settings.addInitScript((s) => {
    const w = window as any;
    Object.assign(w.office, {
      snapshot: async () => structuredClone(s),
      artifacts: async () => [],
      visit: async () => structuredClone(s),
      detail: async (id: string) => structuredClone(s.sessions.find((x: any) => x.id === id)),
      terminalSend: async () => true,
      answerSettings: async () => ({ questions: 'unset', permissions: 'unset' }),
      onDesktopSettings: () => () => {},
      terminals: async () => ({}),
      builtinTerminals: { list: w.office.termManager.list, act: async () => true },
    });
  }, s);
  await settings.goto('about:blank');
  await settings.goto('/?lang=ko#settings=terminal');
  const theirs = settings.locator('[data-setting="builtin-terminal-list"] [data-term-session]');
  await expect(theirs).toHaveCount(3);
  // (Its list is read again only while it is on screen.)
  await theirs.first().scrollIntoViewIfNeeded();
  const order = (): Promise<string[]> =>
    page.evaluate(() => JSON.parse(localStorage.getItem('office:term-manager:project-order')!));
  const numbered = () => page.evaluate(() => localStorage.getItem('office:term-manager:numbers'));
  const first = await numbered();
  // Each finds a project the other's list does not have yet, and both write.
  await Promise.all([
    page.evaluate(() => {
      const w = window as any;
      w.rows.push(w.row('ao-30', 'api', '하나', 0));
    }),
    settings.evaluate(() => {
      const w = window as any;
      w.rows.push(w.row('ao-31', 'web', '둘', 0));
    }),
  ]);
  await expect(item(page, 'ao-30')).toBeVisible({ timeout: 8_000 });
  await expect(theirs).toHaveCount(4, { timeout: 8_000 });
  await refreshed(page);
  await refreshed(settings);
  expect((await order()).slice(0, 2)).toEqual(['repo:shop', 'repo:docs']);
  const all = ['repo:api', 'repo:docs', 'repo:shop', 'repo:web'];
  expect((await order()).sort()).toEqual(all);
  // A write that did not have the manager's project (the other process read a moment too early).
  await settings.evaluate(() =>
    localStorage.setItem(
      'office:term-manager:project-order',
      JSON.stringify(['repo:shop', 'repo:docs', 'repo:web']),
    ),
  );
  await refreshed(page);
  expect((await order()).sort()).toEqual(all);
  expect(await heads(page)).toEqual(['repo:shop', 'repo:docs', 'repo:api']);
  // The numbers are the manager's alone: what Settings does writes none.
  expect(await numbered()).toBe(first);
  expect(await badges(page)).toEqual(before);
});
