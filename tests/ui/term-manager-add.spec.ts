import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

// The terminal manager's "+" (#496): a new agent session through the launch sheet (the built-in
// terminal chosen first) or an empty terminal, from the sidebar's header or a project heading.
// Every desktop API is stubbed: no daemon, no PTY, no shell, nothing launches.

interface Options {
  privacy?: boolean;
  /** Main's refusal for an empty terminal (the built-in terminal off). */
  refusal?: string;
}

async function setup(page: Page, options: Options = {}) {
  await page.setViewportSize({ width: 900, height: 560 });
  const s = demoSnapshot();
  for (const x of s.sessions) x.cwd = '/projects/' + x.project;
  Object.assign(s.sessions[0], {
    cwd: '/projects/example',
    project: 'example',
    workspace: undefined,
    alias: '개발 동료',
  });
  // An archived colleague of the same project: resuming it brings it back to the office.
  Object.assign(s.sessions[7], {
    cwd: '/projects/example',
    project: 'example',
    workspace: undefined,
    alias: '보관된 기획자',
    provider: 'codex',
    archived: true,
    updatedAt: Date.now() - 2 * 86400_000,
  });
  const now = Date.now();
  await page.addInitScript(
    ({ s, now, privacy, refusal }) => {
      const w = window as any;
      w.fixture = s;
      w.selects = [];
      w.launches = [];
      w.optionCalls = [];
      w.shells = [];
      w.adds = 0;
      w.returned = [];
      w.windowCalls = [];
      /** What was typed into which session's view. */
      w.typed = [];
      localStorage.setItem('office:onboarding:v1:live', 'seen');
      const row = (id: string, cwd: string, key: string, name: string, at: number) => ({
        id,
        program: 'zsh',
        cwd,
        agents: [],
        project: { key, name },
        startedAt: at,
        pid: 4000,
        windowOpen: false,
        attached: 0,
        output: 1,
      });
      w.rows = [
        // Its key is not an office project: matched to the office's by its folder.
        row('ao-1', '/projects/example', 'repo:example', 'example', now - 60_000),
        // No office conversation in this folder.
        row('ao-2', '/Users/me/scratch', '/Users/me/scratch', 'scratch', now - 120_000),
      ];
      /** The launched session is there, in the daemon's list. */
      const started = () => {
        if (!w.rows.some((r: any) => r.id === 'ao-9'))
          w.rows.unshift(row('ao-9', '/projects/example', 'repo:example', 'example', Date.now()));
      };
      const masked = (r: any) =>
        privacy ? { ...r, program: '', cwd: '', agents: [], project: undefined } : r;
      w.office = {
        snapshot: async () => {
          w.snaps = (w.snaps ?? 0) + 1;
          if (w.holdSnapshot) await new Promise((resolve) => (w.releaseSnapshot = resolve));
          if (w.snapshotFails) throw new Error('읽지 못했어요');
          return {
            ...structuredClone(w.fixture),
            preferences: { ...w.fixture.preferences, privacy: !!privacy },
          };
        },
        subscribe: () => () => {},
        returnToOffice: async (id: string) => {
          w.returned.push(id);
          return structuredClone(w.fixture);
        },
        readReplies: async (id: string) => {
          (w.readReplies ??= []).push(id);
          return structuredClone(w.fixture);
        },
        launchSupport: async () => ({ supported: true, opens: ['tmux'] }),
        launchOptions: async (intent: any) => {
          w.optionCalls.push(intent);
          const ids = ['orca', 'tmux', 'builtin', 'terminalApp', 'copy'];
          return {
            destinations: ids.map((id) => ({ id, probe: { available: true } })),
            default: 'orca',
            duplicate: { state: 'none' },
          };
        },
        launch: async (request: any) => {
          w.launches.push(request);
          if (request.destination === 'builtin') {
            // Main starts it and selects it in the manager.
            w.showStarted = () => {
              started();
              w.mainSelects?.('ao-9');
            };
            // `holdStarted`: only once the spec calls `showStarted`.
            if (!w.holdStarted) setTimeout(w.showStarted, 0);
          }
          // `holdLaunch`: answered once `answerLaunch` is called, with what it is given.
          const other = w.holdLaunch && (await new Promise((done) => (w.answerLaunch = done)));
          if (other) return other;
          if (request.destination === 'builtin') started();
          return {
            state: 'launched',
            destination: request.destination,
            message: '내장 터미널에서 시작했어요.',
            ...(request.destination === 'builtin' && { session: 'ao-9' }),
          };
        },
        termManager: {
          list: async () => ({
            supported: true,
            hidden: !!privacy,
            daemon: { pid: 9, startedAt: now, rss: 1, live: 2, sessions: 2 },
            ...(w.reading && { reading: w.reading }),
            sessions: structuredClone(w.rows.map(masked)),
          }),
          selected: async () => null,
          select: async (id: string) => {
            w.selects.push(id);
            const r = w.rows.find((x: any) => x.id === id);
            if (w.holdSelect) await new Promise((resolve) => (w.releaseSelect = resolve));
            if (!r) throw new Error('그 세션이 더 이상 없어요.');
            return { session: id, title: 'zsh', cwd: r.cwd };
          },
          preview: async () => ({}),
          act: async () => true,
          onSelect: (cb: (id: string) => void) => {
            w.mainSelects = cb;
            return () => {};
          },
          adds: async () => {
            w.adds++;
            if (w.holdAdds) await new Promise((resolve) => (w.releaseAdds = resolve));
            if (privacy)
              return { refusal: '화면 내용을 숨기는 동안에는 열 수 없어요.', folders: [] };
            if (refusal) return { refusal, folders: [] };
            return {
              folders: ['/projects/example', '/Users/me/scratch', '/Users/me'],
              home: '/Users/me',
            };
          },
          shell: async (cwd: string) => {
            w.shells.push(cwd);
            if (w.holdShell) await new Promise((resolve) => (w.releaseShell = resolve));
            w.rows.unshift(row('ao-7', cwd, cwd, cwd.split('/').pop() ?? cwd, Date.now()));
            return 'ao-7';
          },
        },
        term: {
          command: async (c: any) => {
            if (c.type !== 'attach') return;
            if (w.holdAttach) await new Promise((resolve) => (w.releaseAttach = resolve));
            return {
              viewId: '0b0e2a7c-3a5e-4c58-9d38-5d4e9a1f2b0' + c.session.slice(-1),
              restore: `restored-${c.session}`,
              cols: 80,
              rows: 20,
            };
          },
          input: (viewId: string, data: string) => w.typed.push(['ao-' + viewId.slice(-1), data]),
          onData: () => () => {},
          onResync: () => () => {},
          onLost: () => () => {},
          onExit: () => () => {},
          window: async (what: string) => {
            w.windowCalls.push(what);
            return what === 'top' ? false : undefined;
          },
        },
      };
    },
    { s, now, privacy: !!options.privacy, refusal: options.refusal },
  );
  await page.goto('/#terms');
}

const list = (page: Page) => page.getByRole('navigation', { name: '내장 터미널 세션' });
const headerPlus = (page: Page) => list(page).getByRole('button', { name: '새 세션', exact: true });
const menu = (page: Page) => page.getByRole('menu', { name: '세션 추가' });
const read = (page: Page, key: string) => page.evaluate((k) => (window as any)[k], key);

test('the header + opens a menu of two; ⌘N toggles it and Escape gives focus back', async ({
  page,
}) => {
  await setup(page);
  await expect(list(page).locator('li[data-term-session="ao-1"]')).toBeVisible();
  // The selected session's terminal has attached (it takes the keyboard when it does).
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await headerPlus(page).click();
  const m = menu(page);
  await expect(m.getByRole('menuitem')).toHaveText(['새 에이전트 세션…', '빈 터미널']);
  await expect(m.getByRole('menuitem', { name: '새 에이전트 세션…' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(m.getByRole('menuitem', { name: '빈 터미널' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(headerPlus(page)).toBeFocused();
  // ⌘N opens the same menu, and again closes it.
  await page.keyboard.press('Meta+n');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Meta+n');
  await expect(menu(page)).toHaveCount(0);
});

test("a group's + : the launch sheet in its folder, the built-in terminal chosen; the new session is selected", async ({
  page,
}) => {
  await setup(page);
  const group = list(page).locator('li[data-term-project="repo:example"]');
  await group.hover();
  await group.getByRole('button', { name: 'example에 세션 추가' }).click();
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const modal = page.getByRole('dialog', { name: '세션 시작' });
  await expect(modal).toBeVisible();
  await expect(modal.getByRole('radio', { name: /^내장 터미널/ })).toBeChecked();
  // The folder is the office conversation's in that folder.
  await expect
    .poll(async () => (await read(page, 'optionCalls')).at(-1)?.at)
    .toBe((await read(page, 'fixture')).sessions[0].id);
  await modal.getByRole('button', { name: /내장 터미널에서 시작/ }).click();
  await expect(modal).toHaveCount(0);
  const launches = await read(page, 'launches');
  expect(launches.at(-1)).toMatchObject({ destination: 'builtin', action: 'start' });
  await expect(list(page).locator('li[data-term-session="ao-9"]')).toHaveAttribute(
    'aria-current',
    'true',
  );
  // The manager's own preselection, left as it was, is not remembered as the person's choice.
  expect(launches.at(-1).remember).toBe(false);
});

/** An agent session's sheet opened with ⌘N from the terminal, the built-in terminal chosen. */
async function sheetFromTerminal(page: Page) {
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  await page.keyboard.press('Meta+n');
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: '내장 터미널에서 시작' })).toBeEnabled();
  return sheet;
}

test('after a start from ⌘N’s sheet no session gets the keys until the new one shows (#573)', async ({
  page,
}) => {
  await setup(page);
  const sheet = await sheetFromTerminal(page);
  // Chosen here by the answer alone (main's own word of it is still to come), not shown yet.
  await page.evaluate(() => Object.assign(window, { holdStarted: true, holdSelect: true }));
  await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(list(page)).toBeFocused();
  await page.keyboard.type('ls');
  await page.keyboard.press('Enter');
  expect(await read(page, 'typed')).toEqual([]);
  await page.evaluate(() => (window as any).releaseSelect());
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-9');
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  await page.keyboard.type('w');
  expect(await read(page, 'typed')).toEqual([['ao-9', 'w']]);
});

test('the new session shows before the sheet closes: the keyboard goes to it (#573)', async ({
  page,
}) => {
  await setup(page);
  const sheet = await sheetFromTerminal(page);
  await page.evaluate(() => ((window as any).holdLaunch = true));
  await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-9');
  await expect(sheet).toBeVisible();
  await page.evaluate(() => (window as any).answerLaunch());
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  await page.keyboard.type('w');
  expect(await read(page, 'typed')).toEqual([['ao-9', 'w']]);
});

test('the sheet closed while the session still starts: the keyboard waits for it (#573)', async ({
  page,
}) => {
  await setup(page);
  const sheet = await sheetFromTerminal(page);
  await page.evaluate(() => Object.assign(window, { holdLaunch: true, holdStarted: true }));
  await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
  await page.waitForFunction(() => (window as any).answerLaunch);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(list(page)).toBeFocused();
  await page.keyboard.type('ls');
  await page.evaluate(() => {
    (window as any).showStarted();
    (window as any).answerLaunch();
  });
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-9');
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  expect(await read(page, 'typed')).toEqual([]);
});

test('a terminal attaching while a launch is on its way, its sheet closed, takes no keys (#573)', async ({
  page,
}) => {
  await page.addInitScript(() => ((window as any).holdAttach = true));
  await setup(page);
  await page.waitForFunction(() => (window as any).releaseAttach);
  await page.keyboard.press('Meta+n');
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const sheet = page.getByRole('dialog');
  await page.evaluate(() => Object.assign(window, { holdLaunch: true, holdStarted: true }));
  await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
  await page.waitForFunction(() => (window as any).answerLaunch);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.evaluate(() => {
    (window as any).holdAttach = false;
    (window as any).releaseAttach();
  });
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
  await page.keyboard.type('ls');
  expect(await read(page, 'typed')).toEqual([]);
  await page.evaluate(() => {
    (window as any).showStarted();
    (window as any).answerLaunch();
  });
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-9');
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  await page.keyboard.type('w');
  expect(await read(page, 'typed')).toEqual([['ao-9', 'w']]);
});

for (const [what, session] of [
  ['the new one still loads', 'ao-9'],
  ['the new one is gone already', 'ao-gone'],
])
  test(`the session shown moves to a new id while a launch starts: it is not taken for the new one (${what}) (#573)`, async ({
    page,
  }) => {
    await setup(page);
    const sheet = await sheetFromTerminal(page);
    await page.evaluate(() => Object.assign(window, { holdLaunch: true, holdStarted: true }));
    await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
    await page.waitForFunction(() => (window as any).answerLaunch);
    await page.evaluate(() => {
      const w = window as any;
      w.rows = w.rows.map((r: any) => (r.id === 'ao-1' ? { ...r, id: 'ao-7' } : r));
      w.mainSelects('ao-7', 'ao-1');
    });
    await expect(page.locator('.xterm-rows')).toContainText('restored-ao-7');
    await page.evaluate((session) => {
      const w = window as any;
      w.holdSelect = session === 'ao-9';
      w.answerLaunch(
        session === 'ao-9'
          ? undefined
          : { state: 'launched', destination: 'builtin', message: '', session },
      );
    }, session);
    await expect(sheet).toHaveCount(0);
    await expect(list(page)).toBeFocused();
    await page.keyboard.type('ls');
    expect(await read(page, 'typed')).toEqual([]);
    if (session !== 'ao-9') return;
    await page.evaluate(() => (window as any).releaseSelect());
    await expect(page.locator('.xterm-rows')).toContainText('restored-ao-9');
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  });

test('the session shown leaves while a launch starts, its sheet closed: the next one takes no keys (#573)', async ({
  page,
}) => {
  await setup(page);
  const sheet = await sheetFromTerminal(page);
  await page.evaluate(() => Object.assign(window, { holdLaunch: true, holdStarted: true }));
  await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
  await page.waitForFunction(() => (window as any).answerLaunch);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await page.evaluate(() => {
    const w = window as any;
    w.rows = w.rows.filter((r: any) => r.id !== 'ao-1');
  });
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2', { timeout: 8_000 });
  await expect(page.locator('.term-view')).toHaveAttribute('data-status', 'live');
  await expect(list(page)).toBeFocused();
  await page.keyboard.type('ls');
  await page.keyboard.press('Enter');
  expect(await read(page, 'typed')).toEqual([]);
  await page.evaluate(() => {
    (window as any).showStarted();
    (window as any).answerLaunch();
  });
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-9');
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
});

for (const second of ['still starts', 'shows'] as const)
  test(`a launch refused late, after its sheet was closed, leaves the second one’s waiting alone (it ${second}) (#573)`, async ({
    page,
  }) => {
    await setup(page);
    let sheet = await sheetFromTerminal(page);
    await page.evaluate(() => Object.assign(window, { holdLaunch: true, holdStarted: true }));
    const start = async () => {
      await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
      await page.waitForFunction(() => (window as any).answerLaunch);
    };
    await start();
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
    // Back in the terminal, then another start.
    await page.locator('.xterm-screen').click();
    await page.evaluate(() => {
      const w = window as any;
      w.first = w.answerLaunch;
      w.answerLaunch = undefined;
    });
    sheet = await sheetFromTerminal(page);
    await start();
    await page.evaluate(() =>
      (window as any).first({ state: 'refused', destination: 'builtin', reason: '안 돼요.' }),
    );
    if (second === 'still starts') {
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(list(page)).toBeFocused();
      await page.keyboard.type('ls');
      expect(await read(page, 'typed')).toEqual([]);
    }
    await page.evaluate(() => (window as any).showStarted());
    await expect(page.locator('.xterm-rows')).toContainText('restored-ao-9');
    await page.evaluate(() => (window as any).answerLaunch());
    await expect(sheet).toHaveCount(0);
    await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
    await page.keyboard.type('w');
    expect(await read(page, 'typed')).toEqual([['ao-9', 'w']]);
  });

test('a refused start gives the keyboard back as ever once the sheet is closed (#573)', async ({
  page,
}) => {
  await setup(page);
  const sheet = await sheetFromTerminal(page);
  await page.evaluate(() => Object.assign(window, { holdLaunch: true, holdStarted: true }));
  await sheet.getByRole('button', { name: '내장 터미널에서 시작' }).click();
  await page.waitForFunction(() => (window as any).answerLaunch);
  await page.evaluate(() =>
    (window as any).answerLaunch({
      state: 'refused',
      destination: 'builtin',
      reason: '지금은 시작할 수 없어요.',
    }),
  );
  await expect(sheet).toContainText('지금은 시작할 수 없어요.');
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.xterm-helper-textarea')).toBeFocused();
  await page.keyboard.type('w');
  expect(await read(page, 'typed')).toEqual([['ao-1', 'w']]);
});

test('behind the launch sheet the session shown is not read (#572); closed, it is', async ({
  page,
}) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await headerPlus(page).click();
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const modal = page.getByRole('dialog', { name: '세션 시작' });
  await expect(modal).toBeVisible();
  await page.evaluate(() => {
    const w = window as any;
    w.receipts = [];
    w.office.notices = async (due: any[], action: string) => void w.receipts.push([due, action]);
    w.reading = { enabled: true, dwellMs: 300 };
    const reply = { id: 'r1', sessionId: 's1', version: 'v1', kind: 'reply', phase: 'final' };
    w.rows[0].agents = [
      { id: 's1', name: '버터', provider: 'claude', news: 'result', replies: [reply] },
    ];
  });
  await expect(list(page).locator('li[data-term-session="ao-1"]')).toContainText('새 결과', {
    timeout: 8_000,
  });
  await page.waitForTimeout(900);
  expect(await read(page, 'receipts')).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect
    .poll(() => read(page, 'receipts'))
    .toEqual([[[{ id: 'r1', version: 'v1' }], 'read']]);
});

test('a destination the person picks in the sheet is remembered as usual', async ({ page }) => {
  await setup(page);
  await headerPlus(page).click();
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const modal = page.getByRole('dialog', { name: '세션 시작' });
  await modal.getByRole('radio', { name: /^tmux/ }).check();
  await modal.getByRole('button', { name: /tmux에서 시작/ }).click();
  await expect.poll(async () => (await read(page, 'launches')).length).toBeGreaterThan(0);
  const start = (await read(page, 'launches')).find((l: any) => l.action === 'start');
  expect(start).toMatchObject({ destination: 'tmux', action: 'start' });
  expect('remember' in start).toBe(false);
});

test('resuming an archived colleague from the manager brings it back to the office', async ({
  page,
}) => {
  await setup(page);
  await headerPlus(page).click();
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const modal = page.getByRole('dialog', { name: '세션 시작' });
  await modal
    .getByRole('group', { name: '무엇을' })
    .getByRole('button', { name: '이어가기', exact: true })
    .click();
  const row = modal
    .getByRole('list', { name: '대화' })
    .getByRole('button', { name: /보관된 기획자/ });
  await row.click();
  await modal.getByRole('button', { name: /내장 터미널에서 시작/ }).click();
  await expect(modal).toHaveCount(0);
  expect(await read(page, 'returned')).toEqual([(await read(page, 'fixture')).sessions[7].id]);
});

test('⌘N from the terminal opens the menu; Escape (from the folder list too) gives the terminal back', async ({
  page,
}) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  const keys = page.locator('.xterm-helper-textarea');
  await keys.focus();
  await expect(keys).toBeFocused();
  await page.keyboard.press('Meta+n');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const folders = page.getByRole('menu', { name: '빈 터미널을 열 폴더' });
  await expect(folders).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(keys).toBeFocused();
});

test("while the sheet is up the manager's keys wait and a newly shown terminal does not take the keyboard", async ({
  page,
}) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await headerPlus(page).click();
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const modal = page.getByRole('dialog', { name: '세션 시작' });
  await expect(modal).toBeVisible();
  const selects = (await read(page, 'selects')).length;
  // Recorded after the window's own handlers: whether the page kept ⌘W / ⌘R from the app menu.
  await page.evaluate(() => {
    const w = window as any;
    w.prevented = {};
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey) w.prevented[e.key] = e.defaultPrevented;
      },
      true,
    );
  });
  for (const key of ['Meta+2', 'Control+Tab', 'Meta+Shift+BracketRight', 'Meta+w', 'Meta+r'])
    await page.keyboard.press(key);
  await expect(modal).toBeVisible();
  expect((await read(page, 'selects')).length).toBe(selects);
  expect(await read(page, 'windowCalls')).not.toContain('close');
  expect(await read(page, 'prevented')).toMatchObject({ w: true, r: true });
  await expect(list(page).locator('li[data-term-session="ao-1"]')).toHaveAttribute(
    'aria-current',
    'true',
  );
  // Main switches the manager to another session meanwhile: it attaches, the dialog keeps focus.
  await page.evaluate(() => (window as any).mainSelects('ao-2'));
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-2');
  await expect(page.locator('.xterm-helper-textarea')).not.toBeFocused();
  expect(await modal.evaluate((el) => el.contains(document.activeElement))).toBe(true);
});

test("an empty terminal: the header's picks a folder, a group's opens in its own; selected", async ({
  page,
}) => {
  await setup(page);
  await headerPlus(page).click();
  await menu(page).getByRole('menuitem', { name: '빈 터미널' }).click();
  const folders = page.getByRole('menu', { name: '빈 터미널을 열 폴더' });
  await expect(folders.getByRole('menuitem')).toHaveText([
    '빈 터미널을 열 폴더',
    '/projects/example',
    '~/scratch',
    '~',
  ]);
  await page.screenshot({ path: 'test-results/term-manager-add-folders.png' });
  await folders.getByRole('menuitem', { name: '~', exact: true }).click();
  await expect(folders).toHaveCount(0);
  expect(await read(page, 'shells')).toEqual(['/Users/me']);
  await expect(list(page).locator('li[data-term-session="ao-7"]')).toHaveAttribute(
    'aria-current',
    'true',
  );

  // A folder with no office conversation: no agent session from it, an empty terminal there.
  const scratch = list(page).locator('li[data-term-project="/Users/me/scratch"]');
  await scratch.hover();
  await scratch.getByRole('button', { name: 'scratch에 세션 추가' }).click();
  const agent = menu(page).getByRole('menuitem', { name: /새 에이전트 세션/ });
  await expect(agent).toHaveAttribute('aria-disabled', 'true');
  await expect(agent).toContainText('사무실에 이 폴더의 대화가 없어');
  await menu(page).getByRole('menuitem', { name: '빈 터미널' }).click();
  await expect.poll(() => read(page, 'shells')).toEqual(['/Users/me', '/Users/me/scratch']);
});

test('refused while the built-in terminal is off: the reason, nothing opens', async ({ page }) => {
  await setup(page, { refusal: '설정에서 ‘내장 터미널(실험)’을 먼저 켜 주세요.' });
  await headerPlus(page).click();
  const shell = menu(page).getByRole('menuitem', { name: /빈 터미널/ });
  await expect(shell).toHaveAttribute('aria-disabled', 'true');
  await expect(shell).toContainText('내장 터미널(실험)');
  await shell.click({ force: true });
  expect(await read(page, 'shells')).toEqual([]);
  await expect(menu(page)).toBeVisible();
});

test('hidden screen content: both refused, no office read', async ({ page }) => {
  await setup(page, { privacy: true });
  await headerPlus(page).click();
  const items = menu(page).getByRole('menuitem');
  await expect(items).toHaveCount(2);
  for (const item of await items.all()) {
    await expect(item).toHaveAttribute('aria-disabled', 'true');
    await expect(item).toContainText('화면 내용을 숨기는 동안');
  }
  expect(await read(page, 'snaps')).toBeFalsy();
  await page.screenshot({ path: 'test-results/term-manager-add-hidden.png' });
});

test('a reopened menu waits for its own answer, never shows the last one as ready', async ({
  page,
}) => {
  await setup(page);
  await headerPlus(page).click();
  const shell = () => menu(page).getByRole('menuitem', { name: /빈 터미널/ });
  await expect(shell()).not.toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await page.evaluate(() => ((window as any).holdAdds = true));
  await headerPlus(page).click();
  await expect(shell()).toHaveAttribute('aria-disabled', 'true');
  await expect(shell()).toContainText('확인하는 중');
  await page.evaluate(() => {
    const w = window as any;
    w.holdAdds = false;
    w.releaseAdds();
  });
  await expect(shell()).not.toHaveAttribute('aria-disabled', 'true');
});

test('the empty terminal is ready before the office answers; an unreadable office is said on the agent item', async ({
  page,
}) => {
  await setup(page);
  await page.evaluate(() => ((window as any).holdSnapshot = true));
  await headerPlus(page).click();
  const agent = menu(page).getByRole('menuitem', { name: /새 에이전트 세션/ });
  const shell = menu(page).getByRole('menuitem', { name: /빈 터미널/ });
  await expect(shell).not.toHaveAttribute('aria-disabled', 'true');
  await expect(agent).toHaveAttribute('aria-disabled', 'true');
  await expect(agent).toContainText('확인하는 중');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const w = window as any;
    w.holdSnapshot = false;
    w.snapshotFails = true;
    w.releaseSnapshot();
  });
  await headerPlus(page).click();
  await expect(agent).toContainText('사무실 정보를 읽지 못했어요');
  await expect(shell).not.toHaveAttribute('aria-disabled', 'true');
});

test('the item the menu opened on keeps the keyboard, whichever answer comes first', async ({
  page,
}) => {
  await setup(page);
  await page.evaluate(() => ((window as any).holdSnapshot = true));
  await headerPlus(page).click();
  const agent = menu(page).getByRole('menuitem', { name: /새 에이전트 세션/ });
  const shell = menu(page).getByRole('menuitem', { name: /빈 터미널/ });
  await expect(shell).not.toHaveAttribute('aria-disabled', 'true');
  // Enter meant for the first never opens a terminal instead.
  await expect(agent).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => (window as any).releaseSnapshot());
  await expect(agent).not.toHaveAttribute('aria-disabled', 'true');
  await expect(agent).toBeFocused();
});

test('the menu closes when the keyboard leaves it', async ({ page }) => {
  await setup(page);
  await expect(page.locator('.xterm-rows')).toContainText('restored-ao-1');
  await headerPlus(page).click();
  await expect(menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' })).toBeFocused();
  await page.locator('.xterm-helper-textarea').focus();
  await expect(menu(page)).toHaveCount(0);
});

test('⌘N waits while an empty terminal is being opened, like the + buttons', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => ((window as any).holdShell = true));
  await headerPlus(page).click();
  await menu(page).getByRole('menuitem', { name: '빈 터미널' }).click();
  await page
    .getByRole('menu', { name: '빈 터미널을 열 폴더' })
    .getByRole('menuitem', { name: '~', exact: true })
    .click();
  await expect(headerPlus(page)).toBeDisabled();
  await page.keyboard.press('Meta+n');
  await expect(menu(page)).toHaveCount(0);
  await page.evaluate(() => (window as any).releaseShell());
  await expect(headerPlus(page)).toBeEnabled();
  await page.keyboard.press('Meta+n');
  await expect(menu(page)).toBeVisible();
});

test("changing the sheet's kind drops a picked destination: the manager's preselection is not remembered", async ({
  page,
}) => {
  await setup(page);
  await headerPlus(page).click();
  await menu(page).getByRole('menuitem', { name: '새 에이전트 세션…' }).click();
  const modal = page.getByRole('dialog', { name: '세션 시작' });
  const kinds = modal.getByRole('group', { name: '무엇을' });
  await modal.getByRole('radio', { name: /^tmux/ }).check();
  await kinds.getByRole('button', { name: '이어가기', exact: true }).click();
  await kinds.getByRole('button', { name: '새 세션', exact: true }).click();
  await expect(modal.getByRole('radio', { name: /^내장 터미널/ })).toBeChecked();
  await modal.getByRole('button', { name: /내장 터미널에서 시작/ }).click();
  await expect(modal).toHaveCount(0);
  const start = (await read(page, 'launches')).find((l: any) => l.action === 'start');
  expect(start).toMatchObject({ destination: 'builtin', remember: false });
});
