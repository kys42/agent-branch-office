import type { InputRequest, OfficeEvent, Session } from './types';
import { isOpenRequest } from './notices';
import { m } from './i18n';

/** An open request for input that says what it asks. */
/**
 * The longest answer typed on a question card (UTF-16 units, like a textarea's `maxLength`). The
 * card, the app's check and Claude Code's adapter share it: longer words could not be read back
 * whole from a narrow terminal before they are sent (desktop/prompts/claude-question.ts).
 */
export const OTHER_ANSWER_MAX = 300;

export type AskingEvent = OfficeEvent & { request: InputRequest };

/** Tools that ask by their own input (questions, plans): never a permission prompt. */
const ASKING_TOOL = /AskUserQuestion|request_user_input|ExitPlanMode/;

/** The request an open request-input call asks (none: it says nothing answerable). */
function asking(events: OfficeEvent[], e: OfficeEvent): AskingEvent | undefined {
  if (e.kind !== 'tool' || e.intent !== 'request-input' || !isOpenRequest(events, e)) return;
  if (e.request) return e as AskingEvent;
  if (e.tool && !ASKING_TOOL.test(e.tool))
    return { ...e, request: { kind: 'permission', tool: e.tool } };
}

/**
 * What the colleague is asking right now: the call whose dialog is open for sure (`openCall`,
 * #537), and only it while it is set (a later request of the same reply waits behind it); else
 * the newest request for input that is still open — a question or plan with its recorded
 * content, or any other call the live record says waits for permission (only its tool's name:
 * what it would run is read from the screen, never stored).
 */
export function openRequest(s: Pick<Session, 'events' | 'openCall'>): AskingEvent | undefined {
  if (s.openCall) {
    const call = s.events.findLast((e) => e.kind === 'tool' && e.callId === s.openCall);
    return call && asking(s.events, call);
  }
  for (let i = s.events.length - 1; i >= 0; i--) {
    const found = asking(s.events, s.events[i]);
    if (found) return found;
  }
  return undefined;
}

const first = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean) ?? '';
const short = (text: string, limit: number) =>
  text.length > limit ? text.slice(0, limit - 1).trimEnd() + '…' : text;

/**
 * One line for a bubble: the first question's first line, "Plan approval", or "Allow Bash?".
 * In the display language; the agent's own words are kept as written.
 */
export function requestHeadline(r: InputRequest, limit = 120): string {
  const t = m().prompts.headline;
  if (r.kind === 'question') {
    const q = r.questions[0];
    const more = r.questions.length > 1 ? t.more(r.questions.length - 1) : '';
    return short(first(q?.question ?? ''), limit) + more;
  }
  if (r.kind === 'plan') return t.plan;
  return short(t.permission(r.tool), limit);
}
