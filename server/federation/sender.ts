import type { Session, TerminalTarget } from '../../src/shared/types.js';
import {
  defaultTerminalDeps,
  locateTerminal,
  terminalTarget,
  sendToTerminal,
  forgetTerminal,
} from '../../desktop/terminals.js';
import {
  findCodexDestination,
  sendToCodex,
  codexDestinationTarget,
} from '../../desktop/codex-send.js';
import { composerFor } from '../../desktop/composer/index.js';
import { TermBuiltin } from '../../desktop/term-builtin.js';
import { peerTerminalDeps } from './wake.js';

/** Only the owning computer resolves native paths/processes. No handles come from the client. */
export interface PeerSender {
  target(session: Session): Promise<TerminalTarget | null>;
  send(session: Session, text: string, authorized: () => void): Promise<void>;
}
export function nativePeerSender(profileDir: () => string | undefined): PeerSender {
  let profile: string | undefined;
  let deps = { ...defaultTerminalDeps() };
  function localTerminalDeps() {
    const current = profileDir();
    if (profile !== current) {
      profile = current;
      deps = {
        ...defaultTerminalDeps(),
        builtin: current ? new TermBuiltin({ dataDir: current }) : undefined,
      };
    }
    return deps;
  }
  return {
    async target(s) {
      if (s.provider === 'codex') {
        const destination = await findCodexDestination(s.nativeId, s.sourcePath);
        return destination ? codexDestinationTarget(destination) : null;
      }
      if (s.provider !== 'claude') return null;
      const live = await locateTerminal(s.nativeId, { deps: localTerminalDeps() });
      if (!live) return null;
      const target = terminalTarget(live);
      return { ...target, canFocus: false, focus: undefined, label: '' };
    },
    async send(s, text, authorized) {
      if (s.provider === 'codex') {
        const thread = await findCodexDestination(s.nativeId, s.sourcePath, { fresh: true });
        if (!thread) throw new Error('unavailable');
        await sendToCodex(thread, text, await peerTerminalDeps(), authorized);
        return;
      }
      if (s.provider !== 'claude') throw new Error('unsupported');
      const deps = localTerminalDeps();
      const live = await locateTerminal(s.nativeId, { fresh: true, deps });
      if (!live) throw new Error('unavailable');
      try {
        authorized();
        // No replaceDraft or clipboard backup: the existing adapter refuses occupied composers.
        const result = await sendToTerminal(live, text, deps, {
          composer: composerFor(s.provider),
          beforeSend: authorized,
        });
        if (result.status !== 'sent') throw new Error('composer-unavailable');
      } finally {
        forgetTerminal(live.process.sessionId, deps);
      }
    },
  };
}
