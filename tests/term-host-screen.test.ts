import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeadlessScreen } from '../desktop/term-host/screen';
import { fakeTermHost } from '../desktop/term-host/fakes';
import { TermHostError } from '../desktop/term-host/client';
import { TERM_HOST_PROTOCOL } from '../desktop/term-host/protocol';
import { LinkBudgetExceeded, linkedTerminal } from '../desktop/term-host/screen-links';
import serializeModule from '@xterm/addon-serialize';
import type { Terminal } from '@xterm/headless';

const { SerializeAddon } = serializeModule;

/** The `screen` request (#401): what the app's composer reads of a built-in terminal. */

const parsed = (screen: HeadlessScreen) => new Promise<void>((r) => screen.whenParsed(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('protocol 2 knows the screen read', () => {
  assert.equal(TERM_HOST_PROTOCOL, 2);
});

test('a screen read gives the visible rows, trimmed, with faint ranges, cursor and title', async () => {
  const screen = new HeadlessScreen(20, 4, 10);
  screen.write(
    Buffer.from(
      '\x1b]0;✳ ao-io\x07' +
        'first   \r\n' +
        '❯ \x1b[2mtry this\x1b[0m  \r\n' +
        '한글\x1b[2m 끝\x1b[22m x\r\n' +
        '\x1b[2m   \x1b[0m',
    ),
    1,
  );
  await parsed(screen);
  const read = screen.read();
  assert.deepEqual(read.lines, ['first', '❯ try this', '한글 끝 x', '']);
  // Wide characters take one UTF-16 unit and two cells: the second cell adds nothing.
  assert.deepEqual(read.faint, [[], [[2, 10]], [[2, 4]], []]);
  assert.deepEqual(read.cursor, { x: 3, y: 3 });
  assert.equal(read.title, '✳ ao-io');
  assert.equal(read.alternate, false);
  assert.deepEqual([read.cols, read.rows], [20, 4]);
  screen.dispose();
});

test('a screen read shows the bottom of a scrolled screen and the alternate screen', async () => {
  const screen = new HeadlessScreen(10, 2, 10);
  screen.write(Buffer.from('a\r\nb\r\nc\r\nd'), 1);
  await parsed(screen);
  assert.deepEqual(screen.read().lines, ['c', 'd']);
  screen.write(Buffer.from('\x1b[?1049h\x1b[Hfull'), 2);
  await parsed(screen);
  const read = screen.read();
  assert.deepEqual(read.lines, ['full', '']);
  assert.equal(read.alternate, true);
  screen.dispose();
});

test('the screen request answers once earlier output is parsed; an ended session refuses', async () => {
  const t = fakeTermHost({ exitRetentionMs: 60_000 });
  const { client } = await t.connect();
  await client.create({ id: 's1', argv: ['/bin/sh'], cwd: '/', cols: 20, rows: 3 });
  t.ptys[0].output('\x1b]2;title\x07hello \x1b[2mhint');
  const read = await client.screen('s1');
  assert.deepEqual(read.lines, ['hello hint', '', '']);
  assert.deepEqual(read.faint[0], [[6, 10]]);
  assert.equal(read.title, 'title');
  await assert.rejects(
    client.screen('nope'),
    (e: unknown) => e instanceof TermHostError && e.code === 'unknown-session',
  );
  t.ptys[0].exit(0);
  await sleep(40);
  await assert.rejects(
    client.screen('s1'),
    (e: unknown) => e instanceof TermHostError && e.code === 'exited',
  );
  client.close();
  await t.host.shutdown();
});

test('a screen read waits for a synchronized frame to finish, up to the limit', async () => {
  const t = fakeTermHost({ syncWaitMs: 200 });
  const { client } = await t.connect();
  await client.create({ id: 's2', argv: ['/bin/sh'], cwd: '/', cols: 20, rows: 2 });
  t.ptys[0].output('\x1b[?2026hhalf');
  const pending = client.screen('s2');
  await sleep(20);
  t.ptys[0].output(' done\x1b[?2026l');
  assert.deepEqual((await pending).lines, ['half done', '']);
  t.ptys[0].exit(0);
  client.close();
  await t.host.shutdown();
});

test('the daemon screen uses Unicode 11 widths like the view, so emoji stay two cells', async () => {
  const screen = new HeadlessScreen(20, 2, 10);
  // Column 3 is right after a two-cell emoji: X replaces 'a' as it does in the live view.
  screen.write(Buffer.from('😀abc\x1b[1;3HX'), 1);
  await parsed(screen);
  assert.equal(screen.read().lines[0], '😀Xbc');
  screen.dispose();
});

/** Each OSC 8 link on the screen: its row, columns and target, read from xterm's cells. */
function linksOf(screen: HeadlessScreen) {
  const term = (screen as unknown as { terminal: any }).terminal;
  const buffer = term.buffer.active;
  const found: string[] = [];
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y);
    let run = '';
    for (let x = 0; line && x <= line.length; x++) {
      const cell = x < line.length ? line.getCell(x) : null;
      const id = cell?.hasExtendedAttrs() ? (cell.extended?.urlId ?? 0) : 0;
      const uri = id ? term._core._oscLinkService.getLinkData(id)?.uri : '';
      const at = `${y}:${uri}`;
      if (uri && !run) run = `${at}@${x}`;
      if (run && !run.startsWith(`${at}@`)) {
        found.push(`${run}-${x}`);
        run = uri ? `${at}@${x}` : '';
      }
    }
  }
  return found;
}
const stripLinks = (ansi: string) => ansi.replace(/\x1b\]8;[^\x07]*\x07/g, '');

test('a restored screen keeps OSC 8 links, text and colours as they were (#552)', async () => {
  const screen = new HeadlessScreen(20, 4, 50);
  screen.write(
    Buffer.from(
      'old line\r\n' +
        '\x1b[32m\x1b]8;id=r;file:///Users/me/out/report.html\x07HTML 리포트\x1b]8;;\x07\x1b[0m 열기\r\n' +
        'a \x1b]8;;https://example.com/x\x07web\x1b]8;;\x07 b \x1b]8;;codex://t/1\x07app\x1b]8;;\x07\r\n' +
        // Soft-wrapped onto the next row.
        '\x1b]8;;file:///tmp/long.html\x07' +
        'x'.repeat(24) +
        '\x1b]8;;\x07\r\n' +
        'last\r\nscrolls\r\nmore',
    ),
    1,
  );
  await parsed(screen);
  const before = screen.snapshot();
  assert.match(before.snapshot, /\x1b\]8;id=r;file:\/\/\/Users\/me\/out\/report\.html\x07/);
  const restored = new HeadlessScreen(20, 4, 50);
  restored.write(Buffer.from(before.snapshot), 1);
  await parsed(restored);
  assert.deepEqual(linksOf(restored), linksOf(screen));
  assert.deepEqual(linksOf(restored), [
    '1:file:///Users/me/out/report.html@0-11',
    '2:https://example.com/x@2-5',
    '2:codex://t/1@8-11',
    '3:file:///tmp/long.html@0-20',
    '4:file:///tmp/long.html@0-4',
  ]);
  // The rest of the screen is what the serializer always wrote.
  assert.equal(stripLinks(restored.snapshot().snapshot), stripLinks(before.snapshot));
  screen.dispose();
  restored.dispose();
});

test('a link written over half of a wide character ends where its text ends (#552)', async () => {
  const screen = new HeadlessScreen(20, 4, 10);
  // "한" (two cells), then one linked cell over its first half: the second half is left empty
  // but still carries the link. "safe" must not become part of it.
  screen.write(Buffer.from('한 safe\r\x1b]8;;https://example.com/x\x07x\x1b]8;;\x07'), 1);
  await parsed(screen);
  const before = screen.snapshot();
  assert.equal(before.snapshot.split('\x1b]8;;https').length - 1, 1);
  assert.equal(before.snapshot.split('\x1b]8;;\x07').length - 1, 1);
  const restored = new HeadlessScreen(20, 4, 10);
  restored.write(Buffer.from(before.snapshot), 1);
  await parsed(restored);
  assert.deepEqual(linksOf(restored), ['0:https://example.com/x@0-1']);
  screen.dispose();
  restored.dispose();
});

test('a link still open when the snapshot is taken goes on after the restore (#552)', async () => {
  const screen = new HeadlessScreen(30, 4, 10);
  screen.write(Buffer.from('pre \x1b]8;;file:///tmp/a.html\x07AB'), 1);
  await parsed(screen);
  const restore = screen.snapshot();
  assert.match(restore.modes, /\x1b\]8;;file:\/\/\/tmp\/a\.html\x07$/);
  const restored = new HeadlessScreen(30, 4, 10);
  restored.write(Buffer.from(restore.snapshot + restore.modes), 1);
  // The rest of the output arrives after the reattach, to both.
  const rest = 'CD\x1b]8;;\x07 after';
  screen.write(Buffer.from(rest), 2);
  restored.write(Buffer.from(rest), 2);
  await parsed(screen);
  await parsed(restored);
  assert.deepEqual(linksOf(screen), ['0:file:///tmp/a.html@4-8']);
  assert.deepEqual(linksOf(restored), linksOf(screen));
  // With nothing open, nothing is added to the modes.
  assert.doesNotMatch(screen.snapshot().modes, /\x1b\]8/);
  screen.dispose();
  restored.dispose();
});

test('links whose sequences would swell the snapshot are left out, not the screen (#552)', async () => {
  const screen = new HeadlessScreen(200, 50, 0);
  // Every other cell its own run of a 3,000-character link: ~15 MB of sequences.
  const uri = `https://example.com/${'a'.repeat(3000)}`;
  let out = '';
  for (let y = 0; y < 50; y++) {
    for (let x = 0; x < 100; x++) out += `\x1b]8;;${uri}\x07L\x1b]8;;\x07.`;
    if (y < 49) out += '\r\n';
  }
  screen.write(Buffer.from(out), 1);
  await parsed(screen);
  const started = performance.now();
  const { snapshot } = screen.snapshot(0);
  assert.ok(performance.now() - started < 2000);
  assert.doesNotMatch(snapshot, /\x1b\]8/);
  assert.ok(snapshot.length < 100_000, String(snapshot.length));
  assert.match(snapshot.replace(/\x1b\[[0-9;]*m/g, ''), /L\.L\./);
  // Serialized with its attributes (not the attribute-less last resort for oversized screens).
  assert.match(snapshot, /\x1b\[4mL/);
  // Nothing keeps the serializer (or the view it was given) between snapshots.
  assert.ok(!Object.values(screen).some((v) => v?.constructor?.name === 'SerializeAddon'));
  screen.dispose();
});

test('the link budget counts encoded bytes, not UTF-16 units (#552)', async () => {
  const screen = new HeadlessScreen(20, 2, 0);
  // ~340 UTF-16 units, ~940 bytes once encoded.
  const uri = `https://example.com/${'한'.repeat(300)}`;
  screen.write(Buffer.from(`\x1b]8;;${uri}\x07L\x1b]8;;\x07`), 1);
  await parsed(screen);
  const terminal = (screen as unknown as { terminal: Terminal }).terminal;
  const serialize = (budget: number) => {
    const addon = new SerializeAddon();
    addon.activate(linkedTerminal(terminal, budget) as never);
    return addon.serialize({ scrollback: 0, excludeModes: true });
  };
  assert.match(serialize(2000), /\x1b\]8;;https/);
  assert.throws(() => serialize(600), LinkBudgetExceeded);
  screen.dispose();
});
