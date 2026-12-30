import type { SettingId, SettingsPage } from '../../../settings';

export interface SettingText {
  label: string;
  /** One short line. */
  hint?: string;
  /** What must be read before turning it on: always in sight. */
  warn?: string;
  /** The rest, behind the info button. */
  more?: string;
  /** Other words people search for. Never shown. */
  keywords?: string;
}

const pages: Record<SettingsPage, { label: string; hint: string; keywords: string }> = {
  brief: {
    label: 'Session brief',
    hint: 'Keeps goal, status and next steps beside each conversation',
    keywords: 'summary pinboard ai recap',
  },
  terminal: {
    label: 'Built-in terminal',
    hint: 'Runs agents inside the app, without tmux',
    keywords: 'terminal daemon console shell',
  },
  reply: {
    label: 'Reply from cards',
    hint: 'Send and approve from a card, without going to the terminal',
    keywords: 'terminal and answers send answer questions permissions approve plan',
  },
  quick: {
    label: 'Quick switch',
    hint: 'Find a session or open who is waiting, from anywhere, with a shortcut',
    keywords: 'hotkey keyboard option command search window next up to-do',
  },
  phone: {
    label: 'Phone',
    hint: 'See the office on your phone',
    keywords: 'mobile web pairing tailscale tailnet',
  },
  federation: {
    label: 'Other computers',
    hint: "See another computer's office next to yours",
    keywords: 'remote server multiple offices federation',
  },
  notifications: {
    label: 'Notifications & reading',
    hint: 'When to notify you, and when a reply counts as read',
    keywords: 'alerts badge unread push',
  },
  chat: {
    label: 'Conversation card',
    hint: 'How a card shows its conversation',
    keywords: 'work card popup chat messages',
  },
  views: {
    label: 'Screens',
    hint: 'What the pet, row, tiny desks and big office show',
    keywords: 'what each screen shows appearance look dock name tag pill bubble',
  },
  character: {
    label: 'Characters & desks',
    hint: 'How your teammates and their desks look',
    keywords: 'appearance look pet hat accessory customize',
  },
  look: {
    label: 'Text & colour',
    hint: 'Text size, font, accent colour and window glass',
    keywords: 'appearance look theme color typeface',
  },
  rules: {
    label: 'Desks & off duty',
    hint: 'When teammates rest and get archived, zones, helper desks',
    keywords: 'office spaces lounge archive helpers subagents',
  },
  data: {
    label: 'Tools & records',
    hint: 'Which tools to read, and how much of their records',
    keywords: 'connections claude codex antigravity folder storage backup',
  },
  privacy: {
    label: 'Privacy',
    hint: 'Hide the screen, pause collecting, leave projects out',
    keywords: 'security hide exclude',
  },
  app: {
    label: 'App',
    hint: 'Language, updates, version and permissions',
    keywords: 'general about signature',
  },
};

const items: Record<SettingId, SettingText> = {
  brief: {
    label: 'Use session briefs',
    hint: 'A light AI model sums up your recently active conversations.',
    warn: "When on, recent messages go to the AI you pick (Claude or Codex) and count toward that account's usage.",
    more: 'A light model keeps a short brief of each recently active session: goal, status, decisions, next steps and what waits for you. It uses your existing CLI login, and tool output is never sent. Hooks your organization manages for Claude Code still run and may see it. Off by default; while off, nothing runs and nothing is sent.',
    keywords: 'summary pinboard',
  },
  'brief-engine': {
    label: 'Summarizer',
    hint: 'The AI that writes briefs, through the CLI you are logged in to. No API key.',
    keywords: 'engine claude codex ai',
  },
  'brief-model': {
    label: 'Model',
    hint: 'The model that writes briefs. Empty uses the default.',
    keywords: 'haiku llm',
  },
  'brief-triggers': {
    label: 'When it updates',
    hint: 'A brief is redone when the agent finishes an answer or you send a message.',
    more: 'After your message it updates goal, scope and questions first. Events within 30 seconds share one update.',
    keywords: 'interval refresh trigger',
  },
  'brief-sections': {
    label: 'What the panel shows',
    hint: 'Pick the parts the brief panel shows.',
    keywords: 'goal status decisions next steps questions references',
  },
  'brief-collapsed': {
    label: 'Start folded',
    hint: 'The brief panel is folded when you open a conversation.',
    keywords: 'collapse expand',
  },
  'brief-usage': {
    label: 'Brief usage',
    hint: 'Tokens and cost spent on briefs. Codex reports tokens only.',
    more: 'Recorded from what the engine reports for each run.',
    keywords: 'cost price tokens money',
  },
  'builtin-terminal': {
    label: 'Use the built-in terminal',
    hint: "Offers the app's own terminal when you start a session.",
    more: 'Works without tmux or Orca. Conversations started there keep running when windows close, and replies from a card reach them like tmux. macOS and Linux.',
    keywords: 'experimental daemon',
  },
  'builtin-terminal-window': {
    label: 'Open the window on start',
    hint: 'A new session shows its terminal right away. Off, it runs in the background.',
    more: 'One started with this off opens from the list of running sessions or with Go to terminal.',
    keywords: 'background automatic',
  },
  'builtin-terminal-open-in': {
    label: 'Go to terminal opens',
    hint: 'All in one manager window (lighter), or a window for each session.',
    keywords: 'own window',
  },
  'builtin-terminal-sleep': {
    label: 'Put idle sessions to sleep',
    hint: 'Ends quiet sessions to free memory.',
    more: "Only a session with no output, no typing and no window on it, whose conversation is neither working nor waiting for you, goes to sleep. Its agent ends and it stays listed as asleep. Opening it continues the same conversation in the same folder, and sending to it from a card wakes it and delivers. Shells and sessions the office can't continue never sleep. On by default.",
    keywords: 'asleep memory ram suspend',
  },
  'builtin-terminal-sleep-minutes': {
    label: 'Sleep after',
    hint: 'How long a session stays quiet before it sleeps.',
    keywords: 'time minutes',
  },
  'builtin-terminal-list': {
    label: 'Built-in terminals running',
    hint: 'Open, hide or end them, or see them all in the terminal manager.',
    keywords: 'terminal manager daemon host kill memory update',
  },
  'term-font-size': {
    label: 'Terminal text size',
    hint: 'Text size in the mini and built-in terminal windows.',
    more: '⌘= / ⌘- in a terminal change it too, and ⌘0 brings back the default (12px). Kept on this computer.',
    keywords: 'font zoom',
  },
  'term-theme': {
    label: 'Terminal theme',
    hint: 'Colours of the terminal windows and the terminal manager.',
    more: 'Applies to the mini and built-in terminals. The terminal and the list and bar around it change together; highlights follow Settings › Text & colour › Accent colour. Kept on this computer.',
    keywords: 'dark light solarized color',
  },
  'tmux-skip': {
    label: 'Start without permission prompts',
    warn: 'New sessions run commands and edit files without asking. Turn this on only for projects you trust.',
    more: 'Starting a new session, continuing or forking one from the Start a session sheet (Orca, tmux, Terminal or a copied command) runs Claude Code with --dangerously-skip-permissions and Codex with --dangerously-bypass-approvals-and-sandbox (--yolo). A terminal already running picks it up on its next start.',
    keywords: 'skip permissions yolo approvals bypass',
  },
  'builtin-terminal-restore': {
    label: 'Restore sessions after a restart',
    hint: 'After a restart, sessions that were open stay listed, as asleep.',
    more: 'When the Mac restarts or the terminal daemon stops and starts again, the sessions open before it that can be continued are listed as asleep (before restart). Nothing starts by itself: opening one continues the same conversation in the same folder. Sessions you ended, or that ended by themselves, are not restored.',
    keywords: 'reboot daemon recover',
  },
  'builtin-terminal-restore-resume': {
    label: 'Resume restored sessions',
    hint: 'Ask once, always resume them one after another, or leave them asleep.',
    keywords: 'restart continue automatic',
  },
  'builtin-terminal-on-top': {
    label: 'Keep above other windows',
    hint: 'A terminal opened from a floating window floats above other windows too.',
    more: "On, the terminal manager and a session's own window float above other windows and on every desktop when the window they were opened from floats. Off, they open as ordinary windows other windows can cover, on the current desktop only, so opening one over a full-screen app may switch desktops. The window's own Keep on top toggle still works.",
    keywords: 'always on top float pin',
  },
  'builtin-terminal-row-line': {
    label: 'Terminal manager row details',
    hint: 'What the terminal manager shows under each session’s name.',
    more: 'Simple shows the program and its branch (or folder name); hover a row for its path and memory. Detailed shows the branch, path, background state and memory.',
    keywords: 'simple detailed branch path folder memory line',
  },
  'builtin-terminal-preview': {
    label: 'Terminal manager preview',
    hint: 'What the terminal manager shows under each session in its list.',
    more: 'Only sessions you are not looking at show one. The latest message shows the agent’s latest reply, or a few rows of the screen for a terminal with no agent.',
    keywords: 'latest message screen',
  },
  'builtin-terminal-fold-asleep': {
    label: 'Fold asleep sessions',
    hint: 'The terminal manager gathers each project’s asleep sessions into one line.',
    more: 'Press the line to open it; each project remembers whether it is open. The selected session, one waking up and ended ones are never folded.',
    keywords: 'collapse sleeping hide',
  },
  'builtin-terminal-daemon-update': {
    label: 'Terminal host updates',
    hint: 'When the program that runs your terminals moves to a new app version.',
    more: 'After an app update the earlier terminal host keeps running. Automatically: moves to the new one once every session is quiet and can be resumed, and says so and waits otherwise. Ask first: only says so.',
    keywords: 'daemon version automatic',
  },
  'terminal-send': {
    label: 'Send to terminal',
    hint: 'Keep talking to a resting Claude Code session from its card.',
    warn: "It's just like typing into that terminal yourself. A session started without permission prompts runs it as-is.",
    more: "Reaches sessions in Orca, tmux and the built-in terminal. If the input box already has text, you'll see it first and can clear it (it goes to your clipboard) before sending. Only available in this desktop app. On by default; turning it back on asks you to confirm.",
    keywords: 'message reply type input',
  },
  'answer-questions': {
    label: 'Answer questions and plans',
    hint: "Answer Claude Code's questions and plan approvals from a card.",
    warn: "Your choice is typed into that terminal's prompt. Turning it on asks you to confirm once.",
    more: "It presses the prompt's own keys in the Orca or tmux terminal. Off until you agree, once: when you first answer from a card, or when you turn it on here. While it is off, pressing an answer on a card asks again.",
    keywords: 'choices plan approve',
  },
  'answer-permissions': {
    label: 'Answer permission prompts',
    hint: "Allow or deny Claude Code's permission prompts from a card.",
    warn: 'Only the button you press is sent, once. Nothing is ever allowed automatically.',
    more: 'Choices that keep allowing are made in the terminal. Off until you agree, once: when you first answer from a card, or when you turn it on here.',
    keywords: 'permissions approve allow deny',
  },
  'quick-switch': {
    label: 'Use quick switch',
    hint: 'A shortcut finds a session from any app while the pet, row or floor is shown.',
    keywords: 'quick session switch',
  },
  'quick-switch-keys': {
    label: 'Quick switch shortcut',
    hint: 'The keys that open the session switcher.',
    keywords: 'keys hotkey option command keyboard',
  },
  'next-todo': {
    label: 'Use next up',
    hint: 'A shortcut opens the card of a teammate who is waiting, from any app.',
    more: 'Those needing an answer come first, then new results; press again for the next teammate.',
    keywords: 'next to-do waiting needs answer new result',
  },
  'next-todo-keys': {
    label: 'Next up shortcut',
    hint: 'The keys that open the card of a teammate who is waiting.',
    keywords: 'keys hotkey option command keyboard',
  },
  mobile: {
    label: 'Enable web access',
    hint: 'Opens the office in a browser on devices in your tailnet.',
    more: 'They connect with the access code. View agents, read conversations and send messages while this app is running.',
    keywords: 'mobile web server tailscale phone',
  },
  'mobile-address': {
    label: 'Address and port',
    hint: 'Where your phone finds the office. Turn web access off to change it.',
    keywords: 'network ip url',
  },
  'mobile-code': {
    label: 'Access code',
    hint: 'Entered once on the phone to log in.',
    keywords: 'password login rotate',
  },
  'mobile-help': {
    label: 'When another device cannot connect',
    hint: 'Check the address, sleep, the code and the firewall in turn.',
    keywords: 'help trouble error firewall',
  },
  federation: {
    label: 'Use connected offices',
    hint: 'See the offices of your other computers here, with their projects.',
    more: 'Each computer opens its own office. Chat reaches only the agents the other office allows. While this is off, no remote connection runs.',
    keywords: 'remote beta multiple',
  },
  'federation-import': {
    label: 'Add connection file',
    hint: 'Connects with the connection.json made on the other computer.',
    warn: 'The file holds connection credentials. Keep it private.',
    keywords: 'import json register',
  },
  'federation-offices': {
    label: 'Connected offices',
    hint: 'Change a name, colour, tags or project groups, or remove one.',
    keywords: 'remote delete tags color',
  },
  'notify-finals': {
    label: 'Final replies',
    hint: 'Notifies you when a teammate finishes and sends its final reply.',
    more: "Nothing shows for a teammate whose card you're looking at, and hidden screen content keeps notifications free of names and messages. Calls and errors work the same way.",
    keywords: 'notification done complete',
  },
  'notify-calls': {
    label: 'Calls and errors',
    hint: 'Notifies you when a teammate waits for your answer or hits an error.',
    keywords: 'notification waiting failure',
  },
  'notify-reply': {
    label: 'Reply from notifications',
    hint: 'Write and send a reply right in a final reply notification.',
    more: "A reply field shows when the teammate can take a message right now. It goes out just as it would from the card, and what couldn't be sent stays in the card's message box. Questions, permissions and errors never get one.",
    keywords: 'notification answer respond',
  },
  'notify-sound': {
    label: 'Play a sound',
    hint: 'Notifications come with the system sound.',
    keywords: 'notification audio mute',
  },
  'read-on-open': {
    label: 'Opening a card marks replies read',
    hint: 'Marks final replies read while their card, or the terminal manager, shows them.',
    more: 'Off, they stay unread until you mark them, message the teammate or jump to its terminal.',
    keywords: 'unread automatic',
  },
  'read-dwell': {
    label: 'Wait before marking read',
    hint: 'A card open this long marks its replies read.',
    keywords: 'seconds dwell time',
  },
  'live-reply': {
    label: 'Show replies as they are written',
    hint: 'Replies of Claude sessions started in the built-in terminal appear as written.',
    keywords: 'live streaming realtime typing',
  },
  'latest-open': {
    label: 'Open the latest message',
    hint: 'The newest message of a conversation shows in full.',
    more: 'Older messages stay folded, and a very long one folds at a longer preview.',
    keywords: 'expand unfold long',
  },
  'chat-outputs': {
    label: 'Outputs in the chat',
    hint: 'A chip under the message that made a file opens its preview or its app.',
    keywords: 'files documents artifacts attachments',
  },
  'card-outputs': {
    label: 'Outputs tab',
    hint: 'A tab on the work card lists the documents and pages it created.',
    keywords: 'outputs on the work card files artifacts',
  },
  'restore-pinned': {
    label: 'Reopen pinned cards',
    hint: 'Pinned cards come back where they were when the app starts again.',
    more: 'Teammates moved to the Lounge or the Archive open too; ones whose records are gone are skipped.',
    keywords: 'pin restore restart',
  },
  'pet-tally': {
    label: 'Numbers pill',
    hint: 'Counts who waits, has results, works or stands by. Off, one short summary.',
    keywords: 'count badge',
  },
  'pet-name': {
    label: 'Name tag',
    hint: 'When the name shows under the pet.',
    keywords: 'always',
  },
  'pet-groups': {
    label: 'What it counts (every pill)',
    hint: 'The groups to count, shared by the pet, row, floor and tiny pills.',
    more: 'The pet arrows step through these teammates only.',
    keywords: 'numbers pill groups waiting results',
  },
  'pet-turn-effect': {
    label: 'Turn effect',
    hint: 'A slide and a puff when the pet turns to someone else.',
    keywords: 'animation transition',
  },
  'pet-petting': {
    label: 'Petting',
    hint: 'Rub the pet to make it happy. Off, the hand cursor goes too.',
    keywords: 'mouse cursor stroke',
  },
  'dock-pill': {
    label: 'Dock controls',
    hint: 'How the floating pill with the dock buttons shows at rest.',
    keywords: 'pill faint hide',
  },
  'dock-tally': {
    label: 'Numbers pill',
    hint: 'A coloured dot and a number per group. Off, "N teammates · N waiting".',
    more: "Hover a number to see who. Pick the groups under the desk pet's Advanced.",
    keywords: 'count badge',
  },
  'dock-hide-read': {
    label: 'Fold read replies',
    hint: 'A final reply you read loses its bubble; hovering brings it back.',
    keywords: 'hide bubble',
  },
  'dock-terminal-button': {
    label: 'Terminal manager button',
    hint: 'An icon on the row and tiny pills that opens the terminal manager.',
    keywords: 'icon',
  },
  'dock-branch': {
    label: 'Branch tags',
    hint: 'The git branch under each desk.',
    keywords: 'git',
  },
  'dock-papers': {
    label: 'Paper piles',
    hint: 'Papers stack up on a busy desk.',
    keywords: 'effect',
  },
  'dock-beacon': {
    label: 'Working light',
    hint: 'A light over each desk at work.',
    keywords: 'lamp effect',
  },
  'dock-focus': {
    label: 'Focus effects',
    hint: 'Sparks and heat around a teammate deep in work.',
    keywords: 'fire flame',
  },
  'dock-pill-reset': {
    label: 'Reset controls position',
    hint: 'Puts the pill back at the right end of the dock.',
    keywords: 'pill move',
  },
  'tiny-tally': {
    label: 'Numbers pill',
    hint: 'Coloured dots and numbers; hover to see who. Off, just the headcount.',
    keywords: 'count badge',
  },
  'tiny-names': {
    label: 'Names on tiny desks',
    hint: 'Names always show. Off, they show on hover.',
    keywords: 'name tag',
  },
  'tiny-final-dot': {
    label: 'Final replies on tiny dots',
    hint: 'A dot for final replies too. Off, only for calls and errors.',
    keywords: 'red dot badge',
  },
  'tiny-effects': {
    label: 'Desk effects',
    hint: 'Focus effects and paper piles on tiny desks too.',
    keywords: 'fire papers',
  },
  'office-branch': {
    label: 'Branch tags',
    hint: 'The git branch under each desk.',
    keywords: 'git',
  },
  'office-return': {
    label: 'Back-to-dock button',
    hint: 'A large button at the bottom goes back to the dock as you left it.',
    keywords: 'return pet mini',
  },
  'office-papers': {
    label: 'Paper piles',
    hint: 'Papers stack up on a busy desk.',
    keywords: 'effect',
  },
  'office-beacon': {
    label: 'Working light',
    hint: 'A light over each desk at work.',
    keywords: 'lamp effect',
  },
  'office-focus': {
    label: 'Focus effects',
    hint: 'Sparks and heat around a teammate deep in work.',
    keywords: 'fire flame',
  },
  characters: {
    label: 'Customize characters',
    hint: "Each tool's default character, colour and accessory. One teammate: from its work card.",
    keywords: 'pet hat color avatar little colleagues',
  },
  desks: {
    label: 'Decorate desks',
    hint: 'Desk top, monitor, chair and items per project. One teammate: from its work card.',
    keywords: 'chair monitor item top',
  },
  'reduced-motion': {
    label: 'Reduce motion',
    hint: 'Characters and desk effects hold still.',
    keywords: 'animation still',
  },
  'text-size': {
    label: 'Text size',
    hint: 'The size of reading text in cards, bubbles, lists and settings.',
    more: 'Work cards (conversation, info, notes), speech bubbles, the roster, the memory drawer and bookmarks, the command palette and settings. Tab names, desks, tiny desks, name plates and the dock window keep their size; dock bubbles grow up to Large to fit the window.',
    keywords: 'font zoom bigger smaller large',
  },
  'reading-font': {
    label: 'Font',
    hint: 'The font of reading text. Name plates, badges and code keep theirs.',
    keywords: 'typeface pretendard monospace',
  },
  accent: {
    label: 'Accent colour',
    hint: 'The colour of your chat bubbles, main buttons, picked items and links.',
    more: 'Also focus rings. Applies to the work card popup, the big office, the dock, mini terminals and the mobile page. Status colours (working, done…) and the pixel office keep theirs.',
    keywords: 'theme color blue green purple orange pink teal',
  },
  glass: {
    label: 'Window glass',
    hint: "Cards and the big office's side columns turn see-through.",
    more: "Applies to the work card popup and the big office's left menu and right column. Higher lets more of the blurred background through. Lays less colour over the Mac's blurring glass material and adds a light rim. Windows has no blurring material, so it keeps its look.",
    keywords: 'transparency translucent opacity blur frosted',
  },
  'panel-reset': {
    label: 'Reset panel widths',
    hint: "Puts the big office's side columns and the terminal list back to their default widths.",
    keywords: 'left menu right column terminal list size',
  },
  standby: {
    label: 'Off duty after',
    hint: 'Teammates quiet for this long leave their desk for the Lounge.',
    more: 'Every timer counts from the last activity. Once work wraps up, teammates go from Standing by → Resting → Off duty. Pinned teammates keep their desks.',
    keywords: 'lounge time resting',
  },
  'auto-archive': {
    label: 'Archive automatically',
    hint: 'Archives teammates quiet for long. Off, they wait in the Lounge until you do.',
    keywords: 'move clean up',
  },
  'archive-days': {
    label: 'Archive after',
    hint: 'Quiet for this long, they move to the Archive. Must come after off duty.',
    keywords: 'days',
  },
  'helper-desks': {
    label: 'Show helper desks',
    hint: 'Helpers sit at small desks beside their teammate.',
    more: "Off, they're still in the teammate's card under Work details › Linked helpers and forks. Helpers leave their results and step away when the main teammate starts its next request. They stay if they're still working or waiting on you. When the main teammate goes off duty, they're folded into its earlier work.",
    keywords: 'subagents',
  },
  zones: {
    label: 'Custom zones',
    hint: 'Edit the zones you split a crowded project into.',
    more: "When teammates crowd into one project, like a monorepo, split them into zones by worktree, folder or branch. Create one from “Zone” next to the project on a teammate's work card.",
    keywords: 'office zones spaces monorepo worktree branch rules area',
  },
  bubble: {
    label: 'Keep speech bubbles',
    hint: 'How long a reply bubble stays over a desk.',
    keywords: 'time hours disappear',
  },
  ready: {
    label: 'Show Standing by for',
    hint: 'How long they stand by after finishing. Must be shorter than off duty.',
    keywords: 'minutes status resting',
  },
  'helper-stack': {
    label: 'Stack helpers at',
    hint: 'This many helpers share one stacked desk (×N).',
    keywords: 'number subagents group',
  },
  'helper-retain': {
    label: 'Keep an unfinished helper',
    hint: 'How long a quiet, unfinished helper keeps its desk.',
    keywords: 'subagents minutes',
  },
  ranking: {
    label: "Today's hardest-working sessions",
    hint: 'A crown at the top right of the big office ranks sessions by tokens or estimated cost.',
    keywords: 'usage leaderboard crown fun',
  },
  connectors: {
    label: 'Connected tools',
    hint: 'Turn the tools to read on or off. Their files are never changed.',
    keywords: 'claude codex antigravity openclaw collect refresh',
  },
  'max-sessions': {
    label: 'Recent records to load',
    hint: 'How many recent sessions to read from each tool.',
    more: 'Recent files are checked frequently. Older files are imported in batches and kept when this limit changes. Large files may be partial.',
    keywords: 'limit number sessions',
  },
  storage: {
    label: 'Archive data and backups',
    hint: 'Conversations and settings are backed up once a day; the latest seven stay.',
    keywords: 'disk space size restore clean db rescan tokens',
  },
  'claude-dirs': {
    label: 'Extra Claude folders',
    hint: 'Also reads Claude Code sessions run with another CLAUDE_CONFIG_DIR.',
    keywords: 'config directory path account',
  },
  mcp: {
    label: 'Connect with MCP',
    hint: "Lets agents read this office's records over MCP. Read-only.",
    keywords: 'memory server tools',
  },
  privacy: {
    label: 'Hide screen content',
    hint: "Masks titles, projects and conversations. Doesn't block OS screen capture.",
    keywords: 'presentation screen sharing mask',
  },
  pause: {
    label: 'Pause collecting',
    hint: 'Stops reading new records. Existing ones stay viewable.',
    keywords: 'stop suspend',
  },
  exclude: {
    label: 'Excluded projects',
    hint: 'Press one to hide it from the Office, search, handoffs and MCP.',
    keywords: 'leave out hide ignore records',
  },
  'local-data': {
    label: 'Only on this computer',
    hint: 'Sources are only ever read, and common token patterns in logs are masked.',
    more: 'No auth files are imported and no models are called (unless you turn on session briefs). What you write is typed into a terminal only when you send it with ‘Send to terminal’ (on by default, and you can turn it off), and a prompt is answered only when you press its button after turning answering on (off by default).',
    keywords: 'local security safe tokens',
  },
  language: {
    label: 'Language',
    hint: "The app's language. A system language it doesn't have falls back to English.",
    keywords: 'korean english translation locale',
  },
  'update-startup': {
    label: 'Check for a new version on launch',
    hint: 'Asks GitHub once when the app opens. No office data is sent.',
    keywords: 'update automatic',
  },
  'update-preview': {
    label: 'Also get preview updates',
    hint: 'Also tells you about builds between stable versions. They may be less polished.',
    keywords: 'beta channel',
  },
  'update-check': {
    label: 'Check for updates',
    hint: 'Asks GitHub for a newer version now. No office data is sent.',
    keywords: 'new version latest',
  },
  'app-health': {
    label: 'App & permissions',
    hint: 'Version, signature and macOS permissions.',
    keywords: 'build developer team files folders local network accessibility about',
  },
};

/**
 * The words of the settings' menus and of each setting, under the ids of src/shared/settings.ts:
 * the pages, the home and the search all read them here.
 */
export const settingsMenu = {
  title: 'Settings',
  search: 'Search settings',
  searchPlaceholder: 'Search settings (brief, text, alerts…)',
  clear: 'Clear search',
  results: 'Search results',
  resultMenus: 'Menus',
  resultSettings: 'Settings',
  resultCount: (n: number) => (n ? `${n} ${n === 1 ? 'result' : 'results'}` : 'No results'),
  empty: (query: string) => `No setting matches ‘${query}’.`,
  emptyHint: 'Try another word, like bubble, shortcut or backup.',
  blocked: (label: string) => `Shows once ‘${label}’ is on`,
  back: (place: string) => `${place}, back`,
  moreAbout: (label: string) => `Learn more: ${label}`,
  advanced: 'Advanced',
  advancedCount: (n: number) => `${n}`,
  offNote: 'Turn it on to see its settings here.',
  desktopOnly: 'This setting is in the desktop app.',
  groups: {
    features: 'Main features',
    screens: 'Everyday screens',
    data: 'Data & app',
  },
  /** Always in sight on the home's brief row while it is off. */
  briefWarn: 'When on, recent messages go to an AI · counts toward usage',
  /** In the terminal menu's place on Windows, which has no built-in terminal. */
  terminalPrompts: {
    label: 'Terminal permission prompts',
    hint: 'Whether new sessions ask before they act',
    keywords: 'terminal permissions approvals skip yolo',
  },
  tags: { beta: 'Beta', experimental: 'Experimental' },
  /** A menu's state now, at the end of its row. */
  states: {
    promptsSkipped: 'Runs without asking',
    promptsAsked: 'Asks first',
    on: 'On',
    off: 'Off',
    allOn: 'All on',
    someOff: (n: number) => `${n} off`,
    standard: 'Default',
    custom: 'Customized',
    dressed: 'Customized',
    lessMotion: 'Reduced motion',
    replyParts: { send: 'Sending', questions: 'Questions', permissions: 'Permissions' },
    replyOn: (parts: string[]) =>
      parts.length === 1 ? `${parts[0]} only` : `${parts.join(', ')} on`,
    finalsOnly: 'Final replies only',
    callsOnly: 'Calls and errors only',
    readOnOpen: 'Read on open',
    readByHand: 'Read by hand',
    phoneOn: 'Ready to connect',
    phoneLocal: 'This computer only',
    phoneStopped: 'Server stopped',
    noOffices: 'None connected',
    offices: (connected: number, total: number) =>
      connected === total ? `${total} connected` : `${connected} of ${total} connected`,
    offDuty: (after: string) => `Off duty after ${after}`,
    tools: (n: number) => (n ? `${n} connected` : 'None connected'),
    hidden: 'Content hidden',
    paused: 'Collecting paused',
    excluded: (n: number) => `${n} excluded`,
    nothingHidden: 'Everything shown',
    latest: 'Up to date',
    newVersion: (version: string) => `Version ${version} is out`,
  },
  sections: {
    briefHow: 'How it summarizes',
    briefPanel: 'The panel',
    briefUsage: 'Usage',
    basics: 'Basics',
    running: 'Running sessions',
    everyTerminal: 'Every terminal',
    notify: 'Notifications',
    reading: 'Reading',
    conversation: 'Conversation',
    outputs: 'Outputs',
    window: 'Window',
    shown: 'What it shows',
    screens: 'Pick a screen and change it beside its preview',
    characters: 'Characters',
    desks: 'Desks',
    motion: 'Motion',
    text: 'Text',
    colour: 'Colour & windows',
    time: 'Timing',
    seats: 'Desks',
    zones: 'Office zones',
    tools: 'Tools',
    records: 'Records',
    storage: 'Storage',
    screen: 'Screen & collecting',
    updates: 'Updates',
  },
  pages,
  items,
};
