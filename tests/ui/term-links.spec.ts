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
            if (c.type === 'resize' || c.type === 'attach') w.cols = c.cols;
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

/** The terminal's width in cells, once the panel has fitted it to the window and told the host. */
async function columns(page: Page): Promise<number> {
  await expect.poll(() => page.evaluate(() => (window as any).cols ?? 0)).toBeGreaterThan(0);
  return page.evaluate(() => (window as any).cols as number);
}
/** The middle of a row's `cell`-th cell (0-based), the row found by its text. */
async function cellAt(page: Page, text: string, cell: number) {
  await expect.poll(() => page.locator('.xterm-rows').innerText()).toContain(text);
  const row = page.locator('.xterm-rows > div').filter({ hasText: text }).first();
  const box = (await row.boundingBox())!;
  // The panel fits the terminal to its window: the row is that many cells wide.
  const width = box.width / (await columns(page));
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

test('an OSC 8 web link opens in the browser; another scheme stays the program’s', async ({
  page,
}) => {
  await setup(page);
  await emit(
    page,
    `${TRACK}\r\n${osc8('https://example.com/r', 'web-report')}\r\n${osc8('codex://threads/1', 'app-link')}`,
  );
  await metaClick(page, await cellAt(page, 'web-report', 2));
  await expect.poll(() => opened(page)).toEqual({ web: ['https://example.com/r'], files: [] });
  expect(await reports(page)).toEqual([]);
  // Nothing opens a codex:// link here: the click goes on to the program, which may.
  await metaClick(page, await cellAt(page, 'app-link', 2));
  await expect.poll(async () => (await reports(page)).length).toBeGreaterThan(0);
  expect(await opened(page)).toEqual({ web: ['https://example.com/r'], files: [] });
});

test('hovering a link shows where it goes, whatever its label says', async ({ page }) => {
  await setup(page);
  await emit(page, `\r\n${osc8('file:///Users/me/out/report.html:3', 'open-report')} done`);
  const tip = page.locator('.term-link-tip');
  await expect(tip).toHaveCount(0);
  const at = await cellAt(page, 'open-report', 2);
  await page.mouse.move(at.x - 1, at.y);
  await page.mouse.move(at.x, at.y);
  await expect(tip).toHaveText('/Users/me/out/report.html');
  await page.mouse.move(at.x, at.y + 60);
  await expect(tip).toHaveCount(0);
  // An unopenable link shows nothing.
  await emit(page, `\r\n${osc8('vscode://file/x', 'editor-link')}`);
  const other = await cellAt(page, 'editor-link', 2);
  await page.mouse.move(other.x - 1, other.y);
  await page.mouse.move(other.x, other.y);
  await page.waitForTimeout(150);
  await expect(tip).toHaveCount(0);
});

test('a path whose wide character wrapped to the next row is one path', async ({ page }) => {
  await setup(page);
  // "/tmp/a/" up to the column before the last: "한" (two cells) no longer fits and starts row two,
  // leaving the last cell empty (padding, not a space).
  const cols = await columns(page);
  await emit(page, `\r\n${'x'.repeat(cols - 9)} /tmp/a/한.html`);
  const at = await cellAt(page, '.html', 3);
  await metaClick(page, at);
  await expect.poll(() => opened(page)).toEqual({ web: [], files: ['/tmp/a/한.html'] });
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

test('a ⌘-click away from the last hovered link is not taken for it', async ({ page }) => {
  await setup(page);
  await emit(page, `${TRACK}\r\n${osc8('https://example.com/r', 'web-report')} and more text`);
  const at = await cellAt(page, 'web-report', 2);
  await page.mouse.move(at.x - 1, at.y);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator('.term-link-tip')).toHaveText('https://example.com/r');
  // A press that arrives elsewhere with no move in between (the hover is stale there).
  const away = await cellAt(page, 'web-report', 20);
  await page.locator('.xterm-screen').evaluate((el, p) => {
    for (const type of ['mousedown', 'mouseup'])
      el.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          clientX: p.x,
          clientY: p.y,
          metaKey: true,
          button: 0,
        }),
      );
  }, away);
  await expect.poll(async () => (await reports(page)).length).toBeGreaterThan(0);
  expect(await opened(page)).toEqual({ web: [], files: [] });
});

test('a spot the program redrew since the hover opens what it shows now, never the old link', async ({
  page,
}) => {
  await setup(page);
  await emit(page, `${TRACK}\r\n${osc8('file:///tmp/old/a.html', 'the-report')} x`);
  const at = await cellAt(page, 'the-report', 2);
  await page.mouse.move(at.x - 1, at.y);
  await page.mouse.move(at.x, at.y);
  const tip = page.locator('.term-link-tip');
  await expect(tip).toHaveText('/tmp/old/a.html');
  // The program redraws that row with another link; the pointer does not move.
  await emit(page, `\r\x1b[2K${osc8('file:///tmp/new/b.html', 'new-report')} x`);
  await expect(tip).toHaveText('/tmp/new/b.html');
  await page.locator('.xterm-screen').evaluate((el, p) => {
    for (const type of ['mousedown', 'mouseup'])
      el.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          clientX: p.x,
          clientY: p.y,
          metaKey: true,
          button: 0,
        }),
      );
  }, at);
  await expect.poll(() => opened(page)).toEqual({ web: [], files: ['/tmp/new/b.html'] });
  expect(await reports(page)).toEqual([]);
});

test('a click between a redraw and its render opens nothing (xterm’s cached link never opens)', async ({
  page,
}) => {
  await setup(page);
  await emit(page, `${TRACK}\r\n${osc8('file:///tmp/old/a.html', 'the-report')} x`);
  const at = await cellAt(page, 'the-report', 2);
  await page.mouse.move(at.x - 1, at.y);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator('.term-link-tip')).toHaveText('/tmp/old/a.html');
  // The redraw is parsed (the buffer has the new link) but not drawn yet: xterm's link layer
  // still holds the old one under the pointer when the ⌘-click comes.
  await page.locator('.xterm-screen').evaluate(async (el, p) => {
    (window as any).emit(`\r\x1b[2K\x1b]8;;file:///tmp/new/b.html\x07the-report\x1b]8;;\x07 x`);
    await new Promise((r) => setTimeout(r, 0));
    for (const type of ['mousedown', 'mouseup'])
      el.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          clientX: p.x,
          clientY: p.y,
          metaKey: true,
          button: 0,
        }),
      );
  }, at);
  await expect.poll(async () => (await reports(page)).length).toBeGreaterThan(0);
  expect(await opened(page)).toEqual({ web: [], files: [] });
});

test('a path at the end of a very long wrapped line is found; one longer than the reading is not', async ({
  page,
}) => {
  await setup(page);
  const cols = await columns(page);
  await emit(page, `\r\n${'x'.repeat(cols * 40)} /tmp/long/end.html`);
  const at = await cellAt(page, '/tmp/long/end.html', 3);
  await metaClick(page, at);
  await expect.poll(() => opened(page)).toEqual({ web: [], files: ['/tmp/long/end.html'] });

  // A 40-row path: five rows above its end, the reading stops before its start.
  await emit(page, `\r\n/tmp/${'a'.repeat(cols * 40)}.html\r\n`);
  const rows = page.locator('.xterm-rows > div');
  await expect.poll(() => page.locator('.xterm-rows').innerText()).toContain('aaa.html');
  const texts = await rows.allInnerTexts();
  const end = texts.findLastIndex((t) => t.includes('aaa.html'));
  const box = (await rows.nth(end - 5).boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.waitForTimeout(200);
  await expect(page.locator('.term-link-tip')).toHaveCount(0);
});

test('a one-cell OSC 8 link at a row’s end (no hover from xterm) still opens', async ({ page }) => {
  await setup(page);
  const cols = await columns(page);
  const label = 'last-cell-row';
  await emit(
    page,
    `${TRACK}\r\n${label}${' '.repeat(cols - label.length - 1)}${osc8('https://example.com/end', 'E')}`,
  );
  await metaClick(page, await cellAt(page, label, cols - 1));
  await expect.poll(() => opened(page)).toEqual({ web: ['https://example.com/end'], files: [] });
  expect(await reports(page)).toEqual([]);
});

test.describe('elsewhere than a Mac', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
  });
  test('a plain click opens a link once, through the same checked path', async ({ page }) => {
    await setup(page);
    await emit(page, `${TRACK}\r\n${osc8('https://example.com/r', 'web-report')} x`);
    const at = await cellAt(page, 'web-report', 2);
    await page.mouse.move(at.x - 1, at.y);
    await page.mouse.move(at.x, at.y);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => opened(page)).toEqual({ web: ['https://example.com/r'], files: [] });
    await page.waitForTimeout(200);
    expect((await opened(page)).web).toHaveLength(1);
    expect(await reports(page)).toEqual([]);
  });

  test('Shift-click on a link selects, as xterm forces it, and opens nothing', async ({ page }) => {
    await setup(page);
    await emit(page, `\r\n${osc8('https://example.com/r', 'web-report')} x`);
    const at = await cellAt(page, 'web-report', 2);
    await page.mouse.move(at.x - 1, at.y);
    await page.mouse.move(at.x, at.y);
    await page.keyboard.down('Shift');
    await page.mouse.click(at.x, at.y);
    await page.keyboard.up('Shift');
    await page.waitForTimeout(200);
    expect(await opened(page)).toEqual({ web: [], files: [] });
  });
});
