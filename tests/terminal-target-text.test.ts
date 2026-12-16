import test from 'node:test';
import assert from 'node:assert/strict';
import { messagesFor, setLocale } from '../src/shared/i18n/index.js';
import { cardAnswers, targetPlaceholder } from '../src/lib/terminalTargetText.js';
import type { PromptView, TerminalTarget } from '../src/shared/types.js';

const waiting: TerminalTarget = {
  kind: 'builtin',
  label: 'agent-office',
  status: 'waiting',
  canSend: false,
  canFocus: true,
};

test('#513: a prompt on its screen points at the card only when the card can answer it', () => {
  for (const locale of ['en', 'ko'] as const) {
    setLocale(locale);
    const text = messagesFor(locale).terminal.placeholder;
    // The card beside the box shows the request with answer controls: answer there or there.
    assert.equal(targetPlaceholder(waiting, { answersHere: true }), text.promptCard);
    // No card controls (no request read, Codex, an answer not offered): the terminal only.
    assert.equal(targetPlaceholder(waiting), text.prompt);
    assert.equal(targetPlaceholder(waiting, { answersHere: false }), text.prompt);
    // A colleague in another office never gets answer controls here, whatever the caller says.
    assert.equal(
      targetPlaceholder({ ...waiting, remoteOffice: 'Studio' }, { answersHere: true }),
      text.prompt,
    );
    // Codex goes through its queue: that hint, not the prompt one.
    assert.equal(
      targetPlaceholder({ ...waiting, kind: 'codex', queues: true }, { answersHere: true }),
      text.queues,
    );
    // Not taking input for another reason: not about a prompt at all.
    assert.equal(
      targetPlaceholder({ ...waiting, status: 'shell' }, { answersHere: true }),
      text.notWaiting,
    );
    assert.notEqual(text.prompt, text.promptCard);
  }
  setLocale('en');
});

test('#513: the card answers only with controls on it: options, or a one-time choice', () => {
  const view = (kind: 'question' | 'plan' | 'permission', choices: number) =>
    ({
      status: 'ready',
      agent: 'Claude',
      kind,
      eventId: 'e',
      callId: 'c',
      choices: Array.from({ length: choices }, (_, i) => ({
        number: i + 1,
        label: 'Yes',
        role: 'allow',
      })),
    }) as Extract<PromptView, { status: 'ready' }>;
  assert.equal(cardAnswers(null, 'question'), false);
  assert.equal(cardAnswers(view('question', 0), 'question'), true);
  assert.equal(cardAnswers(view('plan', 1), 'plan'), true);
  // A plan or prompt with no one-time choice left (`noChoice`): no button, the terminal answers.
  assert.equal(cardAnswers(view('plan', 0), 'plan'), false);
  assert.equal(cardAnswers(view('permission', 0), 'permission'), false);
});
