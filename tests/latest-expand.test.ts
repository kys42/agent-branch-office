import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LATEST_OPEN_CHARS,
  LATEST_PREVIEW_CHARS,
  expandedNow,
  latestMessageId,
  messageFold,
} from '../src/shared/latest-expand';

test('the latest message skips tool work and lifecycle notes', () => {
  assert.equal(latestMessageId([]), null);
  assert.equal(
    latestMessageId([
      { id: 'a', kind: 'user' },
      { id: 'b', kind: 'assistant' },
      { id: 'c', kind: 'tool' },
      { id: 'd', kind: 'lifecycle' },
    ]),
    'b',
  );
  assert.equal(
    latestMessageId([
      { id: 'a', kind: 'assistant' },
      { id: 'b', kind: 'user' },
    ]),
    'b',
  );
});

test('only the latest message opens, and only up to the open threshold', () => {
  const base = { enabled: true, baseLimit: 300 };
  assert.deepEqual(messageFold({ ...base, latest: false, length: 500 }), {
    limit: 300,
    lines: 12,
    open: false,
  });
  assert.deepEqual(messageFold({ ...base, latest: true, length: 500 }), {
    limit: 300,
    lines: 12,
    open: true,
  });
  assert.equal(messageFold({ ...base, latest: true, length: LATEST_OPEN_CHARS }).open, true);
  assert.deepEqual(messageFold({ ...base, latest: true, length: LATEST_OPEN_CHARS + 1 }), {
    limit: LATEST_PREVIEW_CHARS,
    lines: 30,
    open: false,
  });
  assert.deepEqual(messageFold({ ...base, latest: true, enabled: false, length: 500 }), {
    limit: 300,
    lines: 12,
    open: false,
  });
});

test('a manual toggle beats the default either way', () => {
  const open = { limit: 300, lines: 12, open: true };
  const shut = { limit: 300, lines: 12, open: false };
  assert.equal(expandedNow(undefined, open), true);
  assert.equal(expandedNow(false, open), false);
  assert.equal(expandedNow(true, shut), true);
  assert.equal(expandedNow(undefined, shut), false);
});
