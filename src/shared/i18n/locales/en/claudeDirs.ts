/** Extra Claude config folders read like the default one (src/shared/claude-dirs.ts). */
export const claudeDirs = {
  title: 'Extra Claude folders',
  body: 'Other Claude Code config folders to read sessions from, for Claude Code run with another CLAUDE_CONFIG_DIR. Read like the default folder.',
  empty: 'None: only the default Claude folder is read.',
  folder: 'Folder (absolute path)',
  placeholder: '/path/to/claude-config',
  add: 'Add folder',
  remove: (dir: string) => `Stop reading ${dir}`,
  invalid: 'Enter an absolute folder path.',
  overlap: 'That is the default Claude folder, inside it, or already listed.',
  full: (max: number) => `Up to ${max} folders.`,
  notRead:
    'This conversation is in a Claude folder no longer read. Add it again under Settings › Connections to continue it.',
};
