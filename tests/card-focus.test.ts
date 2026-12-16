import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activationSwitchesSpaces,
  cardActivation,
  cardAnchorOutcome,
  cardAnchors,
  cardAnchorYanked,
  cardFocusLine,
  cardFocusLogRolls,
  cardFocusRetry,
  cardMoot,
  cardReadOutcome,
  cardReadsSpaces,
  cardRevealSteals,
  cardShowsFirst,
  type CardFocusState,
} from '../src/shared/card-focus.js';

const base = { steal: true, shownActive: false, visible: true, quiet: false };

test('a card only shown inactive is shown like a fresh card when pressed into', () => {
  assert.equal(cardShowsFirst(base), true);
});

test('a card already shown actively, or not asked for the keys, is not shown again', () => {
  assert.equal(cardShowsFirst({ ...base, shownActive: true }), false);
  assert.equal(cardShowsFirst({ ...base, steal: false }), false);
  assert.equal(cardShowsFirst({ ...base, visible: false }), false);
  assert.equal(cardShowsFirst({ ...base, quiet: true }), false);
});

const state: CardFocusState = {
  window: 7,
  origin: 'restored',
  pin: 'pinned',
  shownActive: true,
  visible: true,
  focused: false,
  focusedWindow: null,
  focusable: true,
  pageFocused: true,
  appActive: false,
  activated: true,
  away: 0,
  showedFirst: true,
};

test('a focus that left no app window key is tried once more', () => {
  assert.equal(cardFocusRetry(state, true, false), true);
});

test('no retry once the card is key in the active app, another app window is, or nobody asked', () => {
  assert.equal(
    cardFocusRetry({ ...state, focused: true, focusedWindow: 7, appActive: true }, true, false),
    false,
  );
  assert.equal(cardFocusRetry({ ...state, focusedWindow: 3 }, true, false), false);
  assert.equal(cardFocusRetry(state, false, false), false);
  assert.equal(cardFocusRetry(state, true, true), false);
  assert.equal(cardFocusRetry({ ...state, visible: false }, true, false), false);
});

test('no retry when the focus took and the person then went to another app', () => {
  assert.equal(cardFocusRetry(state, true, false, true), false);
});

test('a key card in an app that is not active is tried once more (#486)', () => {
  // The cursor blinks in the card, but macOS sends the keys to the app in front.
  const blind = { ...state, focused: true, focusedWindow: 7, appActive: false };
  assert.equal(cardFocusRetry(blind, true, false), true);
  // Once the app is active the key card takes the keys: nothing to try again.
  assert.equal(cardFocusRetry({ ...blind, appActive: true }, true, false), false);
  // Not known yet (no activation event since start): left as the window server has it.
  assert.equal(cardFocusRetry({ ...blind, appActive: null }, true, false), false);
  // The person left, or did not ask: never taken back.
  assert.equal(cardFocusRetry(blind, true, false, true), false);
  assert.equal(cardFocusRetry(blind, false, false), false);
  assert.equal(cardFocusRetry(blind, true, true), false);
});

test('another app window key is the person moving there, even with the app not active', () => {
  assert.equal(
    cardFocusRetry({ ...state, focused: false, focusedWindow: 3, appActive: false }, true, false),
    false,
  );
});

const spaces = {
  platform: 'darwin' as NodeJS.Platform,
  steal: true,
  quiet: false,
  activated: false,
  away: 1,
  appActive: false as boolean | null,
};

test('a card held back only by windows maybe on another Space reads the Spaces again', () => {
  assert.equal(cardReadsSpaces(spaces), true);
  // Not known active yet counts as not active.
  assert.equal(cardReadsSpaces({ ...spaces, appActive: null }), true);
});

test('no Space reading when it could change nothing', () => {
  // Already activated, or already active: the keys reach the card.
  assert.equal(cardReadsSpaces({ ...spaces, activated: true }), false);
  assert.equal(cardReadsSpaces({ ...spaces, appActive: true }), false);
  // Nothing held it back (not asked, or no window away), a quiet run, or not macOS.
  assert.equal(cardReadsSpaces({ ...spaces, steal: false }), false);
  assert.equal(cardReadsSpaces({ ...spaces, away: 0 }), false);
  assert.equal(cardReadsSpaces({ ...spaces, quiet: true }), false);
  assert.equal(cardReadsSpaces({ ...spaces, platform: 'linux' }), false);
  assert.equal(cardReadsSpaces({ ...spaces, platform: 'win32' }), false);
});

test('the retry and its recheck are focus log events', () => {
  for (const event of ['retry', 'recheck'] as const)
    assert.equal(JSON.parse(cardFocusLine(event, 0, state)).event, event);
  assert.equal(JSON.parse(cardFocusLine('recheck', 0, state)).away, 0);
});

test('a focus log line is one JSON line of window state only', () => {
  const line = cardFocusLine('press', Date.UTC(2026, 11, 1), state);
  assert.ok(line.endsWith('\n'));
  assert.equal(line.trim().split('\n').length, 1);
  const parsed = JSON.parse(line);
  assert.equal(parsed.t, '2026-12-01T00:00:00.000Z');
  assert.equal(parsed.event, 'press');
  assert.equal(parsed.origin, 'restored');
  assert.deepEqual(Object.keys(parsed).sort(), ['t', 'event', ...Object.keys(state)].sort());
});

test('the keys line carries the count and window only', () => {
  const parsed = JSON.parse(cardFocusLine('keys', 0, null, { window: 7, keys: 0 }));
  assert.deepEqual(parsed, { t: '1970-01-01T00:00:00.000Z', event: 'keys', window: 7, keys: 0 });
});

test('the focus log starts again past its size', () => {
  assert.equal(cardFocusLogRolls(10), false);
  assert.equal(cardFocusLogRolls(256 * 1024), true);
  assert.equal(cardFocusLogRolls(5, 5), true);
});

test('a card ask says why it no longer stands', () => {
  const stands = { current: true, left: false, otherKey: false, press: true, pointerOn: true };
  assert.equal(cardMoot(stands), null);
  assert.equal(cardMoot({ ...stands, current: false, left: true }), 'asked-again');
  assert.equal(cardMoot({ ...stands, left: true, otherKey: true }), 'left');
  assert.equal(cardMoot({ ...stands, otherKey: true }), 'other-key');
  assert.equal(cardMoot({ ...stands, pointerOn: false }), 'pointer-off');
  // Not a press (a reveal), or not macOS: the pointer does not matter.
  assert.equal(cardMoot({ ...stands, press: false, pointerOn: false }), null);
});

test('a window-server reading says what it did for the card', () => {
  const read = {
    listed: true,
    moot: null,
    appActive: false,
    visible: true,
    activates: true,
  } as const;
  assert.equal(cardReadOutcome(read), 'activated');
  assert.equal(cardReadOutcome({ ...read, appActive: null }), 'activated');
  assert.equal(cardReadOutcome({ ...read, activates: false }), 'away');
  // A failed reading never activates, whatever else holds.
  assert.equal(cardReadOutcome({ ...read, listed: false }), 'unread');
  // A Space change while reading drops the list too: said as the person leaving, not a failure.
  assert.equal(cardReadOutcome({ ...read, listed: false, moot: 'left' }), 'left');
  assert.equal(cardReadOutcome({ ...read, moot: 'pointer-off' }), 'pointer-off');
  assert.equal(cardReadOutcome({ ...read, appActive: true }), 'active');
  assert.equal(cardReadOutcome({ ...read, visible: false }), 'hidden');
});

test('the focus log has a line for a window-server reading, without names', () => {
  const line = cardFocusLine('read', Date.UTC(2026, 11, 7), null, {
    window: 3,
    read: { outcome: 'unread', status: 'timeout', ms: 2001, windows: null },
  });
  assert.deepEqual(JSON.parse(line), {
    t: '2026-12-07T00:00:00.000Z',
    event: 'read',
    window: 3,
    read: { outcome: 'unread', status: 'timeout', ms: 2001, windows: null },
  });
});

// The quick switch (#466): a card chosen from the keyboard takes the keys at once.
const ask = {
  platform: 'darwin' as NodeJS.Platform,
  steal: true,
  quiet: false,
  why: 'switch' as const,
  activates: false,
  appActive: true as boolean | null,
};

test('a keyboard choice keeps the active app active even when an old guess would hold a card back', () => {
  // The switch window had the keys on this Space: the app is in front there, nothing can move.
  assert.equal(cardActivation(ask), 'keep');
  // Nothing on another Space: activated as any card is.
  assert.equal(cardActivation({ ...ask, activates: true }), 'activate');
  assert.equal(cardActivation({ ...ask, activates: true, appActive: false }), 'activate');
});

test('a keyboard choice with the app not active still respects windows on another Space (#386)', () => {
  assert.equal(cardActivation({ ...ask, appActive: false }), 'none');
  assert.equal(cardActivation({ ...ask, appActive: null }), 'none');
});

test('only a keyboard choice keeps the app active: a press or a reveal goes by the Spaces', () => {
  assert.equal(cardActivation({ ...ask, why: 'press' }), 'none');
  assert.equal(cardActivation({ ...ask, why: 'reveal' }), 'none');
  assert.equal(cardActivation({ ...ask, why: null }), 'none');
  assert.equal(cardActivation({ ...ask, why: 'press', activates: true }), 'activate');
});

test('no activation off macOS, without an ask, or in a quiet run', () => {
  assert.equal(cardActivation({ ...ask, platform: 'win32', activates: true }), 'none');
  assert.equal(cardActivation({ ...ask, steal: false }), 'none');
  assert.equal(cardActivation({ ...ask, quiet: true }), 'none');
});

test('the pointer never holds back a keyboard choice: only a press needs it on the card', () => {
  const standing = { current: true, left: false, otherKey: false, pointerOn: false };
  // card-windows.ts passes `press` only for a press: a switch reveal stands with the pointer away.
  assert.equal(cardMoot({ ...standing, press: false }), null);
  assert.equal(cardMoot({ ...standing, press: true }), 'pointer-off');
});

test('a keyboard choice waits for a slow first load unless the person left meanwhile', () => {
  assert.equal(cardRevealSteals({ ms: 1500, keyboard: false, left: false }), true);
  assert.equal(cardRevealSteals({ ms: 2500, keyboard: false, left: false }), false);
  assert.equal(cardRevealSteals({ ms: 2500, keyboard: true, left: false }), true);
  assert.equal(cardRevealSteals({ ms: 9000, keyboard: true, left: false }), true);
  assert.equal(cardRevealSteals({ ms: 2500, keyboard: true, left: true }), false);
  assert.equal(cardRevealSteals({ ms: 11_000, keyboard: true, left: false }), false);
});

test('the focus log names a keyboard choice', () => {
  const line = JSON.parse(cardFocusLine('switch', 0, { ...state, kept: true }, { via: 'switch' }));
  assert.equal(line.event, 'switch');
  assert.equal(line.via, 'switch');
  assert.equal(line.kept, true);
  const read = JSON.parse(
    cardFocusLine('read', 0, null, {
      window: 3,
      via: 'switch',
      switchWindow: true,
      read: { outcome: 'activated', status: 'ok', ms: 80, windows: 4 },
    }),
  );
  assert.deepEqual([read.event, read.via, read.switchWindow], ['read', 'switch', true]);
});

test('the quick switch that asked, still key while the card loads, does not stop a focus retry', () => {
  const pending = { ...state, focused: false, focusedWindow: 99, appActive: true };
  // Another window of the app key: the person moved there.
  assert.equal(cardFocusRetry(pending, true, false, false), false);
  // That window is the switch whose choice this is: retried.
  assert.equal(cardFocusRetry(pending, true, false, false, true), true);
  assert.equal(cardFocusRetry(pending, true, false, true, true), false);
});

// #510: a press into a card (or a keyboard choice) while the app is not active and another of its
// windows may be on another Space activates the app with an anchor on this Space.
test('an explicit ask with the app not active and a window maybe elsewhere is anchored', () => {
  const anchored = { ...ask, anchors: true, appActive: false as boolean | null };
  assert.equal(cardActivation({ ...anchored, why: 'press' }), 'anchor');
  assert.equal(cardActivation({ ...anchored, why: 'switch' }), 'anchor');
  assert.equal(cardActivation({ ...anchored, why: 'press', appActive: null }), 'anchor');
});

test('a reveal or an unasked focus is never anchored: it keeps #386', () => {
  const anchored = { ...ask, anchors: true, appActive: false as boolean | null };
  assert.equal(cardActivation({ ...anchored, why: 'reveal' }), 'none');
  assert.equal(cardActivation({ ...anchored, why: null }), 'none');
  assert.equal(cardActivation({ ...anchored, why: 'press', steal: false }), 'none');
  assert.equal(cardActivation({ ...anchored, why: 'press', quiet: true }), 'none');
  assert.equal(cardActivation({ ...anchored, why: 'press', platform: 'win32' }), 'none');
});

test('no anchor when it is not needed or not allowed', () => {
  // Nothing elsewhere: a plain activation.
  assert.equal(
    cardActivation({ ...ask, why: 'press', activates: true, anchors: true }),
    'activate',
  );
  // The app already active: keys already reach the card (a keyboard choice keeps it).
  assert.equal(cardActivation({ ...ask, why: 'press', anchors: true }), 'none');
  assert.equal(cardActivation({ ...ask, why: 'switch', anchors: true }), 'keep');
  // Anchoring off (after a yank, or not passed): as before.
  assert.equal(cardActivation({ ...ask, why: 'press', appActive: false, anchors: false }), 'none');
  assert.equal(cardActivation({ ...ask, why: 'press', appActive: false }), 'none');
});

test('anchoring is macOS only, never in a quiet run, and stops after a yank', () => {
  assert.equal(cardAnchors({ platform: 'darwin', quiet: false, yanked: false }), true);
  assert.equal(cardAnchors({ platform: 'darwin', quiet: false, yanked: true }), false);
  assert.equal(cardAnchors({ platform: 'darwin', quiet: true, yanked: false }), false);
  assert.equal(cardAnchors({ platform: 'linux', quiet: false, yanked: false }), false);
});

test('a Space change right after an anchored activation is a yank', () => {
  const anchored = { at: 1000, space: 3 };
  assert.equal(cardAnchorYanked(anchored, { at: 1400, space: 4 }), true);
  assert.equal(cardAnchorYanked(anchored, { at: 2500, space: 4 }), true);
  // Later: the person changing Spaces.
  assert.equal(cardAnchorYanked(anchored, { at: 2501, space: 4 }), false);
  assert.equal(cardAnchorYanked(anchored, { at: 1400, space: 3 }), false);
  assert.equal(cardAnchorYanked(null, { at: 1400, space: 4 }), false);
});

test('the focus log names the kinds of windows away and an anchored activation, nothing else', () => {
  const line = JSON.parse(
    cardFocusLine('press', 0, {
      window: 4,
      origin: 'fresh',
      pin: 'off',
      shownActive: true,
      visible: true,
      focused: true,
      focusedWindow: 4,
      focusable: true,
      pageFocused: true,
      appActive: false,
      activated: true,
      away: 2,
      showedFirst: false,
      anchored: true,
      awayKinds: { office: 1, term: 1 },
    }),
  );
  assert.equal(line.anchored, true);
  assert.deepEqual(line.awayKinds, { office: 1, term: 1 });
  const yank = JSON.parse(cardFocusLine('anchor-yank', 0, null, { window: 4 }));
  assert.deepEqual(Object.keys(yank).sort(), ['event', 't', 'window']);
});

test('the app is activated over an anchor only once the window server lists it here', () => {
  const ok = { stands: true, listed: true, onScreen: true };
  assert.equal(cardAnchorOutcome(ok), 'anchored');
  // Over another app's full-screen Space an ordinary window does not join it: not activated.
  assert.equal(cardAnchorOutcome({ ...ok, onScreen: false }), 'elsewhere');
  assert.equal(cardAnchorOutcome({ ...ok, listed: false, onScreen: false }), 'unread');
  assert.equal(cardAnchorOutcome({ ...ok, stands: false }), 'moot');
});

test('macOS set never to switch Spaces on activation: activated even with no anchor here', () => {
  const off = { stands: true, listed: true, onScreen: false, stays: true };
  // Over a full-screen terminal (#510): the anchor cannot join it, yet nothing can move.
  assert.equal(cardAnchorOutcome(off), 'stays');
  assert.equal(cardAnchorOutcome({ ...off, listed: false }), 'stays');
  // The anchor on screen is still the anchor; an ask that no longer stands is still moot.
  assert.equal(cardAnchorOutcome({ ...off, onScreen: true }), 'anchored');
  assert.equal(cardAnchorOutcome({ ...off, stands: false }), 'moot');
  // Switching on (or unknown): as before.
  assert.equal(cardAnchorOutcome({ ...off, stays: false }), 'elsewhere');
});

test('a fresh reading with nothing of the app elsewhere activates, anchor or not', () => {
  const ok = { stands: true, listed: true, onScreen: false, clear: true };
  assert.equal(cardAnchorOutcome(ok), 'clear');
  // The anchor on screen too: still no anchor needed.
  assert.equal(cardAnchorOutcome({ ...ok, onScreen: true }), 'clear');
  // Only a reading says so: none, none of that.
  assert.equal(cardAnchorOutcome({ ...ok, listed: false }), 'unread');
  assert.equal(cardAnchorOutcome({ ...ok, stands: false }), 'moot');
});

test('the Space-switch setting is off only when it reads cleanly as off', () => {
  assert.equal(activationSwitchesSpaces({ failed: false, out: '0\n' }), false);
  assert.equal(activationSwitchesSpaces({ failed: false, out: 'false' }), false);
  assert.equal(activationSwitchesSpaces({ failed: false, out: '1\n' }), true);
  // Unset is the default (on): `defaults read` fails.
  assert.equal(activationSwitchesSpaces({ failed: true, out: '' }), true);
  assert.equal(activationSwitchesSpaces({ failed: false, out: '' }), true);
  assert.equal(activationSwitchesSpaces({ failed: false, out: 'garbage' }), true);
});
