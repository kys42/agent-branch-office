import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useI18n } from '../../lib/i18n';
import { ACCENT_CHOICES, ACCENT_PALETTES, accentColor } from '../../shared/accent';
import { GLASS_MAX, GLASS_STEP, glassLevel } from '../../shared/glass';
import { READING_FONT_CHOICES, TEXT_SIZE_CHOICES, textPrefs } from '../../shared/text-prefs';
import { useSettings } from './context';
import { ActionRow, Advanced, Group, Row, SegmentedRow } from './rows';

export function LookPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const s = t.settings;
  const { prefs, onPrefs, notify } = useSettings();
  const text = textPrefs(prefs);
  const accent = accentColor(prefs);
  return (
    <>
      {/* #246: reading text only; the preview line follows the choice live, like every window. */}
      <Group title={g.text} anchor="text">
        <SegmentedRow
          id="text-size"
          value={text.size}
          options={TEXT_SIZE_CHOICES.map((value) => ({ value, label: s.text.sizes[value] }))}
          onChange={(textSize) => onPrefs({ textSize })}
        />
        <SegmentedRow
          id="reading-font"
          value={text.font}
          options={READING_FONT_CHOICES.map((value) => ({ value, label: s.text.fonts[value] }))}
          onChange={(readingFont) => onPrefs({ readingFont })}
        />
        <figure className="text-preview">
          <figcaption>{s.text.preview}</figcaption>
          <p>{s.text.previewText}</p>
        </figure>
      </Group>
      {/* The chrome's accent: each swatch shows its own colour for the window's appearance, and
          the preview bubble follows the saved choice live, like every window. */}
      <Group title={g.colour}>
        <Row
          id="accent"
          wide
          below={
            <figure className="text-preview accent-preview">
              <figcaption>
                {s.text.preview} · {s.accent.names[accent]}
              </figcaption>
              <p className="accent-preview-bubble">{s.accent.previewText}</p>
            </figure>
          }
        >
          <div className="accent-swatches" role="radiogroup" aria-label={s.accent.title}>
            {ACCENT_CHOICES.map((choice) => {
              const tones = ACCENT_PALETTES[choice];
              return (
                <button
                  type="button"
                  role="radio"
                  key={choice}
                  className="accent-swatch"
                  aria-checked={accent === choice}
                  aria-label={s.accent.names[choice]}
                  title={s.accent.names[choice]}
                  data-accent-choice={choice}
                  style={
                    {
                      '--swatch-light': tones.light.accent,
                      '--swatch-dark': tones.dark.accent,
                    } as CSSProperties
                  }
                  onClick={() => onPrefs({ accentColor: choice })}
                >
                  <span aria-hidden="true" />
                </button>
              );
            })}
          </div>
        </Row>
        <GlassRow level={glassLevel(prefs)} onChange={(windowGlass) => onPrefs({ windowGlass })} />
      </Group>
      <Advanced route={{ page: 'look' }}>
        <ActionRow
          id="panel-reset"
          action={s.dock.resetButton}
          onClick={() =>
            // A stamp every window hears (the big office is another renderer).
            void onPrefs({ panelWidthsResetAt: Date.now() }).then(
              (saved) => saved && notify(s.panels.resetDone),
            )
          }
        />
      </Advanced>
    </>
  );
}

/**
 * The glass slider: saves once the hand stops (a drag would otherwise write the preferences on
 * every step); every window, this one too, follows the saved value. `null` is each platform's
 * look from before.
 */
function GlassRow({
  level,
  onChange,
}: {
  level: number | null;
  onChange: (level: number | null) => void;
}) {
  const { t } = useI18n();
  const s = t.settings.glass;
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** A value still waiting for its save: leaving the settings saves it rather than dropping it. */
  const pending = useRef<number | null>(null);
  const save = useRef(onChange);
  save.current = onChange;
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (pending.current !== null) save.current(pending.current);
    },
    [],
  );
  // The draft holds until the saved value comes back, so the slider never jumps back meanwhile.
  useEffect(() => {
    if (draft !== null && level === draft && pending.current === null) setDraft(null);
  }, [level, draft]);
  const shown = draft ?? level;
  const move = (value: number) => {
    setDraft(value);
    pending.current = value;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      pending.current = null;
      save.current(value);
    }, 250);
  };
  return (
    <Row
      id="glass"
      wide
      below={
        level !== null && (
          <div className="glass-reset">
            <p>{s.resetHint}</p>
            <button
              type="button"
              className="setting-action"
              onClick={() => {
                clearTimeout(timer.current);
                pending.current = null;
                setDraft(null);
                onChange(null);
              }}
            >
              {s.reset}
            </button>
          </div>
        )
      }
    >
      <div className="glass-control">
        <input
          type="range"
          min={0}
          max={GLASS_MAX}
          step={GLASS_STEP}
          value={shown ?? 10}
          aria-label={t.settingsMenu.items.glass.label}
          aria-valuetext={shown === null ? s.off : s.value(shown)}
          onChange={(e) => move(Number(e.target.value))}
        />
        <output aria-live="polite">{shown === null ? s.off : s.value(shown)}</output>
      </div>
    </Row>
  );
}
