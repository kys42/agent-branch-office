// The app's popup windows (docs/development/POPUP-CARDS.md · 옆에 뜨는 팝업 창): small windows of their
// own that open beside the window they were asked from — the mini terminal, the bookmark reader.
// Pure placement, float and stored-size rules; desktop/popup-windows.ts owns the windows.
import { clampInto, type Rect } from './dock-geometry.js';

export interface WindowSize {
  width: number;
  height: number;
}
const GAP = 8;
const MARGIN = 8;
/** Two windows this close are "on top of each other": the newer one steps aside. */
const NEAR = 24;
const STEP = 32;

/** A remembered window size (e.g. `shell-window-size.json`), or null when not a sane one. */
export function readWindowSize(v: unknown, min: WindowSize): WindowSize | null {
  const p = v as { width?: unknown; height?: unknown } | null;
  const ok = (n: unknown, least: number) =>
    typeof n === 'number' && Number.isFinite(n) && n >= least && n <= 4000;
  return p && ok(p.width, min.width) && ok(p.height, min.height)
    ? { width: Math.round(p.width as number), height: Math.round(p.height as number) }
    : null;
}

/**
 * Where a popup window opens for the window it was asked from (`anchor`, screen coordinates):
 * to its right when there is room, else to its left, else above or below it (a wide, short row),
 * else just inside its right edge (a big window that fills the screen). Top-aligned with the
 * anchor, always inside the work area, and stepped aside (diagonally) from the same kind's
 * windows already there.
 */
export function popupWindowBounds(
  anchor: Rect,
  area: Rect,
  size: WindowSize,
  occupied: Rect[] = [],
): Rect {
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  let base: Rect;
  if (anchor.x + anchor.width + GAP + width <= right)
    base = { x: anchor.x + anchor.width + GAP, y: anchor.y, width, height };
  else if (anchor.x - GAP - width >= area.x)
    base = { x: anchor.x - GAP - width, y: anchor.y, width, height };
  else if (anchor.y - GAP - height >= area.y)
    base = { x: anchor.x + anchor.width - width, y: anchor.y - GAP - height, width, height };
  else if (anchor.y + anchor.height + GAP + height <= bottom)
    base = { x: anchor.x + anchor.width - width, y: anchor.y + anchor.height + GAP, width, height };
  else
    base = {
      x: anchor.x + anchor.width - width - MARGIN,
      y: anchor.y + Math.min(48, Math.max(0, anchor.height - height)),
      width,
      height,
    };
  return stepAside(clampInto(base, area), area, occupied) ?? clampInto(base, area);
}

/**
 * `base` stepped away from the same kind's windows already there, trying each diagonal (at an
 * edge one direction clamps back onto the same spot, another still has room), and only to a
 * spot `ok` accepts. Null when there is none.
 */
function stepAside(
  base: Rect,
  area: Rect,
  occupied: Rect[],
  ok: (r: Rect) => boolean = () => true,
): Rect | null {
  const free = (r: Rect) =>
    !occupied.some((o) => Math.abs(o.x - r.x) < NEAR && Math.abs(o.y - r.y) < NEAR);
  for (let step = 0; step <= occupied.length; step++)
    for (const [dx, dy] of [
      [-1, 1],
      [1, 1],
      [-1, -1],
      [1, -1],
    ]) {
      const next = clampInto(
        { ...base, x: base.x + dx * step * STEP, y: base.y + dy * step * STEP },
        area,
      );
      if (free(next) && ok(next)) return next;
    }
  return ok(base) ? base : null;
}

/**
 * The size a popup window remembers for later windows after a resize: only one the person made.
 * A move the app makes itself (kept clear of its opener, back inside a display) first records
 * its new size as `placed`, so a window narrowed to fit beside a card never narrows the next
 * ones (#523). Null: nothing to remember.
 */
export function popupResizeToRemember(placed: WindowSize, now: WindowSize): WindowSize | null {
  return now.width === placed.width && now.height === placed.height
    ? null
    : { width: now.width, height: now.height };
}

/**
 * Who opened a terminal window, read when it was asked for (before any lookup), not whatever has
 * the focus once the window opens (#523): `asked`, the window in front then (none: `fallback`,
 * the big office). Only a request in the foreground may put that opener away when the new
 * window could only sit under it; an inactive one (a view put back after a daemon handover)
 * never puts anything away.
 */
export function popupOpener<W>(
  asked: W | null,
  fallback: W,
  inactive: boolean,
): { from: W; putAway: W | null } {
  return { from: asked ?? fallback, putAway: inactive ? null : asked };
}

/** Whether two rectangles share any area (touching edges do not). */
export function rectsOverlap(a: Rect, b: Rect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Where a popup opens when it must not sit under the window it was opened from (#523): an
 * ordinary window opened from a floating one (a preview card stays up while its terminal has the
 * focus) would be covered where they overlap — its header buttons, a sheet in it. First the usual
 * spot (`popupWindowBounds`) when it is clear of the opener; else beside it on its display,
 * shrunk down to at most `min` on the side with the most room; else on another display
 * (`others`, nearest first); else the usual spot, said to overlap (`covered`), so the caller
 * can put a passing preview card away. `avoid` false: just the usual spot.
 */
export function popupPlacement(
  anchor: Rect,
  area: Rect,
  size: WindowSize,
  options: {
    min: WindowSize;
    occupied?: Rect[];
    avoid?: boolean;
    others?: Rect[];
  },
): { bounds: Rect; covered: boolean } {
  const occupied = options.occupied ?? [];
  const usual = popupWindowBounds(anchor, area, size, occupied);
  if (!options.avoid || !rectsOverlap(usual, anchor)) return { bounds: usual, covered: false };
  const clear = (r: Rect) => !rectsOverlap(r, anchor);
  // Beside it, as large as each side allows (never below the window's minimum).
  const right = area.x + area.width;
  const bottom = area.y + area.height;
  const height = Math.min(size.height, area.height);
  const width = Math.min(size.width, area.width);
  const sides: Rect[] = [
    {
      x: anchor.x + anchor.width + GAP,
      y: anchor.y,
      width: right - (anchor.x + anchor.width + GAP),
      height,
    },
    { x: area.x, y: anchor.y, width: anchor.x - GAP - area.x, height },
    { x: anchor.x, y: area.y, width, height: anchor.y - GAP - area.y },
    {
      x: anchor.x,
      y: anchor.y + anchor.height + GAP,
      width,
      height: bottom - (anchor.y + anchor.height + GAP),
    },
  ]
    .map((r, i) => {
      const w = Math.min(size.width, r.width);
      const h = Math.min(size.height, r.height);
      // To the left: flush against the opener, not the screen's edge.
      const x = i === 1 ? anchor.x - GAP - w : r.x;
      // Above: flush against the opener.
      const y = i === 2 ? anchor.y - GAP - h : r.y;
      return { x, y, width: w, height: h };
    })
    .filter((r) => r.width >= options.min.width && r.height >= options.min.height)
    .sort((a, b) => b.width * b.height - a.width * a.height);
  for (const side of sides) {
    const spot = stepAside(clampInto(side, area), area, occupied, clear);
    if (spot) return { bounds: spot, covered: false };
  }
  // Another display: the usual spot there (the opener is not on it).
  const centre = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const from = centre(anchor);
  const others = [...(options.others ?? [])].sort((a, b) => {
    const ca = centre(a);
    const cb = centre(b);
    return Math.hypot(ca.x - from.x, ca.y - from.y) - Math.hypot(cb.x - from.x, cb.y - from.y);
  });
  for (const other of others) {
    const spot = popupWindowBounds(anchor, other, size, occupied);
    if (clear(spot)) return { bounds: spot, covered: false };
  }
  return { bounds: usual, covered: true };
}

/**
 * Whether a popup floats over other apps: only beside a window that floats itself (a preview
 * card, a card pinned on top, the desk dock, a popup set on top). The big office, a plain pinned
 * card or an ordinary popup give an ordinary one. The person can then set it on top or back.
 */
export function popupFloats(opener: { main: boolean; alwaysOnTop: boolean }) {
  return !opener.main && opener.alwaysOnTop;
}

/**
 * How a window is layered: a floating window sits at the preview cards' level, on every Space and
 * over full-screen apps; an ordinary one is a plain window other windows may cover. Quiet runs
 * layer for real too: their windows are invisible and click-through (desktop/quiet.ts).
 */
export function floatLayer(float: boolean) {
  return { alwaysOnTop: float, level: 'pop-up-menu' as const, allSpaces: float };
}

/**
 * Whether an open popup floats now (#523): the person's own on-top choice (its header toggle),
 * else what its openers asked — but only for a kind that follows its opener. Every popup kind
 * follows it except the built-in terminal's windows, which do only with 'Keep terminal windows
 * above other windows' on (`termFollowsOpener`).
 */
export function popupLayerFloats(
  e: { own: boolean; opener: boolean },
  followOpener: boolean,
): boolean {
  return e.own || (followOpener && e.opener);
}

/**
 * What decides a popup's layer: `own`, the person set it on top with its header toggle (and has
 * not set it back since); `opener`, a floating window opened it or asked for it again since the
 * person last chose. `float` is what it is now (`popupLayerFloats`).
 */
export interface PopupLayer {
  own: boolean;
  opener: boolean;
  float: boolean;
}
/**
 * What happens to a popup's layer (desktop/popup-windows.ts): `open`, made for an opener that
 * floats or not; `reopen`, asked for again (a floating opener floats it again, otherwise it keeps
 * what it has, the person's choice included); `toggle`, its header toggle; `relayer`, whether
 * its kind follows its opener changed (a float only its openers gave goes, or comes back).
 */
export type PopupLayerEvent =
  | { type: 'open'; opener: boolean }
  | { type: 'reopen'; opener: boolean }
  | { type: 'toggle'; on: boolean }
  | { type: 'relayer' };

/** A popup's layer after `event`, for a kind that follows its opener or not (`followOpener`). */
export function popupLayerStep(
  layer: PopupLayer | null,
  event: PopupLayerEvent,
  followOpener: boolean,
): PopupLayer {
  const was = layer ?? { own: false, opener: false, float: false };
  let next: { own: boolean; opener: boolean };
  if (event.type === 'open') next = { own: false, opener: event.opener };
  else if (event.type === 'reopen') next = { own: was.own, opener: was.opener || event.opener };
  else if (event.type === 'toggle') next = { own: event.on, opener: false };
  else next = { own: was.own, opener: was.opener };
  return { ...next, float: popupLayerFloats(next, followOpener) };
}

/**
 * Whether the built-in terminal's windows (the terminal manager, a session's own window) float
 * like the window they were opened from (#523). Missing or off: they are ordinary windows (not
 * on top, this Space only), whatever opened them.
 */
export function termFollowsOpener(prefs?: { builtinTerminalOnTop?: boolean } | null): boolean {
  return prefs?.builtinTerminalOnTop === true;
}

/**
 * What opening a keyed popup does: brings the open window with that key forward, or makes a
 * new one — closing the oldest first when `max` are already open.
 */
export function popupOpenPlan<E extends { key: string }>(
  open: E[],
  key: string,
  max: number,
): { focus: E } | { create: true; evict?: E } {
  const same = open.find((e) => e.key === key);
  if (same) return { focus: same };
  return open.length >= max ? { create: true, evict: open[0] } : { create: true };
}
