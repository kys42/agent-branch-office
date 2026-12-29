import { useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { DESK_CHAIRS, DESK_ITEMS, DESK_MONITORS, DESK_TOPS, deskLook } from '../../shared/desks';
import { projectKey } from '../../shared/office';
import { PET_ACCESSORIES, PET_CHARACTERS, petLook } from '../../shared/pets';
import { PROVIDER_IDS, PROVIDERS, type Provider } from '../../shared/types';
import { zoneLabel } from '../../shared/zones';
import { DeskCustomizer, DeskPreview, type DeskZone } from '../DeskCustomizer';
import { PetCustomizer } from '../PetCustomizer';
import { Sprite } from '../Sprite';
import { usePageActive, useSettings } from './context';
import { Group, Row, SwitchRow } from './rows';

export function CharacterPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const { snapshot, prefs: p, onPrefs } = useSettings();
  const active = usePageActive();
  const [customizing, setCustomizing] = useState<Provider | null>(null);
  const [decorating, setDecorating] = useState(false);
  // A deep link opened another page: a dialog must not wait unseen on this one.
  useEffect(() => {
    if (active) return;
    setCustomizing(null);
    setDecorating(false);
  }, [active]);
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
  const desk = deskLook(p.deskAppearance);
  return (
    <>
      <Group title={g.characters} anchor="appearance">
        <Row
          id="characters"
          below={
            <div className="pet-provider-grid">
              {PROVIDER_IDS.map((provider) => {
                const look = petLook(provider, p.petAppearance);
                return (
                  <button
                    type="button"
                    className="pet-provider-card"
                    key={provider}
                    onClick={() => setCustomizing(provider)}
                    aria-label={t.pets.providerLabel(PROVIDERS[provider].short)}
                  >
                    <div className={`pet-provider-portrait face-${provider}`}>
                      <Sprite provider={provider} size={80} />
                    </div>
                    <div>
                      <span>{PROVIDERS[provider].short}</span>
                      <b>{PET_CHARACTERS[look.character].name}</b>
                      <small>
                        {PET_ACCESSORIES[look.accessory]} · {t.pets.changeCharacter}
                      </small>
                    </div>
                    <Pencil size={15} />
                  </button>
                );
              })}
            </div>
          }
        />
      </Group>
      <Group title={g.desks} anchor="desks">
        <Row
          id="desks"
          below={
            <button
              type="button"
              className="desk-settings-card"
              onClick={() => setDecorating(true)}
              aria-label={t.desks.open}
            >
              <DeskPreview look={desk} scale={0.6} />
              <div>
                <b>
                  {DESK_TOPS[desk.top].name} · {DESK_MONITORS[desk.monitor].name}
                </b>
                <small>
                  {DESK_CHAIRS[desk.chair]} · {DESK_ITEMS[desk.itemLeft]} ·{' '}
                  {DESK_ITEMS[desk.itemRight]}
                </small>
              </div>
              <Pencil size={15} />
            </button>
          }
        />
      </Group>
      <Group title={g.motion}>
        <SwitchRow
          id="reduced-motion"
          checked={p.reducedMotion}
          onChange={() => onPrefs({ reducedMotion: !p.reducedMotion })}
        />
      </Group>
      {customizing && (
        <PetCustomizer
          provider={customizing}
          onPrefs={onPrefs}
          onClose={() => setCustomizing(null)}
        />
      )}
      {decorating && (
        <DeskCustomizer
          zones={deskZones}
          privacy={p.privacy}
          onPrefs={onPrefs}
          onClose={() => setDecorating(false)}
        />
      )}
    </>
  );
}
