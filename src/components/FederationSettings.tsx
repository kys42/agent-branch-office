import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { OFFICE_COLORS, OFFICE_SWATCH, type OfficeColor } from '../shared/federation';
import { edited } from '../lib/unfinished';
import type { FederationCommand, FederationState, PeerInput } from '../shared/federation';

export function FederationSettings({ snapshot }: { snapshot?: FederationState }) {
  const { t } = useI18n();
  const f = t.federation;
  const [state, setState] = useState<FederationState | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (snapshot) {
      setState(snapshot);
      return;
    }
    void api.federation?.({ action: 'state' }).then(
      (s) => active && setState(s),
      () => {},
    );
    return () => {
      active = false;
    };
  }, [snapshot]);
  // Where the focus was in the form being saved: back there after, unless it went elsewhere.
  const back = useRef<{ office: string; at: number } | null>(null);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    const was = back.current;
    if (busy || !was) return;
    back.current = null;
    const form = [...section.current!.querySelectorAll('form')].find(
      (x) => x.dataset.office === was.office,
    );
    const field = form?.elements[was.at];
    if (document.activeElement === document.body && field instanceof HTMLElement) field.focus();
  }, [busy]);
  if (!api.federation || !state) return null;
  const command = async (value: FederationCommand) => {
    setBusy(true);
    setError('');
    try {
      setState(await api.federation!(value));
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="settings-section federation-settings" ref={section}>
      <h2>
        {f.title} <small>{f.beta}</small>
      </h2>
      <p>{f.hint}</p>
      <div className="setting-row">
        <b>{f.enable}</b>
        <button
          className={`toggle ${state.enabled ? 'on' : ''}`}
          role="switch"
          aria-label={f.enable}
          aria-checked={state.enabled}
          disabled={busy}
          onClick={() => void command({ action: 'enable', enabled: !state.enabled })}
        >
          <span />
        </button>
      </div>
      {(error || state.error) && <p role="alert">{error || state.error}</p>}
      {!state.enabled ? (
        <p>{f.disabled}</p>
      ) : (
        <>
          <label>
            {f.import}
            <input
              type="file"
              accept="application/json,.json"
              disabled={busy}
              onChange={async (e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (!file) return;
                try {
                  if (file.size > 30000) throw new Error(f.invalid);
                  const peer = JSON.parse(await file.text()) as PeerInput;
                  await command({ action: 'add', peer });
                } catch {
                  setError(f.invalid);
                }
              }}
            />
          </label>
          <p>{f.importHint}</p>
          {!state.peers.length && <p>{f.empty}</p>}
          {state.peers.map((peer) => (
            <form
              key={JSON.stringify([
                peer.officeId,
                peer.label,
                peer.tags,
                peer.projects,
                peer.codexHostId,
                peer.color,
              ])}
              className="connector-card"
              data-office={peer.officeId}
              // Nothing is typed while a save is under way: a saved form is drawn anew.
              inert={busy}
              // While it differs from what is saved (src/lib/unfinished.ts).
              onInput={(e) =>
                e.currentTarget.toggleAttribute('data-unsaved', edited(e.currentTarget))
              }
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                const data = new FormData(form);
                try {
                  const entries = String(data.get('projects'))
                    .split('\n')
                    .filter((x) => x.trim())
                    .map((line) => {
                      const at = line.indexOf('=');
                      if (at < 1 || !line.slice(at + 1).trim()) throw new Error(f.invalid);
                      return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
                    });
                  const at = [...form.elements].indexOf(document.activeElement!);
                  if (at >= 0) back.current = { office: peer.officeId, at };
                  void command({
                    action: 'update',
                    color: data.get('color') as OfficeColor,
                    officeId: peer.officeId,
                    label: String(data.get('label')),
                    tags: String(data.get('tags'))
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                    projects: Object.fromEntries(entries),
                  }).then((saved) => {
                    if (!saved) return;
                    // Saved as what it was before (a space more), the same form stays: it shows
                    // that again. Otherwise a new one has taken its place (its key).
                    form.reset();
                    form.removeAttribute('data-unsaved');
                  });
                } catch {
                  setError(f.invalid);
                }
              }}
            >
              <b>
                {f[peer.state]} · {f.count(peer.count)} ·{' '}
                {peer.canSend ? f.sendPermission : f.readPermission}
              </b>
              <p>
                <code>{peer.endpoint}</code>
              </p>
              {peer.error && <p role="status">{peer.error}</p>}
              <label>
                {f.label}
                <input name="label" defaultValue={peer.label} maxLength={80} required />
              </label>
              <fieldset className="office-color-presets">
                <legend>{f.tinyColor}</legend>
                {OFFICE_COLORS.map((color) => (
                  <label key={color} title={f.colors[color]}>
                    <input
                      type="radio"
                      name="color"
                      value={color}
                      defaultChecked={color === (peer.color ?? OFFICE_COLORS[0])}
                      aria-label={f.colors[color]}
                      disabled={busy}
                    />
                    <span style={{ backgroundColor: OFFICE_SWATCH[color] }} aria-hidden="true" />
                  </label>
                ))}
              </fieldset>
              <label>
                {f.tags}
                <input name="tags" defaultValue={peer.tags.join(', ')} />
              </label>
              <label>
                {f.projects}
                <textarea
                  name="projects"
                  rows={2}
                  defaultValue={Object.entries(peer.projects)
                    .map(([a, b]) => `${a} = ${b}`)
                    .join('\n')}
                />
              </label>
              <div className="setting-row">
                <button disabled={busy} type="submit">
                  {f.save}
                </button>
                <button
                  disabled={busy}
                  type="button"
                  onClick={() => void command({ action: 'remove', officeId: peer.officeId })}
                >
                  {f.remove}
                </button>
              </div>
            </form>
          ))}
        </>
      )}
    </section>
  );
}
