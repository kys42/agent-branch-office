import { expect, type Page } from '@playwright/test';
import type { Preferences } from '../../src/shared/types';
import { BUILTIN_LIST_REFRESH_MS } from '../../src/shared/term-list';

// A stubbed terminal manager (#572): the desktop API with synthetic rows, shared by the specs of
// its list. No daemon, no PTY, no agent.

export interface Options {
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
  /** Asleep rows not folded (Settings › 잠든 세션 접기 off). */
  unfolded?: boolean;
  /** What a session's attach does from the start (see `command`). */
  attach?: 'hold' | 'fail';
  /** More shared preferences (`w.prefs`). */
  prefs?: Partial<Preferences>;
  /** The app's global shortcuts and Settings are there too, as in the real app (#577). */
  shortcuts?: boolean;
  /** How often the window looks at its list (`LIST_MS`). */
  listMs?: number;
}

export const DWELL = 400;
/**
 * The window looks at its list by its own timer, only sooner than the app's three seconds: most of
 * these specs change what main lists and wait for that. Longer than DWELL, as in the app, where a
 * list comes later than a reply takes to be read.
 */
const LIST_MS = 600;

export async function setup(page: Page, options: Options = {}) {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.addInitScript(
    ({ options, now, DWELL, LIST_MS, APP_LIST_MS }) => {
      const w = window as any;
      const every = window.setInterval.bind(window) as (...a: any[]) => number;
      w.setInterval = (run: () => void, ms?: number, ...rest: any[]) =>
        every(run, ms === APP_LIST_MS ? (options.listMs ?? LIST_MS) : ms, ...rest);
      w.selects = [];
      w.acts = [];
      w.saved = [];
      w.receipts = [];
      /** What was typed into which view: [viewId, data]. */
      w.typed = [];
      /** The sizes the terminal shown was told: [viewId, cols, rows]. */
      w.resizes = [];
      /** Whose work card was asked for, by its row, and what was asked of several sessions. */
      w.cards = [];
      w.eachAsked = [];
      w.lists = 0;
      w.attach = options.attach;
      /** A session's screen as its attach answers it, when not the short default. */
      w.restores = {};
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
          // Main says it of its one conversation's own agent.
          ...(!rest.agents && { sleepable: true }),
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
        ...options.prefs,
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
          // Main records nothing (its own list or settings moved on): it answers null.
          if (w.dropReceipts) {
            w.droppedAt = [...(w.droppedAt ?? []), w.lists];
            return null;
          }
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
              foldAsleep: !options.unfolded,
              rowLine: w.prefs.builtinTerminalRowLine ?? 'simple',
              reading: options.reading ?? { enabled: true, dwellMs: DWELL },
              daemon: { pid: 9, startedAt: now, rss: 72 * 1024 * 1024, live: 5, sessions: 7 },
              sessions: structuredClone(w.rows.map(masked)),
              // How this list went (`early`, `error`), when the spec says so.
              ...w.listed,
            };
          },
          selected: async () => options.selected ?? null,
          notice: async () => null,
          // The preferences changed in another window: `w.prefs`, then `w.prefsChanged()`.
          onPrefs: (cb: () => void) => {
            w.prefsChanged = cb;
            return () => {};
          },
          select: async (id: string) => {
            w.selects.push(id);
            const r = w.rows.find((x: any) => x.id === id);
            // `holdSelect`: answered once `releaseSelect` is called.
            if (w.holdSelect) await new Promise((done) => (w.releaseSelect = done));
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
            // What main does then (its rows change, it selects a session): the spec's own.
            await w.onAct?.(id, what);
            return true;
          },
          // What became of each: `onEach` says (and changes the rows), else all were done.
          each: async (ids: string[], what: string) => {
            w.eachAsked.push([what, ids]);
            return (await w.onEach?.(ids, what)) ?? ids.map((session) => ({ session, done: true }));
          },
          card: async (id: string) => void w.cards.push(id),
          onSelect: (cb: (id: string) => void) => {
            w.mainSelects = cb;
            return () => {};
          },
          adds: async () => ({ folders: ['/Users/me/work/shop'], home: '/Users/me' }),
          // An empty terminal: open once the spec calls `shellOpened(id)`, or `shellFailed(error)`.
          shell: () =>
            new Promise((done, fail) => {
              w.shellOpened = done;
              w.shellFailed = fail;
            }),
          onReplaced: (cb: (id: string, previous: string) => void) => {
            w.mainReplaced = cb;
            return () => {};
          },
        },
        term: {
          command: async (c: any) => {
            if (c.type === 'resize') w.resizes.push([c.viewId, c.cols, c.rows]);
            if (c.type === 'attach') {
              // `attach`: 'hold' answers once `releaseAttach` is called, 'fail' never attaches.
              if (w.attach === 'fail') throw new Error('붙지 못했어요');
              if (w.attach === 'hold') await new Promise((done) => (w.releaseAttach = done));
              return {
                viewId: `view-${c.session}`,
                restore: w.restores[c.session] ?? `restored-${c.session}`,
                cols: 80,
                rows: 20,
              };
            }
          },
          input: (viewId: string, data: string) => w.typed.push([viewId, data]),
          onData: () => () => {},
          onResync: (cb: (id: string, restore: string, cols: number, rows: number) => void) => {
            w.resync = cb;
            return () => {};
          },
          onLost: (cb: (id: string) => void) => {
            w.lose = cb;
            return () => {};
          },
          onExit: () => () => {},
          window: async () => {},
        },
      };
      w.row = row;
      if (options.shortcuts) {
        w.opened = [];
        // What main tells of each shortcut: `w.tell[name](status)`.
        w.tell = {};
        const shortcut = (name: string) => ({
          status: async () => ({ enabled: true, keys: '', registered: true, failed: false }),
          onStatus: (cb: any) => {
            w.tell[name] = cb;
            return () => {};
          },
        });
        w.office.settings = {
          open: async (section: string) => void w.opened.push(section),
          onOpen: () => () => {},
        };
        w.office.send = async () => ({ status: 'sent' });
        w.office.quickSwitch = shortcut('quickSwitch');
        w.office.nextTodo = shortcut('nextTodo');
      }
    },
    { options, now: Date.now(), DWELL, LIST_MS, APP_LIST_MS: BUILTIN_LIST_REFRESH_MS },
  );
  await page.goto(options.lang === 'en' ? '/?lang=en#terms' : '/#terms');
}

export const nav = (page: Page) => page.locator('.term-manager-list');
export const item = (page: Page, id: string) => nav(page).locator(`li[data-term-session="${id}"]`);
export const project = (page: Page, key: string) =>
  nav(page).locator(`[data-term-project="${key}"]`);
export const chip = (page: Page) => nav(page).locator('.term-manager-calls');
export const receipts = (page: Page) =>
  page.evaluate(() =>
    ((window as any).receipts as [{ id: string }[], string][]).map(([list, action]) => [
      list.map((r) => r.id),
      action,
    ]),
  );
export const selects = (page: Page) => page.evaluate(() => (window as any).selects as string[]);
export const drawn = (page: Page) =>
  nav(page)
    .locator('li[data-term-session]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-term-session')));
export const heads = (page: Page) =>
  nav(page)
    .locator('[data-term-project]')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-term-project')));
const lists = (page: Page) => page.evaluate(() => (window as any).lists as number);
/** Two more looks at the list (a change main tells is drawn by the second). */
export const refreshed = async (page: Page) => {
  const before = await lists(page);
  await page.waitForFunction((n) => (window as any).lists > n, before + 1, { timeout: 10_000 });
};

/** Each row's ⌘ number in the order drawn, '' for none. */
export const numbers = (page: Page) =>
  nav(page)
    .locator('li[data-term-session]')
    .evaluateAll((els) =>
      els.map((e) => [
        e.getAttribute('data-term-session'),
        e.querySelector('.term-manager-key')?.textContent ?? '',
      ]),
    );
