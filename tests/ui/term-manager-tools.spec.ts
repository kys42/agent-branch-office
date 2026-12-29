import { test, expect, type Locator, type Page } from '@playwright/test';
import './korean';
import {
  drawn,
  heads,
  item,
  nav,
  project,
  refreshed,
  selects,
  setup,
} from './term-manager-fixture';

// #573: the manager's list made wider, a colleague's card opened from it, and what is done with a
// whole project. Synthetic rows (term-manager-fixture.ts).

const typing = (page: Page) => page.locator('.xterm-helper-textarea');
const typed = (page: Page) => page.evaluate(() => (window as any).typed as [string, string][]);
const acts = (page: Page) => page.evaluate(() => (window as any).acts as string[][]);
const asked = (page: Page) =>
  page.evaluate(() => (window as any).eachAsked as [string, string[]][]);
const current = (page: Page) => nav(page).locator('li[aria-current="true"]');
const edge = (page: Page) => page.getByRole('separator', { name: /세션 목록 폭/ });
const width = async (l: Locator) => Math.round((await l.boundingBox())!.width);
const ready = async (page: Page) => {
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await expect(typing(page)).toBeFocused();
};
const more = (page: Page, name: string) => page.getByRole('button', { name: `${name} 메뉴` });
const menu = (page: Page, name: string) => page.getByRole('menu', { name: `${name} 메뉴` });
const entry = (page: Page, name: string) => page.getByRole('menuitem', { name });
const note = (page: Page) => page.locator('.mini-shell-note[role="status"]');

// ─── Width ─────────────────────────────────────────────────────────────────────────────────────

test('the list is dragged wider; the terminal is told its size once, when the drag ends', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  expect(await width(nav(page))).toBe(248);
  // The size it took on attaching is settled.
  await page.waitForTimeout(300);
  await page.evaluate(() => ((window as any).resizes = []));
  const resizes = () => page.evaluate(() => (window as any).resizes.length as number);
  const cols = () =>
    page.evaluate(() => document.querySelector('.xterm-screen')!.getBoundingClientRect().width);
  const before = await cols();
  const box = (await edge(page).boundingBox())!;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, 300);
  await page.mouse.down();
  for (let dx = 10; dx <= 120; dx += 10) {
    await page.mouse.move(x + dx, 300);
    await page.waitForTimeout(20);
  }
  await page.waitForTimeout(200);
  // Still held: the list follows, the terminal waits.
  expect(await width(nav(page))).toBe(368);
  expect(await resizes()).toBe(0);
  expect(await cols()).toBe(before);
  await page.mouse.up();
  await expect.poll(resizes).toBe(1);
  await page.waitForTimeout(200);
  expect(await resizes()).toBe(1);
  expect(await cols()).toBeLessThan(before - 100);
  // Remembered.
  await page.waitForTimeout(400);
  await page.reload();
  await expect.poll(() => width(nav(page))).toBe(368);
  await edge(page).dblclick();
  await expect.poll(() => width(nav(page))).toBe(248);
});

test('while its edge is held the terminal is told no size, whatever asks for a fit', async ({
  page,
}) => {
  // The wait before a size is told, held until the spec lets it go.
  await page.addInitScript(() => {
    const w = window as any;
    const later = window.setTimeout.bind(window);
    w.fits = [];
    w.setTimeout = (run: () => void, ms?: number, ...rest: unknown[]) =>
      ms === 60 && w.holdFits ? w.fits.push(run) : later(run, ms, ...rest);
  });
  await setup(page);
  await ready(page);
  await page.waitForTimeout(300);
  const resizes = () => page.evaluate(() => (window as any).resizes as [string, number, number][]);
  // A fresh screen of another size: a fit is asked for, and waits.
  await page.evaluate(() => {
    const w = window as any;
    w.resizes = [];
    w.holdFits = true;
    w.resync('view-ao-1', 'again', 70, 18);
  });
  await page.waitForFunction(() => (window as any).fits.length > 0);
  const box = (await edge(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, 300);
  await page.mouse.down();
  await expect(page.locator('body')).toHaveClass(/is-resizing/);
  await page.evaluate(() => {
    const w = window as any;
    w.holdFits = false;
    for (const run of w.fits.splice(0)) run();
  });
  expect(await resizes()).toEqual([]);
  // Another one that comes during the drag.
  await page.evaluate(() => (window as any).resync('view-ao-1', 'once more', 60, 17));
  await expect(page.locator('.xterm-rows')).toContainText('once more');
  await page.waitForTimeout(200);
  expect(await resizes()).toEqual([]);
  // Drawn at the size it came in, not fitted to the room yet.
  const drawnWidth = () => width(page.locator('.xterm-screen'));
  const asItCame = await drawnWidth();
  expect(asItCame).toBeLessThan((await width(page.locator('.mini-shell-term'))) - 40);
  await page.mouse.up();
  await expect.poll(drawnWidth).toBeGreaterThan(asItCame + 20);
  await expect.poll(async () => (await resizes()).length).toBe(1);
  expect((await resizes())[0][1]).toBeGreaterThan(70);
});

test('Enter on the list’s edge puts its width back, and resumes no ended session', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await page.evaluate(() =>
    Object.assign(
      (window as any).rows.find((r: any) => r.id === 'ao-1'),
      { reopen: true, exit: { code: 0, signal: null, at: Date.now() } },
    ),
  );
  await expect(item(page, 'ao-1')).toHaveAttribute('data-state', 'ended', { timeout: 8_000 });
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-1');
  await edge(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => width(nav(page))).toBe(264);
  await page.keyboard.press('Enter');
  await expect.poll(() => width(nav(page))).toBe(248);
  expect(await acts(page)).toEqual([]);
  // Where nothing has the keyboard it does resume, as in the terminal itself.
  await page.locator('.term-manager-bar b').click();
  await page.keyboard.press('Enter');
  await expect.poll(() => acts(page)).toEqual([['ao-1', 'reopen']]);
});

test('the list stops at its limits, and gives way as the window narrows', async ({ page }) => {
  await setup(page);
  await ready(page);
  await edge(page).focus();
  await page.keyboard.press('Home');
  await expect.poll(() => width(nav(page))).toBe(200);
  await page.keyboard.press('End');
  await expect.poll(() => width(nav(page))).toBe(480);
  await expect(edge(page)).toHaveAttribute('aria-valuenow', '480');
  await page.setViewportSize({ width: 700, height: 600 });
  // The terminal keeps its room.
  await expect.poll(() => width(page.locator('.term-manager-view'))).toBe(360);
  await page.setViewportSize({ width: 560, height: 600 });
  await expect.poll(() => width(nav(page))).toBe(200);
  await page.setViewportSize({ width: 900, height: 600 });
  await expect.poll(() => width(nav(page))).toBe(480);
});

test('its width is kept beside the big office’s, and 패널 폭 초기화 puts it back', async ({
  page,
}) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('office:panel-widths'))
      localStorage.setItem('office:panel-widths', '{"side":260,"dock":500,"at":5}');
  });
  await setup(page);
  await ready(page);
  await edge(page).focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => width(nav(page))).toBe(264);
  const kept = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('office:panel-widths') ?? '{}'));
  await expect.poll(async () => (await kept()).terms).toBe(264);
  expect(await kept()).toMatchObject({ side: 260, dock: 500, at: 5 });
  await page.evaluate(() => ((window as any).listed = { widthsResetAt: Date.now() + 1000 }));
  await expect.poll(() => width(nav(page)), { timeout: 8_000 }).toBe(248);
  await expect.poll(async () => (await kept()).terms).toBeUndefined();
  expect(await kept()).toMatchObject({ side: 260, dock: 500, at: 5 });
});

// ─── Card ──────────────────────────────────────────────────────────────────────────────────────

test('a row and the terminal’s header open the colleague’s card; an empty terminal has none', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  const cards = () => page.evaluate(() => (window as any).cards as string[]);
  await item(page, 'ao-2').hover();
  await item(page, 'ao-2').getByRole('button', { name: '결제 오류 찾기 업무 카드 열기' }).click();
  await expect.poll(cards).toEqual(['ao-2']);
  // Nothing was chosen by it.
  expect(await selects(page)).toEqual(['ao-1']);
  const header = page.locator('.term-view .mini-shell-bar');
  await header.getByRole('button', { name: '장바구니 할인 계산 업무 카드 열기' }).click();
  await expect.poll(cards).toEqual(['ao-2', 'ao-1']);
  await expect(item(page, 'ao-5').locator('[data-term-card]')).toHaveCount(0);
  await item(page, 'ao-5').locator('.term-manager-row').click();
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-5');
  await expect(header.locator('[data-term-card]')).toHaveCount(0);
});

test('hidden screen content: no card button', async ({ page }) => {
  await setup(page, { privacy: true });
  await expect(item(page, 'ao-1')).toBeVisible();
  await expect(page.locator('[data-term-card]')).toHaveCount(0);
});

// ─── A project's menu ──────────────────────────────────────────────────────────────────────────

test('쉬는 세션 모두 재우기 asks for all that run there and says how many slept and stayed', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    w.onEach = (ids: string[]) => {
      const slept = w.rows.find((r: any) => r.id === 'ao-3');
      Object.assign(slept, { pid: 0, asleep: { at: Date.now() } });
      return ids.map((session) =>
        session === 'ao-3'
          ? { session, done: true }
          : { session, done: false, why: session === 'ao-5' ? '모름.' : '작업 중.' },
      );
    };
  });
  await more(page, 'shop').click();
  await expect(menu(page, 'shop').getByRole('menuitem')).toHaveCount(4);
  await entry(page, '쉬는 세션 모두 재우기').click();
  await expect.poll(() => asked(page)).toEqual([['sleep', ['ao-5', 'ao-3', 'ao-2', 'ao-1']]]);
  await expect(note(page)).toHaveText(
    '1개를 재웠어요. 3개는 그대로 뒀어요: 작업 중. (2개) 모름. (1개)',
  );
  await expect(item(page, 'ao-3')).toHaveCount(0);
  await expect(more(page, 'shop')).toBeFocused();
});

test('재우는 중 is said until it is done; an asleep session picked meanwhile says why it waits', async ({
  page,
}) => {
  await page.clock.install();
  await setup(page, { unfolded: true });
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    w.onEach = () => new Promise((done) => (w.eachDone = done));
  });
  await more(page, 'shop').click();
  await entry(page, '쉬는 세션 모두 재우기').click();
  await expect(note(page)).toHaveText('쉬는 세션을 재우는 중…');
  await page.clock.runFor(7_000);
  await expect(note(page)).toHaveText('쉬는 세션을 재우는 중…');
  await item(page, 'ao-6').locator('.term-manager-row').click({ force: true });
  await expect(note(page)).toHaveText('앞서 누른 일을 마치는 중이에요…');
  expect(await acts(page)).toEqual([]);
  // Said in passing: what still runs is said again after it.
  await page.clock.runFor(7_000);
  await expect(note(page)).toHaveText('쉬는 세션을 재우는 중…');
  await page.evaluate(() => (window as any).eachDone([{ session: 'ao-3', done: true }]));
  await expect(note(page)).toContainText('1개를 재웠어요');
  await page.clock.runFor(7_000);
  await expect(note(page)).toHaveCount(0);
  await item(page, 'ao-6').locator('.term-manager-row').click();
  await expect.poll(() => acts(page)).toEqual([['ao-6', 'wake']]);
});

test('what it says stays when the session shown went with it and the next one is chosen', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    w.onEach = (ids: string[]) => ids.map((session) => ({ session, done: true }));
  });
  await more(page, 'shop').click();
  await entry(page, '쉬는 세션 모두 재우기').click();
  await expect(note(page)).toHaveText('4개를 재웠어요.');
  // A list a moment later is the first without it.
  await page.evaluate(() => {
    const w = window as any;
    w.rows = w.rows.filter((r: any) => r.id !== 'ao-1');
  });
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-2');
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2');
  await expect(note(page)).toHaveText('4개를 재웠어요.');
});

test('entries that can do nothing are off, with the reason', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as any;
    w.allBusy = () => w.rows.forEach((r: any) => r.agents.forEach((a: any) => (a.busy = true)));
  });
  await setup(page);
  await ready(page);
  await page.evaluate(() => (window as any).allBusy());
  await refreshed(page);
  await more(page, 'shop').click();
  const sleep = entry(page, '쉬는 세션 모두 재우기');
  await expect(sleep).toHaveAttribute('aria-disabled', 'true');
  await expect(sleep).toContainText('지금 쉬는 세션이 없어요.');
  await expect(entry(page, '끝난 세션 모두 닫기')).toContainText('끝난 세션이 없어요.');
  await expect(entry(page, '위로 옮기기')).toHaveAttribute('aria-disabled', 'true');
  await expect(entry(page, '아래로 옮기기')).not.toHaveAttribute('aria-disabled', 'true');
  await sleep.click({ force: true });
  expect(await asked(page)).toEqual([]);
  await page.keyboard.press('Escape');
  // Sleeping off: said so.
  await page.evaluate(() => ((window as any).listed = { sleep: false }));
  await refreshed(page);
  await more(page, 'shop').click();
  await expect(sleep).toContainText('먼저 켜 주세요');
});

test('an entry that turns off under the keyboard keeps it: Enter then does nothing', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    w.rows.push(
      w.row('ao-31', 'shop', '어제 하던 일', 400, {
        exit: { code: 0, signal: null, at: Date.now() },
      }),
    );
  });
  await expect(item(page, 'ao-31')).toBeVisible({ timeout: 8_000 });
  await more(page, 'shop').click();
  const sleep = entry(page, '쉬는 세션 모두 재우기');
  await expect(sleep).toBeFocused();
  await page.evaluate(() =>
    (window as any).rows.forEach((r: any) => r.agents.forEach((a: any) => (a.busy = true))),
  );
  await expect(sleep).toHaveAttribute('aria-disabled', 'true', { timeout: 8_000 });
  await expect(entry(page, '끝난 세션 모두 닫기')).not.toHaveAttribute('aria-disabled', 'true');
  await expect(sleep).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu(page, 'shop')).toBeVisible();
  expect(await asked(page)).toEqual([]);
  // The person moves on from it.
  await page.keyboard.press('ArrowDown');
  await expect(entry(page, '끝난 세션 모두 닫기')).toBeFocused();
});

test('끝난 세션 모두 닫기 closes those the list does not draw too; the keyboard stays in the list', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    for (let i = 1; i <= 5; i++)
      w.rows.push(
        w.row(`ao-3${i}`, 'old', `지난 일 ${i}`, 500 + i, {
          exit: { code: 0, signal: null, at: Date.now() - i * 60_000 },
        }),
      );
    w.onEach = (ids: string[]) => void (w.rows = w.rows.filter((r: any) => !ids.includes(r.id)));
  });
  await expect(project(page, 'repo:old')).toBeVisible({ timeout: 8_000 });
  await expect(project(page, 'repo:old').locator('li[data-term-session]')).toHaveCount(3);
  await more(page, 'old').focus();
  await page.keyboard.press('Enter');
  await expect(entry(page, '끝난 세션 모두 닫기')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect
    .poll(() => asked(page))
    .toEqual([['dismiss', ['ao-31', 'ao-32', 'ao-33', 'ao-34', 'ao-35']]]);
  await expect(project(page, 'repo:old')).toHaveCount(0);
  // Its button went with it: on the row of the session shown.
  await expect(item(page, 'ao-1').locator('.term-manager-row')).toBeFocused();
  await expect(note(page)).toHaveCount(0);
});

test('a project moves up and down by the keyboard, and stays there', async ({ page }) => {
  await setup(page);
  await ready(page);
  expect(await heads(page)).toEqual(['repo:shop', 'repo:docs']);
  await more(page, 'docs').focus();
  await page.keyboard.press('Enter');
  await expect(entry(page, '아래로 옮기기')).toHaveAttribute('aria-disabled', 'true');
  await entry(page, '위로 옮기기').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => heads(page)).toEqual(['repo:docs', 'repo:shop']);
  await expect(more(page, 'docs')).toBeFocused();
  await refreshed(page);
  expect(await heads(page)).toEqual(['repo:docs', 'repo:shop']);
  await page.reload();
  await expect.poll(() => heads(page)).toEqual(['repo:docs', 'repo:shop']);
  // The session shown and what the person typed are not touched.
  expect(await typed(page)).toEqual([]);
  expect(await acts(page)).toEqual([]);
});

test('its menu closes with its project, and the manager’s own keys wait behind it', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await more(page, 'docs').click();
  await page.keyboard.press('Meta+1');
  await page.keyboard.press('Meta+Shift+]');
  expect(await selects(page)).toEqual(['ao-1']);
  await page.evaluate(() => {
    const w = window as any;
    w.rows = w.rows.filter((r: any) => r.project.key !== 'repo:docs');
  });
  await expect(page.getByRole('menu')).toHaveCount(0, { timeout: 8_000 });
  await expect(item(page, 'ao-1').locator('.term-manager-row')).toBeFocused();
  await page.keyboard.type('ls');
  expect(await typed(page)).toEqual([]);
});

test('while searching a project has no menu: it would act on sessions out of sight', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await expect(more(page, 'shop')).toHaveCount(1);
  await nav(page).getByRole('button', { name: '세션 찾기' }).click();
  await page.keyboard.type('장바구니');
  await expect.poll(() => drawn(page)).toEqual(['ao-1']);
  await expect(more(page, 'shop')).toHaveCount(0);
});

// ─── 지금 재우기, then Enter again ──────────────────────────────────────────────────────────────

test('a second Enter after 지금 재우기 does not wake it, with folding off', async ({ page }) => {
  await setup(page, { unfolded: true });
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    w.onAct = (id: string) =>
      void Object.assign(
        w.rows.find((r: any) => r.id === id),
        { pid: 0, asleep: { at: Date.now() } },
      );
  });
  await item(page, 'ao-3').hover();
  await item(page, 'ao-3').getByRole('button', { name: '지금 재우기' }).focus();
  await page.keyboard.press('Enter');
  await expect(item(page, 'ao-3')).toHaveAttribute('data-state', 'asleep');
  await expect(item(page, 'ao-3')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await refreshed(page);
  expect(await acts(page)).toEqual([['ao-3', 'sleep']]);
  // Tab goes on from there: its row, which wakes it on purpose.
  await page.keyboard.press('Tab');
  await expect(item(page, 'ao-3').locator('.term-manager-row')).toBeFocused();
});

test('Enter where a pressed button was does not resume the ended session shown', async ({
  page,
}) => {
  await setup(page);
  await ready(page);
  await page.evaluate(() => {
    const w = window as any;
    w.onAct = (id: string) =>
      void Object.assign(
        w.rows.find((r: any) => r.id === id),
        { reopen: true, exit: { code: 0, signal: null, at: Date.now() } },
      );
  });
  await item(page, 'ao-1').hover();
  await item(page, 'ao-1').getByRole('button', { name: '종료' }).focus();
  await page.keyboard.press('Enter');
  await expect(item(page, 'ao-1')).toHaveAttribute('data-state', 'ended');
  await expect(current(page)).toHaveAttribute('data-term-session', 'ao-1');
  await page.keyboard.press('Enter');
  await refreshed(page);
  expect(await acts(page)).toEqual([['ao-1', 'kill']]);
});
