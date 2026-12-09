import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';
import { BRIEF_WIDTH, clampBriefWidth, type CardBrief } from '../shared/card-brief';

/**
 * Whether the session brief side panel (#462) is open and how wide it is, per kind of window:
 * the big office (`beside`, a column left of the card) and the card popup (`drawer`). Remembered
 * in localStorage (a per-viewer convenience) and shared by every component of the window, so the
 * card header's button and the panel agree.
 *
 * A desktop card window is different (#500): opening the brief there grows the window beside the
 * card, so the desktop app keeps, per window, whether it is open, on which side and how wide
 * (`CardWindowState.brief`); the card page only asks (`api.cardBrief`) and draws what it is told.
 */
export type BriefPlacement = 'beside' | 'drawer';
export interface BriefPanelState {
  open: boolean;
  width: number;
}
export { BRIEF_WIDTH };
const KEY = 'office:brief-panel:v1';
type Saved = Partial<Record<BriefPlacement, Partial<BriefPanelState>>>;
const listeners = new Set<() => void>();
let saved: Saved | null = null;
function load(): Saved {
  if (saved) return saved;
  try {
    saved = (JSON.parse(localStorage.getItem(KEY) || '{}') as Saved) ?? {};
  } catch {
    saved = {};
  }
  return saved;
}
const clampWidth = clampBriefWidth;
/**
 * The desktop app places the card window's brief (`setCardBrief`): closed until it says otherwise.
 * Only the card popup draws the `drawer` placement, so a desktop bridge that can place the brief
 * means this is such a window whenever that placement is asked for.
 */
let card: { brief: CardBrief | null; beside: boolean } | null = api.cardBrief
  ? { brief: null, beside: true }
  : null;
/** The desktop card window's brief as the desktop app placed it (DockCard feeds it in). */
export function setCardBrief(brief: CardBrief | null, beside = true) {
  const same =
    card &&
    card.beside === beside &&
    card.brief?.side === brief?.side &&
    card.brief?.width === brief?.width;
  card = { brief, beside };
  if (!same) for (const l of listeners) l();
}
/** The desktop card's brief: open beside it, over it, or closed. Null outside a desktop card. */
export function cardBrief(): CardBrief | null | undefined {
  return card ? card.brief : undefined;
}
/** Asks the desktop app to open (at `width`) or close this card window's brief. */
function askCard(open: boolean, width: number) {
  void api.cardBrief?.({ open, width: clampWidth(width, BRIEF_WIDTH.drawer) }).catch(() => {});
}
const inCard = (placement: BriefPlacement) => placement === 'drawer' && !!card && !!api.cardBrief;
/** The state with defaults: closed unless the person opened it (or it starts open by setting). */
export function briefPanelState(placement: BriefPlacement, startOpen: boolean): BriefPanelState {
  const s = load()[placement] ?? {};
  if (inCard(placement)) {
    const brief = card!.brief;
    return { open: !!brief, width: brief?.width ?? clampWidth(s.width, BRIEF_WIDTH.drawer) };
  }
  return {
    open: typeof s.open === 'boolean' ? s.open : startOpen,
    width: clampWidth(s.width, BRIEF_WIDTH[placement]),
  };
}
export function setBriefPanel(placement: BriefPlacement, patch: Partial<BriefPanelState>) {
  if (inCard(placement)) {
    const now = briefPanelState(placement, false);
    const open = patch.open ?? now.open;
    const width = patch.width ?? now.width;
    // The width is still the person's default for the next card's brief.
    if (patch.width !== undefined) remember(placement, { width: clampWidth(width, now.width) });
    askCard(open, width);
    return;
  }
  remember(placement, patch);
}
function remember(placement: BriefPlacement, patch: Partial<BriefPanelState>) {
  const all = load();
  saved = { ...all, [placement]: { ...all[placement], ...patch } };
  try {
    localStorage.setItem(KEY, JSON.stringify(saved));
  } catch {
    /* remembering is a convenience */
  }
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    saved = null;
    l();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
};
/** The panel's state in this window, and a toggle. `active`: the beta is on for this card. */
export function useBriefPanel(placement: BriefPlacement, startOpen: boolean, active: boolean) {
  const raw = useSyncExternalStore(subscribe, () =>
    JSON.stringify([load()[placement] ?? null, inCard(placement) ? card : null]),
  );
  void raw;
  const state = briefPanelState(placement, startOpen);
  const side = inCard(placement) ? (card!.brief?.side ?? null) : null;
  /** In a desktop card: whether it can open beside the card here at all. */
  const beside = inCard(placement) ? card!.beside : true;
  const toggle = () => setBriefPanel(placement, { open: !state.open });
  // ⌘⇧B / Ctrl+Shift+B opens and closes the panel while a card with a brief is shown.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'b' || !e.shiftKey || !(e.metaKey || e.ctrlKey) || e.altKey)
        return;
      e.preventDefault();
      setBriefPanel(placement, { open: !briefPanelState(placement, startOpen).open });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, placement, startOpen]);
  return {
    ...state,
    /** In a desktop card: beside it (`left`/`right`, the window grew) or over it; else null. */
    side,
    beside,
    toggle,
    setWidth: (width: number) => setBriefPanel(placement, { width }),
  };
}
