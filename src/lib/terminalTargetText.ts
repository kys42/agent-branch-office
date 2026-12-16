import type { InputRequest, PromptView, TerminalTarget } from '../shared/types';
import { m } from '../shared/i18n';

/** Each terminal host as named to the person. */
export const HOSTS: Record<TerminalTarget['kind'], string> = {
  orca: 'Orca',
  tmux: 'tmux',
  codex: 'Codex',
  get builtin() {
    return m().launch.destination.builtin;
  },
};

/** One line naming where the text goes, shared by the card and the bubble quick reply. */
export function targetLine(target: TerminalTarget, privacy: boolean) {
  const host = target.codexRemote
    ? m().federation.codexRemoteRoute
    : target.desktop
      ? 'Codex Desktop'
      : HOSTS[target.kind];
  if (target.remoteOffice)
    return `${privacy ? m().federation.remoteOffice : target.remoteOffice} · ${host}`;
  if (target.desktop) return host;
  if (target.queues) return m().terminal.queueLine(host);
  if (target.asleep) return m().terminal.asleepLine(host);
  return privacy || !target.label ? host : `${host} · ${target.label}`;
}

/**
 * What the composer box says about where its text goes. `answersHere`: the card shows the open
 * request with answer controls beside this box (a local Claude session in the desktop app), so a
 * question waiting on its terminal can be answered there; otherwise only in its terminal.
 */
export function targetPlaceholder(target: TerminalTarget, options: { answersHere?: boolean } = {}) {
  const text = m().terminal.placeholder;
  if (target.desktop) return text.desktop;
  if (target.queues) return text.queues;
  if (target.tabOnly) return text.tabOnly;
  // #535: asleep in the built-in terminal; a send wakes it there first.
  if (target.asleep) return text.asleep;
  // A question or approval on its screen: answered there (or on the card), not by a message.
  if (!target.canSend)
    return target.status !== 'waiting'
      ? text.notWaiting
      : options.answersHere && !target.remoteOffice
        ? text.promptCard
        : text.prompt;
  // Mid-turn Claude queues what is typed, so a follow-up can steer the work in progress.
  return target.status === 'busy' ? text.busy : text.direct(HOSTS[target.kind]);
}

/**
 * The request card shows controls that answer this request: a question's options, or at least one
 * one-time choice of a plan or permission prompt (one with none left offers no button). What the
 * chat box below says about a prompt on screen follows it (`answersHere`).
 */
export function cardAnswers(
  ready: Extract<PromptView, { status: 'ready' }> | null,
  kind: InputRequest['kind'],
): boolean {
  return !!ready && (kind === 'question' || ready.choices.length > 0);
}
