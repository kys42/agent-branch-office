import type { SettingsEnv } from '../shared/settings';
import { api, isDesktop } from './api';
import { isMac, isWindows } from './platform';

/** What this window can set up: which bridges the app gives it, on this computer. */
export const settingsEnv = (has: {
  demo: boolean;
  send: boolean;
  answers: boolean;
}): SettingsEnv => ({
  desktop: isDesktop,
  app: isDesktop && !has.demo,
  // As notifyReplySupported says in the app.
  notifyReply: isDesktop && !has.demo && isMac,
  live: !has.demo,
  send: has.send,
  answers: has.answers,
  builtin: has.send && !isWindows,
  builtinList: has.send && !isWindows && !!api.builtinTerminals,
  terminalManager: isDesktop && !!api.builtinTerminals?.manager,
  phone: !has.demo && !!api.mobile,
  federation: !has.demo && !!api.federation,
  storage: !has.demo && !!api.storage,
  appHealth: !has.demo && !!api.appHealth,
});
