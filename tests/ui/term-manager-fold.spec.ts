import { test, expect, type Page } from '@playwright/test';
import './korean';

// #569: in the terminal manager's list, each project's asleep sessions fold into one 잠듦 N line
// at its bottom (closed by default), opened per project. The desktop API is stubbed: no daemon,
// no PTY, no agent; every row below is synthetic.

interface Options {
  /** `preferences.builtinTerminalFoldAsleep` as main reports it in the list (default on). */
  fold?: boolean;
  privacy?: boolean;
  /** Folds opened earlier (this computer's local storage). */
  open?: string[];
  /** Every session asleep; `daemon: false` too (all asleep, the daemon ended). */
  asleepOnly?: boolean;
  daemon?: boolean;
}

async function setup(page: Page, options: Options = {}) {
  await page.setViewportSize({ width: 900, height: 560 });
  const now = Date.now();
  await page.addInitScript(
    ({ now, fold, privacy, open, asleepOnly, daemon }) => {
      const w = window as any;
      w.selects = [];
      w.acts = [];
      w.saved = [];
      if (open && !localStorage.getItem('office:term-manager:open-folds'))
        localStorage.setItem('office:term-manager:open-folds', JSON.stringify(open));
      const agent = (id: string, name: string, said?: string) => ({
        id,
        name,
        alias: name,
        provider: 'claude',
        ...(said && { said }),
      });
      const base = (id: string, project: string, name: string, over: any = {}) => ({
        id,
        program: 'claude',
        cwd: `/Users/me/work/${project}`,
        agents: [agent(`s-${id}`, name, `${name}의 마지막 메시지`)],
        project: { key: `repo:${project}`, name: project },
        startedAt: now - 60_000,
        pid: 4000,
        rss: 120 * 1024 * 1024,
        windowOpen: false,
        attached: 0,
        output: 10,
        ...over,
      });
      const asleep = (id: string, project: string, name: string, minutes: number) =>
        base(id, project, name, {
          pid: 0,
          rss: undefined,
          startedAt: now - 5 * 3600_000,
          asleep: { at: now - minutes * 60_000 },
        });
      // Main lists running ones first, then the asleep (newest first), then the ended.
      w.rows = [
        base('ao-1', 'app', '버터'),
        base('ao-2', 'app', '테스트 정리', { startedAt: now - 120_000 }),
        asleep('ao-3', 'app', '자는 코코', 12),
        asleep('ao-4', 'app', '잠든 모모', 95),
        asleep('ao-5', 'docs', '문서 고양이', 30),
        asleep('ao-6', 'docs', '번역 여우', 300),
        base('ao-7', 'app', '끝난 빌드', {
          pid: 4700,
          rss: undefined,
          exit: { code: 0, signal: null, at: now - 30_000 },
        }),
      ];
      if (asleepOnly) w.rows = w.rows.filter((r: any) => r.asleep);
      const masked = (r: any) =>
        privacy ? { ...r, program: '', cwd: '', agents: [], project: undefined } : r;
      w.prefs = {
        builtinTerminal: true,
        ...(fold === false && { builtinTerminalFoldAsleep: false }),
      };
      w.office = {
        snapshot: async () => ({ preferences: structuredClone(w.prefs) }),
        preferences: async (p: any) => {
          w.saved.push(p);
          w.prefs = { ...w.prefs, ...p };
          return { preferences: structuredClone(w.prefs) };
        },
        subscribe: () => () => {},
        termManager: {
          list: async () => ({
            supported: true,
            hidden: !!privacy,
            sleep: true,
            ...(w.prefs.builtinTerminalFoldAsleep !== false && { foldAsleep: true }),
            daemon:
              daemon === false
                ? null
                : { pid: 9, startedAt: now, rss: 72 * 1024 * 1024, live: 2, sessions: 3 },
            sessions: structuredClone(w.rows.map(masked)),
          }),
          selected: async () => null,
          notice: async () => null,
          onPrefs: () => () => {},
          select: async (id: string) => {
            w.selects.push(id);
            const r = w.rows.find((x: any) => x.id === id);
            return { session: id, title: r?.program ?? id, cwd: r?.cwd ?? '' };
          },
          preview: async (ids: string[]) =>
            Object.fromEntries(ids.map((id) => [id, { lines: [`${id} %`], title: '' }])),
          act: async (id: string, what: string) => {
            w.acts.push([id, what]);
            // Main resumes its conversation in a new session (a while later) and selects it.
            const at = w.rows.findIndex((x: any) => x.id === id && x.asleep);
            if (what === 'wake' && at >= 0) {
              await new Promise((done) => setTimeout(done, w.wakeDelay ?? 0));
              const { asleep: _gone, ...awake } = w.rows[at];
              w.rows.splice(at, 1);
              w.rows.unshift({ ...awake, id: 'ao-9', pid: 4900, rss: 300 * 1024 * 1024 });
              setTimeout(() => w.mainSelects?.('ao-9'), 0);
            }
            return true;
          },
          onSelect: (cb: (id: string) => void) => {
            w.mainSelects = cb;
            return () => {};
          },
        },
        term: {
          command: async (c: any) => {
            if (c.type === 'attach')
              return {
                viewId: `view-${c.session}`,
                restore: `restored-${c.session}`,
                cols: 80,
                rows: 20,
              };
          },
          input: () => {},
          onData: () => () => {},
          onResync: () => () => {},
          onLost: () => () => {},
          onExit: () => () => {},
          window: async () => {},
        },
      };
      // Put a session to sleep (as 지금 재우기 or the idle timer would).
      w.sleep = (id: string) => {
        const r = w.rows.find((x: any) => x.id === id);
        Object.assign(r, { pid: 0, rss: undefined, asleep: { at: Date.now() } });
      };
      // Main starts waking it on its own (a card's send, the resume after a restart, Settings).
      w.startWaking = (id: string) => {
        const r = w.rows.find((x: any) => x.id === id);
        r.asleep = { ...r.asleep, waking: true };
      };
    },
    {
      now,
      fold: options.fold,
      privacy: !!options.privacy,
      open: options.open,
      asleepOnly: !!options.asleepOnly,
      daemon: options.daemon,
    },
  );
  await page.goto('/#terms');
}

const list = (page: Page) => page.getByRole('navigation', { name: '내장 터미널 세션' });
const group = (page: Page, key: string) => list(page).locator(`[data-term-project="${key}"]`);
const foldLine = (page: Page, key: string) =>
  group(page, key).locator('.term-manager-fold').getByRole('button');
const shownIds = (page: Page) =>
  list(page)
    .locator('li[data-term-session]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-term-session')));
const keyBadges = (page: Page) =>
  list(page)
    .locator('li[data-term-session]')
    .evaluateAll((els) =>
      els.map((e) => [
        e.getAttribute('data-term-session'),
        e.querySelector('.term-manager-key')?.textContent ?? null,
      ]),
    );
const acts = (page: Page) => page.evaluate(() => (window as any).acts as string[][]);
const screenText = (page: Page) => page.locator('.xterm-rows').innerText();
const isMac = process.platform === 'darwin';

test('asleep sessions fold into 잠듦 N per project, closed by default', async ({ page }) => {
  await setup(page);
  await expect.poll(() => screenText(page)).toContain('restored-ao-1');
  // The newest is shown; in the list the oldest is first (#572).
  // Only the running and ended ones are drawn; the asleep ones sit behind their project's line.
  await expect.poll(() => shownIds(page)).toEqual(['ao-2', 'ao-1', 'ao-7']);
  const app = foldLine(page, 'repo:app');
  await expect(app).toHaveText('잠듦 2');
  await expect(app).toHaveAttribute('aria-expanded', 'false');
  // A project with only asleep sessions keeps its heading and the line, nothing else.
  await expect(group(page, 'repo:docs').locator('.term-manager-group-head')).toContainText('docs');
  await expect(foldLine(page, 'repo:docs')).toHaveText('잠듦 2');
  await expect(group(page, 'repo:docs').locator('li[data-term-session]')).toHaveCount(0);
  // The line comes after the project's rows.
  const order = await group(page, 'repo:app')
    .locator(':scope > ul > li')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-term-session') ?? 'fold'));
  expect(order).toEqual(['ao-2', 'ao-1', 'ao-7', 'fold']);
  // ⌘ numbers go to running and ended sessions; an asleep one has none.
  if (isMac)
    expect(await keyBadges(page)).toEqual([
      ['ao-2', '⌘1'],
      ['ao-1', '⌘2'],
      ['ao-7', '⌘3'],
    ]);
  await page.keyboard.press('Meta+3');
  await expect.poll(() => page.evaluate(() => (window as any).selects)).toContain('ao-7');
  // ⌘4 is nobody's.
  await page.keyboard.press('Meta+4');
  await expect(page.getByRole('status')).toHaveText('⌘4 번호를 쓰는 세션이 없어요.');
  // Stepping passes over the folded rows too.
  await page.keyboard.press('Control+Tab');
  await expect.poll(() => page.evaluate(() => (window as any).selects.at(-1))).toBe('ao-2');
  expect(await acts(page)).toEqual([]);
});

test('opening a line shows its rows on one line each, wakes nothing, and is remembered', async ({
  page,
}) => {
  await setup(page);
  await expect.poll(() => shownIds(page)).toEqual(['ao-2', 'ao-1', 'ao-7']);
  await expect.poll(() => screenText(page)).toContain('restored-ao-1');
  await page.screenshot({ path: '.local/term-manager-fold-closed.png', animations: 'disabled' });
  const app = foldLine(page, 'repo:app');
  await app.click();
  await expect(app).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => shownIds(page)).toEqual(['ao-2', 'ao-1', 'ao-7', 'ao-3', 'ao-4']);
  const coco = list(page).locator('li[data-term-session="ao-3"]');
  await expect(coco).toHaveAttribute('data-folded', 'true');
  await expect(coco).toHaveAttribute('data-state', 'asleep');
  await expect(coco).toContainText('자는 코코');
  await expect(coco.locator('.term-manager-when')).toHaveText('12분 전');
  // One line: no program, folder, badge or message preview under it.
  await expect(coco.locator('.term-manager-meta')).toHaveCount(0);
  await expect(coco.locator('.term-manager-preview')).toHaveCount(0);
  // The other project stays closed; opening wakes nothing.
  await expect(foldLine(page, 'repo:docs')).toHaveAttribute('aria-expanded', 'false');
  expect(await acts(page)).toEqual([]);
  // Asleep rows have no number, in sight or not.
  if (isMac)
    expect((await keyBadges(page)).slice(3)).toEqual([
      ['ao-3', null],
      ['ao-4', null],
    ]);
  await page.screenshot({ path: '.local/term-manager-fold-open.png', animations: 'disabled' });
  // Remembered per project: a new window opens it again.
  await page.reload();
  await expect(foldLine(page, 'repo:app')).toHaveAttribute('aria-expanded', 'true');
  await expect(foldLine(page, 'repo:docs')).toHaveAttribute('aria-expanded', 'false');
  // The keyboard folds it again (a button: Enter / Space).
  await foldLine(page, 'repo:app').focus();
  await page.keyboard.press('Enter');
  await expect(foldLine(page, 'repo:app')).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(() => shownIds(page)).toEqual(['ao-2', 'ao-1', 'ao-7']);
  expect(await acts(page)).toEqual([]);
});

test('waking a folded row keeps it in sight while it wakes, then shows the new session', async ({
  page,
}) => {
  await setup(page, { open: ['repo:app'] });
  await expect.poll(() => shownIds(page)).toEqual(['ao-2', 'ao-1', 'ao-7', 'ao-3', 'ao-4']);
  // The newest session is shown first (its live view takes the focus once attached).
  await expect.poll(() => screenText(page)).toContain('restored-ao-1');
  await page.evaluate(() => ((window as any).wakeDelay = 600));
  // From the keyboard: the row focused, Enter wakes it.
  await list(page).locator('li[data-term-session="ao-4"] .term-manager-row').focus();
  await page.keyboard.press('Enter');
  // While it wakes it leaves the fold (drawn as a full row) and the count drops.
  const waking = list(page).locator('li[data-term-session="ao-4"]');
  await expect(waking).not.toHaveAttribute('data-folded', 'true');
  await expect(waking.locator('.term-manager-row')).toHaveAttribute('aria-busy', 'true');
  await expect(foldLine(page, 'repo:app')).toHaveText('잠듦 1');
  // The same button kept the focus as it moved.
  await expect(waking.locator('.term-manager-row')).toBeFocused();
  // Main resumes it in a new session and selects that one: a running row, out of the fold.
  await expect.poll(() => screenText(page)).toContain('restored-ao-9');
  await expect(list(page).locator('li[data-term-session="ao-9"]')).not.toHaveAttribute(
    'data-state',
    'asleep',
  );
  await expect(list(page).locator('li[data-term-session="ao-4"]')).toHaveCount(0);
  await expect(foldLine(page, 'repo:app')).toHaveText('잠듦 1');
  expect(await acts(page)).toEqual([['ao-4', 'wake']]);
  expect(await page.evaluate(() => (window as any).selects)).not.toContain('ao-4');
});

test('the selected session stays in sight when it falls asleep', async ({ page }) => {
  await setup(page);
  await expect.poll(() => screenText(page)).toContain('restored-ao-1');
  await page.evaluate(() => (window as any).sleep('ao-1'));
  const butter = list(page).locator('li[data-term-session="ao-1"]');
  await expect(butter).toHaveAttribute('data-state', 'asleep', { timeout: 8000 });
  await expect(butter).toHaveAttribute('aria-current', 'true');
  await expect(butter).not.toHaveAttribute('data-folded', 'true');
  // 잠듦 N counts only what it hides.
  await expect(foldLine(page, 'repo:app')).toHaveText('잠듦 2');
  // Once another is chosen, it folds away with the others.
  await list(page).locator('li[data-term-session="ao-2"] .term-manager-row').click();
  await expect(foldLine(page, 'repo:app')).toHaveText('잠듦 3');
  await expect(butter).toHaveCount(0);
  expect(await acts(page)).toEqual([]);
});

test('with the option off the list is as before: every asleep row, no line', async ({ page }) => {
  await setup(page, { fold: false });
  await expect
    .poll(() => shownIds(page))
    .toEqual(['ao-2', 'ao-1', 'ao-3', 'ao-4', 'ao-7', 'ao-5', 'ao-6']);
  await expect(list(page).locator('.term-manager-fold')).toHaveCount(0);
  await expect(list(page).locator('li[data-folded]')).toHaveCount(0);
  await expect(list(page).locator('li[data-term-session="ao-3"] .term-manager-meta')).toBeVisible();
});

test('hidden screen content: no names, one unnamed group folding every asleep row', async ({
  page,
}) => {
  await setup(page, { privacy: true });
  const line = list(page).locator('.term-manager-fold').getByRole('button');
  await expect(line).toHaveText('잠듦 4');
  await expect(list(page).locator('.term-manager-group-head')).toHaveCount(0);
  await line.click();
  await expect(list(page).locator('li[data-folded="true"]')).toHaveCount(4);
  await expect(list(page)).not.toContainText('자는 코코');
  await expect(list(page).locator('li[data-term-session="ao-3"] b')).toHaveText('ao-3');
  expect(await acts(page)).toEqual([]);
});

test('⚙ turns folding off and on, saved as a built-in terminal option', async ({ page }) => {
  await setup(page);
  await expect(foldLine(page, 'repo:app')).toBeVisible();
  await page.getByRole('button', { name: '터미널 설정' }).click();
  const panel = page.getByRole('dialog', { name: '터미널 설정' });
  const fold = panel.getByRole('switch', { name: '잠든 세션 접기' });
  await expect(fold).toBeChecked();
  await fold.click();
  await expect(fold).not.toBeChecked();
  expect(await page.evaluate(() => (window as any).saved)).toEqual([
    { builtinTerminalFoldAsleep: false },
  ]);
  // The next list read draws every row again.
  await expect(list(page).locator('.term-manager-fold')).toHaveCount(0, { timeout: 8000 });
  await expect(list(page).locator('li[data-term-session="ao-5"]')).toBeVisible();
});

for (const daemon of [true, false])
  test(`every session asleep and folded${daemon ? '' : ', no daemon'}: no "nothing runs" word`, async ({
    page,
  }) => {
    await setup(page, { asleepOnly: true, daemon });
    await expect(foldLine(page, 'repo:app')).toHaveText('잠듦 2');
    await expect(foldLine(page, 'repo:docs')).toHaveText('잠듦 2');
    await expect(list(page).locator('li[data-term-session]')).toHaveCount(0);
    const hints = list(page).locator('.term-manager-hint');
    await expect(hints).toHaveCount(0);
    await expect(list(page)).not.toContainText('돌고 있는 세션이 없어요');
    await expect(list(page)).not.toContainText('내장 터미널이 꺼져 있어요');
    // Nothing was chosen or woken on its own.
    expect(await acts(page)).toEqual([]);
    expect(await page.evaluate(() => (window as any).selects)).toEqual([]);
  });

test('a session main wakes on its own (a send, a restart) leaves the fold while it wakes', async ({
  page,
}) => {
  await setup(page);
  await expect(foldLine(page, 'repo:docs')).toHaveText('잠듦 2');
  await page.evaluate(() => (window as any).startWaking('ao-5'));
  const cat = list(page).locator('li[data-term-session="ao-5"]');
  await expect(cat).toBeVisible({ timeout: 8000 });
  await expect(cat).not.toHaveAttribute('data-folded', 'true');
  await expect(cat.locator('.term-manager-row')).toHaveAttribute('aria-busy', 'true');
  await expect(foldLine(page, 'repo:docs')).toHaveText('잠듦 1');
  expect(await acts(page)).toEqual([]);
});

test('the line names its project for assistive tech, but not while screen content is hidden', async ({
  page,
}) => {
  await setup(page);
  await expect(
    list(page).getByRole('button', { name: 'app의 잠든 세션 2개 펼치기 (깨우지 않아요)' }),
  ).toBeVisible();
  await foldLine(page, 'repo:docs').click();
  await expect(list(page).getByRole('button', { name: 'docs의 잠든 세션 2개 접기' })).toBeVisible();
});

test('hidden screen content: the line says no project name', async ({ page }) => {
  await setup(page, { privacy: true });
  const line = list(page).locator('.term-manager-fold').getByRole('button');
  await expect(line).toHaveAttribute('aria-label', '잠든 세션 4개 펼치기 (깨우지 않아요)');
  await expect(line).not.toHaveAttribute('title', /app|docs/);
});
