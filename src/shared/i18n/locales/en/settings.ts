export const settings = {
  appHealth: {
    loading: 'Checking this installation…',
    failed: 'Could not read this installation.',
    retry: 'Check again',
    signatures: {
      'developer-id': 'Developer ID signature verified',
      'ad-hoc': 'Temporary preview build',
      unverified: 'Signature could not be verified',
      development: 'Development app',
      unavailable: 'Signature check unavailable',
    },
    signedHint:
      'Updates must keep the same developer identity. A new computer still needs its own permission approvals.',
    previewHint:
      'For everyday use, install a verified release. Replacing it with a temporary build can ask for permissions again.',
    build: 'Build',
    platform: 'System',
    team: 'Developer team',
    unknown: 'Not recorded',
    copy: 'Copy app information',
    copied: 'Copied',
    copyFailed: 'Could not copy app information.',
    safeCopy:
      'Includes only version, build and signature information. No conversations, file paths or credentials.',
    permissions: 'Access only what you use',
    permissionHint:
      'macOS grants each permission separately. Signing does not enable permissions for you.',
    open: 'Open settings',
    openFailed: 'Open System Settings → Privacy & Security to review permissions.',
    panes: {
      files: {
        title: 'Files and folders',
        hint: 'Read session records in protected folders or on external drives.',
      },
      network: { title: 'Local network', hint: 'Connect to an Office on another computer.' },
      accessibility: {
        title: 'Accessibility',
        hint: 'Control a supported terminal when sending or switching to it. Not needed just to read sessions.',
      },
    },
    restartHint:
      'If macOS asks you to restart after a change, quit and reopen Agent Branch Office. For repeated prompts, compare the build and developer identity before resetting permissions.',
  },
  windowsSupport:
    'Windows preview: session browsing, search, notes and desk pets are available. Local terminal focus, sending and prompt answers are not supported yet. A remote office has its own host capabilities and permissions.',
  projectHidden: 'Project',
  window: { title: 'Settings', opening: 'Opening settings…' },
  connectors: {
    refresh: 'Refresh connections',
    count: (n: number) => `${n} ${n === 1 ? 'session' : 'sessions'}`,
    connected: 'Records connected',
    paused: 'Connection paused',
    missing: 'No records found',
    error: 'Check the connection',
    collect: (provider: string) => `Collect from ${provider}`,
    pathHidden: 'Local record path hidden',
    checkedAgo: (ago: string) => `Checked ${ago}`,
    notChecked: 'Not checked yet',
    readOnly: 'Source never modified',
  },
  office: {
    hours: (h: number) => `${h} ${h === 1 ? 'hour' : 'hours'}`,
    forMinutes: (min: number) => `For ${min} min`,
    after: (duration: string) => `After ${duration}`,
    afterDays: (d: number) => `After ${d} ${d === 1 ? 'day' : 'days'}`,
    schedule: (schedule: string) => `Last activity → ${schedule}`,
  },
  /** The desk dock (#228): tiny names and dots, the pill. Desktop only. */
  dock: {
    pillChoices: {
      always: 'Always clear',
      subdued: 'Faint until hovered',
      hover: 'Only when the mouse is near',
    },
    pillResetDone: 'The dock pill went back to the right end.',
    resetButton: 'Reset',
  },
  /** What each screen shows (#324): one card per mode, the rest under 'More'. */
  views: {
    preview: (mode: string) => `${mode} preview`,
    demo: 'Shown with sample teammates until yours arrive.',
    modes: {
      pet: { title: 'Desk pet', hint: 'The small pet of the folded dock' },
      dock: { title: 'Office row & floor', hint: 'The desks along the bottom of the screen' },
      tiny: { title: 'Tiny', hint: 'The row and floor at helper-desk size' },
      office: { title: 'Big office', hint: 'The office map of the main window' },
    },
    pet: {
      names: { speaking: 'When speaking', always: 'Always', never: 'Never' },
    },
  },
  /** Reading final replies by opening a card (#228). */
  reading: {
    now: 'Right away',
    nowHint: 'Replies are read as soon as the card opens, also when browsing with J/K.',
    seconds: (n: number) => `${n} ${n === 1 ? 'second' : 'seconds'}`,
  },
  /** Helper desks (#228). */
  helpers: {
    people: (n: number) => `${n} or more`,
    minutes: (min: number) => `${min} minutes`,
  },
  /** The big office's dragged column widths (#228). */
  text: {
    sizes: { small: 'Small', normal: 'Normal', large: 'Large', larger: 'Larger' },
    fonts: { system: 'System default', pretendard: 'Pretendard', mono: 'Monospace' },
    preview: 'Preview',
    previewText: 'Done. I fixed 3 tests in the login flow — npm test passes.',
  },
  accent: {
    title: 'Accent colour',
    names: {
      blue: 'Blue (default)',
      green: 'Green',
      purple: 'Purple',
      orange: 'Orange',
      pink: 'Pink',
      teal: 'Teal',
    },
    previewText: 'Please fix the login tests.',
  },
  glass: {
    value: (n: number) => `${n}%`,
    off: 'Default',
    reset: 'Back to default',
    resetHint: 'Returns to the look from before.',
  },
  panels: {
    resetDone: 'Panel widths are back to their defaults.',
  },
  builtinUnsupported: 'The built-in terminal works on macOS and Linux for now.',
  terminalDesktopOnly: 'The built-in terminal is in the desktop app.',
  builtinSleepAfter: (minutes: number) =>
    minutes >= 60 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minutes`,
  builtinRestoreResumeAsk: 'Ask',
  builtinRestoreResumeAlways: 'Always resume all',
  builtinRestoreResumeNever: 'Leave asleep',
  builtinList: {
    title: 'Built-in terminals running',
    hint: 'Sessions the app keeps running in the background. Hiding a window keeps its session; ending stops the agent.',
    daemonOff: 'The built-in terminal is not running. It starts with the first session.',
    daemonError: (reason: string) => `Couldn't read the built-in terminal: ${reason}`,
    summary: (live: number, memory: string) =>
      `${live} running${memory ? ` · terminal host ${memory}` : ''}`,
    empty: 'Nothing is running in the built-in terminal.',
    hidden: 'Folders and names are hidden while screen content is hidden.',
    unknown: 'No conversation found',
    started: (when: string) => `Started ${when}`,
    memory: (size: string) => `Memory ${size}`,
    pid: (pid: number) => `PID ${pid}`,
    windowOpen: 'Window open',
    background: 'In the background',
    ended: (code: number | null) => (code === null ? 'Ended' : `Ended (code ${code})`),
    open: 'Open',
    hide: 'Hide',
    kill: 'End',
    refresh: 'Refresh',
    manager: 'Terminal manager',
    group: (name: string, count: number) => `${name}: ${count} session${count === 1 ? '' : 's'}`,
    managerTitle: 'See every session in one window, one at a time',
    asleep: 'Asleep',
    asleepAt: (when: string) => `Asleep since ${when}`,
    restored: 'Before restart',
    restoredAt: (when: string) => `Restored ${when}`,
  },
  builtinOpenInManager: 'In the terminal manager',
  builtinOpenInWindow: 'In its own window',
  builtinPreviewMessage: 'Latest message',
  builtinPreviewScreen: 'Terminal screen',
  builtinPreviewOff: 'Off',
  builtinRowLineSimple: 'Simple',
  builtinRowLineDetail: 'Detailed',
  termThemes: {
    system: 'Match system',
    dark: 'Dark (default)',
    light: 'Light',
    'solarized-dark': 'Solarized Dark',
    'solarized-light': 'Solarized Light',
  },
  termThemePreview: 'Terminal theme preview',
  /** Desktop only (#369): the installed app's one launch-time look at GitHub releases. */
  updates: {
    checkButton: 'Check now',
    checking: 'Checking…',
    upToDate: "You're up to date.",
    available: (version: string) => `Version ${version} is available.`,
    failed: "Couldn't reach GitHub. Try again in a moment.",
    inconclusive:
      "Couldn't find a build for this computer among the recent releases. Check the Releases page on GitHub.",
    unavailable:
      "This build can't check for updates (a development build, or no installer is published for this computer).",
  },
  /** Desktop only (#229). */
  notifications: {
    /** What is off that a reply field needs: at least one of them. */
    replyNeeds: (finals: boolean, send: boolean) =>
      `No reply field shows right now: ${[
        finals && '‘Final replies’ notifications',
        send && '‘Send to terminal’',
      ]
        .filter(Boolean)
        .join(' and ')} ${finals ? 'are' : 'is'} off.`,
    historyNote:
      'Excerpts from notifications shown before you turned on hidden screen content may remain in the system notification history.',
  },
  records: {
    aria: 'Sessions to collect per tool',
    recent: (n: number) => `Latest ${n}`,
  },
  zones: {
    empty: 'No zones yet. Everyone is grouped by project.',
    nameAria: (name: string) => `${name} zone name`,
    projectRuleTitle: 'A rule that joins an automatic project zone',
    projectZone: 'Project zone',
    sent: (n: number) => `${n} ${n === 1 ? 'teammate' : 'teammates'} sent`,
    removeRule: (value: string) => `${value} · Click to remove this rule`,
    hidden: 'Hidden',
    oneSession: '1 session',
  },
  mcp: {
    bodyBefore:
      "Reads lists, search, evidence and handoffs from the app's local store. Connect it with ",
    bodyAfter: ' in the dev repository.',
    footnote: 'Read-only · No auto-install · Start the app first',
  },
};
