import type {
  DialogChoice,
  InputRequest,
  PromptSubject,
  PromptUnavailable,
  QuestionAnswer,
  SessionIdentity,
} from '../../src/shared/types.js';
import type { Screen } from '../composer/screen.js';

/**
 * A dialog the agent draws in its terminal to ask the person something: a question with
 * options, a plan to approve, or a permission prompt. Agents differ in how it is drawn, which
 * keys answer it, how their process and transcript are checked; each agent has an adapter behind
 * this one interface, and the flow around it (the opt-in, identifying the open call, verifying
 * the outcome) exists once, in desktop/answers.ts. Plans and permission prompts: the screen is the
 * source of truth, a key is pressed only when the dialog on it is unambiguous. Questions: keys
 * follow the call's own questions and options (the transcript), the screen only guards that this
 * call's form is open at each step, and the recorded result confirms what was sent.
 */

/**
 * Keys an adapter may press. Hosts translate them (tmux key names, raw bytes for Orca). Never
 * Esc, Tab or control keys: each of those does something else in some dialog (cancel, amend),
 * measured on Claude Code 2.1.296 (docs/development/TERMINAL.md). Digits pick or toggle the row
 * of that number in a question form (measured on 2.1.348): pressed only there, never in a plan or
 * permission prompt, where a digit picks and submits at once. `Right` moves a question form on.
 */
export type PromptKey =
  | 'Up'
  | 'Down'
  | 'Left'
  | 'Right'
  | 'Enter'
  | 'Space'
  | '1'
  | '2'
  | '3'
  | '4'
  | '5'
  | '6'
  | '7'
  | '8'
  | '9';

/** The terminal a dialog is drawn in: tmux, Orca or the built-in one, as an adapter sees it. */
export interface PromptHost {
  readonly kind: 'tmux' | 'orca' | 'builtin';
  /** The screen as shown now, or null when it cannot be read. */
  read(): Promise<Screen | null>;
  press(keys: readonly PromptKey[]): Promise<void>;
  /** Puts plain text where the cursor is (a text row of the dialog), without submitting it. */
  type(text: string): Promise<void>;
  wait(ms: number): Promise<void>;
}

/** A tool call the agent made in its current turn that has no result yet. */
export interface OpenCall {
  /** The native call id (Claude `tool_use.id`): what the answer's result will carry. */
  id: string;
  tool: string;
  /** The call's input, as written: kept in memory for one check, never stored. */
  input: Record<string, unknown>;
  /** Where the agent was when it made the call (resolves relative paths a dialog shows). */
  cwd?: string;
}

/**
 * A live session an adapter can answer: its terminal and what the agent's own state says. All
 * of it is re-checked per action; nothing here is cached by the common flow.
 */
export interface PromptTarget {
  host: PromptHost;
  /** Where answers go, as told to the person ("Orca", "tmux work:1.0"). */
  where: string;
  /** The agent's own record says it waits for the person right now. */
  waiting: boolean;
  /** The same process, still waiting, still in front of its terminal: asked before every key. */
  stillThere(): Promise<boolean>;
  /** The open calls of the current turn, from the agent's transcript; null when unreadable. */
  openCalls(): Promise<OpenCall[] | null>;
  /** The transcript holds a result for exactly this call id; null when unreadable. */
  hasResult(callId: string): Promise<boolean | null>;
  /**
   * What the agent recorded as this call's result (its own shape, read by its adapter's
   * `recorded`); null when the result has none, undefined when the transcript has no result for
   * it yet (or cannot be read).
   */
  resultOf?(callId: string): Promise<unknown>;
  /**
   * Whether a dialog is open for sure now (#537): `open`, the call the session's own signals name
   * while its screen shows that very call's dialog; `closed`, told for sure (its answer or a new
   * prompt told, nothing left open, the screen showing no dialog or another call's); `unknown`,
   * something could not be read or placed. The office takes an open one as calling about that
   * call, whatever the agent's record says (desktop/live-dialogs.ts). Absent: a host without
   * signals.
   */
  confirmed?(): Promise<DialogCheck>;
}

/** A call whose dialog is open for sure (`PromptTarget.confirmed`). */
export interface ConfirmedCall {
  callId: string;
  tool: string;
}

/** What `PromptTarget.confirmed` found. */
export type DialogCheck =
  { kind: 'open'; call: ConfirmedCall } | { kind: 'closed' } | { kind: 'unknown' };

/** One numbered row of a dialog, as drawn. */
export interface DialogRow {
  number: number;
  /** The row's text; a text row shows what was typed there instead of its hint. */
  label: string;
  /** Lines drawn under the row (an option's description, a hint), joined. */
  description: string;
  /** The row's text with the lines under it read as its continuation (a long label wraps). */
  wrapped?: string;
  /** The `❯` marker is on this row. */
  cursor: boolean;
  /** Multi-select rows: `[✔]` drawn. */
  checked?: boolean;
  /** A row that takes typed words ("Type something.", "Tell Claude what to change"). */
  input?: boolean;
  /** Below the dialog's inner rule ("Chat about this"): never an answer. */
  aside?: boolean;
}

/**
 * How much of a plan the screen shows: the whole box, only its start (the bottom cut, as the
 * fullscreen renderer does with a plan taller than the pane), or only its end (the top
 * scrolled away on the main screen).
 */
export type PlanShows = 'all' | 'start' | 'end';

/** A numbered row of a question form, read from the left edge of its line only. */
export interface FormRow {
  number: number;
  /** The `❯` marker is on it. */
  cursor: boolean;
  /** Multi-select: `[✔]` (true) or `[ ]` (false) drawn before the label. */
  checked?: boolean;
  /** What follows the number: the label as drawn (a side pane's text may follow it). */
  text: string;
  /** The lines under it up to the next row (a description, or typed words wrapping on). */
  below: string[];
}

/**
 * A question form (AskUserQuestion) as far as answering needs it, read coarsely so that no
 * layout (a side pane, wrapped lines, wide characters, a narrow pane) can break it: which
 * question it shows is told by its text, never by option labels; keys follow the call's order.
 */
export interface QuestionForm {
  /** The form's lines, from its top rule to its footer (a side pane's text included). */
  lines: string[];
  /** The lines above the rows, as drawn (side pane cut off). */
  above: string[];
  /** Everything above the rows (tab bar, question), whitespace, gutters and markdown marks out. */
  head: string;
  /** The same with only whitespace and gutters out: answers compared character for character. */
  bare: string;
  rows: FormRow[];
  /** The review step: exactly two rows, `Submit answers` (or `Submit answer`) and `Cancel`. */
  review: boolean;
  /** Its first line is a tab bar (`Ask …`, `← ☐ …`, `☐ …`): a question form, whatever it asks. */
  tabs: boolean;
  /** Its top rule is not on screen (a pane shorter than the form): the top is cut off. */
  cutTop: boolean;
  /** A multi-select's unnumbered `Submit`/`Next` row has the marker. */
  submitFocus: boolean;
  /** The keyboard hints under the form, lowercased. */
  footer: string;
  /** The pane's height, when the host reports it. */
  height?: number;
}

export type Dialog =
  | ({ kind: 'question' } & QuestionForm)
  | ({ kind: 'review' } & QuestionForm)
  | {
      kind: 'plan';
      /** The plan as far as it is on screen (see `shows`). */
      plan: string;
      shows: PlanShows;
      planFile?: string;
      rows: DialogRow[];
    }
  | {
      kind: 'permission';
      /** The heading ("Bash command", "Create file", "Edit file", "Fetch"). */
      title: string;
      /** Lines between the heading and the first fence (a file path, a description, a tip). */
      lines: string[];
      /** The first fenced block (`╌`), wrapped lines rejoined: a command, a diff, a fetch. */
      fence: string | null;
      ask: string;
      rows: DialogRow[];
    };

/**
 * What the terminal shows. `closed`: no dialog (the prompt, output, another view).
 * `unknown`: something dialog-like this adapter does not know; nothing is pressed there.
 */
export type DialogState =
  | Dialog
  | { kind: 'closed' }
  | { kind: 'unknown' }
  | { kind: 'unreadable' }
  | { kind: 'unsupported' };

/** The open call the dialog asks about, with what it asks. */
export interface Asked {
  call: OpenCall;
  /** What the call asks: questions and plans from its input; permission by tool name only. */
  request: InputRequest;
  /** Permission prompts: what the screen says the call does. */
  subject?: PromptSubject;
}

/**
 * Which open call a dialog is about: `one` only when exactly one call equals what the screen
 * shows; `none` when none does; `many` when the screen cannot tell them apart.
 */
export type Identified = { status: 'one'; asked: Asked } | { status: 'none' | 'many' };

/**
 * What the person picked: options of each question, one of the dialog's own choices, or `chat`:
 * leave the questions unanswered and talk instead (Claude Code's "Chat about this").
 */
export type PromptChoice =
  | { kind: 'question'; answers: QuestionAnswer[] }
  | { kind: 'chat' }
  | { kind: 'plan' | 'permission'; number: number; label: string };

/**
 * Why a question takes no typed answer from here: `preview` its dialog has notes instead of a
 * text row (notes are typed in the terminal), `multi` a multi-select question, `none` no text row.
 */
export type NoText = 'preview' | 'multi' | 'none';

/**
 * How answering ended. `submitted`: the final key went in after the dialog was verified to hold
 * exactly the choice. Otherwise nothing more was pressed: `changed` the dialog stopped being
 * this call's, `partial` it was already partly answered there, `ambiguous` the screen could not
 * tell options or questions apart, `unverified` a key did not do what it should, `lost` the
 * agent stopped being the one at the terminal, `bad-choice` the choice is not a one-shot choice
 * on the dialog, `unreadable` the screen could not be read, `unsupported` no adapter answers here,
 * `preview` the request is one this adapter leaves to the terminal (option previews).
 */
export type AnswerOutcome =
  | { status: 'submitted' }
  | {
      status: 'refused';
      reason:
        | 'changed'
        | 'partial'
        | 'ambiguous'
        | 'unverified'
        | 'lost'
        | 'bad-choice'
        | 'unreadable'
        | 'unsupported'
        | 'preview'
        /** Typed words the screen cannot show back exactly (a break, a control, too long). */
        | 'text';
      /** Some keys were already pressed (the dialog may show a partial answer). */
      pressed: boolean;
    };

export interface PromptAdapter {
  /** The agent's name as shown to the person ("Claude", "Codex"). A brand, never translated. */
  readonly agent: string;
  /** Request kinds this adapter answers on this host (measured end to end there). */
  answers(host: PromptHost['kind']): ReadonlySet<InputRequest['kind']>;
  /** The live session to answer in, or null (none found, or this agent has none). */
  target(session: SessionIdentity, fresh: boolean): Promise<PromptTarget | null>;
  /**
   * The conversations (native ids) whose own signals (`HostIO.signals`, a session's text) say a
   * dialog is open now: worth a closer look (`PromptTarget.confirmed`). Absent: none told.
   */
  signalled?(signals: string): string[];
  inspect(host: PromptHost): Promise<DialogState>;
  /** Which of the open calls the dialog is about (exact, see Identified). */
  identify(dialog: Dialog, calls: readonly OpenCall[]): Identified;
  /** Plan approval and permission prompts: the one-shot choices as drawn, for the person. */
  choices(dialog: Dialog): DialogChoice[];
  /** The dialog draws choices that are not offered here (they keep applying, or take words). */
  hasMore(dialog: Dialog): boolean;
  /** Questions: whether typed words can be sent, per question of the request. */
  takesText(dialog: Dialog, request: InputRequest): boolean[];
  /** Questions: per question, why typed words cannot be sent (null: they can). */
  noText?(dialog: Dialog, request: InputRequest): (NoText | null)[];
  /** Questions: the dialog offers to leave the questions and talk instead (`chat`). */
  chats?(dialog: Dialog, request: InputRequest): boolean;
  /**
   * A request this adapter never answers from here, whatever the screen shows, and why (the
   * card says so before anything is chosen): `preview` options with previews. null: it may.
   */
  declines?(request: InputRequest): Extract<PromptUnavailable, 'preview'> | null;
  /**
   * After the answer went in and its result is recorded: the record (`PromptTarget.resultOf`)
   * holds exactly this choice (true), something else (false), or does not say (null).
   */
  recorded?(asked: Asked, choice: PromptChoice, result: unknown): boolean | null;
  /**
   * Presses the keys for `choice`, verifying the screen before and after every key. `proceed` is
   * asked before every key: false (paused, gone, no longer waiting) stops at once.
   */
  answer(
    host: PromptHost,
    asked: Asked,
    choice: PromptChoice,
    proceed: () => Promise<boolean>,
  ): Promise<AnswerOutcome>;
}
