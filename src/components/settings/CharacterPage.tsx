import { Pencil } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { DESK_CHAIRS, DESK_ITEMS, DESK_MONITORS, DESK_TOPS, deskLook } from '../../shared/desks';
import { PET_ACCESSORIES, PET_CHARACTERS, petLook } from '../../shared/pets';
import { PROVIDER_IDS, PROVIDERS } from '../../shared/types';
import { DeskPreview } from '../DeskCustomizer';
import { Sprite } from '../Sprite';
import { useSettings } from './context';
import { Group, Row, SwitchRow } from './rows';

export function CharacterPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const { prefs: p, onPrefs, editLook } = useSettings();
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
                    onClick={() => editLook.character(provider)}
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
              onClick={editLook.desks}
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
    </>
  );
}
