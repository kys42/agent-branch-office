/**
 * Widths of the big office's left menu and right column, and of the terminal manager's list
 * (#573), as the person dragged them, fitted to the window as it is now: the office (the terminal)
 * keeps its room however the window or the menu changes.
 * The office's defaults follow tokens.css (wide windows and ≤1180px ones).
 */
export const PANEL = {
  sideMin: 180,
  sideMax: 360,
  dockMin: 300,
  dockMax: 760,
  /** Room the office keeps between the columns. */
  stageMin: 480,
  /** Narrower windows float the card over the office (and phones stack): no dragged widths. */
  resizeFrom: 1101,
} as const;

/** The terminal manager's list. */
export const TERM_LIST = {
  min: 200,
  width: 248,
  max: 480,
  /** Room the terminal keeps beside it: about 50 columns. */
  viewMin: 360,
} as const;

export interface PanelWidths {
  side?: number;
  dock?: number;
  /** The terminal manager's list. */
  terms?: number;
}

/**
 * Whose widths a window draws, and where it says when they were last dragged: the big office and
 * the terminal manager keep theirs in one place, and neither overwrites the other's.
 */
export const PANEL_OWNERS = {
  office: { widths: ['side', 'dock'], at: 'at' },
  terms: { widths: ['terms'], at: 'termsAt' },
} as const;
export type PanelOwner = keyof typeof PANEL_OWNERS;

/** Where the dragged widths are kept (with when each owner's were last dragged). */
export const PANEL_WIDTHS_KEY = 'office:panel-widths';

function stored(raw: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** When the owner's saved widths were dragged (0: unknown, saved before #228). */
export function readWidthsAt(raw: string | null, owner: PanelOwner = 'office'): number {
  const at = stored(raw)[PANEL_OWNERS[owner].at];
  return typeof at === 'number' && Number.isFinite(at) ? at : 0;
}

/** What to keep once this owner's widths changed: the other's as they are stored now. */
export function writeWidths(
  raw: string | null,
  owner: PanelOwner,
  widths: PanelWidths,
  at: number,
): string {
  const { widths: own, at: when } = PANEL_OWNERS[owner];
  return JSON.stringify({
    ...stored(raw),
    ...Object.fromEntries(own.map((key) => [key, widths[key]])),
    [when]: at || undefined,
  });
}

/** Saved widths, with anything that is not a sensible number left out. */
export function readWidths(raw: string | null): PanelWidths {
  const { side, dock, terms } = stored(raw);
  const ok = (n: unknown, min: number, max: number) =>
    typeof n === 'number' && Number.isFinite(n) ? clamp(n, min, max) : undefined;
  const out: PanelWidths = {};
  const s = ok(side, PANEL.sideMin, PANEL.sideMax);
  const d = ok(dock, PANEL.dockMin, PANEL.dockMax);
  if (s !== undefined) out.side = s;
  if (d !== undefined) out.dock = d;
  const t = ok(terms, TERM_LIST.min, TERM_LIST.max);
  if (t !== undefined) out.terms = t;
  return out;
}

export function defaultSide(viewport: number) {
  return viewport <= 1180 ? 200 : 224;
}
export function defaultDock(viewport: number) {
  return viewport <= 1180 ? 330 : Math.round(clamp(viewport * 0.25, 330, 380));
}

/**
 * The widths to draw: the saved ones (or the defaults) shrunk until the office keeps its room.
 * `sidebar`/`dock` say whether those columns are shown now. `css` holds only what overrides the
 * stylesheet: nothing below `resizeFrom`, where the responsive layout takes over.
 */
export function fitPanels(
  saved: PanelWidths,
  viewport: number,
  shown: { sidebar: boolean; dock: boolean },
) {
  const side0 = shown.sidebar
    ? clamp(saved.side ?? defaultSide(viewport), PANEL.sideMin, PANEL.sideMax)
    : 0;
  const dock0 = shown.dock
    ? clamp(saved.dock ?? defaultDock(viewport), PANEL.dockMin, PANEL.dockMax)
    : 0;
  const dockMax = Math.max(
    PANEL.dockMin,
    Math.min(PANEL.dockMax, viewport - side0 - PANEL.stageMin),
  );
  const dock = Math.min(dock0, dockMax);
  const sideMax = Math.max(
    PANEL.sideMin,
    Math.min(PANEL.sideMax, viewport - dock - PANEL.stageMin),
  );
  const side = Math.min(side0, sideMax);
  const css: PanelWidths = {};
  if (viewport >= PANEL.resizeFrom) {
    if (saved.side !== undefined && shown.sidebar) css.side = side;
    if (saved.dock !== undefined && shown.dock) css.dock = dock;
  }
  return { side, dock, sideMax, dockMax, css };
}

/** The terminal manager's list as wide as the window allows now, and the most it can be. */
export function fitTermList(saved: number | undefined, viewport: number) {
  const max = Math.round(
    Math.max(TERM_LIST.min, Math.min(TERM_LIST.max, viewport - TERM_LIST.viewMin)),
  );
  return { width: clamp(saved ?? TERM_LIST.width, TERM_LIST.min, max), max };
}

function clamp(n: number, min: number, max: number) {
  return Math.round(Math.min(Math.max(n, min), max));
}
