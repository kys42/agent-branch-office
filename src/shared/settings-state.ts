import { accentColor } from './accent';
import { deskLook, DEFAULT_DESK_LOOK } from './desks';
import type { FederationState } from './federation';
import { LOCALES, type Messages } from './i18n';
import { durationLabel } from './lifecycle';
import { isLoopback, type MobileSettings } from './mobile';
import { notifyPreferences } from './notify-plan';
import { defaultPetLook, petLook } from './pets';
import { cardReadSettings } from './card-reads';
import type { SettingsEnv, SettingsPage } from './settings';
import { promptsOnly } from './settings-text';
import { textPrefs } from './text-prefs';
import type { AnswerSettings, Connector, Preferences } from './types';
import { PROVIDER_IDS } from './types';
import { viewPrefs } from './view-prefs';

export interface SettingsStateInput {
  prefs: Preferences;
  env: SettingsEnv;
  terminalSend?: boolean;
  answers?: AnswerSettings;
  connectors: readonly Pick<Connector, 'state'>[];
  /** Not read yet: undefined. */
  mobile?: Pick<MobileSettings, 'enabled' | 'running' | 'address'>;
  federation?: Pick<FederationState, 'enabled' | 'peers'>;
  /** What the last update check in this window answered. */
  release?: { state: string; version?: string } | null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A menu's state now, for the end of its row on the settings home. Counts and choices only: a
 * project, a path or an address is never in it, so hidden screen content needs no special case.
 * Null: nothing to say (its switch says it, or it is not read yet).
 */
export function settingsState(
  page: SettingsPage,
  t: Messages,
  now: SettingsStateInput,
): string | null {
  const s = t.settingsMenu.states;
  const { prefs: p, env } = now;
  switch (page) {
    case 'brief':
    case 'quick':
      return null;
    case 'terminal':
      // On Windows only starting without prompts is here: say that, not that a terminal is on.
      return !promptsOnly(env) ? null : p.tmuxSkipPermissions ? s.promptsSkipped : s.promptsAsked;
    case 'reply': {
      const on = [
        ...(env.send && now.terminalSend ? [s.replyParts.send] : []),
        ...(env.answers && now.answers?.questions === 'on' ? [s.replyParts.questions] : []),
        ...(env.answers && now.answers?.permissions === 'on' ? [s.replyParts.permissions] : []),
      ];
      const offered = (env.send ? 1 : 0) + (env.answers ? 2 : 0);
      return !on.length ? s.off : on.length === offered ? s.allOn : s.replyOn(on);
    }
    case 'phone':
      return !now.mobile
        ? null
        : !now.mobile.enabled
          ? s.off
          : !now.mobile.running
            ? s.phoneStopped
            : isLoopback(now.mobile.address)
              ? s.phoneLocal
              : s.phoneOn;
    case 'federation': {
      if (!now.federation) return null;
      if (!now.federation.enabled) return s.off;
      const { peers } = now.federation;
      return peers.length
        ? s.offices(peers.filter((x) => x.state === 'connected').length, peers.length)
        : s.noOffices;
    }
    case 'notifications': {
      if (!env.app) return cardReadSettings(p).enabled ? s.readOnOpen : s.readByHand;
      const { finals, calls } = notifyPreferences(p);
      return finals && calls ? s.on : finals ? s.finalsOnly : calls ? s.callsOnly : s.off;
    }
    case 'chat': {
      const view = viewPrefs(p);
      const off = [
        view.latestOpen,
        view.chatOutputs,
        view.cardOutputs,
        ...(env.desktop ? [view.liveReply, p.restorePinnedCards !== false] : []),
      ].filter((on) => !on).length;
      return off ? s.someOff(off) : s.allOn;
    }
    case 'views': {
      const pick = (v: ReturnType<typeof viewPrefs>) =>
        env.desktop ? [v.views, v.dockPill, v.tinyNames, v.tinyFinalDot] : v.views.office;
      return same(pick(viewPrefs(p)), pick(viewPrefs(undefined))) ? s.standard : s.custom;
    }
    case 'character': {
      if (p.reducedMotion) return s.lessMotion;
      const dressed =
        PROVIDER_IDS.some((id) => !same(petLook(id, p.petAppearance), defaultPetLook(id))) ||
        !same(deskLook(p.deskAppearance), DEFAULT_DESK_LOOK) ||
        Object.keys(p.deskAppearance?.projects ?? {}).length > 0;
      return dressed ? s.dressed : s.standard;
    }
    case 'look':
      return `${t.settings.text.sizes[textPrefs(p).size]} · ${t.settings.accent.names[accentColor(p)].replace(/\s*\(.*\)$/, '')}`;
    case 'rules':
      return s.offDuty(durationLabel(p.standbyHours ?? 4));
    case 'data':
      return p.paused
        ? s.paused
        : s.tools(now.connectors.filter((c) => c.state === 'connected').length);
    case 'privacy':
      return p.privacy
        ? s.hidden
        : p.paused
          ? s.paused
          : p.excludedProjects.length
            ? s.excluded(p.excludedProjects.length)
            : s.nothingHidden;
    case 'app':
      return now.release?.state === 'available'
        ? s.newVersion(now.release.version ?? '')
        : now.release?.state === 'current'
          ? s.latest
          : p.locale && p.locale !== 'auto'
            ? LOCALES[p.locale].label
            : t.common.language.auto;
  }
}
