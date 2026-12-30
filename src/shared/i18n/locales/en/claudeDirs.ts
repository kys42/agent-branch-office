/** Extra Claude config folders read like the default one (src/shared/claude-dirs.ts). */
export const claudeDirs = {
  empty: 'None: only the default Claude folder is read.',
  folder: 'Folder (absolute path)',
  placeholder: '/path/to/claude-config',
  add: 'Add folder',
  remove: (dir: string) => `Stop reading ${dir}`,
  invalid: 'Enter an absolute folder path.',
  overlap: 'That is the default Claude folder, inside it, or already listed.',
  full: (max: number) => `Up to ${max} folders.`,
  notRead:
    'This conversation is in a Claude folder no longer read. Add it again under Settings › Tools & records to continue it.',
};
