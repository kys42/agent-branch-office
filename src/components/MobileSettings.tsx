import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { isLoopback, type MobileCommand, type MobileSettings as State } from '../shared/mobile';
import { useReadInSight } from './settings/context';
import { Group, Row } from './settings/rows';
import './mobile-settings.css';
/** Same as the toasts in the dock, cards and settings window. */
const NOTICE_MS = 3600;
export function MobileSettings({ privacy }: { privacy: boolean }) {
  const { t } = useI18n();
  const [state, setState] = useState<State | null>(null),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [unread, setUnread] = useState(false),
    [notice, setNotice] = useState(''),
    [show, setShow] = useState(false);
  const mounted = useRef(true),
    requestVersion = useRef(0),
    noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Like the app's other toasts: a confirmation that clears itself instead of lingering.
  const flash = useCallback((text: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = text ? setTimeout(() => setNotice(''), NOTICE_MS) : null;
    setNotice(text);
  }, []);
  /** An address or port chosen and not applied yet: reading the state again leaves it alone. */
  const [draft, setDraft] = useState<{ address?: string; port?: number }>({});
  /** Asked for by a press, and not answered yet. */
  const asked = useRef(false);
  const reload = useCallback(async () => {
    if (!api.mobile) return;
    const version = ++requestVersion.current;
    asked.current = true;
    setLoading(true);
    setError('');
    try {
      const next = await api.mobile({ action: 'state' });
      if (!mounted.current || version !== requestVersion.current) return;
      setState(next);
      setUnread(false);
    } catch {
      if (mounted.current && version === requestVersion.current) setUnread(true);
    } finally {
      if (mounted.current && version === requestVersion.current) {
        asked.current = false;
        setLoading(false);
      }
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      asked.current = false;
      requestVersion.current++;
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);
  // Another window may have turned it on or off, moved it or changed the code. Read quietly: what
  // is being typed keeps its field, and a press on its way is not overtaken.
  useReadInSight(() => {
    if (!api.mobile || asked.current) return;
    if (!state) return void reload();
    const version = ++requestVersion.current;
    const mine = () => mounted.current && version === requestVersion.current;
    void api.mobile({ action: 'state' }).then(
      (next) => {
        if (!mine()) return;
        setState(next);
        setUnread(false);
      },
      () => mine() && setUnread(true),
    );
  });
  useEffect(() => {
    if (privacy) setShow(false);
  }, [privacy]);
  if (!api.mobile) return null;
  if (!state)
    return (
      <div className="mobile-settings">
        <Group>
          <div className="settings-block">
            {loading ? (
              <p role="status">{t.mobile.loading}</p>
            ) : (
              <>
                <p role="alert">{t.mobile.settingsLoadFailed}</p>
                <button type="button" className="setting-action" onClick={() => void reload()}>
                  {t.mobile.refreshServer}
                </button>
              </>
            )}
          </div>
        </Group>
      </div>
    );
  // While it runs its fields are locked: they say where it is.
  const { address, port } = state.running ? state : { ...state, ...draft };
  const command = async (value: MobileCommand) => {
    const version = ++requestVersion.current;
    asked.current = true;
    setBusy(true);
    setError('');
    flash('');
    try {
      const next = await api.mobile!(value);
      if (!mounted.current || version !== requestVersion.current) return;
      setState(next);
      setUnread(false);
      if (value.action === 'configure') setDraft({});
    } catch (e) {
      if (mounted.current && version === requestVersion.current) setError((e as Error).message);
    } finally {
      if (mounted.current && version === requestVersion.current) {
        asked.current = false;
        setBusy(false);
      }
    }
  };
  const copy = async (value: string) => {
    flash('');
    setError('');
    try {
      await api.copyText!(value);
      if (mounted.current) flash(t.mobile.copied);
    } catch {
      if (mounted.current) setError(t.mobile.copyFailed);
    }
  };
  const off = busy || loading;
  const wrong = error || (unread && t.mobile.settingsLoadFailed) || state.error;
  return (
    <div className="mobile-settings">
      <Group>
        <Row
          id="mobile"
          below={
            <>
              <div className="mobile-server-status">
                <p role="status">
                  {state.running
                    ? t.mobile.serverRunning
                    : state.enabled
                      ? t.mobile.serverStopped
                      : t.mobile.serverDisabled}
                </p>
                {state.enabled && !state.running && (
                  <button
                    type="button"
                    className="setting-action"
                    disabled={off}
                    onClick={() =>
                      void command({ action: 'configure', enabled: true, address, port })
                    }
                  >
                    {t.mobile.retry}
                  </button>
                )}
                <button
                  type="button"
                  className="setting-action"
                  disabled={off}
                  onClick={() => void reload()}
                >
                  {t.mobile.refreshServer}
                </button>
              </div>
              {wrong && (
                <p role="alert" className="settings-error">
                  {wrong}
                </p>
              )}
              {notice && <p role="status">{notice}</p>}
            </>
          }
        >
          <button
            type="button"
            role="switch"
            aria-label={t.mobile.enable}
            aria-checked={state.enabled}
            className={`toggle ${state.enabled ? 'on' : ''}`}
            disabled={off}
            onClick={() =>
              void command({ action: 'configure', enabled: !state.enabled, address, port })
            }
          >
            <span />
          </button>
        </Row>
      </Group>
      <Group>
        <Row
          id="mobile-address"
          below={
            <>
              <div className="mobile-network">
                <label>
                  {t.mobile.address}
                  <select
                    aria-label={t.mobile.addressLabel}
                    value={address}
                    disabled={off || state.running}
                    onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                  >
                    {[...new Set([...state.addresses, state.address, address])].map((a) => (
                      <option key={a} value={a}>
                        {isLoopback(a) ? t.mobile.loopback : `Tailscale · ${a}`}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t.mobile.port}
                  <input
                    aria-label={t.mobile.portLabel}
                    type="number"
                    min={1024}
                    max={65535}
                    value={port}
                    disabled={off || state.running}
                    onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
                  />
                </label>
              </div>
              {state.addresses.length === 1 && <p>{t.mobile.installTailnet}</p>}
              {state.url && !privacy && (
                <div className="mobile-link">
                  <code>{state.url}</code>
                  <button
                    type="button"
                    className="setting-action"
                    onClick={() => void copy(state.url!)}
                  >
                    {t.mobile.copyUrl}
                  </button>
                </div>
              )}
              {state.running && <p>{t.mobile.exposureHint}</p>}
            </>
          }
        />
        {state.accessCode && !privacy && (
          <Row
            id="mobile-code"
            below={
              <div className="mobile-code">
                <code>{show ? state.accessCode : '••••••••••••••••'}</code>
                <div>
                  <button type="button" className="setting-action" onClick={() => setShow(!show)}>
                    {show ? t.mobile.hide : t.mobile.show}
                  </button>
                  <button
                    type="button"
                    className="setting-action"
                    onClick={() => void copy(state.accessCode!)}
                  >
                    {t.mobile.copyCode}
                  </button>
                  <button
                    type="button"
                    className="setting-action"
                    disabled={off}
                    onClick={() => {
                      setShow(false);
                      void command({ action: 'rotate' });
                    }}
                  >
                    {t.mobile.rotate}
                  </button>
                </div>
              </div>
            }
          />
        )}
        <details className="setting-item mobile-help" data-setting="mobile-help" tabIndex={-1}>
          <summary>{t.mobile.connectionHelp}</summary>
          <ol>
            <li>{t.mobile.helpNetwork}</li>
            <li>{isLoopback(address) ? t.mobile.helpLoopback : t.mobile.helpAddress}</li>
            <li>{t.mobile.helpAwake}</li>
            <li>{t.mobile.helpCode}</li>
          </ol>
          <p>{t.mobile.helpBoundary}</p>
        </details>
      </Group>
    </div>
  );
}
