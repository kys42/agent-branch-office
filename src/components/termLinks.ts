import type { IBufferRange, ILink, Terminal as XTerm } from '@xterm/xterm';
import { api } from '../lib/api';
import { isMac } from '../lib/platform';
import { webLink } from '../shared/links';
import { linksInText, termLinkLabel, termLinkTarget } from '../shared/term-links';

/**
 * Links in both terminal windows (#552, docs/development/TERMINAL.md · 링크): web addresses and
 * file paths in the screen text (one link provider, `linksInText`) and OSC 8 hyperlinks
 * (xterm's `linkHandler`). What opens is `termLinkTarget`'s call: web pages in the browser,
 * files through the desktop app's guarded open, nothing else. On a Mac only ⌘-click opens,
 * elsewhere a plain click (the primary button either way).
 */

/** A web page through the window's guarded `window.open` (main's handler opens the browser). */
export const openWeb = (uri: string) => {
  const link = webLink(uri);
  if (link) window.open(link, '_blank', 'noopener,noreferrer');
};

/** A file through the desktop app (documents in their app, anything else shown in Finder). */
function openTermLink(text: string) {
  const target = termLinkTarget(text);
  if (target?.kind === 'web') openWeb(target.url);
  else if (target?.kind === 'file') void api.openFile?.(target.path).catch(() => undefined);
}

/** Soft-wrapped rows read on each side of the asked row (a longer line is read in part). */
const WRAP_SPAN = 16;

/**
 * The text links of the line (soft-wrapped rows joined) that row `y` (1-based buffer row) is
 * part of, with their cells: up to WRAP_SPAN rows on each side of it, and a link cut by where
 * the reading stopped is left out rather than given in part. Wide characters take their two
 * cells; the empty last cell a wide character left when it moved on to the next row is
 * padding, not a space.
 */
function lineLinks(
  term: XTerm,
  y: number,
  files: boolean,
): { text: string; range: IBufferRange }[] {
  const buffer = term.buffer.active;
  let first = y - 1;
  while (first > 0 && y - 1 - first < WRAP_SPAN && buffer.getLine(first)?.isWrapped) first--;
  // Rows past the end are asked for by index only up to `buffer.length`: xterm keeps them in a
  // ring, and one index too far is the oldest row.
  const below = (row: number) => (row + 1 < buffer.length ? buffer.getLine(row + 1) : undefined);
  let last = y - 1;
  while (last - (y - 1) < WRAP_SPAN && below(last)?.isWrapped) last++;
  /** Whether the line goes on above / below what is read. */
  const cutAbove = !!buffer.getLine(first)?.isWrapped;
  const cutBelow = !!below(last)?.isWrapped;
  let text = '';
  /** For each UTF-16 unit of `text`: its cell (0-based x, row) and the cell's width. */
  const cells: { x: number; row: number; width: number }[] = [];
  for (let row = first; row <= last; row++) {
    const line = buffer.getLine(row);
    if (!line) break;
    const next = below(row);
    const padded = !!next?.isWrapped && next.getCell(0)?.getWidth() === 2;
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      const width = cell?.getWidth() ?? 1;
      if (!cell || width === 0) continue;
      if (padded && x === line.length - 1 && cell.getChars() === '') continue;
      const chars = cell.getChars() || ' ';
      text += chars;
      for (let i = 0; i < chars.length; i++) cells.push({ x, row, width });
    }
  }
  return linksInText(text, { files }).flatMap((found) => {
    if ((cutAbove && found.start === 0) || (cutBelow && found.reach === text.length)) return [];
    const start = cells[found.start];
    const end = cells[found.end - 1];
    if (!start || !end) return [];
    return [
      {
        text: found.text,
        range: {
          start: { x: start.x + 1, y: start.row + 1 },
          end: { x: end.x + end.width, y: end.row + 1 },
        },
      },
    ];
  });
}

const inRange = (range: IBufferRange, x: number, y: number) =>
  (y > range.start.y || (y === range.start.y && x >= range.start.x)) &&
  (y < range.end.y || (y === range.end.y && x <= range.end.x));

/**
 * The buffer cell (1-based) under a mouse event, by xterm's own rule (MouseService.getCoords:
 * rounded up, kept inside the screen), so a click on a cell's edge lands where xterm's does.
 */
function cellAt(term: XTerm, e: MouseEvent): { x: number; y: number } | null {
  const screen = term.element?.querySelector<HTMLElement>('.xterm-screen');
  if (!screen || !term.cols || !term.rows) return null;
  const box = screen.getBoundingClientRect();
  const style = getComputedStyle(screen);
  const left = box.left + (parseInt(style.paddingLeft) || 0);
  const top = box.top + (parseInt(style.paddingTop) || 0);
  const width = screen.clientWidth / term.cols;
  const height = screen.clientHeight / term.rows;
  if (!width || !height) return null;
  const clamp = (n: number, max: number) => Math.min(Math.max(n, 1), max);
  return {
    x: clamp(Math.ceil((e.clientX - left) / width), term.cols),
    y: clamp(Math.ceil((e.clientY - top) / height), term.rows) + term.buffer.active.viewportY,
  };
}

interface OscInternals {
  _core?: { _oscLinkService?: { getLinkData(id: number): { uri: string } | undefined } };
}
type LinkCell = { hasExtendedAttrs?(): number | boolean; extended?: { urlId?: number } };

/**
 * What the link under a cell opens, read from the buffer as it is now: the cell's OSC 8 link
 * first (as xterm's own link layer orders them), else a text link covering it. The OSC 8 link of
 * a cell is xterm internal state; without it only text links are found.
 */
function linkAt(term: XTerm, x: number, y: number, files: boolean): string | null {
  return (
    oscAt(term, x, y) ??
    lineLinks(term, y, files).find((link) => inRange(link.range, x, y))?.text ??
    null
  );
}

/** The OSC 8 target of the cell at (x, y), 1-based, or null. */
function oscAt(term: XTerm, x: number, y: number): string | null {
  const cell = term.buffer.active.getLine(y - 1)?.getCell(x - 1) as LinkCell | undefined;
  const id = cell?.hasExtendedAttrs?.() ? (cell.extended?.urlId ?? 0) : 0;
  return id
    ? ((term as unknown as OscInternals)._core?._oscLinkService?.getLinkData(id)?.uri ?? null)
    : null;
}

/**
 * Wires the links into `term` (once it is open). `onTip`: where the openable link under the
 * pointer goes (null when none), shown so a label that says one thing and points at another
 * is seen before the click. Returns the unbinding.
 */
export function bindTermLinks(term: XTerm, onTip: (tip: string | null) => void): () => void {
  // A path opens only through the desktop app: a plain browser has nothing to open it with.
  const files = !!api.openFile;
  // xterm's own activation opens nothing: its cached link may be one the program has redrawn
  // since. Every link opens from the checked click below, on every system.
  const inert = () => {};
  let tip: string | null = null;
  const hover = (_e: MouseEvent, text: string) => {
    const target = termLinkTarget(text);
    tip = target ? text : null;
    onTip(target ? termLinkLabel(target) : null);
  };
  const leave = (_e: MouseEvent, text: string) => {
    if (tip !== text) return;
    tip = null;
    onTip(null);
  };
  term.options.linkHandler = { activate: inert, hover, leave, allowNonHttpProtocols: true };
  const provider = term.registerLinkProvider({
    provideLinks(y, callback) {
      const links: ILink[] = lineLinks(term, y, files)
        .filter(({ range }) => range.start.y <= y && range.end.y >= y)
        .map(({ text, range }) => ({ text, range, activate: inert, hover, leave }));
      callback(links.length ? links : undefined);
    },
  });

  // The one place a link opens. A link click (⌘-click on a Mac, a plain click elsewhere) is the
  // link's alone: programs that track the mouse (Codex, vim) would otherwise get it too, as
  // xterm reports a mousedown to them from its own listener on term.element whatever the ⌘ key.
  // Caught first (capture) and stopped, it reaches neither xterm's mouse report and selection
  // nor its link layer, and the release opens the link here. The link is read again from the
  // buffer at the click, and claimed only when it is still the openable link whose destination
  // the hover showed: a program may have redrawn that spot since, and a codex:// link (never
  // shown) keeps its click for the program.
  // A click xterm takes as a forced selection (Option-click on a Mac, Shift elsewhere) selects
  // text, on a link too. xterm gives a one-cell OSC 8 link at a row's end no hover: with none
  // shown, the cell's own OSC 8 target is read instead.
  const forcesSelection = (e: MouseEvent) =>
    isMac ? e.altKey && !!term.options.macOptionClickForcesSelection : e.shiftKey;
  const claim = (e: MouseEvent) => {
    if ((isMac && !e.metaKey) || e.button !== 0 || forcesSelection(e)) return null;
    const cell = cellAt(term, e);
    if (!cell) return null;
    if (!tip) {
      const osc = oscAt(term, cell.x, cell.y);
      return osc && termLinkTarget(osc) ? osc : null;
    }
    return linkAt(term, cell.x, cell.y, files) === tip ? tip : null;
  };
  let pressed: string | null = null;
  const onDown = (e: MouseEvent) => {
    pressed = claim(e);
    if (!pressed) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const onUp = (e: MouseEvent) => {
    if (!pressed || e.button !== 0) return;
    const link = pressed;
    pressed = null;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (claim(e) === link) openTermLink(link);
  };
  const host = term.element;
  host?.addEventListener('mousedown', onDown, true);
  host?.addEventListener('mouseup', onUp, true);
  return () => {
    host?.removeEventListener('mousedown', onDown, true);
    host?.removeEventListener('mouseup', onUp, true);
    provider.dispose();
    term.options.linkHandler = null;
    onTip(null);
  };
}
