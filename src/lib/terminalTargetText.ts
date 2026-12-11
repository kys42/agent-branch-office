import type { TerminalTarget } from '../shared/types';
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
