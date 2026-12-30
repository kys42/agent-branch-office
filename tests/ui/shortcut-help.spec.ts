import { test, expect, type Locator, type Page } from '@playwright/test';
import { demoSnapshot } from '../../src/lib/demo';
import type { Preferences, ShortcutStatus } from '../../src/shared/types';
import './korean';
import {
  item,
  nav,
  project,
  refreshed,
  selects,
  setup,
  type Options,
} from './term-manager-fixture';

// #577: one list of the app's keys, opened by `?` in the big office and by ⌘/ (or the button
// beside ⚙) in the terminal manager. What the list holds is checked in tests/shortcuts.test.ts.

const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const LINUX =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// SHORTCUT_SHOTS=<dir>: pictures for a look, light and dark.
const SHOTS = process.env.SHORTCUT_SHOTS;
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
}

const help = (page: Page, name = '키보드 단축키') => page.getByRole('dialog', { name });
const part = (page: Page, id: string) => page.locator(`[data-shortcut-part="${id}"]`);
const row = (page: Page, id: string) => page.locator(`[data-shortcut="${id}"]`);
const keys = (at: Locator) => at.locator('kbd').allTextContents();
const parts = (page: Page) => page.locator('[data-shortcut-part] h3').allTextContents();
/** What reached which terminal. */
const typed = (page: Page) =>
  page.evaluate(() => ((window as any).typed as [string, string][]).map((t) => t.join(' ')));
/** Nothing is cut off or spills sideways. */
const fits = (page: Page) =>
  page.locator('.shortcut-grid').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return (
      el.scrollWidth <= el.clientWidth &&
      box.left >= 0 &&
      box.right <= innerWidth &&
      box.bottom <= innerHeight &&
      [...el.querySelectorAll('kbd')].every((k) => k.getBoundingClientRect().right <= box.right)
    );
  });

/** The terminal manager, its session shown and holding the keyboard. */
async function terminal(page: Page, options: Options = {}) {
  // Its colours follow the system, for the pictures.
  await page.addInitScript(() => localStorage.setItem('office:term-theme', 'system'));
  await setup(page, { shortcuts: true, ...options });
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
}

/** The big office in the desktop app: its global shortcuts and the built-in terminal are there. */
async function office(
  page: Page,
  prefs: Partial<Preferences> = {},
  failed: { quickSwitch?: string; nextTodo?: string } = {},
  lang = 'ko',
  demo = false,
) {
  const snapshot = demoSnapshot();
  Object.assign(snapshot.preferences, prefs);
  await page.addInitScript(
    ({ s, failed }) => {
      const shortcut = (refused?: string): any => ({
        status: async (): Promise<ShortcutStatus> => ({
          enabled: true,
          keys: refused ?? '',
          registered: !refused,
          failed: !!refused,
        }),
        onStatus: () => () => {},
      });
      (window as any).office = {
        snapshot: async () => structuredClone(s),
        detail: async () => null,
        artifacts: async () => [],
        terminals: async () => ({}),
        subscribe: () => () => {},
        preferences: async () => structuredClone(s),
        send: async () => ({ status: 'sent' }),
        terminalSend: async () => false,
        quickSwitch: shortcut(failed.quickSwitch),
        nextTodo: shortcut(failed.nextTodo),
        termManager: {},
      };
    },
    { s: snapshot, failed },
  );
  await page.goto(`/?lang=${lang}${demo ? '&demo' : ''}`);
  await expect(page.locator('.office-pet').first()).toBeVisible();
  await page.keyboard.press('?');
  await expect(help(page, lang === 'ko' ? '키보드 단축키' : 'Keyboard shortcuts')).toBeVisible();
}

test.describe('on a Mac', () => {
  test.use({ userAgent: MAC });

  test('the office help has all four parts, with ⌘ keys', async ({ page }) => {
    await office(page, { builtinTerminal: true });
    expect(await parts(page)).toEqual(['사무실', '어디서나', '업무 카드', '터미널 창']);
    expect(await keys(row(page, 'find'))).toEqual(['⌘K', '/']);
    expect(await keys(row(page, 'quickSwitch'))).toEqual(['⌥⌘K']);
    expect(await keys(row(page, 'nextTodo'))).toEqual(['⌥⇧⌘K']);
    expect(await keys(row(page, 'cardFindNext'))).toEqual(['Enter', '⌘G']);
    expect(await keys(row(page, 'cardFindPrevious'))).toEqual(['⇧Enter', '⇧⌘G']);
    expect(await keys(row(page, 'termNumber'))).toEqual(['⌘1', '⌘9']);
    await expect(part(page, 'terminal')).not.toContainText('꺼져 있어요');
    await expect(row(page, 'cardBrief')).toHaveCount(0);
    expect(await fits(page)).toBe(true);
    await shots(page, 'office');
    // The list is reached and scrolled without the mouse.
    await page.keyboard.press('End');
    await expect(row(page, 'termHelp')).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(help(page)).toHaveCount(0);
  });

  test('global shortcuts show the keys the person set, and lead to their setting', async ({
    page,
  }) => {
    await office(page, {
      quickSwitchKeys: 'Control+Alt+Space',
      nextTodoShortcut: false,
      sessionBrief: { enabled: true },
    });
    expect(await keys(row(page, 'quickSwitch'))).toEqual(['⌃⌥Space']);
    await expect(row(page, 'quickSwitch')).toHaveAttribute('data-state', 'on');
    await expect(row(page, 'nextTodo')).toContainText('꺼져 있어요.');
    await expect(row(page, 'cardBrief')).toBeVisible();
    await shots(page, 'office-off');
    await page.getByRole('button', { name: '다음 할 일: 설정에서 바꾸기' }).click();
    await expect(help(page)).toHaveCount(0);
    // The row itself, not the top of its section.
    await expect(
      page.locator('.settings-pane:not([hidden]) [data-setting="next-todo"]'),
    ).toBeFocused();
    await expect(
      page.locator('.settings-pane:not([hidden]) [data-setting="next-todo"]'),
    ).toBeInViewport({ ratio: 1 });
    await shots(page, 'settings-row');
  });

  test('a global shortcut that could not be registered says so', async ({ page }) => {
    await office(page, {}, { quickSwitch: 'Alt+CommandOrControl+K' });
    await expect(row(page, 'quickSwitch')).toContainText('⌥⌘K를 등록하지 못했어요.');
    await expect(row(page, 'nextTodo')).toHaveAttribute('data-state', 'on');
    await shots(page, 'office-taken');
  });

  test('next to-do with the quick switch’s keys says whose they are', async ({ page }) => {
    await office(page, { nextTodoKeys: 'Alt+CommandOrControl+K' });
    await expect(row(page, 'nextTodo')).toContainText('‘빠른 세션 전환’에서 쓰는 키예요');
    await expect(row(page, 'quickSwitch')).toHaveAttribute('data-state', 'on');
  });

  test('the built-in terminal off: its part says so and leads to the setting', async ({ page }) => {
    await office(page);
    await expect(part(page, 'terminal')).toContainText('내장 터미널이 꺼져 있어요.');
    await part(page, 'terminal').getByRole('button', { name: '설정에서 켜기' }).click();
    await expect(help(page)).toHaveCount(0);
    await expect(page.locator('.settings-page')).toHaveAttribute('data-page', 'terminal');
    await expect(
      page.locator('.settings-pane:not([hidden]) [data-setting="builtin-terminal"]'),
    ).toBeInViewport({ ratio: 1 });
  });

  test('a browser office has no global shortcuts and no terminal window', async ({ page }) => {
    await page.goto('/?demo');
    await expect(page.locator('.office-pet')).toHaveCount(6);
    await page.keyboard.press('?');
    await expect(help(page)).toBeVisible();
    expect(await parts(page)).toEqual(['사무실', '업무 카드']);
    // Nothing is sent from a browser.
    await expect(row(page, 'cardFind')).toBeVisible();
    await expect(row(page, 'cardSend')).toHaveCount(0);
    await expect(row(page, 'cardNewline')).toHaveCount(0);
  });

  test('the sample office in the desktop app says nothing of the person’s settings', async ({
    page,
  }) => {
    await office(page, {}, {}, 'ko', true);
    expect(await parts(page)).toEqual(['사무실', '어디서나', '업무 카드', '터미널 창']);
    await expect(row(page, 'switchInside')).toBeVisible();
    await expect(row(page, 'cardSend')).toBeVisible();
    await expect(row(page, 'quickSwitch')).toHaveCount(0);
    await expect(row(page, 'nextTodo')).toHaveCount(0);
    await expect(part(page, 'terminal')).not.toContainText('꺼져 있어요');
    await expect(help(page).getByRole('button', { name: /설정에서/ })).toHaveCount(0);
  });

  test('narrow and in English: one column, nothing cut off', async ({ page }) => {
    await page.setViewportSize({ width: 440, height: 580 });
    await office(page, { builtinTerminal: true }, {}, 'en');
    expect(await parts(page)).toEqual(['Office', 'Anywhere', 'Work card', 'Terminal']);
    expect(await fits(page)).toBe(true);
    await shots(page, 'office-narrow-en');
  });

  test('terminal window: ⌘/ opens the help with its own part first, `?` is typed', async ({
    page,
  }) => {
    await terminal(page, { prefs: { quickSwitchKeys: 'Control+Alt+Space' } });
    const typing = page.locator('.xterm-helper-textarea');
    await page.keyboard.type('?/');
    await expect.poll(() => typed(page)).toEqual(['view-ao-1 ?', 'view-ao-1 /']);
    await expect(help(page)).toHaveCount(0);

    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    expect(await parts(page)).toEqual(['터미널 창', '사무실', '어디서나', '업무 카드']);
    await expect(row(page, 'quickSwitch').locator('kbd')).toHaveText('⌃⌥Space');
    expect(await fits(page)).toBe(true);
    await shots(page, 'terminal');
    // Behind it the window's own keys wait, and nothing reaches the program.
    await page.keyboard.press('Meta+2');
    await page.keyboard.press('Meta+n');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.keyboard.type('ls');
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toHaveCount(0);
    await expect(typing).toBeFocused();
    expect(await selects(page)).toEqual(['ao-1']);
    expect(await typed(page)).toEqual(['view-ao-1 ?', 'view-ao-1 /']);
    await page.keyboard.type('w');
    await expect.poll(() => typed(page)).toEqual(['view-ao-1 ?', 'view-ao-1 /', 'view-ao-1 w']);
  });

  test('terminal window: the button beside ⚙, one panel at a time, and the way to Settings', async ({
    page,
  }) => {
    await terminal(page);
    const settings = page.getByRole('dialog', { name: '터미널 설정' });
    await page.getByRole('button', { name: '터미널 설정' }).click();
    await expect(settings).toBeVisible();
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    await expect(settings).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(help(page)).toHaveCount(0);

    await page.getByRole('button', { name: '키보드 단축키' }).click();
    await expect(help(page)).toBeVisible();
    // Main tells the window that another app holds the keys.
    await expect(row(page, 'nextTodo')).toHaveAttribute('data-state', 'on');
    await page.evaluate(() =>
      (window as any).tell.nextTodo({
        enabled: true,
        keys: 'Alt+Shift+CommandOrControl+K',
        registered: false,
        failed: true,
      }),
    );
    await expect(row(page, 'nextTodo')).toContainText('등록하지 못했어요');
    await page.getByRole('button', { name: '다음 할 일: 설정에서 바꾸기' }).click();
    expect(await page.evaluate(() => (window as any).opened)).toEqual(['next-todo']);
    // Changed there (or in any other window): the new keys show here.
    await page.evaluate(() => {
      const w = window as any;
      w.prefs = { ...w.prefs, nextTodoKeys: 'Control+Alt+J' };
      w.prefsChanged();
    });
    await expect(row(page, 'nextTodo').locator('kbd')).toHaveText('⌃⌥J');
  });

  for (const [how, close] of Object.entries<(page: Page) => Promise<void>>({
    Esc: (page) => page.keyboard.press('Escape'),
    '✕': (page) => help(page).getByRole('button', { name: '닫기', exact: true }).click(),
    'a press outside': (page) =>
      page.locator('.modal-backdrop').click({ position: { x: 5, y: 5 } }),
  }))
    for (const by of ['the button', '⌘/'])
      test(`terminal window: opened with ${by}, closed with ${how}, the keys go on into the terminal`, async ({
        page,
      }) => {
        await terminal(page);
        if (by === '⌘/') await page.keyboard.press('Meta+/');
        else await page.getByRole('button', { name: '키보드 단축키' }).click();
        await expect(help(page)).toBeVisible();
        await close(page);
        await expect(help(page)).toHaveCount(0);
        await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
        await page.keyboard.type('ls');
        await expect.poll(() => typed(page)).toEqual(['view-ao-1 l', 'view-ao-1 s']);
      });

  test('terminal window: main chose another session behind the help: that one gets the keys', async ({
    page,
  }) => {
    await terminal(page);
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    await page.evaluate(() => (window as any).mainSelects('ao-3'));
    await expect.poll(() => selects(page)).toEqual(['ao-1', 'ao-3']);
    await expect(page.locator('.term-view[data-status="live"]')).toContainText('restored-ao-3');
    await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    await page.keyboard.type('w');
    await expect.poll(() => typed(page)).toEqual(['view-ao-3 w']);
  });

  // Whom the person types for is one rule, the list's (src/shared/term-asked.ts, #573).
  const settings = (page: Page) => page.getByRole('dialog', { name: '터미널 설정' });
  const panels = {
    'the help': {
      open: (page: Page) => page.keyboard.press('Meta+/'),
      on: help,
      outside: { x: 5, y: 5 },
    },
    '⚙': {
      open: (page: Page) => page.getByRole('button', { name: '터미널 설정' }).click(),
      on: settings,
      outside: { x: 100, y: 690 },
    },
  };
  for (const [name, { open, on, outside }] of Object.entries(panels))
    for (const how of ['Esc', 'a press outside']) {
      const closed = async (page: Page) => {
        if (how === 'Esc') await page.keyboard.press('Escape');
        else await page.mouse.click(outside.x, outside.y);
        await expect(on(page)).toHaveCount(0);
      };

      test(`terminal window: the session left the list behind ${name} (${how}): no session gets the keys`, async ({
        page,
      }) => {
        await terminal(page);
        await open(page);
        await expect(on(page)).toBeVisible();
        await page.evaluate(() => {
          const w = window as any;
          w.rows = w.rows.filter((r: any) => r.id !== 'ao-1');
        });
        // The next one shows by itself: nobody asked for it.
        await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2', {
          timeout: 8_000,
        });
        await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
        await closed(page);
        await expect(nav(page)).toBeFocused();
        await page.keyboard.type('ls');
        await page.keyboard.press('Enter');
        await refreshed(page);
        await page.keyboard.type('ls');
        expect(await typed(page)).toEqual([]);
        expect(await selects(page)).toEqual(['ao-1', 'ao-2']);
      });

      test(`terminal window: the next session is not there yet behind ${name} (${how}): the old one gets no keys`, async ({
        page,
      }) => {
        await terminal(page);
        await page.evaluate(() => ((window as any).holdSelect = true));
        await page.keyboard.press('Control+Tab');
        await expect.poll(() => selects(page)).toHaveLength(2);
        const next = (await selects(page))[1];
        await open(page);
        await expect(on(page)).toBeVisible();
        await closed(page);
        await expect(nav(page)).toBeFocused();
        await page.keyboard.type('ls');
        expect(await typed(page)).toEqual([]);
        await page.evaluate(() => (window as any).releaseSelect());
        await expect(page.locator('.xterm-rows')).toContainText(`restored-${next}`);
        await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
        await page.keyboard.type('w');
        await expect.poll(() => typed(page)).toEqual([`view-${next} w`]);
      });
    }

  for (const what of ['wake', 'reopen'] as const)
    for (const when of ['behind the help', 'after it'])
      test(`terminal window: a session on its way (${what}) that comes ${when} gets the keys, and no other`, async ({
        page,
      }) => {
        await terminal(page);
        await page.evaluate(() => {
          const w = window as any;
          w.onAct = () => new Promise((done) => (w.acted = done));
        });
        if (what === 'wake') {
          await project(page, 'repo:docs').locator('.term-manager-fold-line').click();
          await item(page, 'ao-6').locator('.term-manager-row').click();
        } else {
          // From the terminal of the ended one, which had the keyboard.
          await page.evaluate(() =>
            Object.assign(
              (window as any).rows.find((r: any) => r.id === 'ao-1'),
              { reopen: true, exit: { code: 0, signal: null, at: Date.now() } },
            ),
          );
          await expect(item(page, 'ao-1')).toHaveAttribute('data-state', 'ended', {
            timeout: 8_000,
          });
          await page.keyboard.press('Meta+r');
        }
        await expect
          .poll(() => page.evaluate(() => (window as any).acts))
          .toEqual([[what === 'wake' ? 'ao-6' : 'ao-1', what]]);
        await page.keyboard.press('Meta+/');
        await expect(help(page)).toBeVisible();
        const comes = async () => {
          await page.evaluate(() => {
            const w = window as any;
            w.rows = w.rows.filter((r: any) => r.id !== w.acts[0][0]);
            w.rows.unshift(w.row('ao-21', 'docs', '이어서 하는 일', 0));
            w.mainSelects('ao-21');
            w.acted();
          });
          await expect(page.locator('.xterm-rows')).toContainText('restored-ao-21');
          await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
        };
        if (when === 'behind the help') await comes();
        await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
        await page.keyboard.press('Escape');
        await expect(help(page)).toHaveCount(0);
        if (when === 'after it') {
          await page.waitForTimeout(200);
          await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
          await page.keyboard.type('ls');
          expect(await typed(page)).toEqual([]);
          await comes();
        }
        await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
        await page.keyboard.type('w');
        await expect.poll(() => typed(page)).toEqual(['view-ao-21 w']);
      });

  test('terminal window: a session chosen in the list attaches behind the help: closing gives it the keys', async ({
    page,
  }) => {
    await terminal(page);
    await page.evaluate(() => ((window as any).attach = 'hold'));
    await item(page, 'ao-3').locator('.term-manager-row').click();
    await page.waitForFunction(() => (window as any).releaseAttach);
    // The keyboard waits on its row until then.
    await expect(item(page, 'ao-3').locator('.term-manager-row')).toBeFocused();
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    await page.evaluate(() => (window as any).releaseAttach());
    await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
    await page.keyboard.press('Escape');
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    await page.keyboard.type('w');
    await expect.poll(() => typed(page)).toEqual(['view-ao-3 w']);
  });

  test('terminal window: a menu of the list keeps ⌘/ waiting; behind the help ⌘P and Enter wait', async ({
    page,
  }) => {
    await terminal(page);
    await page.getByRole('button', { name: 'shop 메뉴' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Meta+/');
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(help(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    await page.keyboard.press('Meta+p');
    await expect(page.locator('.term-manager-find')).toHaveCount(0);
    await expect(help(page)).toBeVisible();
    await page.keyboard.press('Escape');
    // With it closed the key is the list's again, and the help gives the keyboard back to it.
    await page.keyboard.press('Meta+p');
    const box = page.locator('.term-manager-find input');
    await expect(box).toBeFocused();
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(box).toBeFocused();
  });

  test('terminal window: closing never takes the keys from what the person pressed', async ({
    page,
  }) => {
    await terminal(page);
    await page.getByRole('button', { name: '터미널 설정' }).click();
    await expect(page.getByRole('dialog', { name: '터미널 설정' })).toBeVisible();
    const other = page.locator('li[data-term-session="ao-3"] .term-manager-row');
    await other.focus();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '터미널 설정' })).toHaveCount(0);
    await page.waitForTimeout(200);
    await expect(other).toBeFocused();
  });

  test('terminal window: ⚙ closed with Esc gives the keys back too', async ({ page }) => {
    await terminal(page);
    await page.getByRole('button', { name: '터미널 설정' }).click();
    await expect(page.getByRole('dialog', { name: '터미널 설정' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: '터미널 설정' })).toHaveCount(0);
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  });

  test('terminal window: the terminal’s own menu closes when the help opens', async ({ page }) => {
    await terminal(page);
    await page.locator('.xterm-screen').click({ button: 'right' });
    await expect(page.locator('.term-menu')).toBeVisible();
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    await expect(page.locator('.term-menu')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(help(page)).toHaveCount(0);
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  });

  test('the list shows that it has the keyboard', async ({ page }) => {
    await office(page);
    await expect(page.locator('.shortcut-grid')).toBeFocused();
    await expect(page.locator('.shortcut-grid')).toHaveCSS('outline-style', 'solid');
  });

  test('terminal window: the key waits while the "+" menu is up', async ({ page }) => {
    await terminal(page);
    await page.keyboard.press('Meta+n');
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Meta+/');
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(help(page)).toHaveCount(0);
  });

  test('terminal window at its smallest: everything is reached', async ({ page }) => {
    await terminal(page);
    await page.setViewportSize({ width: 560, height: 320 });
    await page.keyboard.press('Meta+/');
    await expect(help(page)).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shots(page, 'terminal-narrow');
    await page.keyboard.press('End');
    await expect(row(page, 'cardClose')).toBeInViewport();
    await expect(help(page).getByRole('button', { name: '닫기', exact: true })).toBeInViewport();
  });
});

test.describe('elsewhere', () => {
  test.use({ userAgent: LINUX });

  test('the office help shows Ctrl keys, and of the terminal only what works there', async ({
    page,
  }) => {
    await office(page, { builtinTerminal: true, sessionBrief: { enabled: true } });
    expect(await keys(row(page, 'find'))).toEqual(['Ctrl+K', '/']);
    expect(await keys(row(page, 'quickSwitch'))).toEqual(['Ctrl+Alt+K']);
    expect(await keys(row(page, 'cardBrief'))).toEqual(['Ctrl+Shift+B']);
    expect(await keys(part(page, 'terminal'))).toEqual([
      'Ctrl+Tab',
      'Ctrl+Shift+Tab',
      'Ctrl+Shift+P',
      '↑',
      '↓',
      'Enter',
      'Esc',
      'Enter',
      'Ctrl+Shift+/',
    ]);
    expect((await keys(help(page))).join('')).not.toMatch(/[⌘⌥⌃⇧]/);
    await shots(page, 'office-linux');
  });

  test('terminal window: Ctrl+Shift+/ opens the help, Ctrl+/ is the program’s', async ({
    page,
  }) => {
    await terminal(page);
    await page.keyboard.press('Control+/');
    await expect(help(page)).toHaveCount(0);
    await page.keyboard.press('Control+Shift+Slash');
    await expect(help(page)).toBeVisible();
    await page.keyboard.press('Control+Shift+Slash');
    await expect(help(page)).toHaveCount(0);
  });
});
