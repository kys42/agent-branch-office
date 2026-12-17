import { useEffect, useId, useRef, useState } from 'react';
import { FolderPlus, Plus, RotateCw, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { shortPath } from '../lib/format';
import { Toggle } from './Toggle';
import {
  CLAUDE_PROFILE_COMMAND,
  CLAUDE_PROFILE_LABEL_MAX,
  CLAUDE_PROFILE_MAX,
  freeProfileId,
  profileBadgesOn,
  profileIdFor,
  profileLabelFor,
  sameOrInside,
  type ClaudeProfile,
  type ClaudeProfileCandidates,
} from '../shared/claude-profiles';
import type { Connector, Preferences } from '../shared/types';

const absolute = (p: string) => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p);
const folderName = (root: string) =>
  root
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() ?? root;

/**
 * Settings › 연결 › Claude 프로필: the extra Claude config folders the office reads
 * (src/shared/claude-profiles.ts). Folders and launchers found on this computer are offered,
 * never added by themselves; each profile keeps a badge, a folder and a launch command.
 */
export function ClaudeProfiles({
  prefs,
  connector,
  privacy,
  active,
  desktop,
  onPrefs,
}: {
  prefs: Preferences;
  /**
   * In the desktop app: folders and launch commands are chosen here only (a web preview client
   * never chooses what program this computer runs; its collector refuses it too).
   */
  desktop: boolean;
  /** The Claude connector: each profile's folder found or not, and its sessions. */
  connector?: Connector;
  privacy: boolean;
  /** Its category is open: discovery runs then, once. */
  active: boolean;
  onPrefs: (patch: Partial<Preferences>) => unknown;
}) {
  const { t } = useI18n();
  const c = t.claudeProfiles;
  const id = useId();
  const profiles = prefs.claudeProfiles ?? [];
  const [found, setFound] = useState<ClaudeProfileCandidates | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState(false);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState('');
  const [asked, setAsked] = useState(false);
  const scan = async () => {
    if (!api.claudeProfileCandidates) return;
    setScanning(true);
    setScanError(false);
    try {
      setFound(await api.claudeProfileCandidates());
    } catch {
      setScanError(true);
    } finally {
      setScanning(false);
    }
  };
  useEffect(() => {
    if (!active || asked || privacy || !desktop) return;
    setAsked(true);
    void scan();
  }, [active, asked, privacy, desktop]);
  // Each change builds on the one before it, even before the settings come back: an edit and a
  // switch right after it both stay. The settings replace it when they arrive.
  const latest = useRef(profiles);
  const accepted = useRef(profiles);
  useEffect(() => {
    latest.current = accepted.current = prefs.claudeProfiles ?? [];
  }, [prefs.claudeProfiles]);
  const save = async (next: ClaudeProfile[]) => {
    latest.current = next;
    // A refused change (the default folder, say) is no base for the next one, unless a newer
    // change already took its place.
    const ok = await Promise.resolve(onPrefs({ claudeProfiles: next })).catch(() => false);
    if (!ok && latest.current === next) latest.current = accepted.current;
    return ok;
  };
  const change = (pid: string, patch: Partial<ClaudeProfile>) =>
    save(latest.current.map((p) => (p.id === pid ? { ...p, ...patch } : p)));
  const taken = (root: string) =>
    profiles.some((p) => sameOrInside(root, p.root) || sameOrInside(p.root, root));
  const add = (root: string, command?: string) => {
    const name = folderName(root);
    const base = profileIdFor(name) ?? 'profile';
    const profile: ClaudeProfile = {
      id: freeProfileId(
        base,
        latest.current.map((p) => p.id),
      ),
      label: profileLabelFor(name),
      root,
      ...(command && { command }),
    };
    return save([...latest.current, profile]);
  };
  const addManual = () => {
    const root = manual.trim().replace(/[\\/]+$/, '');
    if (!absolute(root)) return setManualError(c.invalidRoot);
    if (taken(root)) return setManualError(c.duplicateRoot);
    const command = found?.launchers.find((l) => l.name === folderName(root).slice(1))?.name;
    setManual('');
    setManualError('');
    void add(root, command);
  };
  const full = profiles.length >= CLAUDE_PROFILE_MAX;
  const offers = (found?.folders ?? []).filter((f) => !taken(f.root));
  const states = new Map((connector?.profiles ?? []).map((p) => [p.id, p]));
  const launchers = found?.launchers ?? [];
  const pathShown = (root: string) => shortPath(root);
  // Labels, folders and launchers may say whose account it is: none of it while hidden.
  if (privacy)
    return (
      <section
        className="settings-section claude-profiles"
        data-guide-section="profiles"
        tabIndex={-1}
      >
        <h2>{c.title}</h2>
        <p>{c.body}</p>
        <p className="claude-profiles-note">{c.hidden}</p>
      </section>
    );
  return (
    <section
      className="settings-section claude-profiles"
      data-guide-section="profiles"
      tabIndex={-1}
    >
      <h2>{c.title}</h2>
      <p>{c.body}</p>
      {launchers.length > 0 && (
        <datalist id={`${id}-launchers`}>
          {launchers.map((l) => (
            <option key={l.name} value={l.name} />
          ))}
        </datalist>
      )}
      {profiles.length === 0 ? (
        <p className="claude-profiles-empty">{c.empty}</p>
      ) : (
        <ul className="claude-profile-list">
          {profiles.map((p) => {
            const on = p.enabled !== false;
            const state = states.get(p.id);
            const commandOk = !p.command || CLAUDE_PROFILE_COMMAND.test(p.command);
            return (
              <li key={p.id} className="connector-card claude-profile" data-profile={p.id}>
                <div className="claude-profile-head">
                  <span className="profile-badge profile-badge-lg">{p.label}</span>
                  <code title={p.root}>{pathShown(p.root)}</code>
                  <span
                    className={`connection-state connection-${
                      !on
                        ? 'paused'
                        : state?.state === 'connected'
                          ? 'connected'
                          : state
                            ? 'error'
                            : 'paused'
                    }`}
                  >
                    {!on
                      ? c.state.off
                      : state?.state === 'connected'
                        ? c.state.connected(state.count)
                        : state
                          ? c.state.missing
                          : c.state.pending}
                  </span>
                  <Toggle
                    checked={on}
                    label={c.enabled(p.label)}
                    onChange={() => change(p.id, { enabled: !on })}
                  />
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={c.remove(p.label)}
                    title={c.remove(p.label)}
                    onClick={() => save(latest.current.filter((x) => x.id !== p.id))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
                <div className="claude-profile-fields">
                  <label>
                    <span>{c.label}</span>
                    <input
                      key={`label:${p.label}`}
                      aria-label={c.labelAria(p.label)}
                      defaultValue={p.label}
                      maxLength={CLAUDE_PROFILE_LABEL_MAX}
                      onBlur={(e) => {
                        const label = e.target.value.trim();
                        if (label && label !== p.label) change(p.id, { label });
                        else e.target.value = p.label;
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    />
                  </label>
                  <label>
                    <span>{c.command}</span>
                    <input
                      key={`command:${p.command ?? ''}`}
                      aria-label={c.commandAria(p.label)}
                      aria-invalid={!commandOk || undefined}
                      defaultValue={p.command ?? ''}
                      placeholder={c.commandPlaceholder}
                      readOnly={!desktop}
                      list={launchers.length ? `${id}-launchers` : undefined}
                      spellCheck={false}
                      onBlur={(e) => {
                        const command = e.target.value.trim();
                        if (!desktop || command === (p.command ?? '')) return;
                        if (command && !CLAUDE_PROFILE_COMMAND.test(command)) {
                          e.target.value = p.command ?? '';
                          return;
                        }
                        save(
                          latest.current.map((x) => {
                            if (x.id !== p.id) return x;
                            const next: ClaudeProfile = { ...x, command };
                            if (!command) delete next.command;
                            return next;
                          }),
                        );
                      }}
                      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                    />
                  </label>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <small className="claude-profiles-hint">{desktop ? c.commandHint : c.desktopOnly}</small>
      {full && <p className="claude-profiles-note">{c.full(CLAUDE_PROFILE_MAX)}</p>}
      {desktop && api.claudeProfileCandidates && (
        <div className="claude-profile-offers">
          <div className="claude-profile-offers-head">
            <b>{c.suggestions}</b>
            <button
              type="button"
              className="button subtle"
              disabled={scanning}
              onClick={() => void scan()}
            >
              <RotateCw size={13} aria-hidden="true" />
              {scanning ? c.scanning : c.scan}
            </button>
          </div>
          <small>{c.suggestionsHint}</small>
          {scanError && <p role="alert">{c.scanFailed}</p>}
          {found && !offers.length && !scanError && <p>{c.noSuggestions}</p>}
          {offers.length > 0 && (
            <ul className="claude-profile-offer-list">
              {offers.map((f) => (
                <li key={f.root} data-candidate={f.id}>
                  <span className="profile-badge">{f.label}</span>
                  <code>{pathShown(f.root)}</code>
                  {f.command && <em>{c.matched(f.command)}</em>}
                  <button
                    type="button"
                    className="button"
                    disabled={full}
                    aria-label={`${c.add} · ${f.name}`}
                    onClick={() => void add(f.root, f.command)}
                  >
                    <Plus size={13} aria-hidden="true" />
                    {c.add}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {launchers.length > 0 && (
            <p className="claude-profile-launchers">
              {c.launchers}:{' '}
              {launchers.map((l, i) => (
                <span key={l.name}>
                  {i > 0 && ', '}
                  <code>{l.name}</code>
                </span>
              ))}
            </p>
          )}
        </div>
      )}
      {desktop && (
        <form
          className="claude-profile-manual"
          onSubmit={(e) => {
            e.preventDefault();
            addManual();
          }}
        >
          <label>
            <span>{c.manualRoot}</span>
            <input
              aria-label={c.rootAria}
              value={manual}
              placeholder={c.manualRootPlaceholder}
              spellCheck={false}
              onChange={(e) => {
                setManual(e.target.value);
                setManualError('');
              }}
            />
          </label>
          <button type="submit" className="button" disabled={full || !manual.trim()}>
            <FolderPlus size={13} aria-hidden="true" />
            {c.addManual}
          </button>
          {manualError && <p role="alert">{manualError}</p>}
        </form>
      )}
      <div className="setting-row">
        <div>
          <b>{c.badge}</b>
          <p>{c.badgeHint}</p>
        </div>
        <Toggle
          checked={profileBadgesOn(prefs)}
          label={c.badge}
          onChange={() => onPrefs({ claudeProfileBadge: !profileBadgesOn(prefs) })}
        />
      </div>
      {profiles.length > 0 && <small className="claude-profiles-hint">{c.quota}</small>}
    </section>
  );
}
