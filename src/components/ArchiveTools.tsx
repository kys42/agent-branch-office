import { useState } from 'react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import type { Session } from '../shared/types';
import { isHelper, isBackground } from '../shared/residents';
import './archive-tools.css';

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
export function ArchiveTools({
  items,
  value,
  onChange,
  privacy,
  count,
}: {
  items: Session[];
  value: typeof archiveFilter;
  onChange: (f: typeof archiveFilter) => void;
  privacy: boolean;
  count: number;
}) {
  const { t } = useI18n();
  const projects = [...new Set(items.map((s) => s.project))].sort();
  const options = {
    main: t.office.storage.main,
    helper: t.office.storage.helper,
    manual: t.office.archive.byYou,
    auto: t.office.archive.aged,
    favorite: t.office.storage.favorite,
    missing: t.office.storage.missing,
    partial: t.office.storage.partial,
  };
  const all = t.office.storage.all,
    project = t.office.storage.projects;
  return (
    <div className="archive-tools">
      <strong>
        {count} / {items.length}
      </strong>
      <select
        aria-label={all}
        value={value.kind}
        onChange={(e) => onChange({ ...value, kind: e.target.value })}
      >
        <option value="">{all}</option>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      {!privacy && (
        <select
          aria-label={project}
          value={value.project}
          onChange={(e) => onChange({ ...value, project: e.target.value })}
        >
          <option value="">
            {project} ({projects.length})
          </option>
          {projects.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      )}
      <input
        type="date"
        aria-label={t.office.storage.from}
        max={value.end}
        value={value.start}
        onChange={(e) => onChange({ ...value, start: e.target.value })}
      />
      <input
        type="date"
        aria-label={t.office.storage.until}
        min={value.start}
        value={value.end}
        onChange={(e) => onChange({ ...value, end: e.target.value })}
      />
      <button onClick={() => onChange(archiveFilter)}>{t.office.storage.reset}</button>
    </div>
  );
}
type StorageApi = NonNullable<typeof api.storage>;
const mb = (n: number) => (n / 1048576).toFixed(1) + ' MB';
export function StoragePanel({ privacy }: { privacy: boolean }) {
  const { t } = useI18n();
  const [data, setData] = useState<Awaited<ReturnType<StorageApi>>>(),
    [group, setGroup] = useState<Parameters<StorageApi>[1]>('month'),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(''),
    [restore, setRestore] = useState('');
  if (!api.storage) return null;
  const run = async (action: Parameters<StorageApi>[0], key = group, name?: string) => {
    setBusy(true);
    setMsg('');
    try {
      setData(await api.storage!(action, key, name));
      setGroup(key);
      setRestore('');
      setMsg(
        action === 'restore'
          ? t.office.storage.restoreDone
          : action === 'rescan'
            ? t.office.storage.rescanDone
            : action === 'report'
              ? ''
              : t.office.storage.done,
      );
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="settings-section storage-panel">
      <h2>{t.office.storage.title}</h2>
      <p>{t.office.storage.info}</p>
      <fieldset disabled={busy} className="archive-tools">
        <button onClick={() => run('report')}>{t.office.storage.check}</button>
        <button onClick={() => run('backup')}>{t.office.storage.exportFile}</button>
        <button onClick={() => run('rescan')}>{t.office.storage.rescan}</button>
        <button onClick={() => run('clean')}>{t.office.storage.clean}</button>
      </fieldset>
      <p role="status">{busy ? t.office.storage.progress : msg}</p>
      {data && (
        <>
          {data.restoreFailed && <p role="alert">{t.office.storage.invalid}</p>}
          <strong>
            DB {mb(data.bytes)} · {t.office.storage.backups} {mb(data.backupBytes)}
          </strong>
          <p>
            {t.office.storage.labels.map((v, i) => v + ' ' + mb(data.sizes[i])).join(' · ')} (
            {t.office.storage.payloads})
          </p>
          <p>
            {t.office.storage.missing} {data.missing} · {t.office.storage.unlinked}{' '}
            {data.detached.join(' / ')}
          </p>
          {!privacy && (
            <>
              <code>{data.dir}</code>
              <div className="archive-tools">
                <select
                  aria-label={t.office.storage.detached}
                  value={restore}
                  onChange={(e) => setRestore(e.target.value)}
                >
                  <option value="">{t.office.storage.choose}</option>
                  {data.files.map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
                {restore && (
                  <>
                    <span>{t.office.storage.warning}</span>
                    <button disabled={busy} onClick={() => run('restore', group, restore)}>
                      {t.office.storage.schedule}
                    </button>
                  </>
                )}
              </div>
              <h3>{t.office.storage.usage}</h3>
              <div className="archive-tools">
                {(['day', 'month', 'project'] as const).map((k, i) => (
                  <button
                    key={k}
                    disabled={busy}
                    aria-pressed={group === k}
                    onClick={() => run('report', k)}
                  >
                    {t.office.storage.periods[i]}
                  </button>
                ))}
              </div>
              <p>
                {t.office.storage.duplicates} {data.duplicates}
              </p>
              <div className="archive-usage">
                {data.usage.map((x) => (
                  <div key={x.key}>
                    <span>{x.key}</span>
                    <b>{x.tokens.toLocaleString()}</b>
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
