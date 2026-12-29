import { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import { parseArtifact } from '../shared/office';
import { api, isDesktop } from '../lib/api';
import { MARKDOWN } from '../lib/markdown-text';
import { WebLink } from './WebLink';

/** The same message formatting in conversations, saved messages and their notes/context. */
export const MessageMarkdown = memo(function MessageMarkdown({
  text,
  notify,
  interactive = true,
}: {
  text: string;
  notify: (s: string) => void;
  interactive?: boolean;
}) {
  return (
    <ReactMarkdown
      {...MARKDOWN}
      components={{
        a: ({ href, children }) => {
          if (!interactive) return <span>{children}</span>;
          const link = href ? parseArtifact(href) : null;
          return link ? (
            <a
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                if (isDesktop) {
                  e.preventDefault();
                  void api.openArtifact(link.url).catch((e) => notify(e.message));
                }
              }}
            >
              {children}
            </a>
          ) : (
            <WebLink href={href}>{children}</WebLink>
          );
        },
        img: () => null,
      }}
    >
      {text}
    </ReactMarkdown>
  );
});
