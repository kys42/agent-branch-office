import { test, expect, type Page } from '@playwright/test';
import { demoSnapshot } from '../../src/lib/demo';
import type { Preferences, ShortcutStatus } from '../../src/shared/types';
import './korean';

// NEXT_TODO_SHOTS=<dir>: pictures of the settings rows for a look, light and dark.
const SHOTS = process.env.NEXT_TODO_SHOTS;
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(300);
    await shortcut(page, 'next-todo').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
}

/** One shortcut in Settings › 빠른 전환: its switch, and its keys while it is on. */
const shortcut = (page: Page, id: 'quick-switch' | 'next-todo') =>
  page.locator('.settings-group').filter({ has: page.locator(`[data-setting="${id}"]`) });

/** The settings window with a desktop bridge: what it saves, and shortcuts held or refused. */
async function open(
  page: Page,
  prefs: Partial<Preferences> = {},
  status: Partial<ShortcutStatus> = {},
) {
  const snapshot = demoSnapshot();
  Object.assign(snapshot.preferences, prefs);
  await page.addInitScript(
    ({ s, status }) => {
      const w = window as any;
      w.fixture = s;
      w.saved = [];
      w.recordings = [];
      w.told = [];
      w.listeners = [];
      const shortcut = {
        status: async () => ({
          enabled: true,
          keys: 'Alt+Shift+CommandOrControl+K',
          registered: true,
          failed: false,
          ...status,
        }),
        onStatus: (cb: any) => {
          w.tell = cb;
          return () => {};
        },
      };
      w.office = {
        snapshot: async () => structuredClone(w.fixture),
        detail: async () => null,
        artifacts: async () => [],
        terminals: async () => ({}),
        subscribe: (cb: any) => {
          w.listeners.push(cb);
          return () => {};
        },
        preferences: async (p: any) => {
          w.saved.push(p);
          w.fixture.preferences = { ...w.fixture.preferences, ...p };
          w.fixture.version = (w.fixture.version ?? 0) + 1;
          return structuredClone(w.fixture);
        },
        settings: { open: async () => {}, onOpen: () => () => {} },
        recordingShortcut: (on: boolean) => w.recordings.push(on),
        quickSwitch: {
          status: async () => ({
            enabled: true,
            keys: 'Alt+CommandOrControl+K',
            registered: true,
            failed: false,
          }),
          onStatus: () => () => {},
        },
        nextTodo: shortcut,
      };
    },
    { s: snapshot, status },
  );
  await page.goto('/#settings=quick');
  const row = shortcut(page, 'next-todo');
  await expect(row).toBeVisible();
  return { row, quick: shortcut(page, 'quick-switch') };
}
const saved = (page: Page) => page.evaluate(() => (window as any).saved);
/** ⌥⇧⌘ on a Mac, Ctrl+Alt+Shift elsewhere, as the page reads this browser. */
const onMac = (page: Page) =>
  page.evaluate(() => /Macintosh|Mac OS X/.test(window.navigator.userAgent));

test('The next to-do shortcut is on, switched and recorded beside the quick switch', async ({
  page,
}) => {
  const { row, quick } = await open(page);
  const mac = await onMac(page);
  const main = mac ? 'Meta' : 'Control';
  const toggle = row.getByRole('switch', { name: '다음 할 일 사용' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(row.locator('kbd')).toHaveText(mac ? '⌥⇧⌘K' : 'Ctrl+Alt+Shift+K');
  await expect(quick.locator('kbd')).toHaveText(mac ? '⌥⌘K' : 'Ctrl+Alt+K');
  await expect(row.getByRole('alert')).toHaveCount(0);
  await shots(page, 'settings');
  const record = row.getByRole('button', { name: '바꾸기' });
  await record.click();
  await page.keyboard.press(`Alt+${main}+j`);
  await expect(row.locator('kbd')).toHaveText(mac ? '⌥⌘J' : 'Ctrl+Alt+J');
  // The app let its shortcuts go while the keys were recorded.
  expect(await page.evaluate(() => (window as any).recordings)).toEqual([true, false]);
  await row.getByRole('button', { name: '기본값' }).click();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  // Off, it has no keys to set.
  await expect(record).toHaveCount(0);
  await expect(row.locator('kbd')).toHaveCount(0);
  expect(await saved(page)).toEqual([
    { nextTodoKeys: 'Alt+CommandOrControl+J' },
    { nextTodoKeys: 'Alt+Shift+CommandOrControl+K' },
    { nextTodoShortcut: false },
  ]);
});

test('Neither shortcut takes the keys of the other, and says so', async ({ page }) => {
  const { row, quick } = await open(page);
  const mac = await onMac(page);
  const main = mac ? 'Meta' : 'Control';
  await row.getByRole('button', { name: '바꾸기' }).click();
  await page.keyboard.press(`Alt+${main}+k`);
  await expect(row.getByRole('alert')).toContainText('‘빠른 전환 단축키’에서 쓰는 키예요');
  await expect(row.locator('kbd')).toHaveText(mac ? '⌥⇧⌘K' : 'Ctrl+Alt+Shift+K');
  await shots(page, 'settings-same');
  await quick.getByRole('button', { name: '바꾸기' }).click();
  await page.keyboard.press(`Alt+Shift+${main}+k`);
  await expect(quick.getByRole('alert')).toContainText('‘다음 할 일 단축키’에서 쓰는 키예요');
  expect(await saved(page)).toEqual([]);
  // Other keys are taken, and the line goes.
  await row.getByRole('button', { name: '바꾸기' }).click();
  await expect(row.getByRole('alert')).toHaveCount(0);
  await page.keyboard.press(`Alt+${main}+u`);
  await expect.poll(() => saved(page)).toEqual([{ nextTodoKeys: 'Alt+CommandOrControl+U' }]);
});

test('Keys the quick switch had before next to-do came are told apart', async ({ page }) => {
  const { row, quick } = await open(page, { quickSwitchKeys: 'Alt+Shift+CommandOrControl+K' });
  await expect(row.getByRole('alert')).toContainText('‘빠른 전환 단축키’에서 쓰는 키예요');
  await expect(quick.getByRole('alert')).toHaveCount(0);
});

test('Keys another app holds are said beside the next to-do shortcut', async ({ page }) => {
  const { row, quick } = await open(page, {}, { registered: false, failed: true });
  await expect(row.getByRole('alert')).toContainText('다른 앱이 쓰고 있을 수 있어요');
  await expect(quick.getByRole('alert')).toHaveCount(0);
  // The app got them after all (tried again): the line goes.
  await page.evaluate(() =>
    (window as any).tell({
      enabled: true,
      keys: 'Alt+Shift+CommandOrControl+K',
      registered: true,
      failed: false,
    }),
  );
  await expect(row.getByRole('alert')).toHaveCount(0);
});

test('The keys of a shortcut turned off are free; turned on again it says they are taken', async ({
  page,
}) => {
  const { row, quick } = await open(page, { nextTodoShortcut: false });
  const mac = await onMac(page);
  const main = mac ? 'Meta' : 'Control';
  await quick.getByRole('button', { name: '바꾸기' }).click();
  await page.keyboard.press(`Alt+Shift+${main}+k`);
  await expect(quick.locator('kbd')).toHaveText(mac ? '⌥⇧⌘K' : 'Ctrl+Alt+Shift+K');
  await expect(quick.getByRole('alert')).toHaveCount(0);
  await expect(row.getByRole('alert')).toHaveCount(0);
  await row.getByRole('switch', { name: '다음 할 일 사용' }).click();
  await expect(row.getByRole('alert')).toContainText('‘빠른 전환 단축키’에서 쓰는 키예요');
  await expect(quick.getByRole('alert')).toHaveCount(0);
  expect(await saved(page)).toEqual([
    { quickSwitchKeys: 'Alt+Shift+CommandOrControl+K' },
    { nextTodoShortcut: true },
  ]);
});

test('The next to-do takes the keys of a quick switch turned off, and gives way once it is on', async ({
  page,
}) => {
  const { row, quick } = await open(page, { quickSwitch: false });
  const mac = await onMac(page);
  await row.getByRole('button', { name: '바꾸기' }).click();
  await page.keyboard.press(`Alt+${mac ? 'Meta' : 'Control'}+k`);
  await expect(row.locator('kbd')).toHaveText(mac ? '⌥⌘K' : 'Ctrl+Alt+K');
  await expect(row.getByRole('alert')).toHaveCount(0);
  await quick.getByRole('switch', { name: '빠른 전환 사용' }).click();
  await expect(row.getByRole('alert')).toContainText('‘빠른 전환 단축키’에서 쓰는 키예요');
});

test("The big office tells its list's sort, at once and after a reload", async ({ page }) => {
  const snapshot = demoSnapshot();
  await page.addInitScript((s) => {
    const w = window as any;
    w.walks = [];
    w.office = {
      snapshot: async () => structuredClone(s),
      detail: async () => null,
      artifacts: async () => [],
      terminals: async () => ({}),
      subscribe: () => () => {},
      visit: async () => structuredClone(s),
      walk: (sort: unknown) => w.walks.push(sort),
    };
  }, snapshot);
  await page.goto('/');
  const last = () => page.evaluate(() => (window as any).walks.at(-1));
  await expect.poll(last).toBe('recent');
  await page.getByLabel('동료 정렬').selectOption('frequent');
  // Well before the office's own 15 s tick would draw the page again.
  await expect.poll(last, { timeout: 2000 }).toBe('frequent');
  await page.reload();
  await expect.poll(last).toBe('frequent');
});
