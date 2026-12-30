import type { Page } from '@playwright/test';
import { demoSnapshot } from '../../src/lib/demo';
import type { Preferences } from '../../src/shared/types';

export interface SettingsOffice {
  locale?: 'ko' | 'en';
  prefs?: Partial<Preferences>;
  /** A whole desktop app: phone, other offices, storage, app info, terminals. Default true. */
  full?: boolean;
  /** Phone web access is running, on this computer only or (`tailnet`) where a phone reaches it. */
  phone?: boolean | 'tailnet';
  offices?: boolean;
}

/**
 * A desktop app with every settings bridge, all synthetic: preferences save (`w.saved`), and the
 * rest answer from memory. No agent, daemon or real folder.
 */
export async function settingsOffice(page: Page, options: SettingsOffice = {}) {
  const s = demoSnapshot();
  s.preferences = { ...s.preferences, locale: options.locale ?? 'ko', ...options.prefs };
  const { full = true, phone = false, offices = false } = options;
  await page.addInitScript(
    ({ s, full, phone, offices, now }) => {
      const w = window as any;
      w.saved = [];
      w.opened = [];
      w.asked = [];
      w.desk = { send: true, answers: { questions: 'unset', permissions: 'unset' } };
      w.mobileState = {
        enabled: !!phone,
        running: !!phone,
        address: phone === 'tailnet' ? '100.64.0.10' : '127.0.0.1',
        port: 4321,
        addresses: ['127.0.0.1', '100.64.0.10'],
        url: phone ? 'http://127.0.0.1:4321' : null,
        accessCode: phone ? 'synthetic-demo-code' : null,
        error: null,
      };
      w.federationState = {
        enabled: offices,
        error: null,
        peers: offices
          ? [
              {
                officeId: 'studio',
                endpoint: 'https://studio.example:4400',
                fingerprint: 'AA',
                label: '작업실',
                tags: ['맥'],
                projects: {},
                canSend: true,
                state: 'connected',
                count: 3,
                receivedAt: now,
                error: null,
              },
            ]
          : [],
      };
      const usage = { runs: 3, failed: 0, inputTokens: 9000, outputTokens: 900, costUsd: 0.012 };
      const totals = { ...usage, uncosted: 0 };
      w.office = {
        snapshot: async () => structuredClone(s),
        subscribe: (cb: any) => {
          // `rest`: what else the app's snapshot carries.
          w.push = (prefs: any, rest: any = {}) => {
            Object.assign(s, rest);
            s.preferences = { ...s.preferences, ...prefs };
            cb(structuredClone(s));
          };
          return () => {};
        },
        artifacts: async () => [],
        visit: async () => structuredClone(s),
        detail: async (id: string) => structuredClone(s.sessions.find((x: any) => x.id === id)),
        preferences: async (p: any) => {
          w.saved.push(p);
          const next = { ...s.preferences, ...p };
          // The store merges these two into what is saved.
          if (p.sessionBrief)
            next.sessionBrief = { ...s.preferences.sessionBrief, ...p.sessionBrief };
          if (p.views) next.views = { ...s.preferences.views, ...p.views };
          s.preferences = next;
          return structuredClone(s);
        },
        terminalSend: async (enable?: boolean) => {
          if (enable === undefined) return w.desk.send;
          w.asked.push(['send', enable]);
          return (w.desk.send = enable);
        },
        answerSettings: async (patch?: Record<string, boolean>) => {
          if (patch) w.asked.push(['answers', patch]);
          for (const [k, on] of Object.entries(patch ?? {})) w.desk.answers[k] = on ? 'on' : 'off';
          return { ...w.desk.answers };
        },
        onDesktopSettings: () => () => {},
        terminals: async () => ({}),
        send: async () => ({ status: 'sent', message: 'Sent' }),
        inspectDraft: async () => null,
        settings: {
          open: async (section?: string) => void w.opened.push(section ?? null),
          onOpen: (cb: any) => {
            w.openAt = cb;
            return () => {};
          },
        },
        quickSwitch: {
          status: async () => ({ keys: '', registered: true, failed: false }),
          onStatus: () => () => {},
        },
        nextTodo: {
          status: async () => ({ keys: '', registered: true, failed: false }),
          onStatus: () => () => {},
        },
        copyText: async (text: string) => void (w.copied = text),
        openLink: async (url: string) => void w.opened.push(url),
        briefUsage: async () => ({
          today: totals,
          week: totals,
          all: totals,
          byEngine: { claude: totals, codex: { ...totals, costUsd: null } },
        }),
      };
      if (!full) return;
      Object.assign(w.office, {
        checkRelease: async () => ({ status: 'current' }),
        mobile: async (command: any) => {
          if (command.action === 'configure') w.mobileState.enabled = command.enabled;
          return structuredClone(w.mobileState);
        },
        federation: async (command: any) => {
          if (command.action === 'enable') w.federationState.enabled = command.enabled;
          return structuredClone(w.federationState);
        },
        storage: async () => ({
          bytes: 3e6,
          backupBytes: 1e6,
          sizes: [1, 1, 1, 1],
          missing: 0,
          detached: [0, 0, 0],
          dir: '/tmp/synthetic',
          files: [],
          usage: [],
          duplicates: 0,
        }),
        appHealth: async () => ({
          version: '1.2.3',
          platform: 'darwin',
          arch: 'arm64',
          commit: null,
          builtAt: null,
          signature: 'developer-id',
          teamId: 'SYNTHETIC',
        }),
        openPrivacy: async () => {},
        builtinTerminals: {
          list: async () => ({
            supported: true,
            hidden: !!s.preferences.privacy,
            daemon: { pid: 1, live: 1, rss: 48e6 },
            sessions: [
              {
                id: 'ao-1',
                program: 'claude',
                cwd: '/work/app',
                agents: [],
                project: { key: 'app', name: 'app' },
                startedAt: now - 60_000,
                pid: 4242,
                rss: 200e6,
                windowOpen: true,
                attached: 1,
              },
            ],
          }),
          act: async () => {},
          manager: async () => void w.opened.push('manager'),
        },
      });
    },
    { s, full, phone, offices, now: Date.now() },
  );
}

/** The settings window's page: at its home, or at a deep link. */
export const openSettings = async (page: Page, section = '', lang = 'ko') => {
  await page.goto(`/?lang=${lang}#settings${section && `=${section}`}`);
  await page.locator('.settings-page').waitFor();
};
/** The page in sight. */
export const pane = (page: Page) => page.locator('.settings-pane:not([hidden])');
/** A setting's row on the page in sight. */
export const setting = (page: Page, id: string) => pane(page).locator(`[data-setting="${id}"]`);
/** Finds a setting by its id the way a person does: back to the home, its menu, its screen. */
export async function goPage(page: Page, route: string) {
  const root = page.locator('.settings-page');
  while ((await root.getAttribute('data-page')) !== 'home')
    await page.locator('.settings-back').click();
  const [menu] = route.split('/');
  await pane(page).locator(`[data-settings-page="${menu}"]`).click();
  if (route !== menu) await pane(page).locator(`[data-settings-page="${route}"]`).click();
}
/** Opens every fold on the page in sight. */
export const unfold = (page: Page) =>
  pane(page).evaluateAll((panes) =>
    panes.forEach((pane) => {
      pane.querySelectorAll('details').forEach((el) => (el.open = true));
      pane
        .querySelectorAll<HTMLButtonElement>('.setting-info[aria-expanded=false]')
        .forEach((el) => el.click());
    }),
  );
/** From the big office: its settings page, at one menu (or a screen under it). */
export async function officeSettings(page: Page, route: string) {
  await page.locator('.source-icon.icon-settings').click();
  await goPage(page, route);
}
