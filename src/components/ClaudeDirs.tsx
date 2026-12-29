import { useState } from 'react';
import { FolderPlus, Trash2 } from 'lucide-react';
import { useI18n } from '../lib/i18n';
import { shortPath } from '../lib/format';
import { CLAUDE_EXTRA_DIRS_MAX, normalizeDir, sameOrInside } from '../shared/claude-dirs';
import type { Preferences } from '../shared/types';
import { unsaved } from '../lib/unfinished';

const absolute = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);

/**
 * Settings › 연결: the extra Claude config folders read like the default one
 * (src/shared/claude-dirs.ts). A list of folders, one added by its path.
 */
export function ClaudeDirs({
  prefs,
  onPrefs,
}: {
  prefs: Preferences;
  onPrefs: (patch: Partial<Preferences>) => unknown;
}) {
  const { t } = useI18n();
  const c = t.claudeDirs;
  const dirs = prefs.claudeExtraDirs ?? [];
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const full = dirs.length >= CLAUDE_EXTRA_DIRS_MAX;
  const add = async () => {
    const dir = draft.trim();
    if (!absolute(dir)) return setError(c.invalid);
    if (dirs.some((d) => sameOrInside(dir, d) || sameOrInside(d, dir))) return setError(c.overlap);
    // The collector refuses the default folder (and says why); the draft stays to correct.
    if (await onPrefs({ claudeExtraDirs: [...dirs, normalizeDir(dir)] })) setDraft('');
  };
  return (
    <div className="claude-dirs">
      <h3>{c.title}</h3>
      <p>{c.body}</p>
      {dirs.length === 0 ? (
        <small>{c.empty}</small>
      ) : (
        <ul>
          {dirs.map((dir) => {
            const shown = prefs.privacy ? t.settings.connectors.pathHidden : shortPath(dir);
            return (
              <li key={dir}>
                <code title={prefs.privacy ? undefined : dir}>{shown}</code>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={c.remove(shown)}
                  title={c.remove(shown)}
                  onClick={() => onPrefs({ claudeExtraDirs: dirs.filter((d) => d !== dir) })}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <form
        {...unsaved(!!draft.trim())}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input
          aria-label={c.folder}
          value={draft}
          placeholder={c.placeholder}
          spellCheck={false}
          disabled={full}
          onChange={(e) => {
            setDraft(e.target.value);
            setError('');
          }}
        />
        <button type="submit" className="button" disabled={full || !draft.trim()}>
          <FolderPlus size={13} aria-hidden="true" />
          {c.add}
        </button>
      </form>
      {full && <small>{c.full(CLAUDE_EXTRA_DIRS_MAX)}</small>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
