import { test, expect, type Page } from '@playwright/test';
import './korean';
import { demoSnapshot } from '../../src/lib/demo';

// Links in the built-in terminal (#552, TermChrome.tsx): OSC 8 hyperlinks and file paths on the
// screen open on ⌘-click (web pages in the browser, files through the desktop app's open), and
// that click never reaches a program that tracks the mouse (Codex). The desktop API is stubbed
// (no daemon, no tmux, no PTY); the page reports a Mac so the Mac rule applies on any CI host.
const VIEW = '0b0e2a7c-3a5e-4c58-9d38-5d4e9a1f2b3c';
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
test.use({ userAgent: MAC_UA });

async function setup(page: Page, route: '#term' | '#shell' = '#term') {
  const s = demoSnapshot();
  await page.setViewportSize({ width: 640, height: 400 });
  await page.addInitScript(
    ({ s, VIEW }) => {
      const w = window as any;
      w.commands = [];
      w.inputs = [];
      w.pastes = 0;
      w.opened = [];
      w.files = [];
      localStorage.setItem('office:onboarding:v1:live', 'seen');
      window.open = ((url: string) => {
        w.opened.push(url);
        return null;
      }) as typeof window.open;
      const data = new Set<(id: string, d: any) => void>();
      w.emit = (text: string) => data.forEach((cb) => cb(VIEW, text));
      const on = (set: Set<any>) => (cb: any) => {
        set.add(cb);
        return () => set.delete(cb);
      };
      const view = {
        input: (id: string, d: string) => w.inputs.push([id, d]),
        onData: on(data),
        onExit: on(new Set()),
      };
      w.office = {
        snapshot: async () => structuredClone(s),
        subscribe: () => () => {},
        visit: async () => structuredClone(s),
        artifacts: async () => [],
        openFile: async (p: string) => {
          w.files.push(p);
          return 'opened';
        },
        termView: {
          paste: async () => {
            w.pastes++;
          },
          pathForFile: (f: File) => `/tmp/drop/${f.name}`,
        },
        term: {
          ...view,
          command: async (c: any) => {
            w.commands.push(c.type === 'resize' ? 'resize' : c);
            if (c.type === 'attach') {
              return { viewId: VIEW, restore: 'restored-screen ❯', cols: 80, rows: 20 };
            }
          },
          onResync: on(new Set()),
          onLost: on(new Set()),
          window: async (what: string) => {
            if (what === 'target')
              return { session: 'ao-1', title: 'claude · example', cwd: '/projects/example' };
            if (what === 'top') return false;
          },
        },
        shell: {
          ...view,
          command: async (c: any) => {
            w.commands.push(c.type === 'resize' ? 'resize' : c);
            if (c.type === 'list') return [];
            if (c.type === 'open' || c.type === 'attach') {
              setTimeout(() => w.emit('mini-shell-ready$ '), 0);
              return { ptyId: VIEW, name: 'shell-0123456789abcdef', cwd: '/projects/example' };
            }
          },
          window: async (action: string) => {
            if (action === 'target') return { id: s.sessions[0].id, cwd: '/projects/example' };
            if (action === 'top') return false;
          },
        },
      };
    },
    { s, VIEW },
  );
  await page.goto(`/${route}`);
  await expect.poll(() => page.locator('.xterm-rows').innerText()).toMatch(/restored|ready/);
  await page.locator('.xterm').click();
}

const opened = (page: Page) =>
  page.evaluate(() => ({ web: (window as any).opened, files: (window as any).files }));
/** Mouse reports (SGR) the program was sent. */
const reports = (page: Page) =>
  page.evaluate(() =>
    (window as any).inputs
      .map((i: [string, string]) => i[1])
      .filter((d: string) => d.startsWith('\x1b[<')),
  );
const emit = (page: Page, text: string) => page.evaluate((t) => (window as any).emit(t), text);

/** The middle of a row's `cell`-th cell (0-based), the row found by its text. */
async function cellAt(page: Page, text: string, cell: number) {
  await expect.poll(() => page.locator('.xterm-rows').innerText()).toContain(text);
  const row = page.locator('.xterm-rows > div').filter({ hasText: text }).first();
  const box = (await row.boundingBox())!;
  const width = box.width / 80;
  return { x: box.x + width * (cell + 0.5), y: box.y + box.height / 2 };
}
async function metaClick(page: Page, at: { x: number; y: number }) {
  await page.keyboard.down('Meta');
  await page.mouse.move(at.x - 1, at.y);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Meta');
}

// Mouse tracking on (VT200 + SGR), as Codex runs.
const TRACK = '\x1b[?1000h\x1b[?1006h';
const osc8 = (uri: string, label: string) => `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;

test('⌘-click on an OSC 8 file link opens the file, and the program never sees the click', async ({
  page,
}) => {
  await setup(page);
  await emit(page, `${TRACK}\r\n${osc8('file:///Users/me/out/report.html', 'HTML-report')} done`);
  const at = await cellAt(page, 'HTML-report', 2);
  await metaClick(page, at);
  await expect.poll(() => opened(page)).toEqual({ web: [], files: ['/Users/me/out/report.html'] });
  expect(await reports(page)).toEqual([]);
  // A plain click is still the program's (the tracking really is on), and opens nothing.
  await page.mouse.click(at.x, at.y);
  await expect.poll(async () => (await reports(page)).length).toBeGreaterThan(0);
  expect((await opened(page)).files).toHaveLength(1);
});

test('an OSC 8 web link opens in the browser; other schemes open nothing', async ({ page }) => {
  await setup(page);
  await emit(
    page,
    `${TRACK}\r\n${osc8('https://example.com/r', 'web-report')}\r\n${osc8('codex://threads/1', 'app-link')}`,
  );
  await metaClick(page, await cellAt(page, 'web-report', 2));
  await expect.poll(() => opened(page)).toEqual({ web: ['https://example.com/r'], files: [] });
  await metaClick(page, await cellAt(page, 'app-link', 2));
  await page.waitForTimeout(200);
  expect(await opened(page)).toEqual({ web: ['https://example.com/r'], files: [] });
  expect(await reports(page)).toEqual([]);
});

test('⌘-click on a file path printed on the screen opens it', async ({ page }) => {
  await setup(page);
  await emit(page, '\r\nsaved: /Users/me/out/x.html, ok');
  // "saved: " is 7 cells: the path starts at the 8th.
  const at = await cellAt(page, '/Users/me/out/x.html', 10);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  expect((await opened(page)).files).toEqual([]);
  await metaClick(page, at);
  await expect.poll(() => opened(page)).toEqual({ web: [], files: ['/Users/me/out/x.html'] });
});
