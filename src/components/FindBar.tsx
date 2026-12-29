import type { ReactNode, RefObject } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';

/**
 * The find bar of the built-in terminals (TermChrome) and of a card's conversation
 * (ConversationFind): the words, how many, the previous and the next match, close. Enter steps
 * to the next match and Shift+Enter to the one before, Esc closes the bar and nothing else.
 */
export function FindBar({
  inputRef,
  value,
  onChange,
  onStep,
  onClose,
  label,
  placeholder,
  count,
  names,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  /** `composing`: the last syllable is still being put together (Korean, Japanese…). */
  onChange: (value: string, composing: boolean) => void;
  onStep: (backward: boolean) => void;
  onClose: () => void;
  label: string;
  placeholder: string;
  /** "3/12", or that nothing was found. */
  count: ReactNode;
  names: { prev: string; next: string; close: string };
}) {
  return (
    <>
      <input
        ref={inputRef}
        autoFocus
        value={value}
        placeholder={placeholder}
        aria-label={label}
        spellCheck={false}
        onChange={(e) =>
          onChange(e.target.value, !!(e.nativeEvent as unknown as InputEvent).isComposing)
        }
        // Capture phase: a terminal panel stops its keys from bubbling to the page's shortcuts,
        // which also keeps them from React's bubbling handlers. Stopped here, Esc never also
        // closes the card (or panel) around the bar.
        onKeyDownCapture={(e) => {
          // Composing Korean: Enter finishes the syllable, not a search step.
          if (e.nativeEvent.isComposing) return;
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Enter') onStep(e.shiftKey);
          else onClose();
        }}
      />
      <span className="term-find-count" aria-live="polite">
        {count}
      </span>
      <button type="button" aria-label={names.prev} title={names.prev} onClick={() => onStep(true)}>
        <ChevronUp size={13} />
      </button>
      <button
        type="button"
        aria-label={names.next}
        title={names.next}
        onClick={() => onStep(false)}
      >
        <ChevronDown size={13} />
      </button>
      <button type="button" aria-label={names.close} title={names.close} onClick={onClose}>
        <X size={13} />
      </button>
    </>
  );
}
