import type { Messages } from './i18n';
import type { DockLook } from './dock-look';
import { paletteNorm } from './palette';

/**
 * The commands of the ⌘K palettes, in one list: the big office's palette (`office`) and the
 * dock's quick switch (`switch`, #466) both take theirs from here, so a command reads the same in
 * both and the switch shows only those that make sense from the small modes. Each palette gives a
 * command its icon and what it does; the main process runs the switch's (`SWITCH_COMMANDS`).
 */
export type PaletteSurface = 'office' | 'switch';

/** What the quick switch window can ask the main process to run (checked there). */
export const SWITCH_COMMANDS = [
  'next-todo',
  'main',
  'dock-pet',
  'dock-row',
  'dock-floor',
  'dock-tiny',
  'settings-window',
  'term-manager',
  'privacy',
  'motion',
] as const;
export type SwitchCommand = (typeof SWITCH_COMMANDS)[number];
export const isSwitchCommand = (value: unknown): value is SwitchCommand =>
  typeof value === 'string' && (SWITCH_COMMANDS as readonly string[]).includes(value);

export type PaletteCommandId =
  | 'guide'
  | 'office'
  | 'waiting'
  | 'archive'
  | 'sidebar'
  | 'memory'
  | 'outputs'
  | 'activity'
  | 'settings'
  | 'refresh'
  | 'mini'
  | 'keys'
  | SwitchCommand;

export interface PaletteCommand {
  id: PaletteCommandId;
  label: string;
  hint?: string;
  keys?: string;
  keywords?: string;
  /** A toggle: what choosing it sets (privacy, motion), as its label says. */
  value?: boolean;
}

/** What the commands' labels and whether they are offered depend on. */
export interface PaletteCommandState {
  privacy: boolean;
  reducedMotion: boolean;
  /** The big office: its sidebar is folded away. */
  sidebarHidden?: boolean;
  /** Desktop: the settings window can be opened (not in the browser or the demo). */
  settingsWindow?: boolean;
  /** Desktop: the built-in terminal's manager window is on (macOS/Linux, content shown). */
  termManager?: boolean;
  /**
   * The quick switch: the dock's look now and whether it is on screen — shown, only the other
   * looks (and tiny for the row and the floor); hidden, every look opens it.
   */
  dock?: DockLook & { shown?: boolean };
}

/**
 * The commands for `surface`, in the order shown. The big office keeps every one it had; the
 * quick switch offers what can be done from the dock: the next to-do (J does it in the big
 * office), the dock's other looks and tiny, the big office, the settings window, the terminal manager, and the privacy and motion toggles — not
 * the big office's own views (zones, sidebar, Memory, guide, shortcuts).
 */
export function paletteCommands(
  t: Messages,
  surface: PaletteSurface,
  state: PaletteCommandState,
): PaletteCommand[] {
  const a = t.palette.actions;
  const settingsWindow: PaletteCommand = {
    id: 'settings-window',
    label: a.settingsWindow,
    hint: a.settingsWindowHint,
    keywords: `${a.settingsKeywords} ${a.settings}`,
  };
  const termManager: PaletteCommand = {
    id: 'term-manager',
    label: a.termManager,
    hint: a.termManagerHint,
    keywords: a.termManagerKeywords,
  };
  const privacy: PaletteCommand = {
    id: 'privacy',
    label: state.privacy ? a.showContent : a.hideContent,
    hint: a.privacyHint,
    keywords: a.privacyKeywords,
    value: !state.privacy,
  };
  const motion: PaletteCommand = {
    id: 'motion',
    label: state.reducedMotion ? a.motionOn : a.motionOff,
    keywords: a.motionKeywords,
    value: !state.reducedMotion,
  };
  const terminal = state.termManager && !state.privacy;
  if (surface === 'switch') {
    const v = t.dock.view;
    const look = state.dock;
    const shown = look?.shown !== false;
    const looks: PaletteCommand[] = (['pet', 'row', 'floor'] as const)
      .filter((mode) => !shown || look?.mode !== mode)
      .map((mode) => ({
        id: `dock-${mode}` as const,
        label: a.look(v[mode]),
        hint: v[`${mode}Hint`],
        // The look's own words only (its name is in the label): searching one look lists that
        // look first, not every look in the order shown.
        keywords: `${a.lookKeywords} ${a.lookNames[mode]}`,
      }));
    return [
      {
        id: 'next-todo',
        label: a.nextTodo,
        hint: a.nextTodoHint,
        keywords: a.nextTodoKeywords,
      },
      { id: 'main', label: v.main, hint: a.mainHint, keywords: a.mainKeywords },
      ...looks,
      // Tiny changes the row and the floor only (the pet keeps its size).
      ...(look && shown && look.mode !== 'pet'
        ? [
            {
              id: 'dock-tiny' as const,
              label: look.tiny ? a.tinyOff : a.tinyOn,
              value: !look.tiny,
              hint: v.tinyHint,
              keywords: `${a.lookKeywords} ${a.lookNames.tiny}`,
            },
          ]
        : []),
      settingsWindow,
      ...(terminal ? [termManager] : []),
      privacy,
      motion,
    ];
  }
  return [
    {
      id: 'guide',
      label: t.guide.title,
      keywords: `${t.guide.tour} ${t.guide.features} onboarding help`,
    },
    { id: 'office', label: a.office, keys: '1' },
    { id: 'waiting', label: a.lounge, keys: '2', keywords: a.loungeKeywords },
    { id: 'archive', label: a.archive, keys: '3', keywords: a.archiveKeywords },
    {
      id: 'sidebar',
      label: state.sidebarHidden ? t.app.showSidebar : t.app.hideSidebar,
      keywords: a.sidebarKeywords,
    },
    { id: 'memory', label: a.memory, hint: a.memoryHint },
    { id: 'outputs', label: a.outputs, hint: a.outputsHint, keywords: a.outputsKeywords },
    { id: 'activity', label: a.activity, keywords: a.activityKeywords },
    { id: 'settings', label: a.settings, keywords: a.settingsKeywords },
    // Desktop: a separate settings window that stays open beside work (#87).
    ...(state.settingsWindow ? [{ ...settingsWindow, keywords: a.settingsKeywords }] : []),
    // Desktop (macOS/Linux): the built-in terminal's sessions in one window.
    ...(terminal ? [termManager] : []),
    privacy,
    motion,
    { id: 'refresh', label: a.refresh, hint: a.refreshHint, keywords: a.refreshKeywords },
    { id: 'mini', label: a.mini, hint: a.miniHint, keywords: a.miniKeywords },
    { id: 'keys', label: a.keys, keys: '?' },
  ];
}

/** Whether a command matches an already normalized query (its label, keywords and hint). */
export function paletteCommandMatches(
  command: Pick<PaletteCommand, 'label' | 'hint' | 'keywords'>,
  q: string,
) {
  return (
    !q ||
    paletteNorm(`${command.label} ${command.keywords ?? ''} ${command.hint ?? ''}`).includes(q)
  );
}

/**
 * Whether the commands are listed for this query: the big office lists them before typing too;
 * the quick switch only once something is typed, so its first screen stays the recent sessions.
 */
export function paletteListsCommands(surface: PaletteSurface, q: string) {
  return surface === 'office' || !!q;
}
