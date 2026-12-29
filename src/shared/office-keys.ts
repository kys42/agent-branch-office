import type { KeyLike } from './term-keys';

/** What a key does in the big office (App.tsx runs it; Esc and typing in a field are its own). */
export type OfficeKey =
  /** ⌘K / Ctrl+K: opens and closes the palette, from a field too. */
  | 'toggle-find'
  | 'find'
  | 'help'
  | 'next'
  | 'previous'
  | 'mark-read'
  | 'fit'
  | 'zoom-in'
  | 'zoom-out'
  | 'office'
  | 'lounge'
  | 'archive';

/**
 * The big office's own keys. Physical keys (`code`), so they also work while the Korean input
 * source is active (J → ㅓ); punctuation keeps its character under that layout, letters do not.
 */
export function officeKey(e: KeyLike): OfficeKey | null {
  if (e.metaKey || e.ctrlKey) return e.code === 'KeyK' ? 'toggle-find' : null;
  if (e.altKey) return null;
  if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) return 'help';
  if (e.key === '/' || e.code === 'Slash') return 'find';
  switch (e.code) {
    case 'KeyJ':
      return 'next';
    case 'KeyK':
      return 'previous';
    case 'KeyR':
      return 'mark-read';
    case 'KeyF':
      return 'fit';
    case 'Equal':
    case 'NumpadAdd':
      return 'zoom-in';
    case 'Minus':
    case 'NumpadSubtract':
      return 'zoom-out';
    case 'Digit1':
      return 'office';
    case 'Digit2':
      return 'lounge';
    case 'Digit3':
      return 'archive';
    default:
      return null;
  }
}
