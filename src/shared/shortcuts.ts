import { composing, type KeyLike } from './term-keys';

/**
 * Every key the app has, for the shortcut help (#577): the big office's `?` and the terminal
 * manager's ⌘/ draw this one list. The keys that have a function of their own (`officeKey`,
 * `managerKey`, `termShortcut`…) are held to it by tests/shortcuts.test.ts: one that is handled
 * and not listed here, or listed and not handled, fails there.
 *
 * Not listed: keys of a focused control that work as they do everywhere (arrows in a menu or on
 * a divider, Tab, Enter on a button).
 */
export type ShortcutPart = 'office' | 'anywhere' | 'card' | 'terminal';
export const SHORTCUT_PARTS: readonly ShortcutPart[] = ['office', 'anywhere', 'card', 'terminal'];

interface Row {
  /**
   * `Modifier+…+Key`: `Mod` is ⌘ on a Mac and Ctrl elsewhere, `Control` is ⌃ on both. The key is
   * the character it types without Shift, or a name (`Enter`, `Left`…).
   */
  keys?: readonly string[];
  /** On a Mac only, drawn before `keys`: the terminals' ⌘ keys are the program's as Ctrl. */
  mac?: readonly string[];
  /** Everywhere but on a Mac. */
  other?: readonly string[];
  /** The first and the last of a run of keys (⌘1 – ⌘9). */
  range?: true;
  /** A global shortcut: its keys are the person's setting. */
  global?: 'quickSwitch' | 'nextTodo';
  /** Shown only where the app has this (`lacks` of `shortcutsOf`). */
  needs?: ShortcutNeed;
}
/**
 * What not every screen with the help has: the session brief beta turned on, sending messages (a
 * browser cannot), and the person's own global shortcuts (the sample office knows only its own).
 */
export type ShortcutNeed = 'brief' | 'send' | 'global';

const LIST = {
  office: {
    find: { keys: ['Mod+K', '/'] },
    findPick: { keys: ['Up', 'Down', 'Enter'] },
    next: { keys: ['J'] },
    previous: { keys: ['K'] },
    markRead: { keys: ['R'] },
    zones: { keys: ['1', '2', '3'] },
    zoom: { keys: ['F', '=', '-'] },
    close: { keys: ['Esc'] },
    help: { keys: ['?'] },
  },
  anywhere: {
    quickSwitch: { global: 'quickSwitch', needs: 'global' },
    nextTodo: { global: 'nextTodo', needs: 'global' },
    switchInside: { keys: ['Mod+K'] },
    switchPick: { keys: ['Up', 'Down', 'Enter', 'Esc'] },
    deskStep: { keys: ['Left', 'Right'] },
    deskFold: { keys: ['Esc'] },
  },
  card: {
    cardFind: { keys: ['Mod+F'] },
    cardFindNext: { keys: ['Enter', 'Mod+G'] },
    cardFindPrevious: { keys: ['Shift+Enter', 'Shift+Mod+G'] },
    cardSend: { keys: ['Enter'], needs: 'send' },
    cardNewline: { keys: ['Shift+Enter'], needs: 'send' },
    cardBrief: { keys: ['Shift+Mod+B'], needs: 'brief' },
    cardClose: { keys: ['Esc'] },
  },
  terminal: {
    termNumber: { mac: ['Mod+1', 'Mod+9'], range: true },
    termNext: { mac: ['Shift+Mod+]'], keys: ['Control+Tab'] },
    termPrevious: { mac: ['Shift+Mod+['], keys: ['Control+Shift+Tab'] },
    termListFind: { mac: ['Mod+P'], other: ['Control+Shift+P'] },
    termListPick: { keys: ['Up', 'Down', 'Enter', 'Esc'] },
    termNew: { mac: ['Mod+N'] },
    termReopen: { mac: ['Mod+R'], keys: ['Enter'] },
    termFind: { mac: ['Mod+F'] },
    termFindStep: { mac: ['Enter', 'Shift+Enter', 'Esc'] },
    termEdit: { mac: ['Mod+C', 'Mod+V', 'Mod+A'] },
    termFont: { mac: ['Mod+=', 'Mod+-', 'Mod+0'] },
    termWord: { mac: ['Alt+Left', 'Alt+Right'] },
    termLine: { mac: ['Mod+Left', 'Mod+Right'] },
    termDeleteWord: { mac: ['Alt+Backspace', 'Alt+Delete'] },
    termDeleteLine: { mac: ['Mod+Backspace'] },
    termClose: { mac: ['Mod+W'] },
    termHelp: { mac: ['Mod+/'], other: ['Control+Shift+/'] },
  },
} as const satisfies Record<ShortcutPart, Record<string, Row>>;

export type ShortcutId = { [P in ShortcutPart]: keyof (typeof LIST)[P] }[ShortcutPart];

export interface Shortcut {
  id: ShortcutId;
  /** Empty for a global shortcut: the setting has them. */
  keys: readonly string[];
  range: boolean;
  global?: 'quickSwitch' | 'nextTodo';
}

/** One part's shortcuts as this system has them, in the order drawn. */
export function shortcutsOf(
  part: ShortcutPart,
  { mac, lacks = [] }: { mac: boolean; lacks?: readonly ShortcutNeed[] },
): Shortcut[] {
  return Object.entries<Row>(LIST[part])
    .map(([id, row]) => ({
      id: id as ShortcutId,
      keys: [...((mac ? row.mac : row.other) ?? []), ...(row.keys ?? [])],
      range: !!row.range,
      global: row.global,
      shown: !row.needs || !lacks.includes(row.needs),
    }))
    .filter((row) => row.shown && (row.global || row.keys.length > 0))
    .map(({ shown: _, ...row }) => row);
}

/**
 * The parts to show, the one asked for first: 어디서나 needs the desktop app, 터미널 창 one that
 * has the built-in terminal (macOS and Linux).
 */
export function shortcutParts(app: {
  first?: ShortcutPart;
  desktop: boolean;
  terminal: boolean;
}): ShortcutPart[] {
  const parts = SHORTCUT_PARTS.filter(
    (p) => (p !== 'anywhere' || app.desktop) && (p !== 'terminal' || app.terminal),
  );
  return [...parts.filter((p) => p === app.first), ...parts.filter((p) => p !== app.first)];
}

const MODIFIERS: Record<string, { mac: string; other: string }> = {
  Control: { mac: '⌃', other: 'Ctrl' },
  Alt: { mac: '⌥', other: 'Alt' },
  Shift: { mac: '⇧', other: 'Shift' },
  Mod: { mac: '⌘', other: 'Ctrl' },
};
const NAMES: Record<string, string> = {
  Left: '←',
  Right: '→',
  Up: '↑',
  Down: '↓',
  // The key people know as +; it needs no Shift here.
  '=': '+',
  '-': '−',
};
const MAC_NAMES: Record<string, string> = { Backspace: '⌫', Delete: '⌦' };

/** How a listed key is shown: ⇧⌘G on a Mac, Ctrl+Shift+G elsewhere. */
export function shortcutLabel(keys: string, mac: boolean): string {
  const tokens = keys.split('+');
  const key = tokens.pop()!;
  const name = NAMES[key] ?? (mac ? MAC_NAMES[key] : undefined) ?? key;
  if (mac) return tokens.map((t) => MODIFIERS[t].mac).join('') + name;
  const names = tokens.map((t) => MODIFIERS[t].other);
  // Ctrl first as Windows writes it.
  names.sort((a, b) => Number(b === 'Ctrl') - Number(a === 'Ctrl'));
  return [...names, name].join('+');
}

/** A sign, a digit or a Latin letter: on this keyboard the key is that one's, wherever it sits. */
const OWN_SIGN = /^[\p{P}\p{S}\p{N}\p{Script=Latin}]$/u;
/**
 * The key that types `/`. It is not always where the US one is: there a German, Nordic, Spanish or
 * Italian keyboard has `-` (⌘- is smaller text, Ctrl+Shift+- the shell's undo). The place counts
 * only when what it typed says nothing (a letter of another script).
 */
const slashKey = (e: KeyLike) =>
  e.key === '/' ||
  e.key === '?' ||
  (e.code === 'Slash' && e.key !== 'Dead' && !OWN_SIGN.test(e.key));

/**
 * The terminal manager's key for the help: ⌘/ on a Mac, Ctrl+Shift+/ elsewhere. A terminal never
 * needs either: ⌘ keys are not sent to the program, and with Ctrl the app's own keys take Shift
 * (Ctrl+/ alone is undo in readline). Plain `?` is always the program's.
 */
export function isTermHelpKey(e: KeyLike, mac: boolean): boolean {
  if ((e.type !== undefined && e.type !== 'keydown') || composing(e) || e.altKey) return false;
  if (!slashKey(e)) return false;
  if (!mac) return e.ctrlKey && e.shiftKey && !e.metaKey;
  // Shift only where `/` itself takes it (⇧7 on a German keyboard): ⇧⌘/ is macOS's own.
  const shifted = e.shiftKey && !(e.key === '/' && e.code !== 'Slash');
  return e.metaKey && !e.ctrlKey && !shifted;
}
