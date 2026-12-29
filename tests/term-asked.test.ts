import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TermAsked } from '../src/shared/term-asked.js';

/** Which session of the terminal manager takes the keyboard (#573). */

const shown = (session: string, asked = true) => {
  const a = new TermAsked();
  a.choose(session, asked);
  return a;
};

test('only a session the person asked for takes the keyboard, once they go to it at the latest', () => {
  assert.equal(shown('a').takes('a'), true);
  const a = shown('a', false);
  assert.equal(a.takes('a'), false);
  a.go('a');
  assert.equal(a.takes('a'), true);
});

test('one asked for before and shown again by itself does not', () => {
  const a = shown('a');
  a.choose('b', true);
  a.back(null);
  a.choose('a', false);
  assert.equal(a.takes('a'), false);
});

test('while another is chosen the one shown takes none; it does again when that one cannot be', () => {
  const a = shown('a');
  a.choose('b', true);
  assert.equal(a.takes('a'), false);
  a.back('a');
  assert.equal(a.takes('a'), true);
});

test('each asking ends its own waiting only, however late and however often it is told', () => {
  const a = shown('a');
  const first = a.ask();
  const second = a.ask();
  first();
  first();
  assert.equal(a.takes('a'), false, 'the second is still on its way');
  second();
  assert.equal(a.takes('a'), true);
});

test('the person going to a session ends every waiting; a late answer ends nothing new', () => {
  const a = shown('a');
  const before = a.ask();
  a.go('a');
  assert.equal(a.takes('a'), true);
  a.ask();
  before();
  assert.equal(a.takes('a'), false);
});

test('nothing takes the keyboard for one that comes by itself while another is on its way', () => {
  const a = shown('a');
  a.ask();
  a.back(null);
  a.choose('b', false);
  assert.equal(a.takes('b'), false);
});

test('main choosing one ends the first waiting before its answer; the second goes on', () => {
  const a = shown('a');
  const first = a.ask();
  a.ask();
  a.arrive('b');
  a.choose('b', true);
  first();
  assert.equal(a.takes('b'), false, 'another is still on its way');
  a.arrive('c');
  a.choose('c', true);
  assert.equal(a.takes('c'), true);
  // Told once more of the one it shows already: that is no other session.
  a.ask();
  a.arrive('c');
  assert.equal(a.takes('c'), false);
});
