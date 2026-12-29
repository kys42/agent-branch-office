import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * A growing text that waits while the person selects in it: drawing the next part would drop
 * their selection. It catches up once the selection is gone, also when it stopped growing first.
 */
export function useHeldText(text: string, growing: boolean, box: RefObject<HTMLElement | null>) {
  const [selecting, setSelecting] = useState(false);
  const drawn = useRef(text);
  const listening = growing || selecting;
  useEffect(() => {
    if (!listening) return;
    const look = () => {
      const chosen = window.getSelection();
      setSelecting(
        !!chosen && !chosen.isCollapsed && !!box.current && chosen.containsNode(box.current, true),
      );
    };
    look();
    document.addEventListener('selectionchange', look);
    return () => document.removeEventListener('selectionchange', look);
  }, [listening, box]);
  if (!selecting) drawn.current = text;
  return drawn.current;
}
