import { isValidElement, type ReactNode } from 'react';
import Markdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { startsLine, UNSEEN } from '../shared/conversation-find';
import { keepFileLinks, markdownFileLink } from '../shared/links';

/** How a message's markdown is read, drawn (MessageMarkdown) or only its text (below). */
export const MARKDOWN = {
  remarkPlugins: [remarkGfm],
  urlTransform: keepFileLinks(defaultUrlTransform),
};

/**
 * A message's words as its bubble shows them, a line per block (paragraph, list item, cell…):
 * read off the very elements MessageMarkdown draws, so what is found is what is seen. `paths`:
 * file links show their path beside the label (WebLink's FileLink, where it cannot be opened).
 */
export function markdownText(text: string, o: { paths?: boolean } = {}): string[] {
  const lines: string[] = [];
  let line = '';
  const edge = () => {
    if (line.trim()) lines.push(line);
    line = '';
  };
  const walk = (node: ReactNode): void => {
    if (typeof node === 'string' || typeof node === 'number') line += node;
    else if (Array.isArray(node)) node.forEach(walk);
    else if (isValidElement<{ children?: ReactNode; href?: string; className?: string }>(node)) {
      const { type, props } = node;
      // A picture is not shown.
      if (type === 'img' || props.className === UNSEEN) return;
      if (type === 'br') line += '\n';
      const block = typeof type === 'string' && startsLine(type);
      if (block) edge();
      walk(props.children);
      const path = o.paths && type === 'a' ? markdownFileLink(props.href) : null;
      if (path) line += ` ${path}`;
      if (block) edge();
    }
  };
  walk(Markdown({ children: text, ...MARKDOWN }));
  edge();
  return lines;
}
