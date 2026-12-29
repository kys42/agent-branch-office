import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AppWindow,
  Building2,
  Eye,
  EyeOff,
  Footprints,
  LayoutGrid,
  ListTodo,
  Minimize2,
  PanelsLeftBottom,
  Rows3,
  Settings2,
  Wind,
} from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { useOffice } from '../lib/useOffice';
import { residentsByActivity } from '../shared/palette';
import { paletteCommands, type SwitchCommand } from '../shared/palette-commands';
import { quickSwitchHelpers } from '../shared/quick-switch';
import { todoQueue } from '../shared/todo-walk';
import type { QuickSwitchContext } from '../shared/types';
import { CommandPalette, type PaletteAction } from './CommandPalette';
import { PetAppearanceContext } from './PetAppearanceContext';

const ICONS: Record<SwitchCommand, (privacy: boolean) => ReactNode> = {
  'next-todo': () => <ListTodo size={15} />,
  main: () => <Building2 size={15} />,
  'dock-pet': () => <Footprints size={15} />,
  'dock-row': () => <Rows3 size={15} />,
  'dock-floor': () => <LayoutGrid size={15} />,
  'dock-tiny': () => <Minimize2 size={15} />,
  'settings-window': () => <Settings2 size={15} />,
  'term-manager': () => <PanelsLeftBottom size={15} />,
  privacy: (privacy) => (privacy ? <Eye size={15} /> : <EyeOff size={15} />),
  motion: () => <Wind size={15} />,
};

/**
 * The quick switch window (`#switch`, #466): the big office's ⌘K palette on its own, opened by a
 * global shortcut while the dock is shown. It lists the colleagues by their last activity; the one
 * chosen opens as the dock would open it (its card, or the card already open brought forward).
 * Those waiting for an answer come first, in the order the next to-do shortcut goes through them
 * (#574); opened by that shortcut with nobody waiting, it says so.
 * Typed words also find the commands that make sense from the dock (the big office's ⌘K list,
 * src/shared/palette-commands.ts), which the main process runs.
 * The window is kept and reused: each open starts again with an empty search.
 */
export function QuickSwitch() {
  const [toast, setToast] = useState('');
  const notify = useCallback((message: string) => setToast(message), []);
  // No desks drawn here: no usage limits read.
  const { snapshot, model } = useOffice(false, notify, { quotas: false });
  const [round, setRound] = useState(0);
  const { t } = useI18n();
  const [context, setContext] = useState<QuickSwitchContext | null>(null);
  useEffect(() => {
    document.body.classList.add('switch-mode');
    return () => document.body.classList.remove('switch-mode');
  }, []);
  useEffect(
    () =>
      api.quickSwitch?.onOpen((next) => {
        setToast('');
        setRound((n) => n + 1);
        if (next) setContext(next);
      }),
    [],
  );
  // The first open may come before this page listens: ask once as well.
  useEffect(() => {
    let live = true;
    void api.quickSwitch
      ?.context?.()
      .then((next) => live && next && setContext((c) => c ?? next))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const privacy = snapshot?.preferences.privacy ?? true;
  const known = !!snapshot?.preferences;
  const actions: PaletteAction[] = useMemo(
    () =>
      paletteCommands(t, 'switch', {
        privacy,
        reducedMotion: !!snapshot?.preferences.reducedMotion,
        termManager: !!context?.termManager,
        dock: context
          ? { mode: context.mode, tiny: context.tiny, shown: context.shown }
          : undefined,
      })
        // The setting toggles say what they set: not before the settings are known.
        .filter((command) => known || (command.id !== 'privacy' && command.id !== 'motion'))
        .map((command) => ({
          ...command,
          icon: ICONS[command.id as SwitchCommand](privacy),
          run: () =>
            api.quickSwitch?.command(command.id, command.value).catch((e: Error) => {
              notify(e.message);
              throw e;
            }),
        })),
    [t, privacy, known, snapshot?.preferences.reducedMotion, context, notify],
  );
  const sessions = useMemo(
    () => residentsByActivity(model.residents, snapshot?.sessions ?? []),
    [model.residents, snapshot?.sessions],
  );
  const helpers = useMemo(
    () => quickSwitchHelpers(sessions, snapshot?.sessions ?? []),
    [sessions, snapshot?.sessions],
  );
  const waiting = useMemo(() => todoQueue(model, context?.sort), [model, context?.sort]);
  const calling = useMemo(
    () => waiting.filter((w) => w.group === 'attention').map((w) => w.session.id),
    [waiting],
  );
  return (
    <PetAppearanceContext.Provider value={snapshot?.preferences.petAppearance}>
      <CommandPalette
        key={round}
        variant="switch"
        helpers={helpers}
        calling={calling}
        nobody={!!context?.nobody && known && !waiting.length}
        sessions={sessions}
        notices={snapshot?.notices ?? []}
        actions={actions}
        demo={false}
        privacy={privacy}
        onClose={() => void api.quickSwitch?.close()}
        onSelect={(id) =>
          api.quickSwitch?.select(id).catch((e: Error) => {
            notify(e.message);
            throw e;
          })
        }
      />
      {toast && (
        <div className="dock-toast" role="status">
          {toast}
        </div>
      )}
    </PetAppearanceContext.Provider>
  );
}
