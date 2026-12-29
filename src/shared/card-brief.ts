import { CARD_MIN, clampInto, type Rect } from './dock-geometry.js';
import type { KeyLike } from './term-keys.js';

/**
 * The session brief (#462) opened from a card popup (#500). The card window grows outward by the
 * panel's width so the chat keeps its exact spot and size on screen, the way a side pane opens
 * beside a chat: to the left when the work area has room there, else to the right. Only when
 * neither side has room does the panel lie over the card's left side as before (`over`).
 *
 * Pure: the desktop app places the window with these, the card page only draws what they chose.
 */
export type CardBriefSide = 'left' | 'right' | 'over';
export interface CardBrief {
  side: CardBriefSide;
  /** The panel's width in pixels (`BRIEF_WIDTH` limits). */
  width: number;
}
/** The panel's width limits, and its first width in a card (`drawer`) or the big office. */
export const BRIEF_WIDTH = { min: 260, max: 480, beside: 340, drawer: 300 } as const;
/** The gap between the panel and the card when it opens beside it (part of the panel's width). */
export const CARD_BRIEF_GAP = 6;

export function clampBriefWidth(width: unknown, fallback: number = BRIEF_WIDTH.drawer) {
  return typeof width === 'number' && Number.isFinite(width)
    ? Math.round(Math.min(BRIEF_WIDTH.max, Math.max(BRIEF_WIDTH.min, width)))
    : fallback;
}

/**
 * Where a card window goes when its brief opens: `chat` is the card as it is now, `area` the work
 * area of its display. `prefer` keeps the side the panel is already on while it still fits (a
 * width change), so the panel never jumps across the card. `placeable: false` where the app
 * cannot know or set where its windows are (`cardBriefPlaceable`): always over the card.
 */
export function cardBriefOpen(
  chat: Rect,
  area: Rect,
  width: number,
  prefer?: CardBriefSide,
  placeable = true,
): { bounds: Rect; brief: CardBrief } {
  const w = clampBriefWidth(width);
  const left = placeable && chat.x - w >= area.x;
  const right = placeable && chat.x + chat.width + w <= area.x + area.width;
  const side: CardBriefSide =
    prefer === 'right' && right ? 'right' : left ? 'left' : right ? 'right' : 'over';
  const bounds =
    side === 'left'
      ? { ...chat, x: chat.x - w, width: chat.width + w }
      : side === 'right'
        ? { ...chat, width: chat.width + w }
        : { ...chat };
  return { bounds, brief: { side, width: w } };
}

/** The card's own part of a window whose brief is open beside it: what the window shrinks back to. */
export function cardBriefChat(bounds: Rect, brief: CardBrief | null | undefined): Rect {
  if (!brief || brief.side === 'over') return { ...bounds };
  const width = Math.max(CARD_MIN.width, bounds.width - brief.width);
  return brief.side === 'left'
    ? { ...bounds, x: bounds.x + bounds.width - width, width }
    : { ...bounds, width };
}

/**
 * The panel's width changed while open: the card stays where it is, the outer edge moves. The side
 * is kept while it fits; otherwise it is placed afresh (`cardBriefOpen`).
 */
export function cardBriefResize(
  bounds: Rect,
  brief: CardBrief,
  width: number,
  area: Rect,
  placeable = true,
) {
  return cardBriefOpen(cardBriefChat(bounds, brief), area, width, brief.side, placeable);
}

/**
 * A window with its brief fitted onto `area` (a restored card, a display that changed): the card
 * is fitted first, then its brief placed afresh beside it, over it when no side has room.
 */
export function cardBriefFit(bounds: Rect, brief: CardBrief, area: Rect, placeable = true) {
  const chat = clampInto(cardBriefChat(bounds, brief), area);
  return cardBriefOpen(chat, area, brief.width, brief.side, placeable);
}

/**
 * Whether the app can grow a card window beside the card: it must know where the window is on
 * screen and be let to move it. Native Wayland gives neither (a window sees itself at 0,0 and the
 * compositor places it), so there the brief lies over the card; X11 (also XWayland), macOS and
 * Windows can.
 */
export function cardBriefPlaceable(
  platform: string,
  env: { WAYLAND_DISPLAY?: string; XDG_SESSION_TYPE?: string },
  ozone: string,
) {
  if (platform !== 'linux') return true;
  if (ozone === 'x11') return true;
  if (ozone === 'wayland') return false;
  return !env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'wayland';
}

/**
 * The window around `chat` with `brief` on the side it names, wherever that is (no screen asked):
 * a saved spot kept for a display that is missing now.
 */
export function cardBriefAround(chat: Rect, brief: CardBrief | null | undefined): Rect {
  if (!brief || brief.side === 'over') return { ...chat };
  return brief.side === 'left'
    ? { ...chat, x: chat.x - brief.width, width: chat.width + brief.width }
    : { ...chat, width: chat.width + brief.width };
}

/** Whether two rectangles are the same. */
export const sameRect = (a: Rect, b: Rect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** The smallest the window may be made while the brief is open beside the card. */
export function cardBriefMinWidth(brief: CardBrief | null | undefined) {
  return CARD_MIN.width + (brief && brief.side !== 'over' ? brief.width : 0);
}

/** The width of the window the panel takes beside the card (none when it lies over it). */
export function cardBriefAside(brief: CardBrief | null | undefined) {
  return brief && brief.side !== 'over' ? brief.width : 0;
}

/** A saved or sent brief state; anything malformed is none. */
export function readCardBrief(raw: unknown): CardBrief | null {
  const b = raw as { side?: unknown; width?: unknown } | null;
  if (!b || (b.side !== 'left' && b.side !== 'right' && b.side !== 'over')) return null;
  if (typeof b.width !== 'number' || !Number.isFinite(b.width)) return null;
  return { side: b.side, width: clampBriefWidth(b.width) };
}

/** ⌘⇧B / Ctrl+Shift+B: the brief panel of the card shown. By the physical key too (Korean: ㅠ). */
export const isBriefKey = (e: KeyLike) =>
  (e.key.toLowerCase() === 'b' || e.code === 'KeyB') &&
  e.shiftKey &&
  (e.metaKey || e.ctrlKey) &&
  !e.altKey;
