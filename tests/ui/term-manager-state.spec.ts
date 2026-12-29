import { test, expect, type Page } from '@playwright/test';
import './korean';

// #572: the terminal manager's list says who waits for the person (응답 필요, 새 결과), reads the
// result of the session it shows, keeps its order, and says little on each row. The desktop API
// is stubbed: no daemon, no PTY, no agent; every row below is synthetic.

interface Options {
  privacy?: boolean;
  rowLine?: 'simple' | 'detail';
  /** `reading` as main reports it. */
  reading?: { enabled: boolean; dwellMs: number };
  /** Without the keyboard: another window is in front. */
  unfocused?: boolean;
  /** Fewer rows: only these ids. */
  only?: string[];
  /** The session main already chose. */
  selected?: string;
  lang?: 'ko' | 'en';
  /** What a session's attach does from the start (see `command`). */
  attach?: 'hold' | 'fail';
}

const DWELL = 400;

async function setup(page: Page, options: Options = {}) {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.addInitScript(
    ({ options, now, DWELL }) => {
      const w = window as any;
      w.selects = [];
      w.acts = [];
      w.saved = [];
      w.receipts = [];
      w.lists = 0;
      w.attach = options.attach;
      w.focused = !options.unfocused;
      document.hasFocus = () => w.focused;
      w.setFocused = (on: boolean) => {
        w.focused = on;
        window.dispatchEvent(new Event(on ? 'focus' : 'blur'));
      };
      w.hiddenWindow = false;
      Object.defineProperty(document, 'visibilityState', {
        get: () => (w.hiddenWindow ? 'hidden' : 'visible'),
      });
      Object.defineProperty(document, 'hidden', { get: () => w.hiddenWindow });
      w.setHidden = (on: boolean) => {
        w.hiddenWindow = on;
        document.dispatchEvent(new Event('visibilitychange'));
      };
      const reply = (id: string) => ({
        id: `reply-${id}`,
        sessionId: `s-${id}`,
        version: 'v1',
        kind: 'reply',
        phase: 'final',
        seenAt: null,
        resolvedAt: null,
      });
      const row = (id: string, project: string, name: string, minutes: number, over: any = {}) => {
        const { news, branch, said, ...rest } = over;
        return {
          id,
          program: 'claude',
          agent: true,
          cwd: `/Users/me/work/${project}`,
          agents: [
            {
              id: `s-${id}`,
              name,
              title: name,
              provider: 'claude',
              said: said ?? `${name}: 마쳤어요.`,
              ...(news && { news }),
              ...(news === 'result' && { replies: [reply(id)] }),
              ...(branch && { branch }),
            },
          ],
          project: { key: `repo:${project}`, name: project },
          startedAt: now - minutes * 60_000,
          pid: 4000,
          rss: 214 * 1024 * 1024,
          windowOpen: false,
          attached: 0,
          output: 10,
          ...rest,
        };
      };
      const asleep = (minutes: number) => ({
        pid: 0,
        rss: undefined,
        asleep: { at: now - minutes * 60_000 },
      });
      // As main lists them: running (newest first), then asleep, then ended.
      w.rows = [
        row('ao-1', 'shop', '장바구니 할인 계산', 5, {
          branch: 'feat/cart-discount',
          windowOpen: true,
        }),
        row('ao-2', 'shop', '결제 오류 찾기', 30, {
          news: 'calling',
          branch: 'fix/payment-timeout-on-slow-networks',
          said: '이 명령을 실행해도 될까요?',
        }),
        row('ao-3', 'shop', '테스트 정리', 60, { news: 'result', branch: 'main' }),
        row('ao-4', 'docs', '안내서 다듬기', 90, { news: 'calling' }),
        row('ao-5', 'shop', 'npm run dev', 100, {
          program: 'zsh',
          agent: undefined,
          agents: [],
          cwd: '/Users/me/work/shop/web',
        }),
        row('ao-8', 'docs', '', 110, { program: 'codex', agents: [] }),
        row('ao-6', 'docs', '번역 여우', 300, { news: 'calling', ...asleep(12) }),
        row('ao-7', 'docs', '색인 만들기', 320, { news: 'result', ...asleep(40) }),
      ];
      if (options.only) w.rows = w.rows.filter((r: any) => options.only!.includes(r.id));
      const masked = (r: any) =>
        options.privacy ? { ...r, program: '', cwd: '', agents: [], project: undefined } : r;
      w.prefs = {
        builtinTerminal: true,
        ...(options.rowLine && { builtinTerminalRowLine: options.rowLine }),
      };
      w.office = {
        snapshot: async () => ({ preferences: structuredClone(w.prefs) }),
        preferences: async (p: any) => {
          w.saved.push(p);
          w.prefs = { ...w.prefs, ...p };
          return { preferences: structuredClone(w.prefs) };
        },
        notices: async (receipts: any[], action: string) => {
          w.receipts.push([receipts, action]);
          if (w.failReceipts) throw new Error('기록하지 못했어요');
          for (const r of w.rows)
            for (const a of r.agents)
              for (const n of a.replies ?? [])
                if (receipts.some((x) => x.id === n.id && x.version === n.version)) {
                  n.seenAt = Date.now();
                  if (a.news === 'result') delete a.news;
                }
          return {};
        },
        subscribe: () => () => {},
        termManager: {
          list: async () => {
            w.lists++;
            return {
              supported: true,
              hidden: !!options.privacy,
              sleep: true,
              foldAsleep: true,
              rowLine: w.prefs.builtinTerminalRowLine ?? 'simple',
              reading: options.reading ?? { enabled: true, dwellMs: DWELL },
              daemon: { pid: 9, startedAt: now, rss: 72 * 1024 * 1024, live: 5, sessions: 7 },
              sessions: structuredClone(w.rows.map(masked)),
            };
          },
          selected: async () => options.selected ?? null,
          notice: async () => null,
          onPrefs: () => () => {},
          select: async (id: string) => {
            w.selects.push(id);
            const r = w.rows.find((x: any) => x.id === id);
            return { session: id, title: r?.program ?? id, cwd: r?.cwd ?? '' };
          },
          preview: async (ids: string[]) =>
            Object.fromEntries(
              ids.map((id) => [
                id,
                {
                  lines: [`${id} 화면`, 'ready on :3000'],
                  title: id === 'ao-5' ? 'npm run dev' : '',
                },
              ]),
            ),
          act: async (id: string, what: string) => {
            w.acts.push([id, what]);
            return true;
          },
          onSelect: (cb: (id: string) => void) => {
            w.mainSelects = cb;
            return () => {};
          },
        },
        term: {
          command: async (c: any) => {
            if (c.type === 'attach') {
              // `attach`: 'hold' answers once `releaseAttach` is called, 'fail' never attaches.
              if (w.attach === 'fail') throw new Error('붙지 못했어요');
              if (w.attach === 'hold') await new Promise((done) => (w.releaseAttach = done));
              return {
                viewId: `view-${c.session}`,
                restore: `restored-${c.session}`,
                cols: 80,
                rows: 20,
              };
            }
          },
          input: () => {},
          onData: () => () => {},
          onResync: () => () => {},
          onLost: (cb: (id: string) => void) => {
            w.lose = cb;
            return () => {};
          },
          onExit: () => () => {},
          window: async () => {},
        },
      };
      w.row = row;
    },
    { options, now: Date.now(), DWELL },
  );
  await page.goto(options.lang === 'en' ? '/?lang=en#terms' : '/#terms');
}

const nav = (page: Page) => page.locator('.term-manager-list');
const item = (page: Page, id: string) => nav(page).locator(`li[data-term-session="${id}"]`);
const project = (page: Page, key: string) => nav(page).locator(`[data-term-project="${key}"]`);
const chip = (page: Page) => nav(page).locator('.term-manager-calls');
const receipts = (page: Page) =>
  page.evaluate(() =>
    ((window as any).receipts as [{ id: string }[], string][]).map(([list, action]) => [
      list.map((r) => r.id),
      action,
    ]),
  );
const selects = (page: Page) => page.evaluate(() => (window as any).selects as string[]);
const drawn = (page: Page) =>
  nav(page)
    .locator('li[data-term-session]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-term-session')));
const heads = (page: Page) =>
  nav(page)
    .locator('[data-term-project]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-term-project')));
const lists = (page: Page) => page.evaluate(() => (window as any).lists as number);
/** Two more looks at the list (a change main tells is drawn by the second). */
const refreshed = async (page: Page) => {
  const before = await lists(page);
  await expect.poll(() => lists(page), { timeout: 10_000 }).toBeGreaterThan(before + 1);
};

test('a waiting session and a new result are said on the row, its project and the list head', async ({
  page,
}) => {
  await setup(page);
  // In words and in colour, where the session stands.
  await expect(item(page, 'ao-2').locator('.term-manager-news')).toHaveText('응답 필요');
  await expect(item(page, 'ao-3').locator('.term-manager-news')).toHaveText('새 결과');
  await expect(item(page, 'ao-1').locator('.term-manager-news')).toHaveCount(0);
  const dot = (id: string) =>
    item(page, id)
      .locator('.term-manager-dot')
      .evaluate((e) => getComputedStyle(e).backgroundColor);
  // The dark terminal palette's red and accent.
  expect(await dot('ao-2')).toBe('rgb(255, 69, 58)');
  expect(await dot('ao-3')).toBe('rgb(10, 132, 255)');
  expect(await dot('ao-1')).not.toBe(await dot('ao-3'));
  // A project says how many wait in it (folded ones too), one with none says nothing.
  const count = (key: string) => project(page, key).locator('.term-manager-group-calls');
  await expect(count('repo:shop')).toHaveText('1');
  await expect(count('repo:docs')).toHaveText('2');
  await expect(count('repo:docs')).toHaveAttribute('aria-label', '응답 필요 2');
  await expect(chip(page)).toHaveText('응답 필요 3');
  // Folding hides no news.
  const fold = project(page, 'repo:docs').locator('.term-manager-fold-line');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(fold.locator('.term-manager-news')).toHaveText(['응답 필요 1', '새 결과 1']);
  await expect(fold).toHaveAttribute('aria-label', /응답 필요 1 · 새 결과 1$/);
  // Opened, each folded row says its own on its one line.
  await fold.click();
  await expect(item(page, 'ao-6').locator('.term-manager-name .term-manager-news')).toHaveText(
    '응답 필요',
  );
  await expect(item(page, 'ao-6').locator('.term-manager-row')).toHaveCSS('opacity', '1');
  // In place of when it fell asleep, which the tooltip has.
  await expect(item(page, 'ao-6').locator('.term-manager-when')).toHaveCount(0);
  await expect(item(page, 'ao-6').locator('.term-manager-row')).toHaveAttribute(
    'title',
    /12분 전 잠듦/,
  );
});

test('nothing waits: no chip, no count', async ({ page }) => {
  await setup(page, { only: ['ao-1', 'ao-3'] });
  await expect(item(page, 'ao-3')).toBeVisible();
  await expect(chip(page)).toHaveCount(0);
  await expect(nav(page).locator('.term-manager-group-calls')).toHaveCount(0);
});

test('응답 필요 N goes to the next waiting session in list order, wrapping; an asleep one is not woken', async ({
  page,
}) => {
  await setup(page);
  await expect(item(page, 'ao-1')).toHaveAttribute('aria-current', 'true');
  await chip(page).click();
  // shop: ao-5, ao-3, ao-2, ao-1 (oldest first), so after ao-1 comes docs.
  await expect(item(page, 'ao-4')).toHaveAttribute('aria-current', 'true');
  // (Its live view takes the keyboard once attached.)
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-4');
  // The next one is asleep in the fold: shown and focused, not woken, not chosen.
  await chip(page).click();
  await expect(project(page, 'repo:docs').locator('.term-manager-fold-line')).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(item(page, 'ao-6').locator('.term-manager-row')).toBeFocused();
  await expect(item(page, 'ao-4')).toHaveAttribute('aria-current', 'true');
  // Then on, around to the first.
  await chip(page).click();
  await expect(item(page, 'ao-2')).toHaveAttribute('aria-current', 'true');
  expect(await selects(page)).toEqual(['ao-1', 'ao-4', 'ao-2']);
  expect(await page.evaluate(() => (window as any).acts)).toEqual([]);
});

test('the session shown has its new result read after the delay, by the card’s receipt', async ({
  page,
}) => {
  await setup(page, { selected: 'ao-3' });
  await expect(item(page, 'ao-3')).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => receipts(page)).toEqual([[['reply-ao-3'], 'read']]);
  await expect(item(page, 'ao-3').locator('.term-manager-news')).toHaveCount(0);
  // A call is never read by looking at it.
  await item(page, 'ao-2').locator('.term-manager-row').click();
  await expect(item(page, 'ao-2')).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(DWELL * 3);
  await expect(item(page, 'ao-2').locator('.term-manager-news')).toHaveText('응답 필요');
  expect(await receipts(page)).toHaveLength(1);
});

test('stepping past a session does not read it', async ({ page }) => {
  await setup(page, { reading: { enabled: true, dwellMs: 1500 } });
  await expect(item(page, 'ao-1')).toHaveAttribute('aria-current', 'true');
  await item(page, 'ao-3').locator('.term-manager-row').click();
  await expect(item(page, 'ao-3')).toHaveAttribute('aria-current', 'true');
  await item(page, 'ao-5').locator('.term-manager-row').click();
  await expect(item(page, 'ao-5')).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(2_000);
  expect(await receipts(page)).toEqual([]);
});

test('without the keyboard, or hidden, the window reads nothing until it has them again', async ({
  page,
}) => {
  await setup(page, { selected: 'ao-3', unfocused: true });
  await expect(item(page, 'ao-3')).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toEqual([]);
  await page.evaluate(() => {
    (window as any).setHidden(true);
    (window as any).setFocused(true);
  });
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toEqual([]);
  await page.evaluate(() => (window as any).setHidden(false));
  await expect.poll(() => receipts(page)).toEqual([[['reply-ao-3'], 'read']]);
});

test('a session whose screen is not drawn yet, or never, is not read', async ({ page }) => {
  await setup(page, { selected: 'ao-3', attach: 'hold' });
  await expect(item(page, 'ao-3')).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'connecting');
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toEqual([]);
  // Drawn: the delay starts now.
  await page.evaluate(() => (window as any).releaseAttach());
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
  await expect.poll(() => receipts(page)).toEqual([[['reply-ao-3'], 'read']]);
});

test('a failed attach or a lost connection reads nothing until the screen is back', async ({
  page,
}) => {
  await setup(page, { selected: 'ao-3', attach: 'fail' });
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'error');
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toEqual([]);
  // Attached again (the window hidden and shown), then lost within the delay.
  await page.evaluate(() => {
    const w = window as any;
    w.attach = undefined;
    w.setHidden(true);
    w.setHidden(false);
  });
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
  await page.evaluate(() => {
    const w = window as any;
    w.attach = 'fail';
    w.lose('view-ao-3');
  });
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'error');
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toEqual([]);
});

test('behind the ⚙ panel or the "+" menu nothing is read; the delay starts anew once closed', async ({
  page,
}) => {
  await setup(page, { selected: 'ao-1' });
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
  const reply = (version: string) =>
    page.evaluate((version) => {
      const agent = (window as any).rows.find((r: any) => r.id === 'ao-1').agents[0];
      agent.news = 'result';
      agent.replies = [
        { id: 'new', sessionId: agent.id, version, kind: 'reply', phase: 'final', seenAt: null },
      ];
    }, version);
  // It arrives while the panel is open over the session.
  await page.getByRole('button', { name: '터미널 설정' }).click();
  await expect(page.getByRole('dialog', { name: '터미널 설정' })).toBeVisible();
  await reply('v1');
  await expect(item(page, 'ao-1').locator('.term-manager-news')).toHaveText('새 결과', {
    timeout: 8_000,
  });
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect.poll(() => receipts(page)).toEqual([[['new'], 'read']]);
  // The "+" menu the same.
  await nav(page).getByRole('button', { name: '새 세션', exact: true }).click();
  await expect(page.getByRole('menu', { name: '세션 추가' })).toBeVisible();
  await reply('v2');
  await expect(item(page, 'ao-1').locator('.term-manager-news')).toHaveText('새 결과', {
    timeout: 8_000,
  });
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect.poll(() => receipts(page)).toHaveLength(2);
});

test('reading by looking turned off (Settings): nothing is read here either', async ({ page }) => {
  await setup(page, { selected: 'ao-3', reading: { enabled: false, dwellMs: DWELL } });
  await expect(item(page, 'ao-3')).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(DWELL * 3);
  expect(await receipts(page)).toEqual([]);
  await expect(item(page, 'ao-3').locator('.term-manager-news')).toHaveText('새 결과');
});

test('hidden screen content: no state, branch or count, and nothing is read', async ({ page }) => {
  await setup(page, { privacy: true, selected: 'ao-3' });
  await expect(item(page, 'ao-3')).toBeVisible();
  await page.waitForTimeout(DWELL * 3);
  await expect(nav(page).locator('.term-manager-news, .term-manager-place')).toHaveCount(0);
  await expect(chip(page)).toHaveCount(0);
  expect(await receipts(page)).toEqual([]);
  await expect(item(page, 'ao-3').locator('.term-manager-row')).not.toHaveAttribute('title', /./);
  expect(
    await page.evaluate(() => localStorage.getItem('office:term-manager:project-order')),
  ).toBeNull();
});

test('projects stay where they are: activity, calls and sleep move none; a new one goes last', async ({
  page,
}) => {
  await setup(page);
  await expect.poll(() => heads(page)).toEqual(['repo:shop', 'repo:docs']);
  expect(await drawn(page)).toEqual(['ao-5', 'ao-3', 'ao-2', 'ao-1', 'ao-8', 'ao-4']);
  // docs gets busy, shop falls asleep, a new project starts, and shop a new session.
  await page.evaluate(() => {
    const w = window as any;
    const now = Date.now();
    for (const r of w.rows) {
      if (r.id === 'ao-4') r.agents[0].updatedAt = now;
      if (r.id === 'ao-2') Object.assign(r, { pid: 0, asleep: { at: now } });
    }
    w.rows.unshift(
      w.row('ao-9', 'api', '새 프로젝트', 0),
      w.row('ao-10', 'shop', '새 세션', 0, { news: 'calling' }),
    );
  });
  await expect(item(page, 'ao-9')).toBeVisible({ timeout: 8_000 });
  expect(await heads(page)).toEqual(['repo:shop', 'repo:docs', 'repo:api']);
  // The new session is below those that ran before it: their numbers stay.
  expect((await drawn(page)).slice(0, 4)).toEqual(['ao-5', 'ao-3', 'ao-1', 'ao-10']);
  // Another window later: the same order, though by activity it would differ.
  const stored = await page.evaluate(() =>
    localStorage.getItem('office:term-manager:project-order'),
  );
  expect(JSON.parse(stored!)).toEqual(['repo:shop', 'repo:docs', 'repo:api']);
  await page.evaluate(() =>
    localStorage.setItem(
      'office:term-manager:project-order',
      JSON.stringify(['repo:docs', 'gone', 'repo:shop']),
    ),
  );
  await page.reload();
  await expect.poll(() => heads(page)).toEqual(['repo:docs', 'repo:shop']);
});

test('a folder that becomes an office project keeps its place', async ({ page }) => {
  await setup(page, { only: ['ao-1', 'ao-4'] });
  await expect.poll(() => heads(page)).toEqual(['repo:shop', 'repo:docs']);
  await page.evaluate(() => {
    const w = window as any;
    w.rows[0].project = { key: 'zone:storefront', name: 'storefront' };
  });
  await expect
    .poll(() => heads(page), { timeout: 8_000 })
    .toEqual(['zone:storefront', 'repo:docs']);
});

test('the simple line: program and branch or folder; the rest in the tooltip', async ({ page }) => {
  await setup(page);
  const meta = (id: string) => item(page, id).locator('.term-manager-meta');
  await expect(meta('ao-1')).toHaveText('claudefeat/cart-discount창 열림');
  // No branch: its own folder, unless the heading already says it.
  await expect(meta('ao-5')).toHaveText('zshweb');
  await expect(meta('ao-4')).toHaveText('응답 필요claude');
  await expect(nav(page)).not.toContainText('뒤에서');
  await expect(nav(page)).not.toContainText('MB');
  await expect(item(page, 'ao-1').locator('.term-manager-row')).toHaveAttribute(
    'title',
    '/Users/me/work/shop\n브랜치 feat/cart-discount\n메모리 214 MB',
  );
  // An agent with nothing said yet shows no screen rows; a plain shell does.
  await expect(item(page, 'ao-5').locator('.term-manager-preview')).toContainText('ready on :3000');
  await expect(item(page, 'ao-8').locator('.term-manager-preview')).toHaveCount(0);
});

test('자세히 (⚙) brings the path, background state and memory back to the line', async ({
  page,
}) => {
  await setup(page);
  await expect(item(page, 'ao-1')).toBeVisible();
  await page.getByRole('button', { name: '터미널 설정' }).click();
  const choice = page.getByRole('dialog', { name: '터미널 설정' }).getByLabel('관리 창 줄 정보');
  await expect(choice).toHaveValue('simple');
  await choice.selectOption('detail');
  expect(await page.evaluate(() => (window as any).saved)).toEqual([
    { builtinTerminalRowLine: 'detail' },
  ]);
  const meta = item(page, 'ao-3').locator('.term-manager-meta');
  await expect(meta).toHaveText('claude~/work/shop뒤에서214 MB', { timeout: 8_000 });
  // As it was before; what waits is said beside the name.
  await expect(item(page, 'ao-3').locator('.term-manager-name .term-manager-news')).toHaveText(
    '새 결과',
  );
  await expect(meta.locator('.term-manager-place')).toHaveCount(0);
});

for (const lang of ['ko', 'en'] as const)
  for (const theme of ['dark', 'light'] as const)
    test(`every row fits the list's width (${lang}, ${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((theme) => localStorage.setItem('office:term-theme', theme), theme);
      await setup(page, { lang });
      await expect(chip(page)).toHaveText(lang === 'ko' ? '응답 필요 3' : 'Needs reply 3');
      await refreshed(page);
      const shot = `.local/term-state/${lang}-${theme}`;
      await nav(page).screenshot({ path: `${shot}.png`, animations: 'disabled' });
      const fits = () =>
        nav(page).evaluate((el) => {
          const right = el.getBoundingClientRect().right;
          return {
            width: el.getBoundingClientRect().width,
            scrolls: el.scrollWidth > el.clientWidth,
            // Each badge, count and button whole inside the list, on one line.
            out: [
              ...el.querySelectorAll(
                '.term-manager-news, .term-manager-calls, .term-manager-group-calls',
              ),
            ]
              .filter((e) => {
                const r = e.getBoundingClientRect();
                return r.right > right || r.height > 22 || e.scrollWidth > e.clientWidth + 1;
              })
              .map((e) => e.textContent),
          };
        });
      expect(await fits()).toEqual({ width: 248, scrolls: false, out: [] });
      await project(page, 'repo:docs').locator('.term-manager-fold-line').click();
      await page.evaluate(() => ((window as any).prefs.builtinTerminalRowLine = 'detail'));
      await refreshed(page);
      await nav(page).screenshot({ path: `${shot}-detail-open.png`, animations: 'disabled' });
      expect(await fits()).toEqual({ width: 248, scrolls: false, out: [] });
      // The narrowest window's list.
      await page.setViewportSize({ width: 620, height: 700 });
      await nav(page).screenshot({ path: `${shot}-narrow.png`, animations: 'disabled' });
      expect(await fits()).toEqual({ width: 190, scrolls: false, out: [] });
    });
