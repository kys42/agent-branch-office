import { expect, test, type Page } from '@playwright/test';
import './korean';
import type { SettingsSection } from '../../src/shared/settings';
import { goPage, openSettings, pane, setting, settingsOffice, unfold } from './settings-office';

// #578: what stays put in the settings: the place on a page, a found setting in sight, what is
// being made or typed when another window's link turns the page, and what another window changed.

const search = (page: Page) => page.getByRole('combobox', { name: '설정 검색' });
const root = (page: Page) => page.locator('.settings-page');
/** Another window asks for a part of the settings. */
const link = (page: Page, section: SettingsSection) =>
  page.evaluate((id) => (window as any).openAt(id), section);
const saved = (page: Page) => page.evaluate(() => (window as any).saved);
/** Long enough for a late scroll or focus to have happened. */
const calm = (page: Page) => page.waitForTimeout(400);

test('a narrow office, where the document scrolls, starts a page at its top and comes back', async ({
  page,
}) => {
  await settingsOffice(page);
  await page.setViewportSize({ width: 700, height: 600 });
  await page.goto('/?lang=ko');
  await page.locator('.source-icon.icon-settings').click();
  await expect(root(page)).toHaveAttribute('data-page', 'home');
  const at = () => page.evaluate(() => Math.round(document.scrollingElement!.scrollTop));
  const down = () => page.evaluate(() => void (document.scrollingElement!.scrollTop = 420));
  await down();
  expect(await at()).toBe(420);
  // By its own click: Playwright's would scroll first.
  await pane(page)
    .locator('[data-settings-page="look"]')
    .evaluate((el: HTMLElement) => el.click());
  await expect(root(page)).toHaveAttribute('data-page', 'look');
  await expect(pane(page).locator('h1')).toBeInViewport();
  expect(await at()).toBe(0);
  await page.locator('.settings-back').click();
  await expect(root(page)).toHaveAttribute('data-page', 'home');
  expect(await at()).toBe(420);
  // The results have a place of their own; cleared, the home is where it was.
  await search(page).evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
  const before = await at();
  await search(page).evaluate((el: HTMLInputElement) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    set.call(el, '글자');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(page.locator('[data-result]').first()).toBeAttached();
  await page.evaluate(() => void (document.scrollingElement!.scrollTop = 0));
  await page.keyboard.press('Escape');
  await expect(pane(page).locator('[data-settings-page="look"]')).toBeAttached();
  expect(before).toBe(420);
  expect(await at()).toBe(before);
});

/** The settings window where the running sessions come only once `w.give()` is called. */
async function lateSessions(page: Page) {
  await settingsOffice(page, { prefs: { builtinTerminal: true } });
  await page.addInitScript(() => {
    const w = window as any;
    const gate = new Promise<void>((done) => (w.give = done));
    const { list } = w.office.builtinTerminals;
    w.office.builtinTerminals.list = async () => {
      await gate;
      const all = await list();
      const [one] = all.sessions;
      return {
        ...all,
        sessions: Array.from({ length: 14 }, (_, i) => ({ ...one, id: `ao-${i}`, pid: 100 + i })),
      };
    };
  });
  await page.setViewportSize({ width: 720, height: 560 });
  await openSettings(page);
  await search(page).fill('터미널 테마');
  await page.locator('[data-result="item-term-theme"]').click();
  await expect(setting(page, 'term-theme')).toBeFocused();
  await expect(setting(page, 'term-theme')).toBeInViewport();
}
const give = async (page: Page) => {
  await page.evaluate(() => (window as any).give());
  await expect(pane(page).locator('[data-term-session]')).toHaveCount(14);
  await calm(page);
};
/** Moves the page to its top without a wheel or a key, as a script or a scrollbar would. */
const toTop = (page: Page) =>
  pane(page).evaluate((el) => {
    for (let up: HTMLElement | null = el as HTMLElement; up; up = up.parentElement)
      if (/auto|scroll/.test(getComputedStyle(up).overflowY)) up.scrollTop = 0;
  });

test('a found setting stays in sight when the running sessions come in above it', async ({
  page,
}) => {
  await lateSessions(page);
  await give(page);
  await expect(setting(page, 'term-theme')).toBeInViewport({ ratio: 1 });
  await expect(setting(page, 'term-theme')).toBeFocused();
});

for (const [how, act] of [
  [
    'scrolled',
    async (page: Page) => {
      await page.mouse.move(360, 400);
      await page.mouse.wheel(0, -4000);
    },
  ],
  ['dragged the scrollbar', toTop],
  [
    'pressed elsewhere',
    async (page: Page) => {
      await toTop(page);
      await setting(page, 'builtin-terminal-window').getByRole('switch').click();
    },
  ],
] as const)
  test(`once the person ${how}, late sessions do not pull the page back`, async ({ page }) => {
    await lateSessions(page);
    await act(page);
    await expect(setting(page, 'builtin-terminal')).toBeInViewport();
    await calm(page);
    await give(page);
    await expect(setting(page, 'builtin-terminal')).toBeInViewport();
    await expect(setting(page, 'term-theme')).not.toBeInViewport();
  });

test('a character being changed stays on screen when a link turns the page under it', async ({
  page,
}) => {
  await settingsOffice(page);
  await openSettings(page, 'character');
  await pane(page).getByRole('button', { name: 'Claude 캐릭터 꾸미기' }).click();
  const dialog = page.getByRole('dialog');
  const other = dialog.locator('.pet-color-grid button[aria-pressed=false]').first();
  const name = await other.getAttribute('aria-label');
  await other.click();
  const chosen = dialog.getByRole('button', { name: name!, exact: true });
  await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  await link(page, 'text');
  await expect(root(page)).toHaveAttribute('data-page', 'look');
  await calm(page);
  await expect(dialog).toBeVisible();
  await expect(chosen).toHaveAttribute('aria-pressed', 'true');
  // The keyboard stays in it too.
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await dialog.getByRole('button', { name: '저장', exact: false }).last().click();
  await expect(dialog).toHaveCount(0);
  expect(await saved(page)).toHaveLength(1);
  expect(Object.keys((await saved(page))[0])).toEqual(['petAppearance']);
  // Closed, the person is where the link led.
  await expect(pane(page).locator('[data-guide-section="text"]')).toBeFocused();
});

test('a desk being changed stays too, and closing it unsaved saves nothing', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page, 'desks');
  await pane(page).getByRole('button', { name: '책상 꾸미기' }).click();
  const dialog = page.getByRole('dialog');
  const other = dialog.locator('fieldset button[aria-pressed=false]').first();
  const name = await other.getAttribute('aria-label');
  await other.click();
  await link(page, 'app');
  await expect(root(page)).toHaveAttribute('data-page', 'app');
  await expect(dialog.getByRole('button', { name: name!, exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(root(page)).toHaveAttribute('data-page', 'app');
  expect(await saved(page)).toEqual([]);
});

test('whatever else is typed on a page is kept, or saved as it is left, when a link turns it', async ({
  page,
}) => {
  await settingsOffice(page, {
    offices: true,
    prefs: {
      sessionBrief: { enabled: true, noticeSeen: true, engine: 'claude' },
      zoneRules: [{ id: 'r1', name: '리서치', match: 'branch', value: 'research/*' }],
    },
  });
  await openSettings(page);
  // Typed and not added or saved: still there.
  await goPage(page, 'data');
  await unfold(page);
  const folder = setting(page, 'claude-dirs').locator('input');
  await folder.fill('/data/half');
  await link(page, 'federation');
  const office = pane(page).locator('.federation-settings form input[name=label]');
  await office.fill('작업실 2');
  await link(page, 'phone');
  const port = setting(page, 'mobile-address').locator('input[type=number]');
  await port.fill('5000');
  await link(page, 'data');
  await expect(folder).toHaveValue('/data/half');
  await link(page, 'federation');
  await expect(office).toHaveValue('작업실 2');
  await link(page, 'phone');
  await expect(port).toHaveValue('5000');
  expect(await saved(page)).toEqual([]);
  // Fields that save as they are left.
  await link(page, 'zones');
  await pane(page).getByLabel('리서치 구역 이름').fill('연구');
  await link(page, 'brief');
  await expect.poll(() => saved(page)).toHaveLength(1);
  expect((await saved(page))[0].zoneRules[0].name).toBe('연구');
  await setting(page, 'brief-model').locator('input').fill('claude-test');
  await link(page, 'app');
  await expect.poll(() => saved(page)).toHaveLength(2);
  expect((await saved(page))[1]).toEqual({ sessionBrief: { claudeModel: 'claude-test' } });
});

test('the phone page follows another window, and leaves the address being typed alone', async ({
  page,
}) => {
  await settingsOffice(page);
  await openSettings(page, 'phone');
  const toggle = setting(page, 'mobile').getByRole('switch');
  const address = setting(page, 'mobile-address').locator('select');
  const port = setting(page, 'mobile-address').locator('input[type=number]');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  const elsewhere = (change: object) =>
    page.evaluate((change) => {
      const w = window as any;
      w.mobileState = { ...w.mobileState, ...change };
    }, change);
  const RUNNING = {
    enabled: true,
    running: true,
    address: '100.64.0.10',
    port: 4400,
    url: 'http://100.64.0.10:4400',
    accessCode: 'first-synthetic-code',
  };
  // Seen again: by coming back to the page,
  await goPage(page, 'look');
  await elsewhere(RUNNING);
  await goPage(page, 'phone');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(address).toHaveValue('100.64.0.10');
  await expect(port).toHaveValue('4400');
  await expect(setting(page, 'mobile-address').locator('code')).toHaveText(RUNNING.url);
  await setting(page, 'mobile-code').getByRole('button', { name: '보기' }).click();
  await expect(setting(page, 'mobile-code').locator('code')).toHaveText('first-synthetic-code');
  // and by coming back to the window.
  await elsewhere({ accessCode: 'second-synthetic-code' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(setting(page, 'mobile-code').locator('code')).toHaveText('second-synthetic-code');
  await elsewhere({ enabled: false, running: false, url: null, accessCode: null });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(setting(page, 'mobile-code')).toHaveCount(0);
  // Being typed: read again, the rest follows and the fields stay, with the keyboard in them.
  await address.selectOption('127.0.0.1');
  await port.fill('5000');
  await elsewhere({ port: 4555, error: '포트를 열지 못했어요' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(setting(page, 'mobile').getByRole('alert')).toHaveText('포트를 열지 못했어요');
  await expect(port).toHaveValue('5000');
  await expect(port).toBeFocused();
  await expect(address).toHaveValue('127.0.0.1');
  // What is typed is what is turned on.
  await page.evaluate(() => {
    const w = window as any;
    const ask = w.office.mobile;
    w.office.mobile = async (c: any) => {
      if (c.action === 'configure') w.configured = c;
      return ask(c);
    };
  });
  await toggle.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).configured))
    .toEqual({ action: 'configure', enabled: true, address: '127.0.0.1', port: 5000 });
});

test('a reading on its way does not undo the switch pressed meanwhile', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page, 'phone');
  const toggle = setting(page, 'mobile').getByRole('switch');
  await expect(toggle).toBeEnabled();
  await page.evaluate(() => {
    const w = window as any;
    const ask = w.office.mobile;
    w.office.mobile = async (c: any) => {
      const answer = await ask(c);
      if (c.action === 'state') await new Promise<void>((done) => (w.answer = done));
      return answer;
    };
    window.dispatchEvent(new Event('focus'));
  });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await page.evaluate(() => (window as any).answer());
  await calm(page);
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(toggle).toBeEnabled();
});

test('the offices page follows another window while nothing else tells it', async ({ page }) => {
  await settingsOffice(page);
  await openSettings(page, 'federation');
  const toggle = setting(page, 'federation').getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await page.evaluate(() => {
    (window as any).federationState.enabled = true;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
});
