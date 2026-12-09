import { useId, type ReactNode } from 'react';
import { Eye, EyeOff, Pin } from 'lucide-react';
import { useI18n } from '../lib/i18n';

/**
 * The desk hover tools (hide · pin) for a colleague's row in the big office's list and roster.
 * The row is drawn by its view; what hiding changes comes from the shared `veilToggle`, so a
 * row hides (and shows again) exactly what the desk's eye does.
 */
export function RowTools({
  name,
  veil,
  pinned,
  onVeil,
  onPin,
}: {
  /** Already masked for privacy by the caller. */
  name: string;
  /** From `veilToggle`; no hide button when it has nothing to change. */
  veil?: { veiled: boolean; ids: string[] };
  pinned: boolean;
  onVeil: (ids: string[], on: boolean) => void;
  onPin?: () => void;
}) {
  const { t } = useI18n();
  const v = t.desk.veil;
  const p = t.desk.pin;
  const canVeil = !!veil && veil.ids.length > 0;
  if (!canVeil && !onPin) return null;
  return (
    <span className={`row-tools ${pinned || veil?.veiled ? 'has-state' : ''}`}>
      {canVeil && (
        <RowTool
          className={`row-veil ${veil.veiled ? 'is-veiled' : ''}`}
          label={veil.veiled ? v.showLabel(name) : v.label(name)}
          title={veil.veiled ? v.showTitle : v.title}
          hint={veil.veiled ? v.showHint : v.hint}
          pressed={veil.veiled}
          onClick={() => onVeil(veil.ids, !veil.veiled)}
        >
          {veil.veiled ? (
            <Eye size={13} strokeWidth={2.4} />
          ) : (
            <EyeOff size={13} strokeWidth={2.4} />
          )}
        </RowTool>
      )}
      {onPin && (
        <RowTool
          className={`row-pin ${pinned ? 'is-pinned' : ''}`}
          label={pinned ? p.unpinLabel(name) : p.label(name)}
          title={pinned ? p.pinnedTitle : p.title}
          hint={p.hint}
          pressed={pinned}
          onClick={onPin}
        >
          <Pin size={13} strokeWidth={2.4} />
        </RowTool>
      )}
    </span>
  );
}

function RowTool({
  className,
  label,
  title,
  hint,
  pressed,
  onClick,
  children,
}: {
  className: string;
  label: string;
  title: string;
  hint: string;
  pressed: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  const tip = useId();
  return (
    <button
      className={`row-tool ${className}`}
      aria-label={label}
      aria-pressed={pressed}
      aria-describedby={tip}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      {children}
      <span className="veil-tip" role="tooltip" id={tip}>
        <b>{title}</b>
        {hint}
      </span>
    </button>
  );
}
