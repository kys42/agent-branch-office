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

/** What is remembered of a box, beside the draft itself. */
const ofBox = (key: string) => /^office:reply-draft-(joined|cut):/.test(key);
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
    assert.deepEqual([...items.keys()].filter(ofBox), []);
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

for (const [name, putAfter] of putters) {
  test(`${name}, sent with the message still on its way: nothing is left to send again`, () => {
    // X is on its way; N comes; all of it is sent too; then X ends, and then the whole.
    setComposerDraft(BOX, 'X');
    putAfter('N');
    clearSentDraft(BOX, 'X');
    assert.equal(composerDraft(BOX), 'N');
    clearSentDraft(BOX, 'X\n\nN');
    assert.equal(composerDraft(BOX), '');
    assert.deepEqual([...items.keys()].filter(ofBox), [], 'and nothing is remembered');
    // One more put there meanwhile did not go out with either.
    setComposerDraft(BOX, 'X');
    putAfter('N1');
    clearSentDraft(BOX, 'X');
    putAfter('M1');
    clearSentDraft(BOX, 'X\n\nN1');
    assert.equal(composerDraft(BOX), 'M1');
    // Three at once, the third begun when the first had ended.
    setComposerDraft(BOX, 'X');
    putAfter('N2');
    putAfter('M2');
    clearSentDraft(BOX, 'X');
    clearSentDraft(BOX, 'X\n\nN2');
    assert.equal(composerDraft(BOX), 'M2');
    clearSentDraft(BOX, 'N2\n\nM2');
    assert.equal(composerDraft(BOX), '');
  });

  test(`${name}: once the person changed what was left, it is theirs`, () => {
    const left = () => {
      setComposerDraft(BOX, 'X');
      items.delete('office:reply-draft-applied:v1');
      putAfter('N');
      clearSentDraft(BOX, 'X');
    };
    left();
    setComposerDraft(BOX, 'N 고침');
    clearSentDraft(BOX, 'X\n\nN');
    assert.equal(composerDraft(BOX), 'N 고침');
    // Erased and typed again: a new message, whatever it says.
    setComposerDraft(BOX, '');
    left();
    setComposerDraft(BOX, 'N!');
    setComposerDraft(BOX, 'N');
    clearSentDraft(BOX, 'X\n\nN');
    assert.equal(composerDraft(BOX), 'N');
  });
}

test('A reply that could not be saved leaves no trace: what the person writes next is theirs', () => {
  const store = localStorage as unknown as { setItem(key: string, value: string): void };
  const set = store.setItem;
  for (const refused of ['reply-draft:', 'reply-draft-applied:', 'reply-draft-note:']) {
    items.clear();
    setComposerDraft(BOX, 'X');
    const before = [...items];
    store.setItem = (key, value) => {
      if (key.startsWith(`office:${refused}`)) throw new Error('full');
      set(key, value);
    };
    assert.equal(keepInComposerDraft(BOX, 'k', '답장', 'maybe'), false, refused);
    assert.deepEqual([...items], before, refused);
    store.setItem = set;
    // X is on its way; the person writes on, as the app would have put it.
    setComposerDraft(BOX, 'X\n\n손으로 이어 쓴 글');
    clearSentDraft(BOX, 'X');
    assert.equal(composerDraft(BOX), 'X\n\n손으로 이어 쓴 글', refused);
  }
});

test('What the card says of a kept reply stays as long as the box holds anything', () => {
  const note = () => items.get('office:reply-draft-note:v1:live:demo:0');
  keepInComposerDraft(BOX, 'told', '알린 답장');
  assert.equal(note(), undefined);
  keepInComposerDraft(BOX, 'a', '하나', 'maybe');
  assert.equal(note(), 'maybe');
  // That one of them may have gone matters more than that another did not.
  keepInComposerDraft(BOX, 'b', '둘', 'not');
  assert.equal(note(), 'maybe');
  setComposerDraft(BOX, '고친 글');
  assert.equal(note(), 'maybe');
  clearSentDraft(BOX, '고친 글');
  assert.equal(note(), undefined);
});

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
