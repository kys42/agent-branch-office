import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

// The desktop app's smallest office window is 1050×740 (less on a smaller display), and a wide
// dragged column leaves the office little room in any window: nothing may overlap or be cut off.
test.use({
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130',
});

const NAME = '작은 창 배치를 맡은 아주 긴 이름의 동료';
interface Setup {
  /** The left menu folded away: the toolbar then keeps clear of the traffic lights. */
  folded?: boolean;
  /** Column widths dragged in a wide window. */
  widths?: { side?: number; dock?: number };
  paused?: boolean;
  /** A hidden colleague and a background run: their lists join the stage's bottom row. */
  records?: boolean;
  /** Show the card window's page with this pin. */
  popup?: 'off' | 'window';
}
async function open(page: Page, o: Setup = {}) {
  const s = demoSnapshot();
  s.archiveCount = 1284;
  s.preferences.paused = !!o.paused;
  s.sessions.find((x) => x.id === 'demo:0')!.alias = NAME;
  if (o.records) {
    // Over a hundred: the button's number is as wide as it gets.
    for (let i = 0; i < 120; i++)
      s.sessions.push({
        ...s.sessions[1],
        id: `internal-${i}`,
        nativeId: `internal-${i}`,
        alias: '',
        title: '내부 보조 기록',
        officeSeat: undefined,
        origin: { kind: 'internal', source: 'fixture' },
      });
    s.sessions[2].hiddenAt = Date.now() + 1000;
  }
  await page.addInitScript(
    ({ s, o }) => {
      localStorage.setItem('office:sidebar', o.folded ? 'hidden' : 'shown');
      if (o.widths) localStorage.setItem('office:panel-widths', JSON.stringify(o.widths));
      const again = async () => structuredClone(s);
      (window as any).office = {
        snapshot: again,
        visit: again,
        notices: again,
        preferences: again,
        detail: async (id: string) => structuredClone(s.sessions.find((x) => x.id === id)),
        artifacts: async () => [],
        outputs: async () => ({ outputs: [], total: 128, more: false }),
        quotas: async () => [],
        subscribe: () => () => {},
        terminalSend: async () => true,
        send: async () => ({ status: 'sent', message: '' }),
        jump: async () => ({ action: 'focused', text: '' }),
        window: async () => {},
        terminals: async (ids: string[]) =>
          Object.fromEntries(
            ids.map((id) => [
              id,
              { kind: 'builtin', label: 'demo', status: 'idle', canSend: true, canFocus: true },
            ]),
          ),
        ...(o.popup && {
          card: async () => {},
          cardState: async () => ({ pinned: o.popup !== 'off', pin: o.popup }),
          onCardState: () => () => {},
          onCard: (cb: (target: { id: string }) => void) => {
            setTimeout(() => cb({ id: 'demo:0' }), 50);
            return () => {};
          },
        }),
      };
    },
    { s, o },
  );
  await page.goto(o.popup ? '/#card' : '/');
  if (!o.popup) await expect(page.locator('.office-card')).toBeVisible();
}
const card = (page: Page) => page.getByRole('complementary', { name: '동료의 업무 카드' });
async function openCard(page: Page) {
  await page.locator('.session-row', { hasText: NAME }).click();
  await expect(card(page)).toBeVisible();
  await expect(page.locator('.card-composer textarea')).toBeVisible();
}

/** Pairs of controls whose boxes meet, and controls outside `frame`, among the visible ones. */
const collisions = (page: Page, frame: string, controls: string) =>
  page.evaluate(
    ({ frame, controls }) => {
      const root = document.querySelector(frame)!;
      const edge = root.getBoundingClientRect();
      const name = (e: Element) =>
        e.getAttribute('aria-label') || e.textContent?.trim() || e.className;
      const seen = [...root.querySelectorAll(controls)].filter((e) => {
        const r = e.getBoundingClientRect();
        // A closed list's contents keep their boxes, unseen.
        return r.width > 1 && r.height > 1 && e.checkVisibility({ visibilityProperty: true });
      });
      const out: string[] = [];
      seen.forEach((a, i) => {
        const r = a.getBoundingClientRect();
        if (r.left < edge.left - 1 || r.right > edge.right + 1) out.push(`outside: ${name(a)}`);
        for (const b of seen.slice(i + 1)) {
          if (a.contains(b) || b.contains(a)) continue;
          const q = b.getBoundingClientRect();
          const w = Math.min(r.right, q.right) - Math.max(r.left, q.left);
          const h = Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top);
          if (w > 1 && h > 1) out.push(`${name(a)} × ${name(b)}`);
        }
      });
      return out;
    },
    { frame, controls },
  );
/** The window at this size, laid out: the scene follows its room a frame later. */
async function resize(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60))),
      ),
  );
}
const box = async (page: Page, selector: string) =>
  (await page.locator(selector).first().boundingBox())!;

/** The stage's bottom row: nothing meets, and no pill cuts its words without an ellipsis. */
async function checkRow(page: Page, at: string) {
  await expect
    .poll(
      () =>
        collisions(
          page,
          '.office-card',
          '.stage-hud button, .stage-hud .hud-pill, .stage-hud summary',
        ),
      { message: at },
    )
    .toEqual([]);
  const cut = await page
    .locator('.stage-hud :is(.hud-pill, summary):visible')
    .evaluateAll((pills) =>
      pills.filter((p) => p.scrollWidth > p.clientWidth + 1).map((p) => p.textContent),
    );
  expect(cut, `${at} cut`).toEqual([]);
}

async function checkOffice(page: Page, at: string, withCard: boolean) {
  await expect
    .poll(() => collisions(page, '.app-header', 'button, h1, .live-badge'), { message: at })
    .toEqual([]);
  await checkRow(page, at);
  for (const zone of ['사무실', '대기 라운지', '보관 공간'])
    await expect(page.locator('.app-header').getByRole('tab', { name: zone })).toBeVisible();
  if (!withCard) return;
  // The whole scene and its controls stand beside the card.
  const left = (await box(page, '.inspector-card')).x;
  for (const part of ['.office-card', '.office-map', '.office-view-switch', '.scene-controls'])
    await expect
      .poll(
        async () => {
          const b = await box(page, part);
          return b.x + b.width - left;
        },
        { message: `${at} ${part}` },
      )
      .toBeLessThanOrEqual(1);
  await checkCard(page, at);
}
async function checkCard(page: Page, at: string) {
  await expect
    .poll(
      () =>
        collisions(
          page,
          '.inspector-card',
          '.card-head button, .card-title, .inspector-tabs button, .card-filter-button, .card-progress-switch',
        ),
      { message: at },
    )
    .toEqual([]);
  expect((await box(page, '.card-title')).width, `${at} name`).toBeGreaterThanOrEqual(90);
  // Every tab in sight inside its row, not scrolled away.
  const tabs = await page.locator('.inspector-tabs').evaluate((row) => {
    const edge = row.getBoundingClientRect();
    return [...row.children].map((tab) => {
      const r = tab.getBoundingClientRect();
      return r.left >= edge.left - 1 && r.right <= edge.right + 1;
    });
  });
  // The outputs tab, with its count, among them.
  expect(tabs.length).toBe(4);
  expect(tabs, `${at} tabs`).not.toContain(false);
  // One line of them at the column's usual widths; only a narrower card takes a second.
  if ((await box(page, '.inspector-card')).width >= 330)
    expect((await box(page, '.inspector-tabs')).height, `${at} one line of tabs`).toBeLessThan(40);
  const hint = page.locator('.terminal-send-placeholder');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveCSS('text-overflow', 'ellipsis');
  const field = await box(page, '.card-composer textarea');
  const text = await box(page, '.terminal-send-placeholder');
  expect(field.height, `${at} one line`).toBeLessThanOrEqual(40);
  expect(text.x + text.width, `${at} placeholder`).toBeLessThanOrEqual(field.x + field.width + 1);
}

const SIZES = [
  [866, 890],
  [900, 740],
  [960, 740],
  [1000, 740],
  [1050, 740],
  [1080, 890],
  [1100, 800],
  [1101, 800],
  [1140, 800],
  [1181, 800],
  [1280, 800],
  [1440, 900],
] as const;

for (const folded of [false, true])
  for (const widths of [undefined, { side: 360, dock: 760 }, { dock: 300 }])
    test(`nothing overlaps at any window size: menu ${folded ? 'folded' : 'shown'}, columns ${JSON.stringify(widths ?? 'as they come')}`, async ({
      page,
    }) => {
      test.setTimeout(90_000);
      await page.setViewportSize({ width: 1440, height: 900 });
      await open(page, { folded, widths });
      for (const withCard of [false, true]) {
        if (withCard) await openCard(page);
        for (const [width, height] of SIZES) {
          await resize(page, width, height);
          await checkOffice(page, `${width}×${height}${withCard ? ' card' : ''}`, withCard);
        }
      }
    });

test.describe('in English', () => {
  test.use({ locale: 'en-US' });
  for (const folded of [false, true])
    for (const widths of [undefined, { side: 360, dock: 760 }])
      test(`longer words overlap nothing: menu ${folded ? 'folded' : 'shown'}, columns ${JSON.stringify(widths ?? 'as they come')}`, async ({
        page,
      }) => {
        // The time of day is in the bottom row: not whatever hour the test happens to run at.
        await page.clock.setFixedTime(new Date('2026-12-29T06:40:00'));
        await page.setViewportSize({ width: 1440, height: 900 });
        await open(page, { folded, widths });
        await page.locator('.session-row', { hasText: NAME }).click();
        await expect(page.locator('.inspector-card')).toBeVisible();
        for (const [width, height] of SIZES) {
          await resize(page, width, height);
          for (const [frame, controls] of [
            ['.app-header', 'button, h1, .live-badge'],
            ['.inspector-card', '.card-head button, .card-title, .card-tabs-row button'],
          ])
            await expect
              .poll(() => collisions(page, frame, controls), { message: `${width} ${frame}` })
              .toEqual([]);
          await checkRow(page, `${width}`);
        }
      });
});

for (const locale of ['ko-KR', 'en-US'])
  test.describe(`the stage's bottom row (${locale})`, () => {
    test.use({ locale });
    for (const records of [false, true])
      for (const phase of ['06:40', '13:00'])
        test(`keeps its buttons apart zoomed onto a zone or not, ${records ? 'with' : 'without'} lists, at ${phase}`, async ({
          page,
        }) => {
          await page.clock.setFixedTime(new Date(`2026-12-29T${phase}:00`));
          await page.setViewportSize({ width: 1440, height: 900 });
          await open(page, { records });
          await page.locator('.session-row', { hasText: NAME }).click();
          await expect(page.locator('.inspector-card')).toBeVisible();
          if (records) await expect(page.locator('.stage-hud summary')).toHaveCount(2);
          for (const zoomed of [false, true]) {
            if (zoomed) {
              await page.locator('.zone-mark-focus').first().click();
              await page.locator('.project-panel button').first().click();
              await expect(page.locator('.zone-back')).toBeVisible();
            }
            for (const [width, height] of [
              ...SIZES,
              [970, 740],
              [1181, 740],
              [1437, 900],
              [1500, 900],
              [1640, 900],
            ] as const) {
              await resize(page, width, height);
              await checkRow(page, `${width}${zoomed ? ' zoomed' : ''}`);
              // Opened on a narrow stage, a list stays inside it.
              if (records && !zoomed) {
                const list = page.locator('.stage-hud details').last();
                await list.locator('summary').click();
                const pop = (await list.locator('.background-pop').boundingBox())!;
                const stage = await box(page, '.office-card');
                expect(pop.x + pop.width).toBeLessThanOrEqual(stage.x + stage.width + 1);
                await list.locator('summary').click();
              }
            }
          }
        });
  });

test('a display smaller than the usual window: the toolbar clears the traffic lights', async ({
  page,
}) => {
  await page.setViewportSize({ width: 860, height: 800 });
  await open(page);
  for (const width of [860, 800, 720]) {
    await resize(page, width, 800);
    await checkOffice(page, `${width}`, false);
    expect((await box(page, '.app-header .zone-tabs')).x).toBeGreaterThanOrEqual(84);
  }
});

test('a paused office keeps saying so in the narrowest toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1101, height: 800 });
  await open(page, { folded: true, widths: { dock: 760 }, paused: true });
  await openCard(page);
  await checkOffice(page, 'paused', true);
  await expect(page.locator('.live-badge')).toBeVisible();
});

test('a page without zone tabs keeps its title in the narrowest toolbar', async ({ page }) => {
  await page.setViewportSize({ width: 1101, height: 800 });
  await open(page, { folded: true, widths: { dock: 760 } });
  await openCard(page);
  await expect(page.locator('.toolbar-title')).toBeHidden();
  await page.evaluate(() => {
    const main = document.querySelector('.main-content')!;
    main.classList.replace('view-office', 'view-memory');
  });
  await expect(page.locator('.toolbar-title')).toBeVisible();
});

test('the narrowest toolbar still switches zones, and usage sits beside the office', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1050, height: 740 });
  await open(page, { folded: true });
  await page.getByRole('button', { name: '사용량 열기' }).click();
  const left = (await box(page, '.app-body > .inspector')).x;
  const stage = await box(page, '.office-card');
  expect(stage.x + stage.width).toBeLessThanOrEqual(left + 1);
  await page.locator('.app-header').getByRole('tab', { name: '대기 라운지' }).click();
  await expect(page.locator('.room-waiting, .office-layout.is-list').first()).toBeVisible();
});

test('a header button folded for room is in the card menu, and comes back with the room', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, { widths: { dock: 300 } });
  await openCard(page);
  const pack = card(page).locator('.card-head-tools').getByRole('button', { name: '인수인계' });
  await expect(pack).toHaveCount(0);
  await card(page).getByRole('button', { name: '카드 메뉴' }).click();
  await expect(card(page).locator('[data-action="handoff"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('separator', { name: /오른쪽 칸 폭/ }).dblclick();
  await expect(pack).toBeVisible();
});

for (const popup of ['off', 'window'] as const)
  test(`a popup card at its smallest keeps its name, tabs and hint (${popup})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 380, height: 480 });
    await open(page, { popup });
    await expect(page.locator('.card-composer textarea')).toBeVisible();
    if (popup === 'window') await expect(page.locator('body')).toHaveClass(/card-window/);
    for (const width of [380, 420, 480]) {
      await resize(page, width, 480);
      await expect
        .poll(async () => (await box(page, '.card-title')).width)
        .toBeGreaterThanOrEqual(90);
      await checkCard(page, `popup ${popup} ${width}`);
    }
  });

test('a zone sign pointed at comes over the bubble that reaches it', async ({ page }) => {
  await page.setViewportSize({ width: 1080, height: 890 });
  await open(page);
  await openCard(page);
  const sign = page.locator('.project-floor-mark').first();
  await sign.locator('.zone-mark-focus').hover();
  // Its lower edge, where the bubble used to be on top.
  const top = await sign.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 1.5));
  });
  expect(top).toBe(true);
});

test('one of the two lists is open at a time, each over the same corner', async ({ page }) => {
  await page.setViewportSize({ width: 1050, height: 740 });
  await open(page, { records: true });
  const lists = page.locator('.stage-hud details');
  await lists.last().locator('summary').click();
  await expect(lists.last().locator('.background-pop')).toBeVisible();
  await lists.first().locator('summary').click();
  await expect(lists.first().locator('.background-pop')).toBeVisible();
  await expect(lists.last().locator('.background-pop')).toBeHidden();
});
