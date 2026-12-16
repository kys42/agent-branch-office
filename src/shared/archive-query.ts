import type { Session, Provider } from './types';
import { isHelper, isBackground } from './residents';
import { sessionName } from './office';
export const archiveDate = (at: number) => {
  const d = new Date(at);
  return new Date(at - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
export const archiveFilter = { project: '', kind: '', start: '', end: '' };
export function matchesArchive(s: Session, f: typeof archiveFilter) {
  const date = archiveDate(s.updatedAt);
  const helper = isHelper(s) || isBackground(s);
  return (
    (!f.project || f.project === s.project) &&
    (!f.start || date >= f.start) &&
    (!f.end || date <= f.end) &&
    (!f.kind ||
      (
        {
          main: !helper,
          helper,
          manual: s.archived,
          auto: !s.archived,
          favorite: s.favorite,
          missing: s.sourceMissing,
          partial: s.partial,
        } as Record<string, boolean | undefined>
      )[f.kind])
  );
}

export type ArchiveQuery = typeof archiveFilter & {
  provider: Provider | 'all';
  query: string;
  sort: 'recent' | 'frequent';
  page: number;
};
export interface ArchivePage {
  rows: Session[];
  projects: string[];
  count: number;
  parents: Record<string, string>;
}
export function archiveMatches(s: Session, f: ArchiveQuery) {
  return (
    matchesArchive(s, f) &&
    (f.provider === 'all' || s.provider === f.provider) &&
    [sessionName(s), s.project, s.area?.name ?? '']
      .join(' ')
      .toLowerCase()
      .includes(f.query.toLowerCase())
  );
}
