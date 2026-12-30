import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';
import { TINY_HEIGHT } from '../../src/shared/dock-geometry';

// The dock's pin (#593): the same switch in the dock's tools and beside the big office's way back.
// The desktop main process keeps it; here `window.pin` stands in for it, and `tellPin` for a
// press in the other window. Which windows show is tests/dock-pin.test.ts's.

const NAME = '큰 사무실을 열어도 데스크 남기기';

async function open(page: Page, hash: string, { on = false, bridge = true, lang = 'ko' } = {}) {
  const snapshot = demoSnapshot();
  snapshot.preferences = {
    ...snapshot.preferences,
    privacy: false,
    locale: lang as 'ko' | 'en',
  };
  await page.addInitScript(
    ({ s, on, bridge }) => {
      const w = window as any;
      w.pinCalls = [];
      w.windowCalls = [];
      w.dockCalls = [];
      w.office = {
        snapshot: async () => structuredClone(s),
        detail: async (id: string) => structuredClone(s.sessions.find((x: any) => x.id === id)),
        visit: async () => structuredClone(s),
        artifacts: async () => [],
        terminals: async () => ({}),
        subscribe: () => () => {},
        notices: async () => structuredClone(s),
        window: async (action: string) => void w.windowCalls.push(action),
        settings: { open: async () => {}, onOpen: () => () => {} },
        dock: async (action: string) => void w.dockCalls.push(action),
        onDock: () => () => {},
        dockLook: async () => ({ mode: 'row', tiny: true }),
        onDockLook: () => () => {},
      };
      if (!bridge) return;
      w.pin = on;
      w.office.dockPin = {
        get: async () => w.pin,
        set: async (next: boolean) => {
          w.pinCalls.push(next);
          w.tellPin(next);
        },
        onChange: (cb: (on: boolean) => void) => {
          w.tellPin = (next: boolean) => cb((w.pin = next));
          return () => {};
        },
      };
    },
    { s: snapshot, on, bridge },
  );
  await page.goto(`/?lang=${lang}${hash}`);
}
const pin = (page: Page, name = NAME) => page.getByRole('button', { name, exact: true });
const pinCalls = (page: Page) => page.evaluate(() => (window as any).pinCalls);

for (const [look, hash] of [
  ['the row', '#mini=row'],
  ['the floor', '#mini=floor'],
  ['tiny', '#mini=row&tiny'],
  ['the pet', '#mini'],
] as const)
  test(`${look} has one pin among its tools, showing the state both windows share`, async ({
    page,
  }) => {
    await open(page, hash);
    if (look === 'the pet') await page.locator('.dock-pet-anchor').hover();
    await expect(pin(page)).toHaveCount(1);
    await expect(pin(page)).toBeVisible();
    await expect(pin(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(pin(page)).toHaveAttribute('data-tip', '큰 사무실을 열어도 여기 남기');
    const drawn = () =>
      pin(page).evaluate((el) => {
        const svg = getComputedStyle(el.querySelector('svg')!);
        return { fill: svg.fill, colour: getComputedStyle(el).color };
      });
    const off = await drawn();
    await pin(page).click();
    await expect(pin(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(pin(page)).toHaveAttribute('data-tip', /남는 중 · 누르면/);
    const lit = await drawn();
    // Told apart by shape (filled), not by colour alone.
    expect(off.fill).toBe('none');
    expect(lit.fill).not.toBe('none');
    await expect.poll(async () => (await drawn()).colour).not.toBe(off.colour);
    // Taken off in the big office: it shows here too.
    await page.evaluate(() => (window as any).tellPin(false));
    await expect(pin(page)).toHaveAttribute('aria-pressed', 'false');
    expect(await pinCalls(page)).toEqual([true]);
    // The button asks for nothing else: no window opened, no room taken.
    expect(await page.evaluate(() => (window as any).windowCalls)).toEqual([]);
    expect(await page.evaluate(() => (window as any).dockCalls)).not.toContain('room-on');
  });

test('the tiny pill keeps its height and covers no head or number with the pin', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: TINY_HEIGHT });
  await open(page, '#mini=row&tiny', { on: true });
  await expect(pin(page)).toHaveAttribute('aria-pressed', 'true');
  const pill = (await page.locator('.dock-pill').boundingBox())!;
  expect(pill.height).toBe(24);
  const box = (await pin(page).boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(22);
  expect(box.x).toBeGreaterThanOrEqual(pill.x);
  expect(box.x + box.width).toBeLessThanOrEqual(pill.x + pill.width);
  // Beside the numbers, never on them.
  const numbers = (await page.locator('.dock-pill .dock-pill-sep').boundingBox())!;
  expect(box.x).toBeGreaterThan(numbers.x);
});

test('beside the big office’s way back: on by keyboard, and going back is still its own button', async ({
  page,
}) => {
  await open(page, '');
  const back = page.locator('.office-return-button');
  await expect(back).toHaveAccessibleName('쪼꼬미 줄로 돌아가기');
  await expect(pin(page)).toHaveAttribute('title', /데스크도 함께 띄우기/);
  const a = (await back.boundingBox())!;
  const b = (await pin(page).boundingBox())!;
  expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
  expect(b.x - (a.x + a.width)).toBeLessThan(16);
  expect(Math.abs(b.y - a.y)).toBeLessThan(2);
  await pin(page).focus();
  await page.keyboard.press('Space');
  await expect(pin(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(pin(page)).toHaveAttribute('title', /누르면 데스크만 숨겨요/);
  // The office is left as it is; the dock's own window is main's to show.
  expect(await page.evaluate(() => (window as any).windowCalls)).toEqual([]);
  await expect(pin(page)).toBeFocused();
  await back.click();
  expect(await page.evaluate(() => (window as any).windowCalls)).toEqual(['mini']);
  expect(await pinCalls(page)).toEqual([true]);
});

test('a narrow big office keeps the pin on screen, clear of the stage controls', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await open(page, '');
  await expect(pin(page)).toBeVisible();
  const b = (await pin(page).boundingBox())!;
  expect(b.x + b.width).toBeLessThanOrEqual(390);
  const hud = page.locator('.stage-hud');
  for (let i = 0; i < (await hud.count()); i++) {
    const h = await hud.nth(i).boundingBox();
    if (h)
      expect(
        h.y >= b.y + b.height ||
          h.y + h.height <= b.y ||
          h.x >= b.x + b.width ||
          h.x + h.width <= b.x,
      ).toBe(true);
  }
});

test('no pin without two windows, and English words with them', async ({ page, context }) => {
  await open(page, '#mini=row', { bridge: false });
  await expect(page.locator('.dock-pill')).toBeVisible();
  await expect(page.locator('.dock-pin-button')).toHaveCount(0);
  const english = await context.newPage();
  await open(english, '#mini=row', { lang: 'en' });
  await expect(pin(english, 'Keep the dock when the big office opens')).toHaveAttribute(
    'data-tip',
    'Stay here when the big office opens',
  );
});

// Pictures for the pull request: AGENT_OFFICE_SHOTS=<folder>.
const shots = process.env.AGENT_OFFICE_SHOTS;
test.describe('pictures', () => {
  test.skip(!shots, 'only when asked for');
  for (const on of [false, true])
    for (const scheme of ['light', 'dark'] as const)
      test(`${on ? 'on' : 'off'} ${scheme}`, async ({ browser, baseURL }) => {
        const state = on ? 'on' : 'off';
        for (const [name, hash, height] of [
          ['tiny', '#mini=row&tiny', TINY_HEIGHT + 60],
          ['row', '#mini=row', 440],
          ['pet', '#mini', 420],
          ['office', '', 900],
        ] as const) {
          // The dock is dark in either appearance.
          if (scheme === 'dark' && name !== 'office' && name !== 'tiny') continue;
          const context = await browser.newContext({
            baseURL,
            locale: 'ko-KR',
            colorScheme: scheme,
            deviceScaleFactor: 2,
            viewport: { width: name === 'pet' ? 420 : 1280, height },
            storageState: test.info().project.use.storageState,
          });
          const page = await context.newPage();
          await open(page, hash, { on });
          if (name !== 'office')
            await page.addStyleTag({
              content: `html{background:${scheme === 'dark' ? '#23303f' : '#b9cbd8'} !important}`,
            });
          if (name === 'pet') await page.locator('.dock-pet-anchor').hover();
          await expect(pin(page)).toBeVisible();
          if (name !== 'office') await pin(page).hover();
          await page.waitForTimeout(900);
          await page.screenshot({ path: `${shots}/${name}-${state}-${scheme}.png` });
          if (name === 'office') {
            const b = (await page.locator('.office-return').boundingBox())!;
            await page.screenshot({
              path: `${shots}/${name}-button-${state}-${scheme}.png`,
              clip: { x: b.x - 120, y: b.y - 40, width: b.width + 300, height: b.height + 80 },
            });
          }
          await context.close();
        }
      });
});
