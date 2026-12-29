import { startsLine, UNSEEN } from '../shared/conversation-find';
import { phraseRanges } from '../shared/search-match';

/**
 * Marks the words found in the messages on screen with the CSS Custom Highlight API: the browser
 * paints the ranges, so React's elements, a selection and what is copied stay as they are.
 */

const MATCHES = 'card-find';
const CURRENT = 'card-find-current';

interface Line {
  text: string;
  nodes: { node: Text; start: number }[];
}
/** The text drawn in `box`, a line per block as `markdownText` cuts it. */
function drawnLines(box: Element): Line[] {
  const lines: Line[] = [];
  let line: Line = { text: '', nodes: [] };
  const edge = () => {
    if (line.text.trim()) lines.push(line);
    line = { text: '', nodes: [] };
  };
  const walk = (parent: Element) => {
    for (const node of parent.childNodes) {
      if (node instanceof Text) {
        line.nodes.push({ node, start: line.text.length });
        line.text += node.data;
      } else if (node instanceof Element && !node.classList.contains(UNSEEN)) {
        if (node.tagName === 'BR') line.text += '\n';
        const block = startsLine(node.tagName);
        if (block) edge();
        walk(node);
        if (block) edge();
      }
    }
  };
  walk(box);
  edge();
  return lines;
}

function place(line: Line, at: number, end: boolean) {
  // An end sits in the text it closes, a start in the text it opens.
  const found = line.nodes.findLast((n) => (end ? n.start < at : n.start <= at)) ?? line.nodes[0];
  return { node: found.node, offset: Math.min(at - found.start, found.node.length) };
}

/** Each match drawn in a message's `.message-text`, in reading order. */
export function drawnMatches(box: Element, words: string): StaticRange[] {
  return drawnLines(box).flatMap((line) =>
    phraseRanges(line.text, words).map(([from, to]) => {
      const start = place(line, from, false);
      const end = place(line, to, true);
      return new StaticRange({
        startContainer: start.node,
        startOffset: start.offset,
        endContainer: end.node,
        endOffset: end.offset,
      });
    }),
  );
}

/** The same place as a range that can be measured. */
export function liveRange(r: StaticRange): Range {
  const range = document.createRange();
  range.setStart(r.startContainer, r.startOffset);
  range.setEnd(r.endContainer, r.endOffset);
  return range;
}

const registry = () => (typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null);

export function markMatches(all: readonly StaticRange[], current: StaticRange | undefined) {
  const marks = registry();
  if (!marks) return;
  const every = new Highlight();
  for (const range of all) if (range !== current) every.add(range);
  marks.set(MATCHES, every);
  if (current) marks.set(CURRENT, new Highlight(current));
  else marks.delete(CURRENT);
}
export function clearMarks() {
  registry()?.delete(MATCHES);
  registry()?.delete(CURRENT);
}
