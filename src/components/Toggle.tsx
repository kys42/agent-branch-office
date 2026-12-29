/** The settings switch: Settings and the terminal manager's ⚙ panel (#535) draw the same one. */
export function Toggle({
  checked,
  onChange,
  label,
  describedBy,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
  /** The id of a warning about turning it on. */
  describedBy?: string;
}) {
  return (
    <button
      className={`toggle ${checked ? 'on' : ''}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-describedby={describedBy}
      onClick={onChange}
    >
      <span />
    </button>
  );
}
