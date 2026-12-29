import { ArrowDown, ArrowUp, Moon, X } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import type { ProjectMenuItem, projectMenu } from '../shared/term-project';
import { TermMenu, TermMenuItem } from './TermMenu';

/**
 * A project's "⋯" in the terminal manager (#573): what is done with all its sessions at once, and
 * its place in the list. What can be done now is src/shared/term-project.ts's to say; an entry
 * that would do nothing is off, with the reason.
 */
export function TermProjectMenu({
  name,
  anchor,
  can,
  sleepOn,
  acting,
  onChoose,
  onClose,
}: {
  name: string;
  /** The "⋯" it was opened from. */
  anchor: HTMLElement | null;
  can: ReturnType<typeof projectMenu>;
  /** Sleeping idle sessions is on. */
  sleepOn: boolean;
  /** Something is being done already: one at a time. */
  acting: boolean;
  onChoose: (item: ProjectMenuItem) => void;
  onClose: (refocus: boolean) => void;
}) {
  const { t } = useI18n();
  const s = t.shell.manager;
  const state = (available: boolean, reason: string) => ({
    available,
    reason: available ? '' : reason,
  });
  const each = (can: boolean, none: string) =>
    acting ? state(false, s.oneAtATime) : state(can, none);
  const states: Record<ProjectMenuItem, ReturnType<typeof state>> = {
    sleep: each(can.sleep.length > 0, sleepOn ? s.sleepAllNone : t.shell.term.sleepOff),
    dismiss: each(can.dismiss.length > 0, s.closeEndedNone),
    up: state(can.up, s.moveUpEnd),
    down: state(can.down, s.moveDownEnd),
  };
  const item = (id: ProjectMenuItem, icon: typeof Moon, label: string) => (
    <TermMenuItem
      id={id}
      icon={icon}
      label={label}
      state={states[id]}
      onChoose={() => onChoose(id)}
    />
  );
  return (
    <TermMenu
      anchor={anchor}
      label={s.projectMenu(name)}
      ready={JSON.stringify(states)}
      onClose={onClose}
    >
      {item('sleep', Moon, s.sleepAll)}
      {item('dismiss', X, s.closeEnded)}
      {item('up', ArrowUp, s.moveUp)}
      {item('down', ArrowDown, s.moveDown)}
    </TermMenu>
  );
}
