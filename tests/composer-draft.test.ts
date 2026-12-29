import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  addToComposerDraft,
  clearSentDraft,
  composerDraft,
  keepInComposerDraft,
  setComposerDraft,
} from '../src/lib/useComposerDraft.js';

// The drafts of the cards' chat boxes, as every window keeps them: in `localStorage`.
const BOX = 'live:demo:0';
const items = new Map<string, string>();
beforeEach(() => {
  items.clear();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
});

/** What may be put after a message on its way: bubbles handed over (#377), a kept reply (#575). */
const putters: [string, (text: string) => unknown][] = [
  ['handed bubbles', (text) => addToComposerDraft(BOX, text)],
  ['a kept reply', (text) => keepInComposerDraft(BOX, `k:${text}`, text)],
];

for (const [name, putAfter] of putters) {
  test(`${name} put after a message on its way stays alone once that went out`, () => {
    setComposerDraft(BOX, 'X 메시지\n');
    putAfter('뒤에 붙은 글');
    assert.equal(composerDraft(BOX), 'X 메시지\n\n뒤에 붙은 글');
    // Two, one after the other.
    putAfter('또 하나');
    clearSentDraft(BOX, 'X 메시지\n');
    assert.equal(composerDraft(BOX), '뒤에 붙은 글\n\n또 하나');
    // The next send takes the rest, and leaves nothing: no text, no bookkeeping.
    clearSentDraft(BOX, '뒤에 붙은 글\n\n또 하나');
    assert.equal(composerDraft(BOX), '');
    assert.deepEqual(
      [...items.keys()].filter((key) => key.startsWith('office:reply-draft-joined:')),
      [],
    );
  });

  test(`${name}: words that did not go out are never taken off`, () => {
    // Typed on before it was put there: the box never began with just what was sent.
    setComposerDraft(BOX, 'X');
    setComposerDraft(BOX, 'X 그리고 더');
    putAfter('뒤에 붙은 글');
    clearSentDraft(BOX, 'X');
    assert.equal(composerDraft(BOX), 'X 그리고 더\n\n뒤에 붙은 글');
    // The sent words edited since.
    setComposerDraft(BOX, 'X');
    putAfter('붙은 글');
    setComposerDraft(BOX, 'X 고침\n\n붙은 글');
    clearSentDraft(BOX, 'X');
    assert.equal(composerDraft(BOX), 'X 고침\n\n붙은 글');
    // Erased, then a new message that happens to begin the same.
    setComposerDraft(BOX, 'X');
    putAfter('지울 글');
    setComposerDraft(BOX, '');
    setComposerDraft(BOX, 'X\n\n새로 쓴 글');
    clearSentDraft(BOX, 'X');
    assert.equal(composerDraft(BOX), 'X\n\n새로 쓴 글');
    // Added to at the end: that stays with the rest.
    setComposerDraft(BOX, 'Y');
    putAfter('붙은 글 하나');
    setComposerDraft(BOX, 'Y\n\n붙은 글 하나, 더 쓴 말');
    clearSentDraft(BOX, 'Y');
    assert.equal(composerDraft(BOX), '붙은 글 하나, 더 쓴 말');
  });
}

test('A message sent whole empties the box; one typed on by hand stays as it is', () => {
  setComposerDraft(BOX, 'X');
  clearSentDraft(BOX, 'X');
  assert.equal(composerDraft(BOX), '');
  setComposerDraft(BOX, 'X\n\n손으로 이어 쓴 글');
  clearSentDraft(BOX, 'X');
  assert.equal(composerDraft(BOX), 'X\n\n손으로 이어 쓴 글');
});

test('Put in an empty box, there is nothing before it to take off', () => {
  keepInComposerDraft(BOX, 'k', '답장');
  clearSentDraft(BOX, '');
  assert.equal(composerDraft(BOX), '답장');
});
