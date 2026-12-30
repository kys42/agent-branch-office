import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isBriefKey } from '../src/shared/card-brief.js';
import { findStepKey, isFindKey } from '../src/shared/conversation-find.js';
import { officeKey } from '../src/shared/office-keys.js';
import { isPaletteKey, shortcutState } from '../src/shared/quick-switch.js';
import {
  isTermHelpKey,
  SHORTCUT_PARTS,
  shortcutLabel,
  shortcutParts,
  shortcutsOf,
  type ShortcutNeed,
  type ShortcutPart,
} from '../src/shared/shortcuts.js';
import { addMenuKey } from '../src/shared/term-add.js';
import { macTermKey, termShortcut } from '../src/shared/term-keys.js';
import { findKey, findKeyLabel } from '../src/shared/term-find.js';
import { managerKey } from '../src/shared/term-list.js';
import { en } from '../src/shared/i18n/locales/en/index.js';
import { ko } from '../src/shared/i18n/locales/ko/index.js';

/** A key press as the browser tells it, on a US keyboard. */
interface Press {
  type: 'keydown';
  key: string;
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}
/** Listed name → [code, what it types, with Shift]. */
const KEYS: Record<string, [code: string, key: string, shifted?: string]> = {
  ...Object.fromEntries(
    [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((c) => [c, [`Key${c}`, c.toLowerCase(), c]]),
  ),
  ...Object.fromEntries(
    [...'0123456789'].map((d, i) => [d, [`Digit${d}`, d, ')!@#$%^&*('.charAt(i)]]),
  ),
  '/': ['Slash', '/', '?'],
  '=': ['Equal', '=', '+'],
  '-': ['Minus', '-', '_'],
  '[': ['BracketLeft', '[', '{'],
  ']': ['BracketRight', ']', '}'],
  ',': ['Comma', ',', '<'],
  '.': ['Period', '.', '>'],
  ';': ['Semicolon', ';', ':'],
  "'": ['Quote', "'", '"'],
  '\\': ['Backslash', '\\', '|'],
  '`': ['Backquote', '`', '~'],
  Space: ['Space', ' '],
  Left: ['ArrowLeft', 'ArrowLeft'],
  Right: ['ArrowRight', 'ArrowRight'],
  Up: ['ArrowUp', 'ArrowUp'],
  Down: ['ArrowDown', 'ArrowDown'],
  Enter: ['Enter', 'Enter'],
  Esc: ['Escape', 'Escape'],
  Tab: ['Tab', 'Tab'],
  Backspace: ['Backspace', 'Backspace'],
  Delete: ['Delete', 'Delete'],
};
const press = (name: string, mods: readonly string[], mac: boolean): Press => {
  const [code, key, shifted] = KEYS[name];
  const shiftKey = mods.includes('Shift');
  return {
    type: 'keydown',
    code,
    key: shiftKey ? (shifted ?? key) : key,
    metaKey: mac && mods.includes('Mod'),
    ctrlKey: mods.includes('Control') || (!mac && mods.includes('Mod')),
    altKey: mods.includes('Alt'),
    shiftKey,
  };
};
const listed = (keys: string, mac: boolean) => {
  if (keys === '?') return press('/', ['Shift'], mac);
  const mods = keys.split('+');
  return press(mods.pop()!, mods, mac);
};
const same = (a: Press, b: Press) =>
  a.code === b.code &&
  a.metaKey === b.metaKey &&
  a.ctrlKey === b.ctrlKey &&
  a.altKey === b.altKey &&
  a.shiftKey === b.shiftKey;

/** What each part's key functions answer to a press: '' when it is not theirs. */
const HANDLERS: Record<ShortcutPart, (e: Press, mac: boolean) => string> = {
  office: (e) => officeKey(e) ?? '',
  anywhere: (e, mac) => (isPaletteKey(e, mac) ? 'switch' : ''),
  card: (e, mac) =>
    isFindKey(e, mac)
      ? 'find'
      : findStepKey(e, mac)
        ? `find ${findStepKey(e, mac)}`
        : isBriefKey(e)
          ? 'brief'
          : '',
  terminal: (e, mac) => {
    if (isTermHelpKey(e, mac)) return 'help';
    if (findKey(e, mac)) return 'find in list';
    if (addMenuKey(e)) return 'add';
    const own = managerKey(e);
    if (own) return JSON.stringify(own);
    // TermChrome reads these two on a Mac only.
    if (!mac) return '';
    const typed = macTermKey(e);
    return typed !== null ? JSON.stringify(typed) : (termShortcut(e) ?? '');
  },
};
/** What each listed key does, by row; '' for one its component reads itself (Enter, Esc, arrows). */
const DOES: Record<string, string[]> = {
  find: ['toggle-find', 'find'],
  findPick: ['', '', ''],
  next: ['next'],
  previous: ['previous'],
  markRead: ['mark-read'],
  zones: ['office', 'lounge', 'archive'],
  zoom: ['fit', 'zoom-in', 'zoom-out'],
  close: [''],
  help: ['help'],
  switchInside: ['switch'],
  switchPick: ['', '', '', ''],
  deskStep: ['', ''],
  deskFold: [''],
  cardFind: ['find'],
  cardFindNext: ['', 'find 1'],
  cardFindPrevious: ['', 'find -1'],
  cardSend: [''],
  cardNewline: [''],
  cardBrief: ['brief'],
  cardClose: [''],
  termNumber: ['{"number":1}', '{"number":9}'],
  termNext: ['{"step":1}', '{"step":1}'],
  termPrevious: ['{"step":-1}', '{"step":-1}'],
  termListFind: ['find in list'],
  termListPick: ['', '', '', ''],
  termNew: ['add'],
  termReopen: ['{"reopen":true}', ''],
  termFind: ['find'],
  termFindStep: ['', '', ''],
  termEdit: ['copy', 'paste', 'select-all'],
  termFont: ['font-bigger', 'font-smaller', 'font-reset'],
  termWord: ['"\\u001bb"', '"\\u001bf"'],
  termLine: ['"\\u0001"', '"\\u0005"'],
  termDeleteWord: ['"\\u001b\x7f"', '"\\u001bd"'],
  termDeleteLine: ['"\\u0015"'],
  termClose: ['{"close":true}'],
  termHelp: ['help'],
};

/**
 * The listed key a press is only another way to type, when it is one: not worth a line of its
 * own, as long as it does the same.
 */
function aliasOf(part: ShortcutPart, e: Press, mac: boolean): Press | null {
  if (part === 'office') {
    // ⌘K and Ctrl+K are one key there, whatever else is held.
    if (e.code === 'KeyK' && (e.metaKey || e.ctrlKey)) return listed('Mod+K', mac);
    // Shift changes no single key but / (listed as ?).
    if (!e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return null;
    return press(
      Object.keys(KEYS).find((name) => KEYS[name][0] === e.code)!,
      [],
      mac,
    );
  }
  // The brief takes ⌘ and Ctrl alike.
  if (part === 'card') return e.code === 'KeyB' ? listed('Shift+Mod+B', mac) : null;
  // ⌘+ typed as ⇧⌘=.
  if (part === 'terminal' && mac && e.code === 'Equal' && e.metaKey) return listed('Mod+=', mac);
  return null;
}
/** Off a Mac the ⌘ keys of the terminal window are the Windows key's: the system has them. */
const systems = (part: ShortcutPart, e: Press, mac: boolean) =>
  part === 'terminal' && !mac && e.metaKey;

const MODS = ['Mod', 'Control', 'Alt', 'Shift', 'Meta'];
function* everyPress(mac: boolean) {
  for (const name of Object.keys(KEYS))
    for (let bits = 0; bits < 1 << MODS.length; bits++) {
      const mods = MODS.filter((_, i) => bits & (1 << i));
      const e = press(name, mods, mac);
      // The Windows key, which `Mod` never is off a Mac.
      if (mods.includes('Meta')) e.metaKey = true;
      yield e;
    }
}
const text = (e: Press) =>
  [e.ctrlKey && '⌃', e.altKey && '⌥', e.shiftKey && '⇧', e.metaKey && '⌘', e.code]
    .filter(Boolean)
    .join('');

for (const mac of [true, false])
  for (const part of SHORTCUT_PARTS) {
    const rows = shortcutsOf(part, { mac });
    const presses = rows.flatMap((row) =>
      row.range
        ? Array.from({ length: 9 }, (_, i) => listed(`Mod+${i + 1}`, mac))
        : row.keys.map((keys) => listed(keys, mac)),
    );

    test(`${part} (${mac ? 'macOS' : 'Windows/Linux'}): every key handled is in the help`, () => {
      const missing = new Set<string>();
      const inHelp = (e: Press) => presses.some((p) => same(p, e));
      for (const e of everyPress(mac)) {
        const does = HANDLERS[part](e, mac);
        if (!does || inHelp(e) || systems(part, e, mac)) continue;
        const as = aliasOf(part, e, mac);
        if (!as || !inHelp(as) || HANDLERS[part](as, mac) !== does)
          missing.add(`${text(e)}: ${does}`);
      }
      assert.deepEqual([...missing], []);
    });

    test(`${part} (${mac ? 'macOS' : 'Windows/Linux'}): every key in the help does what its row says`, () => {
      for (const row of rows) {
        if (row.global) continue;
        // Off a Mac only the rows' last keys are left (`mac` ones come first).
        const does = DOES[row.id].slice(-row.keys.length);
        assert.deepEqual(
          row.keys.map((keys) => HANDLERS[part](listed(keys, mac), mac)),
          does,
          row.id,
        );
      }
    });
  }

// A key read in a component itself is seen by no test above: a new file that reads ⌘, Ctrl or a
// physical key is decided on here, and its key listed in src/shared/shortcuts.ts (or read by a
// function of its own, added to HANDLERS).
test('components that read modifier keys themselves are known', () => {
  const known: Record<string, string> = {
    'src/components/DeskPet.tsx': '←/→ without a modifier: deskStep',
    'src/components/SessionActionsMenu.tsx': 'typing in a menu',
    'src/components/settings/QuickPage.tsx': 'recording a shortcut',
    'src/components/TermManager.tsx': 'Enter without a modifier: termReopen',
    'src/components/TerminalSend.tsx': 'Enter: cardSend (⌘Enter: a box no screen draws now)',
    'src/components/termLinks.ts': '⌘-click, not a key',
    'src/lib/useDockPill.ts': 'arrows on the focused pill',
    'src/lib/useRowPlacement.ts': 'arrows on a focused zone sign',
  };
  const files = ['src/App.tsx'];
  for (const dir of ['src/components', 'src/components/settings', 'src/lib'])
    for (const name of fs.readdirSync(dir)) files.push(path.posix.join(dir, name));
  const readers = files.filter(
    (f) =>
      /\.tsx?$/.test(f) &&
      /\.(metaKey|ctrlKey)\b|\.code (===|!==) '(Key|Digit|Slash|Bracket)/.test(
        fs.readFileSync(f, 'utf8'),
      ),
  );
  assert.deepEqual(readers.sort(), Object.keys(known).sort());
});

test('keys are written as each system writes them', () => {
  const both = (keys: string) => [shortcutLabel(keys, true), shortcutLabel(keys, false)];
  assert.deepEqual(both('Mod+K'), ['⌘K', 'Ctrl+K']);
  assert.deepEqual(both('Shift+Mod+G'), ['⇧⌘G', 'Ctrl+Shift+G']);
  assert.deepEqual(both('Control+Shift+Tab'), ['⌃⇧Tab', 'Ctrl+Shift+Tab']);
  assert.deepEqual(both('Alt+Backspace'), ['⌥⌫', 'Alt+Backspace']);
  assert.deepEqual(both('Mod+='), ['⌘+', 'Ctrl++']);
  assert.deepEqual(both('-'), ['−', '−']);
  assert.deepEqual(both('?'), ['?', '?']);
  // As the list's own button says it.
  for (const mac of [true, false]) {
    const [keys] = shortcutsOf('terminal', { mac }).find((r) => r.id === 'termListFind')!.keys;
    assert.equal(shortcutLabel(keys, mac), findKeyLabel(mac));
  }
  // No ⌘ off a Mac, in any part.
  for (const part of SHORTCUT_PARTS)
    for (const row of shortcutsOf(part, { mac: false }))
      for (const keys of row.keys) assert.doesNotMatch(shortcutLabel(keys, false), /[⌘⌥⌃⇧⌫⌦]/);
});

test('the parts: the one asked for first, and only those this app has', () => {
  const all = { desktop: true, terminal: true };
  assert.deepEqual(shortcutParts(all), ['office', 'anywhere', 'card', 'terminal']);
  assert.deepEqual(shortcutParts({ ...all, first: 'terminal' }), [
    'terminal',
    'office',
    'anywhere',
    'card',
  ]);
  // Windows has no built-in terminal; a browser no global shortcut either.
  assert.deepEqual(shortcutParts({ ...all, terminal: false }), ['office', 'anywhere', 'card']);
  assert.deepEqual(shortcutParts({ desktop: false, terminal: false }), ['office', 'card']);
});

test('what a screen lacks is left out: the brief beta, sending, the person’s own shortcuts', () => {
  const ids = (part: ShortcutPart, ...lacks: ShortcutNeed[]) =>
    shortcutsOf(part, { mac: true, lacks }).map((r) => r.id as string);
  const without = (part: ShortcutPart, lack: ShortcutNeed) =>
    ids(part).filter((id) => !ids(part, lack).includes(id));
  assert.deepEqual(without('card', 'brief'), ['cardBrief']);
  assert.deepEqual(without('card', 'send'), ['cardSend', 'cardNewline']);
  assert.deepEqual(without('anywhere', 'global'), ['quickSwitch', 'nextTodo']);
});

test('every row has words in both languages', () => {
  for (const { app } of [en, ko]) {
    const words = Object.keys(app.help.rows).sort();
    const rows = SHORTCUT_PARTS.flatMap((p) => shortcutsOf(p, { mac: true }).map((r) => r.id));
    assert.deepEqual(words, rows.sort());
    for (const { label } of Object.values(app.help.rows)) assert.ok(label);
  }
});

test('the terminal help key is never one the program needs', () => {
  const slash = (mods: string[], mac: boolean) => isTermHelpKey(press('/', mods, mac), mac);
  assert.equal(slash(['Mod'], true), true);
  assert.equal(slash(['Control', 'Shift'], false), true);
  // `?` and `/` are typed, and Ctrl+/ is the shell's undo.
  for (const mac of [true, false]) {
    assert.equal(slash([], mac), false);
    assert.equal(slash(['Shift'], mac), false);
    assert.equal(slash(['Control'], mac), false);
  }
  const composed = { ...press('/', ['Mod'], true), isComposing: true };
  assert.equal(isTermHelpKey(composed, true), false);
});

test('the terminal help key is the one that types /, wherever a keyboard has it', () => {
  type Typed = [code: string, key: string, shift?: 'Shift'];
  const typed = ([code, key, shift]: Typed, mac: boolean): Press => ({
    ...press('/', [mac ? 'Mod' : 'Control'], mac),
    code,
    key,
    shiftKey: !!shift,
  });
  const opens = (t: Typed, mac: boolean) => isTermHelpKey(typed(t, mac), mac);
  // Another sign where the US keyboard has /: that sign's own key.
  for (const [layout, plain, shifted] of [
    ['German, Nordic, Spanish, Italian', '-', '_'],
    ['French', '!', '§'],
    ['Turkish, Russian', '.', ':'],
    ['Brazilian', ';', ':'],
    ['Canadian French', 'é', 'É'],
    ['Dvorak', 'z', 'Z'],
  ]) {
    assert.equal(opens(['Slash', plain], true), false, layout);
    assert.equal(opens(['Slash', shifted, 'Shift'], false), false, layout);
  }
  // ⌘- there still makes the text smaller.
  assert.equal(termShortcut(typed(['Slash', '-'], true)), 'font-smaller');
  // / where those keyboards have it.
  assert.equal(opens(['IntlRo', '/'], true), true, 'Brazilian');
  assert.equal(opens(['IntlRo', '?', 'Shift'], false), true, 'Brazilian');
  assert.equal(opens(['Digit7', '/', 'Shift'], true), true, 'German');
  assert.equal(opens(['Digit7', '/', 'Shift'], false), true, 'German');
  assert.equal(opens(['BracketLeft', '/'], true), true, 'Dvorak');
  // Korean types / there; a letter of another script says nothing, so the place decides.
  assert.equal(opens(['Slash', '/'], true), true, 'Korean');
  assert.equal(opens(['Slash', 'ظ'], true), true, 'Arabic');
  // ⇧⌘/ is macOS's own (its Help menu), whichever of the two it is said to type.
  assert.equal(opens(['Slash', '?', 'Shift'], true), false);
  assert.equal(opens(['Slash', '/', 'Shift'], true), false);
});

test('a global shortcut: on, off, the other one’s keys, or refused by the system', () => {
  const on = { enabled: true, keys: 'Alt+K' };
  const refused = { failed: true, keys: 'Alt+K' };
  assert.equal(shortcutState(on, null), 'on');
  assert.equal(shortcutState(on, { ...refused, failed: false }), 'on');
  assert.equal(shortcutState(on, refused), 'taken');
  // Told about the keys it had before a change.
  assert.equal(shortcutState({ ...on, keys: 'Alt+J' }, refused), 'on');
  assert.equal(shortcutState(on, refused, true), 'clash');
  assert.equal(shortcutState({ ...on, enabled: false }, refused, true), 'off');
});
