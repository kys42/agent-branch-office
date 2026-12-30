import { useState, type ReactNode } from 'react';
import { projectKey } from '../../shared/office';
import type { Preferences, Provider, Snapshot } from '../../shared/types';
import { zoneLabel } from '../../shared/zones';
import { DeskCustomizer, type DeskZone } from '../DeskCustomizer';
import { PetCustomizer } from '../PetCustomizer';

export interface LookEditors {
  character: (provider: Provider) => void;
  desks: () => void;
}

/**
 * The character and desk editors that 캐릭터와 책상 opens. They belong to the settings, not to that
 * page: a link from another window may turn the page under one, and what is being made there
 * stays, on screen, until the person saves or closes it.
 */
export function useLookEditors(
  snapshot: Snapshot,
  onPrefs: (p: Partial<Preferences>) => Promise<boolean>,
): { edit: LookEditors; dialog: ReactNode } {
  const [open, setOpen] = useState<Provider | 'desks' | null>(null);
  const close = () => setOpen(null);
  const edit = { character: setOpen, desks: () => setOpen('desks') };
  if (!open) return { edit, dialog: null };
  if (open !== 'desks')
    return { edit, dialog: <PetCustomizer provider={open} onPrefs={onPrefs} onClose={close} /> };
  const p = snapshot.preferences;
  // Project zones with desks in the office, for a project's own desk look — and any project
  // already dressed, even with nobody in it now, so its look can still be changed or reset.
  const deskZones: DeskZone[] = [
    ...new Map([
      ...Object.keys(p.deskAppearance?.projects ?? {}).map(
        (key) => [key, { key, name: key }] as const,
      ),
      ...snapshot.sessions
        .filter((s) => s.zone === 'office' && !s.attachedTo && !s.remote)
        .map((s) => [projectKey(s), { key: projectKey(s), name: zoneLabel(s) }] as const),
    ]).values(),
  ].sort((a, b) => a.name.localeCompare(b.name));
  return {
    edit,
    dialog: (
      <DeskCustomizer zones={deskZones} privacy={p.privacy} onPrefs={onPrefs} onClose={close} />
    ),
  };
}
