import { useEffect, useRef, useState } from 'react';
import {
  CheckSquare,
  ClipboardList,
  Loader,
  MessageCircleQuestion,
  MessagesSquare,
  ShieldQuestion,
  Square,
} from 'lucide-react';
import type {
  AnswerChoice,
  DialogChoice,
  InputRequest,
  PromptNoText,
  PromptSubject,
  QuestionAnswer,
  RequestOption,
  Session,
  TerminalTarget,
} from '../shared/types';
import { OTHER_ANSWER_MAX, openRequest } from '../shared/requests';
import { useI18n } from '../lib/i18n';
import { api, isDesktop } from '../lib/api';
import { answerPrompt, usePrompt } from '../lib/usePrompt';
import { cardAnswers } from '../lib/terminalTargetText';
import { BubbleMarkdown } from './BubbleMarkdown';
import { unsaved } from '../lib/unfinished';

/** A choice as picked on the card; the call it answers is the one the screen showed. */
type Picked = AnswerChoice extends infer C
  ? C extends AnswerChoice
    ? Omit<C, 'callId'>
    : never
  : never;

/**
 * What a calling colleague asks, in the card's "now" area: the questions with their options,
 * the plan to approve, or what a permission prompt is about. One component for the work card
 * and the popup card. Where the desktop app can see the same dialog on the session's terminal,
 * the options become buttons that press the dialog's own keys (the main process checks the
 * screen again and, unless answering is on, asks natively first); otherwise it says why, and
 * the card's jump button takes the person to the terminal. Hidden-screen mode never renders it.
 */
export function RequestCard({
  session,
  target,
  notify,
  demo = false,
  onAnswerable,
}: {
  session: Session;
  /** The live terminal as last seen; null when none was found. */
  target: TerminalTarget | null;
  notify: (message: string) => void;
  demo?: boolean;
  /** Told whether the card shows answer controls now (the chat box below says so). */
  onAnswerable?: (answerable: boolean) => void;
}) {
  const asking = openRequest(session);
  useEffect(() => {
    if (!asking) onAnswerable?.(false);
  }, [!asking, onAnswerable]);
  if (!asking) return null;
  // A new request starts with nothing picked.
  return (
    <RequestBody
      key={asking.id}
      sessionId={session.id}
      eventId={asking.id}
      request={asking.request}
      target={target}
      notify={notify}
      demo={demo}
      onAnswerable={onAnswerable}
    />
  );
}

function RequestBody({
  sessionId,
  eventId,
  request,
  target,
  notify,
  demo,
  onAnswerable,
}: {
  sessionId: string;
  eventId: string;
  request: InputRequest;
  target: TerminalTarget | null;
  notify: (message: string) => void;
  demo: boolean;
  onAnswerable?: (answerable: boolean) => void;
}) {
  const { t } = useI18n();
  const c = t.prompts.card;
  const [sending, setSending] = useState(false);
  // The calls answered from here: one request (a batch of permission prompts) can ask about
  // several calls in turn, and each is answered once.
  const [sent, setSent] = useState<string[]>([]);
  const busy = useRef(false);
  const canAsk = !demo && isDesktop && !!api.answer;
  const { view, refresh } = usePrompt(sessionId, eventId, target, canAsk);
  const shown =
    canAsk && view?.status === 'ready' && view.kind === request.kind && view.eventId === eventId
      ? view
      : null;
  const answered = !!shown && sent.includes(shown.callId);
  const ready = shown && !answered ? shown : null;
  // The card shows controls that answer it: a question's options, or at least one one-time choice
  // (a plan or prompt with none left offers no button, see `noChoice`).
  const answerable = cardAnswers(ready, request.kind);
  useEffect(() => {
    onAnswerable?.(answerable);
  }, [answerable, onAnswerable]);
  useEffect(() => () => onAnswerable?.(false), [onAnswerable]);
  const send = async (picked: Picked) => {
    // Once per call, and one at a time (a double click never sends twice).
    if (!ready || busy.current || sent.includes(ready.callId)) return;
    busy.current = true;
    const callId = ready.callId;
    const choice = { ...picked, callId } as AnswerChoice;
    setSending(true);
    const ok = await answerPrompt(sessionId, choice, notify);
    busy.current = false;
    setSending(false);
    if (ok) setSent((all) => [...all, callId]);
    // The next prompt of a batch may follow: look again soon.
    setTimeout(refresh, ok ? 800 : 0);
  };
  // Why the buttons are not there: the desktop app's reason, or what is already known here.
  const why = ready
    ? null
    : answered || (sent.length > 0 && !view)
      ? c.sent
      : !canAsk
        ? demo
          ? null
          : t.prompts.unavailable.web
        : !target
          ? t.prompts.unavailable['no-terminal']
          : target.queues
            ? t.prompts.unavailable.unsupported('Codex')
            : !view
              ? c.checking
              : view.status === 'unavailable'
                ? view.message
                : t.prompts.unavailable.mismatch;
  // Still reading the screen, or already sent: shown plainly, not as unanswerable.
  const blocked = why && why !== c.checking && why !== c.sent ? why : null;
  return (
    <div className={`request-card kind-${request.kind}`} role="group" aria-label={c.region}>
      {request.kind === 'question' ? (
        <Questions
          request={request}
          eventId={eventId}
          ready={!!ready}
          other={ready?.other ?? []}
          noText={ready?.noText ?? []}
          chat={!!ready?.chat}
          sending={sending}
          sent={sent.length > 0}
          why={blocked}
          onAnswer={send}
          // The toast is a status region: it reads the reason out.
          onBlocked={(message) => notify(message)}
        />
      ) : request.kind === 'plan' ? (
        <Plan request={request} />
      ) : (
        // The heading and what it does come from the call the buttons answer, when there is one.
        <Permission tool={ready?.tool ?? request.tool} subject={ready?.subject} />
      )}
      {ready && request.kind !== 'question' && (
        <Choices
          choices={ready.choices}
          sending={sending}
          onPick={(choice) =>
            void send({
              kind: request.kind as 'plan' | 'permission',
              eventId,
              number: choice.number,
              label: choice.label,
            })
          }
        />
      )}
      {ready && request.kind !== 'question' && !ready.choices.length ? (
        // The screen is this request, but nothing on it is a one-time choice (a plan too long to
        // show withholds every approval): say so rather than leave the card without buttons.
        <small className="request-status">{c.noChoice}</small>
      ) : (
        ready?.more && <small className="request-status">{c.more}</small>
      )}
      {/* Not on yet: the first press asks natively before anything is sent. */}
      {ready?.consent && !sending && (
        <small className="request-status">{c.consent[ready.consent]}</small>
      )}
      {sending && (
        <small className="request-status" role="status">
          <Loader size={11} className="now-spin" />
          {c.sending}
        </small>
      )}
      {!sending && why && <small className="request-status">{why}</small>}
    </div>
  );
}

function Questions({
  request,
  eventId,
  ready,
  other,
  noText,
  chat,
  sending,
  sent,
  why,
  onAnswer,
  onBlocked,
}: {
  request: Extract<InputRequest, { kind: 'question' }>;
  eventId: string;
  ready: boolean;
  /** Per question: typed words can be sent (never for multi-select). */
  other: boolean[];
  /** Per question: why typed words cannot be sent from here (said under the question). */
  noText: (PromptNoText | null)[];
  /** The dialog offers "Chat about this": leave the questions and talk instead. */
  chat: boolean;
  sending: boolean;
  /** Answered from here (a question is one call): what is picked is no longer unsaved. */
  sent: boolean;
  /** Why the options cannot be answered from here (null when they can, or nothing to say). */
  why: string | null;
  onAnswer: (choice: Picked) => Promise<void>;
  /** An option was pressed while it cannot be answered from here: say why, never nothing. */
  onBlocked: (message: string) => void;
}) {
  const { t } = useI18n();
  const c = t.prompts.card;
  const qs = request.questions;
  const [picks, setPicks] = useState<number[][]>(() => qs.map(() => []));
  const [typed, setTyped] = useState<(string | null)[]>(() => qs.map(() => null));
  // One single-choice question answers on the first click; anything else collects, then sends.
  const instant = qs.length === 1 && !qs[0].multiSelect;
  const answers: (QuestionAnswer | null)[] = qs.map((_, i) =>
    typed[i] !== null
      ? typed[i]!.trim()
        ? { other: typed[i]!.trim() }
        : null
      : picks[i].length
        ? { options: picks[i] }
        : null,
  );
  const complete = answers.every(Boolean);
  const submit = (list: (QuestionAnswer | null)[]) =>
    void onAnswer({ kind: 'question', eventId, answers: list as QuestionAnswer[] });
  const pick = (q: number, o: number) => {
    if (instant) return submit([{ options: [o] }]);
    setTyped((all) => all.map((v, i) => (i === q ? null : v)));
    setPicks((all) =>
      all.map((list, i) =>
        i !== q
          ? list
          : qs[q].multiSelect
            ? list.includes(o)
              ? list.filter((x) => x !== o)
              : [...list, o].sort((a, b) => a - b)
            : [o],
      ),
    );
  };
  return (
    <>
      {qs.map((q, qi) => (
        <section className="request-question" key={qi} {...unsaved(!!answers[qi] && !sent)}>
          <div className="request-head">
            <MessageCircleQuestion size={13} />
            {q.header && <span className="request-chip">{q.header}</span>}
            {q.multiSelect && <span className="request-chip multi">{c.multi}</span>}
            {qs.length > 1 && <small>{`${qi + 1}/${qs.length}`}</small>}
          </div>
          <p className="request-text">{q.question}</p>
          {q.options.length > 0 && (
            <ul className="request-options">
              {q.options.map((o, oi) => {
                const on = picks[qi].includes(oi) && typed[qi] === null;
                const body = (
                  <>
                    {q.multiSelect &&
                      (on ? (
                        <CheckSquare size={13} aria-hidden />
                      ) : (
                        <Square size={13} aria-hidden />
                      ))}
                    <span>
                      <b>{o.label}</b>
                      {o.description && <small>{o.description}</small>}
                    </span>
                  </>
                );
                return (
                  <li key={oi}>
                    {ready ? (
                      <button
                        type="button"
                        className={`request-option ${on ? 'on' : ''}`}
                        role={q.multiSelect ? 'checkbox' : instant ? undefined : 'radio'}
                        aria-checked={instant ? undefined : on}
                        disabled={sending}
                        onClick={() => pick(qi, oi)}
                      >
                        {body}
                      </button>
                    ) : why ? (
                      // Not offered (nothing is sent), yet a press is never silent: it says why.
                      // A disabled-looking control rather than a button, so no option reads as
                      // answerable. One Tab stop per question (its first option), where Enter or
                      // Space say why as a click does.
                      <div
                        className="request-option static blocked"
                        role="button"
                        tabIndex={oi === 0 ? 0 : -1}
                        aria-disabled="true"
                        aria-description={why}
                        title={why}
                        onClick={() => onBlocked(why)}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' && e.key !== ' ') return;
                          e.preventDefault();
                          onBlocked(why);
                        }}
                      >
                        {body}
                      </div>
                    ) : (
                      <div className="request-option static">{body}</div>
                    )}
                    <Preview option={o} />
                  </li>
                );
              })}
            </ul>
          )}
          {/* Said only where it could otherwise be answered here: what stays in the terminal. */}
          {ready && !other[qi] && noText[qi] && (
            <small className="request-status request-no-text">{c.noText[noText[qi]!]}</small>
          )}
          {ready && other[qi] && !q.multiSelect && (
            <div className="request-other">
              {typed[qi] === null ? (
                <button
                  type="button"
                  className="request-option other"
                  disabled={sending}
                  onClick={() => {
                    setTyped((all) => all.map((v, i) => (i === qi ? '' : v)));
                    setPicks((all) => all.map((list, i) => (i === qi ? [] : list)));
                  }}
                >
                  {c.other}
                </button>
              ) : (
                <>
                  <textarea
                    aria-label={c.otherLabel(qi + 1)}
                    aria-describedby={`request-other-count-${eventId}-${qi}`}
                    placeholder={c.otherPlaceholder}
                    rows={2}
                    maxLength={OTHER_ANSWER_MAX}
                    autoFocus
                    value={typed[qi]!}
                    disabled={sending}
                    onChange={(e) =>
                      setTyped((all) =>
                        all.map((v, i) =>
                          // One line, as the terminal's text row takes it; never past the limit.
                          i === qi
                            ? e.target.value.replace(/[\r\n]+/g, ' ').slice(0, OTHER_ANSWER_MAX)
                            : v,
                        ),
                      )
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.preventDefault();
                      if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
                        e.stopPropagation();
                        setTyped((all) => all.map((v, i) => (i === qi ? null : v)));
                      }
                    }}
                  />
                  <small
                    id={`request-other-count-${eventId}-${qi}`}
                    className={`request-other-count${typed[qi]!.length >= OTHER_ANSWER_MAX ? ' full' : ''}`}
                  >
                    {c.otherCount(typed[qi]!.length, OTHER_ANSWER_MAX)}
                  </small>
                </>
              )}
            </div>
          )}
        </section>
      ))}
      {ready && (!instant || typed[0] !== null) && (
        <div className="request-submit">
          <button
            type="button"
            className="button primary"
            disabled={sending || !complete}
            onClick={() => submit(answers)}
          >
            {c.submit}
          </button>
        </div>
      )}
      {ready && chat && (
        <div className="request-chat">
          <button
            type="button"
            className="button subtle"
            disabled={sending}
            onClick={() => void onAnswer({ kind: 'question', eventId, chat: true })}
          >
            <MessagesSquare size={13} aria-hidden />
            {c.chat}
          </button>
          <small className="request-status">{c.chatHint}</small>
        </div>
      )}
    </>
  );
}

/**
 * An option's preview (a mockup or snippet the agent attached), folded under the option: shown
 * as written, in a fixed-width font, since it is often a drawing.
 */
function Preview({ option }: { option: RequestOption }) {
  const { t } = useI18n();
  const c = t.prompts.card;
  const [open, setOpen] = useState(false);
  if (!option.preview) return null;
  return (
    <div className="request-preview">
      <button
        type="button"
        className="now-more"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? c.hidePreview : c.showPreview}
      </button>
      {open && (
        <>
          <pre className="request-preview-body">{option.preview}</pre>
          {option.previewCut && <small className="request-status">{c.previewCut}</small>}
        </>
      )}
    </div>
  );
}

function Plan({ request }: { request: Extract<InputRequest, { kind: 'plan' }> }) {
  const { t } = useI18n();
  const c = t.prompts.card;
  const [open, setOpen] = useState(false);
  return (
    <section className="request-plan">
      <div className="request-head">
        <ClipboardList size={13} />
        <b>{c.plan}</b>
        <button
          type="button"
          className="now-more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? c.hidePlan : c.showPlan}
        </button>
      </div>
      <div className={`request-plan-body bubble-markdown ${open ? 'open' : ''}`}>
        <BubbleMarkdown text={request.plan} />
      </div>
      {request.planFile && <small className="request-file">{c.planFile(request.planFile)}</small>}
    </section>
  );
}

/**
 * A permission prompt: the tool by name and, once the desktop app has read it, what the
 * screen says the call does. The call's input is never stored, so nothing else is shown.
 */
function Permission({ tool, subject }: { tool: string; subject?: PromptSubject }) {
  const { t } = useI18n();
  const c = t.prompts.card;
  const what = subject?.command ?? subject?.path ?? subject?.url;
  return (
    <section className="request-permission">
      <div className="request-head">
        <ShieldQuestion size={13} />
        <b>{c.permission(tool)}</b>
      </div>
      {subject && what && (
        <>
          <small className="request-file">
            {subject.title} · {c.onScreen}
          </small>
          <pre className="request-command">{what}</pre>
        </>
      )}
    </section>
  );
}

/** The dialog's one-shot choices, as drawn (allow once, deny, approve with edits asked). */
function Choices({
  choices,
  sending,
  onPick,
}: {
  choices: DialogChoice[];
  sending: boolean;
  onPick: (choice: DialogChoice) => void;
}) {
  return (
    <div className="request-choices">
      {choices.map((choice) => (
        <button
          key={choice.number}
          type="button"
          className={`button request-choice role-${choice.role} ${choice.role === 'allow' ? 'primary' : 'subtle'}`}
          disabled={sending}
          onClick={() => onPick(choice)}
        >
          <span className="request-choice-number">{choice.number}</span>
          {choice.label}
        </button>
      ))}
    </div>
  );
}
