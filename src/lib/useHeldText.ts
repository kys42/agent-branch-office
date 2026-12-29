import { useEffect, useRef, useState, type RefObject } from 'react';

/**
 * A growing text that waits while the person selects in it: drawing the next part would drop
 * their selection. It catches up once the selection is gone, or the text no longer grows.
 */
export function useHeldText(text: string, growing: boolean, box: RefObject<HTMLElement | null>) {
  const [selecting, setSelecting] = useState(false);
  const drawn = useRef(text);
  useEffect(() => {
    if (!growing) return;
    const look = () => {
      const chosen = window.getSelection();
      setSelecting(
        !!chosen && !chosen.isCollapsed && !!box.current && chosen.containsNode(box.current, true),
      );
    };
    look();
    document.addEventListener('selectionchange', look);
    return () => {
      document.removeEventListener('selectionchange', look);
      setSelecting(false);
    };
  }, [growing, box]);
  if (!growing || !selecting) drawn.current = text;
  return drawn.current;
}
