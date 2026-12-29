import { RotateCw } from 'lucide-react';
import { useI18n } from '../../lib/i18n';
import { ago, shortPath } from '../../lib/format';
import { isWindows } from '../../lib/platform';
import { PROVIDERS } from '../../shared/types';
import { StoragePanel } from '../ArchiveTools';
import { ClaudeDirs } from '../ClaudeDirs';
import { Sprite } from '../Sprite';
import { Toggle } from '../Toggle';
import { useSettings } from './context';
import { Advanced, Group, Row, SelectRow } from './rows';

export function DataPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const s = t.settings;
  const { prefs: p, env, onPrefs, onRefresh } = useSettings();
  return (
    <>
      <Group
        title={g.tools}
        anchor="connections"
        note={isWindows && <span className="windows-support-note">{s.windowsSupport}</span>}
      >
        <Row id="connectors" below={<Connectors />}>
          <button
            type="button"
            className="icon-btn"
            aria-label={s.connectors.refresh}
            title={s.connectors.refresh}
            onClick={onRefresh}
          >
            <RotateCw size={16} />
          </button>
        </Row>
      </Group>
      <Group title={g.records} anchor="records">
        <SelectRow
          id="max-sessions"
          label={s.records.aria}
          value={p.maxSessions}
          options={[...new Set([60, 120, 300, p.maxSessions])]
            .sort((a, b) => a - b)
            .map((n) => ({ value: n, label: s.records.recent(n) }))}
          onChange={(maxSessions) => onPrefs({ maxSessions })}
        />
      </Group>
      {env.storage && (
        <Group title={g.storage}>
          <Row id="storage" below={<StoragePanel privacy={p.privacy} />} />
        </Group>
      )}
      <Advanced route={{ page: 'data' }}>
        {/* This computer's folders: never in the sample office. */}
        <Row id="claude-dirs" below={<ClaudeDirs prefs={p} onPrefs={onPrefs} />} />
        <Row
          id="mcp"
          below={
            <div className="mcp-card">
              <p>
                {s.mcp.bodyBefore}
                <code>npm run mcp</code>
                {s.mcp.bodyAfter}
              </p>
              <small>{s.mcp.footnote}</small>
            </div>
          }
        />
      </Advanced>
    </>
  );
}

function Connectors() {
  const { t } = useI18n();
  const s = t.settings.connectors;
  const { snapshot, prefs: p, onPrefs } = useSettings();
  return snapshot.connectors.map((c) => (
    <div className="connector-card" key={c.provider}>
      <div className="connector-title">
        <div className={`face face-lg face-${c.provider}`}>
          <Sprite
            provider={c.provider}
            mood={c.state === 'connected' ? 'idle' : 'sleep'}
            size={40}
          />
        </div>
        <div>
          <h3>
            {PROVIDERS[c.provider].name}
            <em>{s.count(c.count)}</em>
          </h3>
          <span className={`connection-state connection-${c.state}`}>
            {c.state === 'connected'
              ? s.connected
              : c.state === 'paused'
                ? s.paused
                : c.state === 'missing'
                  ? s.missing
                  : s.error}
          </span>
        </div>
        <Toggle
          checked={p.enabledProviders.includes(c.provider)}
          label={s.collect(PROVIDERS[c.provider].name)}
          onChange={() =>
            onPrefs({
              enabledProviders: p.enabledProviders.includes(c.provider)
                ? p.enabledProviders.filter((x) => x !== c.provider)
                : [...p.enabledProviders, c.provider],
            })
          }
        />
      </div>
      <code>{p.privacy ? s.pathHidden : shortPath(c.path)}</code>
      <p>{c.message}</p>
      <small>
        {c.lastSync ? s.checkedAgo(ago(c.lastSync)) : s.notChecked} · {s.readOnly}
      </small>
    </div>
  ));
}
