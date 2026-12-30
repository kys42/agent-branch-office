import { useEffect, useState } from 'react';
import {
  Building2,
  ChevronRight,
  Columns3,
  Grid3x3,
  PawPrint,
  type LucideIcon,
} from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { pageOffered, SETTINGS_VIEWS } from '../../shared/settings';
import { TRIAGE_LABELS } from '../../shared/triage';
import type { ViewMode, ViewSettings } from '../../shared/types';
import {
  DOCK_PILL_CHOICES,
  mergeViews,
  PET_NAME_CHOICES,
  PET_TALLY_GROUPS,
  resolveViews,
  viewPrefs,
} from '../../shared/view-prefs';
import { ModePreview, usePreviewOffice } from '../ModePreview';
import { usePageActive, useSettings } from './context';
import { ActionRow, Advanced, Group, Row, SegmentedRow, SelectRow, SwitchRow } from './rows';

export const VIEW_ICONS: Record<ViewMode, LucideIcon> = {
  pet: PawPrint,
  dock: Columns3,
  tiny: Grid3x3,
  office: Building2,
};

/** #324: the screens of the office, each with its own page and live preview. */
export function ViewsPage() {
  const { t } = useI18n();
  const { env, open } = useSettings();
  return (
    <Group title={t.settingsMenu.sections.screens}>
      {SETTINGS_VIEWS.filter((view) => pageOffered('views', env, view)).map((view) => {
        const Icon = VIEW_ICONS[view];
        const { title, hint } = t.settings.views.modes[view];
        return (
          <button
            type="button"
            className="settings-nav-row"
            key={view}
            data-settings-page={`views/${view}`}
            onClick={() => open({ page: 'views', view })}
          >
            <span className="settings-icon" aria-hidden="true">
              <Icon size={17} />
            </span>
            <span className="settings-nav-text">
              <b>{title}</b>
              <span>{hint}</span>
            </span>
            <ChevronRight className="settings-chevron" size={16} aria-hidden="true" />
          </button>
        );
      })}
    </Group>
  );
}

/** One screen: the live preview, its main choices, and the finer ones under Advanced. */
export function ViewPage({ view: mode }: { view: ViewMode }) {
  const { t } = useI18n();
  const v = t.settings.views;
  const { snapshot, prefs, demo, onPrefs, notify } = useSettings();
  const office = usePreviewOffice(snapshot, usePageActive());
  const view = viewPrefs(prefs);
  // Choices saved but not back yet, so quick clicks build on each other (a second click before
  // the first comes back must not undo it).
  const [draft, setDraft] = useState<ViewSettings | undefined>();
  useEffect(() => setDraft(undefined), [prefs.views]);
  const shows = draft ? resolveViews(draft) : view.views;
  const set = <M extends ViewMode>(which: M, patch: NonNullable<ViewSettings[M]>) => {
    const next = mergeViews(draft ?? prefs.views, { [which]: patch });
    setDraft(next);
    void onPrefs({ views: { [which]: next[which] } });
  };
  const desk = (where: 'dock' | 'office', key: 'branch' | 'papers' | 'beacon' | 'focus') => (
    <SwitchRow
      id={`${where}-${key}`}
      checked={shows[where][key]}
      onChange={() => set(where, { [key]: !shows[where][key] })}
    />
  );
  const main = {
    pet: () => (
      <>
        <SwitchRow
          id="pet-tally"
          checked={shows.pet.tally}
          onChange={() => set('pet', { tally: !shows.pet.tally })}
        />
        <SegmentedRow
          id="pet-name"
          value={shows.pet.name}
          options={PET_NAME_CHOICES.map((value) => ({ value, label: v.pet.names[value] }))}
          onChange={(name) => set('pet', { name })}
        />
      </>
    ),
    dock: () => (
      <>
        <SelectRow
          id="dock-pill"
          value={view.dockPill}
          options={DOCK_PILL_CHOICES.map((value) => ({
            value,
            label: t.settings.dock.pillChoices[value],
          }))}
          onChange={(dockPill) => onPrefs({ dockPill })}
        />
        <SwitchRow
          id="dock-tally"
          checked={shows.dock.tally}
          onChange={() => set('dock', { tally: !shows.dock.tally })}
        />
        <SwitchRow
          id="dock-hide-read"
          checked={shows.dock.hideRead}
          onChange={() => set('dock', { hideRead: !shows.dock.hideRead })}
        />
        <SwitchRow
          id="dock-terminal-button"
          checked={shows.dock.terminalButton}
          onChange={() => set('dock', { terminalButton: !shows.dock.terminalButton })}
        />
      </>
    ),
    tiny: () => (
      <>
        <SwitchRow
          id="tiny-tally"
          checked={shows.tiny.tally}
          onChange={() => set('tiny', { tally: !shows.tiny.tally })}
        />
        <SwitchRow
          id="tiny-names"
          checked={view.tinyNames}
          onChange={() => onPrefs({ tinyNames: !view.tinyNames })}
        />
        <SwitchRow
          id="tiny-final-dot"
          checked={view.tinyFinalDot}
          onChange={() => onPrefs({ tinyFinalDot: !view.tinyFinalDot })}
        />
      </>
    ),
    office: () => (
      <>
        {desk('office', 'branch')}
        {/* The floating way back to the dock: the desktop app only (a browser has no dock). */}
        <SwitchRow
          id="office-return"
          checked={shows.office.returnButton}
          onChange={() => set('office', { returnButton: !shows.office.returnButton })}
        />
      </>
    ),
  }[mode]();
  const fine = {
    pet: () => (
      <>
        <Row
          id="pet-groups"
          below={
            <div
              className="project-chips view-groups"
              role="group"
              aria-label={t.settingsMenu.items['pet-groups'].label}
            >
              {PET_TALLY_GROUPS.map((group) => {
                const counted = shows.pet.tallyGroups.includes(group);
                return (
                  <button
                    type="button"
                    key={group}
                    aria-pressed={counted}
                    // The pill counts at least one group: the last one stays on.
                    // Shared by every numbers pill: off only when none of them counts.
                    disabled={
                      !(shows.pet.tally || shows.dock.tally || shows.tiny.tally) ||
                      (counted && shows.pet.tallyGroups.length === 1)
                    }
                    onClick={() =>
                      set('pet', {
                        tallyGroups: counted
                          ? shows.pet.tallyGroups.filter((x) => x !== group)
                          : [...shows.pet.tallyGroups, group],
                      })
                    }
                  >
                    {TRIAGE_LABELS[group]}
                  </button>
                );
              })}
            </div>
          }
        />
        <SwitchRow
          id="pet-turn-effect"
          checked={shows.pet.turnEffect}
          onChange={() => set('pet', { turnEffect: !shows.pet.turnEffect })}
        />
        <SwitchRow
          id="pet-petting"
          checked={shows.pet.petting}
          onChange={() => set('pet', { petting: !shows.pet.petting })}
        />
      </>
    ),
    dock: () => (
      <>
        {desk('dock', 'branch')}
        {desk('dock', 'papers')}
        {desk('dock', 'beacon')}
        {desk('dock', 'focus')}
        <ActionRow
          id="dock-pill-reset"
          action={t.settings.dock.resetButton}
          onClick={() =>
            // A stamp every window hears (the dock is another renderer).
            void onPrefs({ dockPillResetAt: Date.now() }).then(
              (saved) => saved && notify(t.settings.dock.pillResetDone),
            )
          }
        />
      </>
    ),
    tiny: () => (
      <SwitchRow
        id="tiny-effects"
        checked={shows.tiny.effects}
        onChange={() => set('tiny', { effects: !shows.tiny.effects })}
      />
    ),
    office: () => (
      <>
        {desk('office', 'papers')}
        {desk('office', 'beacon')}
        {desk('office', 'focus')}
      </>
    ),
  }[mode]();
  return (
    <div className="settings-view" data-view-mode={mode}>
      {office && <ModePreview mode={mode} office={office} demo={demo} />}
      <Group title={t.settingsMenu.sections.shown}>{main}</Group>
      <Advanced route={{ page: 'views', view: mode }}>{fine}</Advanced>
    </div>
  );
}
