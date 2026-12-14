import { useEffect, useState } from 'react';
import { ArrowUpRight, Download } from 'lucide-react';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';

const dismissed = 'office:dismissed-release';

/**
 * `enabled`: Settings › General › Updates. Off asks nothing and hides a notice already shown.
 * `preview`: the preview channel (#525). Switching it asks again and shows that channel's answer.
 */
export function ReleaseNotice({ enabled, preview }: { enabled: boolean; preview: boolean }) {
  const { t } = useI18n();
  // The answer remembers the channel it came from: switching channel hides it at once, before
  // the new channel's answer arrives.
  const [answer, setAnswer] = useState<{
    preview: boolean;
    release: { version: string; url: string } | null;
  } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void api
      .startupRelease?.()
      .then((next) => {
        if (!active) return;
        try {
          if (next && localStorage.getItem(dismissed) === next.version) next = null;
        } catch {
          /* Storage may be unavailable. */
        }
        setAnswer({ preview, release: next ?? null });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enabled, preview]);
  const release = answer?.preview === preview ? answer.release : null;
  if (!enabled || !release) return null;
  return (
    <div className="release-banner" role="status">
      <Download size={15} aria-hidden="true" />
      <span>{t.app.releaseNotice.available(release.version)}</span>
      <button onClick={() => void api.openLink?.(release.url)}>
        {t.app.releaseNotice.view} <ArrowUpRight size={13} />
      </button>
      <button
        onClick={() => {
          try {
            localStorage.setItem(dismissed, release.version);
          } catch {
            /* Still dismiss for this visit. */
          }
          setAnswer(null);
        }}
      >
        {t.app.releaseNotice.dismiss}
      </button>
    </div>
  );
}
