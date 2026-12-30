/**
 * Which of the two office windows is on screen: the desktop dock (pet, row, floor, tiny) and the
 * big office. Unpinned they take turns, as they always did; with the dock's pin on, the dock
 * stays (and comes) beside the big office. Pure: desktop/main.ts asks here and only carries it
 * out, whatever opened or closed a window.
 */
export interface OfficeWindows {
  /** The pin, one for the dock and the big office; kept across restarts (dock.json). */
  pinned: boolean;
  /** The person uses the dock: it comes back when the big office closes. Its hide button ends it. */
  wanted: boolean;
  /**
   * The pin was taken off and the two are to take turns again: the dock steps aside as soon as
   * the big office is in front of the person — at once, or when it comes back from the taskbar
   * or another desktop (Space), however it does.
   */
  yields: boolean;
  /** The dock is on screen now. */
  dock: boolean;
}
export type WindowAsk =
  /** The app started, its big office on screen. */
  | 'start'
  /** The big office opens: from the dock, a card, the tray, the app's icon, a shortcut. */
  | 'open-office'
  /** The same without the dock giving way (a summary notification). */
  | 'open-office-beside'
  /** "Back to the dock" in the big office: the person is done with it. */
  | 'back-to-dock'
  | 'close-office'
  /** A look chosen in the tray or the quick switch: only the dock is asked for. */
  | 'show-dock'
  /** The dock's own hide button. */
  | 'hide-dock'
  | 'pin'
  | 'unpin'
  /** The big office is on the screen the person looks at, brought there by them or the system. */
  | 'office-here';
export interface WindowPlan {
  pinned: boolean;
  wanted: boolean;
  yields: boolean;
  dock: 'show' | 'hide' | 'keep';
  /** Never `show`: whoever opens the big office shows (and focuses) it. */
  office: 'hide' | 'keep';
}

export function planWindows(ask: WindowAsk, now: OfficeWindows): WindowPlan {
  const { pinned, wanted } = now;
  const still: WindowPlan = { pinned, wanted, yields: false, dock: 'keep', office: 'keep' };
  // Already on screen, the dock is left alone: showing it again would reset its mouse handling.
  const beside: WindowPlan = { ...still, wanted: true, dock: now.dock ? 'keep' : 'show' };
  switch (ask) {
    case 'start':
      return pinned ? beside : still;
    case 'open-office':
      return pinned ? beside : { ...still, dock: 'hide' };
    case 'open-office-beside':
      return pinned ? beside : still;
    case 'back-to-dock':
      return { ...still, wanted: true, dock: 'show', office: 'hide' };
    case 'close-office':
      return { ...still, dock: wanted ? 'show' : 'keep', office: 'hide' };
    case 'show-dock':
      return { ...still, wanted: true, dock: 'show', office: pinned ? 'keep' : 'hide' };
    case 'hide-dock':
      // A pin left on would bring back, at the next open, the dock the person just put away.
      return { ...still, pinned: false, wanted: false, dock: 'hide' };
    case 'pin':
      return { ...beside, pinned: true };
    case 'unpin':
      return { ...still, pinned: false, yields: true };
    case 'office-here':
      return { ...still, dock: now.yields ? 'hide' : 'keep' };
  }
}

/**
 * Where a colleague asked for by a shortcut, the quick switch or a notification opens: a card by
 * the dock when the dock is on screen, else the big office. With the dock pinned beside the big
 * office, the office takes it when the person asked from there, or when that colleague's card is
 * already open in it — never the same card twice. Only an office on this desktop (Space): the
 * person is never taken to another one, where the card by the dock opens right here.
 */
export function colleagueOpensIn(at: {
  pinned: boolean;
  dock: boolean;
  /** The big office is on screen, on this desktop. */
  office: boolean;
  /** The big office had the keys when it was asked for. */
  fromOffice: boolean;
  /** That colleague's card is the one open in the big office. */
  openInOffice: boolean;
}): 'card' | 'office' {
  if (!at.dock) return 'office';
  return at.pinned && at.office && (at.fromOffice || at.openInOffice) ? 'office' : 'card';
}
