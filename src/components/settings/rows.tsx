import { useId, useState, type ReactNode } from 'react';
import { ChevronRight, Info, TriangleAlert } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import {
  advancedSettings,
  settingShown,
  type SettingId,
  type SettingsRoute,
  type SettingsSection,
} from '../../shared/settings';
import { Toggle } from '../Toggle';
import { useSettings } from './context';

/**
 * One setting: its name, a line, its control on the right, and the rest behind an info button beside
 * the name. What to say comes from the `settingsMenu` catalog and whether it shows from the registry, by its id;
 * a warning (`warn`) is always in sight.
 */
export function Row({
  id,
  children,
  below,
  hint,
  wide = false,
  className = '',
}: {
  id: SettingId;
  /** The control. */
  children?: ReactNode;
  /** Under the row, across its width. */
  below?: ReactNode;
  /** In place of the catalog's line (what a check answered, an invalid value). */
  hint?: ReactNode;
  /** The control takes a line of its own when the row is narrow. */
  wide?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const { env, prefs } = useSettings();
  const name = useId();
  const [open, setOpen] = useState(false);
  if (!settingShown(id, env, prefs)) return null;
  const text = t.settingsMenu.items[id];
  const line = hint ?? text.hint;
  return (
    <div
      className={`setting-item ${className}`}
      data-setting={id}
      role="group"
      aria-labelledby={name}
      tabIndex={-1}
    >
      <div className={`setting-row${wide ? ' setting-row-wide' : ''}`}>
        <div>
          <b id={name}>{text.label}</b>
          {text.more && (
            <button
              type="button"
              className="setting-info"
              aria-label={t.settingsMenu.moreAbout(text.label)}
              aria-expanded={open}
              aria-controls={`${name}-more`}
              onClick={() => setOpen(!open)}
            >
              <Info size={14} aria-hidden="true" />
            </button>
          )}
          {line && <p>{line}</p>}
          {text.warn && (
            <p className="setting-warn">
              <TriangleAlert size={13} aria-hidden="true" />
              <span>{text.warn}</span>
            </p>
          )}
        </div>
        {children}
      </div>
      {text.more && (
        <p className="setting-more" id={`${name}-more`} hidden={!open}>
          {text.more}
        </p>
      )}
      {below}
    </div>
  );
}

export function SwitchRow({
  id,
  checked,
  onChange,
  hint,
  below,
}: {
  id: SettingId;
  checked: boolean;
  onChange: () => void;
  hint?: ReactNode;
  below?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Row id={id} hint={hint} below={below}>
      <Toggle checked={checked} label={t.settingsMenu.items[id].label} onChange={onChange} />
    </Row>
  );
}

/** A choice from a list; `value` always has its option, even one saved by an older version. */
export function SelectRow<T extends string | number>({
  id,
  value,
  options,
  onChange,
  disabled,
  label,
  hint,
}: {
  id: SettingId;
  value: T;
  options: readonly { value: T; label: string; disabled?: boolean }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  /** The control's own name, when the row's is not enough. */
  label?: string;
  hint?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Row id={id} hint={hint}>
      <select
        aria-label={label ?? t.settingsMenu.items[id].label}
        value={value}
        disabled={disabled}
        onChange={(e) =>
          onChange(options.find((o) => String(o.value) === e.target.value)?.value ?? value)
        }
      >
        {options.map((o) => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

/** One of a few, all in sight. */
export function SegmentedRow<T extends string>({
  id,
  value,
  options,
  onChange,
  below,
}: {
  id: SettingId;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  below?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Row id={id} wide below={below}>
      <div className="segmented" role="group" aria-label={t.settingsMenu.items[id].label}>
        {options.map((o) => (
          <button
            type="button"
            key={o.value}
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </Row>
  );
}

/** A one-off action (a reset). */
export function ActionRow({
  id,
  action,
  onClick,
}: {
  id: SettingId;
  action: string;
  onClick: () => void;
}) {
  const { t } = useI18n();
  return (
    <Row id={id}>
      <button
        type="button"
        className="setting-action"
        aria-label={t.settingsMenu.items[id].label}
        onClick={onClick}
      >
        {action}
      </button>
    </Row>
  );
}

/** A titled card of rows. `anchor`: the deep-link name that lands here (`data-guide-section`). */
export function Group({
  title,
  anchor,
  note,
  aside,
  className = '',
  children,
}: {
  title?: string;
  anchor?: SettingsSection;
  /** A line under the card. */
  note?: ReactNode;
  /** Beside the title (a refresh button). */
  aside?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className={`settings-group ${className}`}
      data-guide-section={anchor}
      tabIndex={anchor ? -1 : undefined}
      aria-labelledby={title ? id : undefined}
    >
      {title && (
        <header>
          <h2 id={id}>{title}</h2>
          {aside}
        </header>
      )}
      <div className="settings-list">{children}</div>
      {note && <p className="settings-note">{note}</p>}
    </section>
  );
}

/** The page's rarely changed settings, folded; gone when none of them shows. */
export function Advanced({ route, children }: { route: SettingsRoute; children: ReactNode }) {
  const { t } = useI18n();
  const { env, prefs } = useSettings();
  const count = advancedSettings(route, env, prefs).length;
  if (!count) return null;
  return (
    <details className="settings-list settings-advanced">
      <summary>
        <ChevronRight size={14} aria-hidden="true" />
        {t.settingsMenu.advanced} <span>{t.settingsMenu.advancedCount(count)}</span>
      </summary>
      {children}
    </details>
  );
}

/** The numbers offered plus the saved one, in order. */
export const withSaved = (choices: readonly number[], saved: number) =>
  [...new Set([...choices, saved])].sort((a, b) => a - b);
