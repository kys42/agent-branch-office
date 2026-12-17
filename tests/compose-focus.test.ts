import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPOSE_LAPSE_MS,
  COMPOSE_SETTLE_MS,
  composeCaret,
  composeFocusStep,
  composeKeyActs,
} from '../src/shared/compose-focus.js';

const ask = {
  box: true,
  caret: 'idle' as const,
  taken: false,
  acted: false,
  ms: 0,
  settledMs: null,
};

test('a card opened to write waits for its chat box, then puts the caret in it', () => {
  assert.equal(composeFocusStep({ ...ask, box: false }), 'wait');
  assert.equal(composeFocusStep(ask), 'focus');
});

test('the first take moves the caret from anywhere, as the quick switch asked', () => {
  assert.equal(composeFocusStep({ ...ask, caret: 'control' }), 'focus');
});

test('the caret moved off the box by nobody in particular goes back while the card settles', () => {
  // The card focusing itself as it opens after the box took the caret (a late first load).
  assert.equal(composeFocusStep({ ...ask, taken: true, caret: 'idle', ms: 300 }), 'focus');
  // In the box: nothing to do until it has settled there.
  assert.equal(composeFocusStep({ ...ask, taken: true, caret: 'box', settledMs: 200 }), 'wait');
  // In the box, the window not yet in front (it gets the keys later): still watched.
  assert.equal(composeFocusStep({ ...ask, taken: true, caret: 'box', ms: 5000 }), 'wait');
});

test('the ask is over once the box has had the caret with the window in front for a while', () => {
  assert.equal(
    composeFocusStep({ ...ask, taken: true, caret: 'box', settledMs: COMPOSE_SETTLE_MS }),
    'done',
  );
});

test('the person pressing or typing ends the ask: the caret is theirs', () => {
  assert.equal(composeFocusStep({ ...ask, acted: true }), 'done');
  assert.equal(composeFocusStep({ ...ask, taken: true, caret: 'idle', acted: true }), 'done');
});

test('another control taking the caret after the box had it is left alone', () => {
  assert.equal(composeFocusStep({ ...ask, taken: true, caret: 'control' }), 'done');
});

test('a colleague with no chat box: the ask lapses rather than waiting for the next box', () => {
  assert.equal(composeFocusStep({ ...ask, box: false, ms: COMPOSE_LAPSE_MS - 1 }), 'wait');
  assert.equal(composeFocusStep({ ...ask, box: false, ms: COMPOSE_LAPSE_MS }), 'done');
});

const typed = { taken: true, caret: 'box' as const };

test('a key held from the choice (Enter repeating) is not the person acting', () => {
  assert.equal(composeKeyActs({ key: 'Enter', repeat: true }, typed), false);
  assert.equal(composeKeyActs({ key: 'a', repeat: true }, typed), false);
  assert.equal(composeKeyActs({ key: 'Enter' }, typed), true);
});

test('a modifier still held from the shortcut is not the person acting', () => {
  for (const key of ['Meta', 'Alt', 'Control', 'Shift'])
    assert.equal(composeKeyActs({ key }, typed), false);
  for (const key of ['a', 'Enter', 'Escape', 'Tab', 'ㅎ', 'Process'])
    assert.equal(composeKeyActs({ key }, typed), true);
});

test('typing while the card still loads keeps the ask: the box gets the caret once there', () => {
  const loading = { taken: false, caret: 'idle' as const };
  for (const key of ['a', 'ㅎ', ' ', 'Process', 'Dead'])
    assert.equal(composeKeyActs({ key }, loading), false);
  // Moving about (Tab, arrows) or leaving (Esc) is the person's choice all the same.
  for (const key of ['Tab', 'Escape', 'ArrowDown', 'Enter'])
    assert.equal(composeKeyActs({ key }, loading), true);
  // Typing into another field, or once the box had the caret, is theirs too.
  assert.equal(composeKeyActs({ key: 'a' }, { taken: false, caret: 'control' }), true);
  assert.equal(composeKeyActs({ key: 'a' }, { taken: true, caret: 'idle' }), true);
});

/** A stand-in element: what it matches by itself, and which layer it sits in. */
const el = (own: string[] = [], layer = false) => ({
  matches: (selector: string) => own.some((s) => selector.split(', ').includes(s)),
  closest: (selector: string) => (layer && selector.includes('role="dialog"') ? {} : null),
});

test('the caret on the page or on the card itself is nowhere in particular', () => {
  const box = el(['textarea']);
  const body = el();
  const root = el();
  const page = { box, body, root };
  assert.equal(composeCaret(box, page), 'box');
  assert.equal(composeCaret(null, page), 'idle');
  assert.equal(composeCaret(body, page), 'idle');
  assert.equal(composeCaret(root, page), 'idle');
  // The card's panel (`tabindex="-1"`), focused as the card opens.
  assert.equal(composeCaret(el(), page), 'idle');
});

test("a field, a button, or a dialog taking the keys is someone's purpose", () => {
  const page = { box: el(['textarea']), body: el(), root: el() };
  assert.equal(composeCaret(el(['input']), page), 'control');
  assert.equal(composeCaret(el(['button']), page), 'control');
  assert.equal(composeCaret(el(['textarea']), page), 'control');
  // A dialog's own frame (`tabindex="-1"`) or anything inside it.
  assert.equal(composeCaret(el([], true), page), 'control');
});
