import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RESEND_SETTLE_MS,
  resendAction,
  resendCanClear,
  type DraftAsked,
} from '../src/shared/resend-over-draft';
import type { SendResult } from '../src/shared/types';

type Prompt = Extract<SendResult, { status: 'needs-confirm' }>;
const prompt = (extra: Partial<Prompt> = {}): Prompt => ({
  status: 'needs-confirm',
  draft: 'half-written idea',
  agent: 'Claude',
  ...extra,
});
const asked: DraftAsked = { text: '테스트 돌려 줘', images: ['a', 'b'], at: 1_000 };
const later = (extra: Partial<DraftAsked> = {}): DraftAsked => ({
  ...asked,
  at: asked.at + RESEND_SETTLE_MS,
  ...extra,
});

test('the same reply sent again after the question settled confirms the clearing', () => {
  assert.equal(resendAction(prompt(), asked, later()), 'confirm');
  assert.equal(resendAction(prompt({ maybeSuggestion: true }), asked, later()), 'confirm');
  // A newer text shown after a confirmed one moved: the person sees that one now.
  assert.equal(resendAction(prompt({ changed: true }), asked, later()), 'confirm');
});

test('the first press repeating (double click, held Enter) is ignored', () => {
  assert.equal(resendAction(prompt(), asked, later({ at: asked.at + 50 })), 'ignore');
  assert.equal(
    resendAction(prompt(), asked, later({ at: asked.at + RESEND_SETTLE_MS - 1 })),
    'ignore',
  );
});

test('a changed reply or changed images is a new attempt that asks again', () => {
  assert.equal(resendAction(prompt(), asked, later({ text: '테스트 돌려 줘!' })), 'ask');
  assert.equal(resendAction(prompt(), asked, later({ images: ['a'] })), 'ask');
  assert.equal(resendAction(prompt(), asked, later({ images: ['b', 'a'] })), 'ask');
  // Even a quick press: a changed reply is never swallowed.
  assert.equal(resendAction(prompt(), asked, later({ text: 'x', at: asked.at + 1 })), 'ask');
});

test('no question, or no reply behind it, sends as usual', () => {
  assert.equal(resendAction(null, asked, later()), 'ask');
  assert.equal(resendAction(undefined, asked, later()), 'ask');
  // The composer's own text sent as is met the question: repeating the reply asks first.
  assert.equal(resendAction(prompt(), undefined, later()), 'ask');
});

test('drafts that need their own decision keep their buttons', () => {
  // Partly hidden: clearing may lose what cannot be seen.
  assert.equal(resendAction(prompt({ partial: true }), asked, later()), 'ask');
  // This connection cannot clear the composer at all.
  assert.equal(resendAction(prompt({ clearable: false }), asked, later()), 'ask');
  // A recovery after a failed send asks to look at the terminal first.
  assert.equal(resendAction(prompt({ reason: 'Enter를 보내지 못했어요' }), asked, later()), 'ask');
  assert.equal(resendCanClear(prompt({ partial: true })), false);
  assert.equal(resendCanClear(prompt({ clearable: false })), false);
  assert.equal(resendCanClear(prompt({ reason: 'x' })), false);
  assert.equal(resendCanClear(prompt({ clearable: true })), true);
  assert.equal(resendCanClear(null), false);
  // Screen privacy covers the text: the person never saw what would be cleared.
  assert.equal(resendAction(prompt(), asked, later(), true), 'ask');
  assert.equal(resendCanClear(prompt(), true), false);
});
