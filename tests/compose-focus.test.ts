import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMPOSE_LAPSE_MS,
  COMPOSE_SETTLE_MS,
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

test('a modifier still held from the shortcut is not the person acting', () => {
  for (const key of ['Meta', 'Alt', 'Control', 'Shift']) assert.equal(composeKeyActs(key), false);
  for (const key of ['a', 'Enter', 'Escape', 'Tab', 'ㅎ', 'Process'])
    assert.equal(composeKeyActs(key), true);
});
