import { useI18n } from '../../lib/i18n';
import { viewPrefs } from '../../shared/view-prefs';
import { useSettings } from './context';
import { Group, SwitchRow } from './rows';

/** The work card, in the big office and as a popup alike. */
export function ChatPage() {
  const { t } = useI18n();
  const g = t.settingsMenu.sections;
  const { prefs, env, onPrefs } = useSettings();
  const view = viewPrefs(prefs);
  return (
    <>
      <Group title={g.conversation}>
        {/* A reply shows while it is written: only sessions the desktop app started tell it. */}
        <SwitchRow
          id="live-reply"
          checked={view.liveReply}
          onChange={() => onPrefs({ liveReply: !view.liveReply })}
        />
        <SwitchRow
          id="latest-open"
          checked={view.latestOpen}
          onChange={() => onPrefs({ latestOpen: !view.latestOpen })}
        />
      </Group>
      <Group title={g.outputs}>
        <SwitchRow
          id="chat-outputs"
          checked={view.chatOutputs}
          onChange={() => onPrefs({ chatOutputs: !view.chatOutputs })}
        />
        <SwitchRow
          id="card-outputs"
          checked={view.cardOutputs}
          onChange={() => onPrefs({ cardOutputs: !view.cardOutputs })}
        />
      </Group>
      {env.desktop && (
        <Group title={g.window}>
          <SwitchRow
            id="restore-pinned"
            checked={prefs.restorePinnedCards !== false}
            onChange={() => onPrefs({ restorePinnedCards: prefs.restorePinnedCards === false })}
          />
        </Group>
      )}
    </>
  );
}
