/** Session brief beta (#462): the panel beside the chat and its settings. */
export const brief = {
  panel: {
    title: 'Session brief',
    beta: 'Beta',
    expand: 'Open session brief',
    collapse: 'Close session brief',
    resize: 'Resize session brief',
    overNote:
      'No room beside this card on the screen, so the brief lies over it. Leave room on one side of the card and open the brief again to see both.',
    overNoteFixed:
      'This screen setup does not let the app widen the card window, so the brief lies over the card.',
    refresh: 'Refresh now',
    refreshing: 'Updating…',
    updated: (ago: string) => `Updated ${ago}`,
    engine: (engine: string, model: string) => (model ? `${engine} · ${model}` : engine),
    emptyTitle: 'No brief yet',
    emptyBody: 'Written when the agent finishes an answer or you send a message. Or refresh now.',
    noGoal: 'No goal yet',
    noOpenQuestions: 'Nothing waits for you.',
    answered: (n: number) => `Answered (${n})`,
    error: (why: string) => `Couldn't update: ${why}`,
    sections: {
      goal: 'Goal',
      scope: 'Scope & constraints',
      status: 'Status',
      decisions: 'Decisions',
      nextSteps: 'Next steps',
      openQuestions: 'Waiting for you',
      references: 'Files & links',
    },
    failed: 'Refresh failed. Please try again.',
  },
  errors: {
    timeout: 'it took too long',
    empty: 'no conversation to summarize yet',
    'invalid-brief': 'the answer was not a valid brief',
    'unreadable-output': 'the CLI output could not be read',
    'no-answer': 'the CLI gave no answer',
    'runner-dir': 'its working folder could not be created',
    'codex-provider':
      "your Codex config sends requests to another provider; briefs would use the default one, so they don't run. Use Claude Code instead",
    'save-failed': 'the brief could not be saved',
    exited: 'the CLI ended with an error',
    cliMissing: (cli: string) => `the ${cli} CLI was not found`,
  },
  engines: { claude: 'Claude Code', codex: 'Codex' },
  /** The demo office's sample brief (no engine runs in the demo). */
  demo: {
    scope: ['Sample brief: nothing is sent in the demo'],
    status: 'Working through the last request.',
    decisions: ['Keep the change small and reviewable'],
    nextSteps: ['Run the tests', 'Open a pull request'],
    openQuestions: ['Should the old setting stay as a fallback?'],
  },
  settings: {
    noticeTitle: 'Conversation text leaves this computer',
    noticeBody: (engine: string) =>
      `With the brief on, recent messages of your sessions are sent to ${engine}'s provider with your existing CLI login, to write each brief. Tool output is never sent. Hooks your organization manages for Claude Code still run and may see it. Each run counts toward that account's usage.`,
    noticeAccept: 'Turn on',
    noticeCancel: 'Cancel',
    engine: 'Summarizer',
    model: 'Model',
    modelHint: (fallback: string) =>
      fallback
        ? `The model that writes briefs. Empty uses ${fallback}.`
        : "The model that writes briefs. Empty uses the CLI's own default.",
    modelInvalid: 'Letters, numbers and . : / @ - _ only.',
    display: 'What the panel shows',
    usage: 'Usage',
    today: 'Today',
    week: 'Last 7 days',
    all: 'All time',
    runs: (n: number, failed: number) => `${n} runs${failed ? ` · ${failed} failed` : ''}`,
    avgInput: (tokens: string) => `${tokens} in / run`,
    tokens: (input: string, output: string) => `${input} in · ${output} out`,
    cost: (usd: string) => `$${usd}`,
    noCost: 'tokens only',
    partialCost: (n: number) => `+ ${n} without cost`,
    usageError: "Couldn't read usage.",
  },
};
