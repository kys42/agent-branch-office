import { launchSpecSchema, type RemoteLaunchInfo } from '../src/shared/remote-launch.js';
import { readAppHealth } from './app-health.js';
import { privacyPane } from '../src/shared/app-health.js';
import { TmuxResume, cliVersion, defaultResumeDeps } from './tmux-resume.js';
import { LaunchCore, launchResult, type LaunchTarget } from './launch/core.js';
import { claudeDirFor, claudeExtraDirs, sameOrInside } from '../src/shared/claude-dirs.js';
import {
  builtinDestination,
  copyDestination,
  orcaDestination,
  terminalAppDestination,
  tmuxDestination,
  tmuxSession,
} from './launch/destinations.js';
import type { DestinationProbe } from './launch/pipeline.js';
import {
  hostPlaceName,
  launchIntentSchema,
  launchRequestSchema,
  type LaunchDestinationId,
  type LaunchOptions,
  type LaunchResult,
  type LaunchSupport,
} from '../src/shared/launch.js';
import { clipText, LAUNCH_CONFIRM_LIMITS, type ClipLimits } from '../src/shared/launch-confirm.js';
import { runCommand } from '../server/adapters/claude-live.js';
import { LiveReplies, LiveReplyViews } from './live-replies.js';
import { LIVE_REPLY_ADAPTERS } from './live-reply/index.js';
import { LivePlaces, mayTell } from './live-reply/places.js';
import { lastSignalled } from './prompts/claude-signals.js';
import { describeShell, loginShell, MiniShells } from './mini-shell.js';
import {
  fromManagerFrame,
  managerMayCall,
  startShell,
  termAddOptions,
  type TermShellDeps,
} from './term-add.js';
import { ShellWindows } from './shell-windows.js';
import { TermWindows } from './term-windows.js';
import { TermManagerWindow } from './term-manager.js';
import { TermViews } from './term-views.js';
import {
  builtinAction,
  builtinListing,
  eachAction,
  managerPreviews,
  managerSelect,
  parseEach,
  rowActions,
  termTitle,
  type SessionWindows,
  type TermManagerDeps,
  officeAgentsIn,
  conversationSaid,
  folderProject,
  psRss,
  ManagerListed,
  officeListing,
  type TerminalLocator,
} from './term-list.js';
import {
  builtinSleepMinutes,
  builtinSleepOn,
  builtinFoldAsleep,
  parseBuiltinAction,
  termRowLine,
  type BuiltinSessionAgent,
} from '../src/shared/term-list.js';
import { cardReadSettings } from '../src/shared/card-reads.js';
import {
  asleepRow,
  sleepFile,
  SleepError,
  SleepNotice,
  SleepStore,
  processTree,
  TermSleeper,
  type SleepConversation,
  type SleptSession,
  type WakeOptions,
} from './term-sleep.js';
import { LaunchAttentionError } from './launch/attention.js';
import {
  asleepFor,
  asleepTarget,
  composerReady,
  afterLooking,
  fallbackTarget,
  sendGate,
  sendRoute,
  throughLastWord,
  wakeAndSend,
  WAKE_SEND_UNATTENDED_MS,
  WakeSendError,
  WOKEN_HOLD_MS,
} from './wake-send.js';
import { agentTimers } from './agent-timers.js';
import { notifyPreferences, sameColleague } from '../src/shared/notify-plan.js';
import { foregroundChanges, onThisSpace, readSpaces, spaceGeneration } from './spaces.js';
import { helperResponded } from '../src/shared/residents.js';
import { isWorking } from '../src/shared/presentation.js';
import { shownAsleep, TermRestorer } from './term-restore.js';
import { RestoreOffer, restoreStep } from './term-restore-resume.js';
import { canonicalProject } from '../src/shared/canonical.js';
import { parseTermCommand, validTermInput } from '../src/shared/term-view.js';
import { DaemonControl, HEALTH_TICK_MS, daemonPids, type Ask } from './term-daemon-control.js';
import { parseDaemonAction } from '../src/shared/term-daemon.js';
import { quickExit } from '../src/shared/term-failure.js';
import {
  agentAskedRestart,
  agentBin,
  agentOf,
  agentRefusal,
  agentSkips,
  agentWords,
  shownWords,
} from './launch/agents.js';
import { buildDetails } from '../src/shared/app-health.js';
import { ReaderWindows } from './reader-windows.js';
import {
  parseReaderTarget,
  readerKey,
  rereadsOnReopen,
  type ReaderTarget,
} from '../src/shared/bookmark-window.js';
import { popupFloats, popupOpener, termFollowsOpener } from '../src/shared/popup-window.js';
import { parseShellWindowTarget } from '../src/shared/shell-window.js';
import { parseShellCommand, validShellInput } from '../src/shared/mini-shell.js';
import { shellFolders } from '../src/shared/term-add.js';
import { OrcaLaunch } from './orca-launch.js';
import { findOrcaTab, focusOrcaTab, lookupOrcaTab, orcaTabTarget } from './orca-tabs.js';
import { matchSleeping, type SleepingLookup } from './orca-sleeping.js';
import { TerminalFocusError } from './terminal-host.js';
import { reachHost } from './host-app.js';
import {
  checkDuplicate,
  DuplicateLaunchError,
  duplicateNote,
  livenessFor,
  livenessProvesAbsence,
  runningPlace,
  sleepingWorkspace,
} from './launch-guard.js';
import {
  app,
  BrowserWindow,
  ipcMain,
  Tray,
  Menu,
  nativeImage,
  screen,
  shell,
  dialog,
  clipboard,
  nativeTheme,
  Notification,
  powerMonitor,
  webContents,
  globalShortcut,
} from 'electron';
import { dropAppMenu, windowStyle } from './window-style.js';
import { QuickSwitchWindow } from './quick-switch.js';
import { AppShortcuts } from './app-shortcuts.js';
import { NextTodo } from './next-todo.js';
import { readSort, type WalkSort } from '../src/shared/todo-walk.js';
import { isSwitchCommand, type SwitchCommand } from '../src/shared/palette-commands.js';
import { glassLevel } from '../src/shared/glass.js';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { MobileServer } from '../server/mobile/server.js';
import { ServiceBridge } from '../server/bridge.js';
import { isRemoteId } from '../src/shared/federation.js';
import { syncLocale } from '../server/locale.js';
import type { DockLook } from '../src/shared/dock-look.js';
import { colleagueOpensIn, planWindows, type WindowAsk } from '../src/shared/dock-pin.js';
import type {
  Bookmark,
  AnswerResult,
  AnswerSetting,
  AnswerSettings,
  InputRequest,
  CardTarget,
  PromptView,
  SessionDetail,
  DockAction,
  DockMode,
  JumpResult,
  SendResult,
  ComposerDraftView,
  DraftSubmitResult,
  Session,
  SessionIdentity,
  ShortcutStatus,
  Snapshot,
  DuplicateCheck,
  OrcaRevealResult,
  Provider,
} from '../src/shared/types.js';
import { PROVIDER_IDS } from '../src/shared/types.js';
import { parseArtifact } from '../src/shared/office.js';
import { m, setLocale } from '../src/shared/i18n/index.js';
import { OPENABLE_FILE, automountPath, fileLink, webLink } from '../src/shared/links.js';
import {
  OUTPUT_EXTENSIONS,
  claudeArtifactLink,
  extensionOf,
  previewFormat,
} from '../src/shared/outputs.js';
import type { StoredOutput } from '../server/outputs.js';
import {
  clampInto,
  DOCK_ROOM_HEIGHT,
  dockHeight,
  moveOntoArea,
  PET_ROOM_HEIGHT,
  PET_ROOM_WIDTH,
  petRoomRect,
  petStand,
  type PetSide,
  petBounds,
  petFeet,
  readDockPrefs,
  writeDockPrefs,
  readPetSpot,
  roomyRect,
  rowBounds,
  type Point,
  type Rect,
} from '../src/shared/dock-geometry.js';
import { TermBuiltin, builtinSupported } from './term-builtin.js';
import {
  defaultTerminalDeps,
  focusTerminal,
  cleanInput,
  terminalText,
  forgetTerminal,
  hostName,
  useBuiltinTerminals,
  useClaudeExtraSessionsDirs,
  claudeAttachCommand,
  claudeNoTerminalReason,
  locateTerminal,
  lookupTerminal,
  sendToTerminal,
  inspectTerminalDraft,
  previewTerminalDraft,
  submitTerminalDraft,
  terminalTarget,
  TerminalInputError,
  sendFailure,
  surelyNotSent,
  type LiveTerminal,
  type TerminalHost,
  type TerminalLookup,
} from './terminals.js';
import {
  codexDestinationTarget,
  codexRecordsRequest,
  findCodexDestination,
  sendToCodex,
} from './codex-send.js';
import { findCodexTerminal, lookupCodexTerminal } from './codex-focus.js';
import { agyRunning, findAgyTerminal, lookupAgyTerminal } from './agy-terminal.js';
import { composerFor } from './composer/index.js';
import { renameSession } from './session-rename.js';
import { sessionRenameFor } from '../src/shared/session-rename.js';
import { AttachmentError, AttachmentStore } from './attachments.js';
import { promptsFor } from './prompts/index.js';
import { LiveDialogs } from './live-dialogs.js';
import { answerRequest, decodeSetting, inspectPrompt } from './answers.js';
import type { PromptTarget } from './prompts/types.js';
import { openRequest } from '../src/shared/requests.js';
import { SnapshotDelivery, type Viewer } from './delivery.js';
import { CardWindows, type CardMaterial } from './card-windows.js';
import { isSettingsSection, type SettingsSection } from '../src/shared/settings.js';
import type { SnapshotPatch } from '../src/shared/snapshot-patch.js';
import { present, quiet, quietStart } from './quiet.js';
import { tagWindow } from './window-kinds.js';
import { releaseChecker } from './release-update.js';
import type { ReleaseCheck } from '../src/shared/release-check.js';
import { Notifier } from './notify.js';
import { isReplyNotification, NotifyReplies, replyAtLaunch } from './notify-reply.js';
import { ReplyShelf } from './reply-shelf.js';
import { notifyReplySupported } from '../src/shared/notify-reply.js';
/** Test runs read notifications instead of showing them, even when not quiet (CI). */
const recordNotifications = process.env.AGENT_OFFICE_RECORD_NOTIFICATIONS === '1';
let main: BrowserWindow | null = null,
  dock: BrowserWindow | null = null,
  settingsWindow: BrowserWindow | null = null,
  tray: Tray | null = null,
  bridge: ServiceBridge,
  quitting = false;
let cards: CardWindows;
let quickSwitch: QuickSwitchWindow | undefined;
let shellWindows: ShellWindows;
let termWindows: TermWindows;
// The terminal manager (터미널 관리 창): one window over every built-in session.
let termManager: TermManagerWindow;
// What its last list had: what it may mark read is among that (`managerReads`).
const managerListed = new ManagerListed();
let readerWindows: ReaderWindows;
let notifier: Notifier;
/** Replies typed in notifications (#575), set with the sends they go through. */
let notifyReplies: NotifyReplies | undefined;
// The colleague card open in the big office, as its page reports it (notifications skip it).
let mainSelected: string | null = null;
let mobile: MobileServer | undefined;
// Desk pet: presentation-only window state. Office data comes from the same snapshot.
let dockMode: DockMode = 'pet',
  petEnabled = false,
  petSpot: Point | null = null,
  // Tiny row/floor (쪼꼬미): remembered so the window opens at the right height.
  dockTiny = false,
  // The dock stays beside the big office (src/shared/dock-pin.ts); remembered as well.
  dockPinned = false,
  // Unpinned with the big office out of sight: the dock steps aside once that is back.
  dockYields = false,
  drag: ReturnType<typeof setInterval> | null = null;
const root = path.join(__dirname, '..');
const index = path.join(root, 'dist', 'index.html');
// The public product name changed. Keep the established profile and single-instance lock.
if (!app.commandLine.hasSwitch('user-data-dir')) {
  const profile = path.join(app.getPath('appData'), 'Agent Office');
  mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => showMain());
  // A reply typed in a notification a crashed run left opened the app (#575): kept for the card
  // once everything is set up (the `whenReady` below runs before this one).
  app.on('ready', (_e, info) => {
    const left = replyAtLaunch(info);
    if (left) void app.whenReady().then(() => notifyReplies?.missed(left.sessionId, left.text));
  });
  app.whenReady().then(() => {
    quietStart();
    if (process.platform === 'win32') app.setAppUserModelId('dev.kys.agentoffice');
    // Keep edit accelerators while removing Electron's default File/Edit/View/Window bar.
    if (process.platform !== 'darwin')
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'editMenu' }]));
    // The collector worker inherits this: `auto` then follows the OS language list, not just LANG.
    process.env.AGENT_OFFICE_SYSTEM_LANGUAGES ??= app.getPreferredSystemLanguages().join(',');
    // System language until the first snapshot brings the saved preference.
    syncLocale(undefined);
    // Use the same art as the bundle even when macOS remembers an older Dock icon.
    if (process.platform === 'darwin') app.dock?.setIcon(path.join(root, 'dist', 'icon.png'));
    bridge = new ServiceBridge(path.join(__dirname, 'worker.cjs'));
    // Attached images are kept a week (the Codex queue passes paths the agent may open later).
    void attachments()
      .cleanup()
      .catch(() => undefined);
    cards = new CardWindows({
      index,
      preload: path.join(__dirname, 'preload.cjs'),
      dir: process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      secure,
      watch,
      // A preview card stays while the person works in a terminal or reader window it opened.
      companion: () =>
        !!shellWindows?.focused() ||
        !!termWindows?.focused() ||
        !!termManager?.focused() ||
        !!readerWindows?.focused() ||
        !!quickSwitch?.focused(),
      material: () => cardMaterial(delivery.latest),
    });
    app.on('before-quit', () => cards.dispose());
    // The quick switch (#466): opens a session as the dock would, its card already open brought
    // forward with the caret in its message box.
    quickSwitch = new QuickSwitchWindow({
      dismissed: () => cards.recheck(),
      index,
      preload: path.join(__dirname, 'preload.cjs'),
      secure,
      watch,
      handOffice: (w) => delivery.hand(viewer(w)),
      // A keyboard choice (`switch`): the card takes the keys at once, the app kept active.
      choose: (id, ask, from) =>
        // Left meanwhile: nothing opens, and the switch window, on every desktop, does not wait on.
        placeColleague(id, { fromOffice: !!from && from === main, left: ask.handoff }, (place) => {
          // Put away, or another one chosen, while it was read where the big office is.
          if (!ask.wanted()) return;
          if (place === 'card') cards.reveal({ id, compose: true }, placeOf(dock!), ask);
          else {
            showMain(id);
            ask.handoff();
          }
        }),
      command: runSwitchCommand,
      context: () => ({
        ...dockLook(),
        shown: dockShown(),
        termManager: termTrayOn(),
        sort: walkSort,
      }),
    });
    app.on('will-quit', () => {
      shortcuts.release();
      quickSwitch?.dispose();
    });
    shellWindows = new ShellWindows({
      index,
      preload: path.join(__dirname, 'preload.cjs'),
      dir: process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      secure,
      blurred: () => cards.recheck(),
    });
    // The built-in terminal's windows (#401): a view of one session each. Like the manager, an
    // ordinary window whatever opened it, unless 'Keep terminal windows above other windows' is
    // on (#523): then it floats like the window it was opened from.
    const termFollows = () => termFollowsOpener(delivery.latest?.preferences);
    termWindows = new TermWindows({
      index,
      preload: path.join(__dirname, 'preload.cjs'),
      dir: process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      secure,
      blurred: () => cards.recheck(),
      followsOpener: termFollows,
    });
    // The terminal manager: the same view, one session at a time, chosen in its own list.
    termManager = new TermManagerWindow({
      index,
      preload: path.join(__dirname, 'preload.cjs'),
      dir: process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      secure,
      blurred: () => cards.recheck(),
      followsOpener: termFollows,
    });
    // The bookmark reader's windows read the office like the other windows: snapshots too.
    readerWindows = new ReaderWindows({
      index,
      preload: path.join(__dirname, 'preload.cjs'),
      dir: process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      secure,
      blurred: () => cards.recheck(),
      created: watch,
    });
    notifier = new Notifier({
      // Quiet runs, and test runs that take the real focus (CI), record instead of showing.
      record: quiet || recordNotifications,
      system: {
        isSupported: () => Notification.isSupported(),
        create: (options) => new Notification(options),
      },
      ...(notifyReplySupported(process.platform) && {
        replies: {
          takes: async (id) => (await notifyReplies?.takes(id)) === true,
          answer: async (id, text) => notifyReplies?.answer(id, text),
        },
      }),
      focus: () => ({
        mainFocused: !!main && onScreen(main) && main.isFocused(),
        selected: mainSelected,
        cards: cards.shown(),
      }),
      open: (sessionId) => openColleague(sessionId),
    });
    app.on('before-quit', () => notifier.dispose());
    // Test runs read what would have been shown.
    if (quiet || recordNotifications)
      (globalThis as { __agentOfficeNotifications?: unknown }).__agentOfficeNotifications =
        notifier.recorded;
    else if (notifyReplySupported(process.platform))
      // Reply fields a crashed run left: nothing hears what is typed in them now.
      void Notification.getHistory()
        .then((left) => {
          const ids = left.map((n) => n.id).filter(isReplyNotification);
          if (ids.length) Notification.remove(ids);
        })
        .catch(() => undefined);
    const windows = () =>
      [
        main,
        dock,
        settingsWindow,
        ...cards.windows(),
        ...readerWindows.windows(),
        ...(quickSwitch?.windows() ?? []),
      ]
        .filter((w): w is BrowserWindow => !!w && !w.isDestroyed())
        .map(viewer);
    // Follow the language the collector actually resolved, so tray and windows always agree.
    const followLanguage = (s: Snapshot) => {
      const relabel = s.locale ? setLocale(s.locale) : syncLocale(s.preferences?.locale);
      // From the snapshot being delivered: `delivery.latest` may still be the previous one.
      if (relabel || (tray && trayTermShown !== termTrayOn(s.preferences)))
        buildTray(s.preferences);
    };
    // Hiding the screen's content (화면 내용 숨기기) closes the popup windows: tmux keeps the
    // shells, and a reader closes like the in-page one does.
    let switchPrivacy = false;
    const hidePopups = (s: Snapshot) => {
      const privacy = !!s.preferences?.privacy;
      // Discard old titles when privacy is enabled, then allow searching in private mode.
      if (privacy && !switchPrivacy) quickSwitch?.forget();
      switchPrivacy = privacy;
      if (!privacy) return;
      shellWindows.closeAll();
      termWindows.closeAll();
      termManager.closeAll();
      readerWindows.closeAll();
    };
    // Settings › 내장 터미널 › 'Keep terminal windows above other windows' (#523): the open terminal
    // windows and manager follow a change right away. Read after delivery holds the snapshot
    // (the windows' own `followsOpener` reads `delivery.latest`).
    let termOnTop = termFollowsOpener(null);
    const followTermLayer = (s: Snapshot) => {
      const next = termFollowsOpener(s.preferences);
      if (next === termOnTop) return;
      termOnTop = next;
      termWindows.relayer();
      termManager.relayer();
    };
    // Settings › 글자와 색 › 창 투명도: cards on the clearer glass while the person set their own level.
    let material = cardMaterial(null);
    const followGlass = (s: Snapshot) => {
      const next = cardMaterial(s);
      if (next === material) return;
      material = next;
      cards.setMaterial(next);
    };
    // Cards pinned when the app last ran come back as their colleagues appear: each snapshot
    // tries the ones still missing (a peer office still connecting, a collector still reading)
    // for a few minutes of restoring; after that the missing are taken as gone. Not while screen
    // sharing hides the office's content, nor with the setting off (they wait for either).
    let restoreUntil = 0;
    const restorePinned = (s: Snapshot) => {
      if (!cards.restoring()) return;
      if (s.preferences?.restorePinnedCards === false || s.preferences?.privacy) return;
      restoreUntil ||= Date.now() + 5 * 60_000;
      const known = new Set(s.sessions.flatMap((x) => [x.id, ...(x.resident?.sessionIds ?? [])]));
      cards.restore((id) => known.has(id));
      if (Date.now() > restoreUntil) cards.giveUp();
    };
    const publish = (s: Snapshot) => {
      shortcuts.sync(s.preferences);
      followLanguage(s);
      hidePopups(s);
      followGlass(s);
      restorePinned(s);
      delivery.publish(s, windows());
      followTermLayer(s);
      // The notifier hears the settings first: what the built-in hooks say next (#535's one-time
      // notice) follows the notification settings of this very snapshot.
      notifier.observe(s);
      builtinPrefsChanged?.();
      notifyReplies?.officeChanged();
    };
    bridge.on('snapshot', publish);
    bridge.on('patch', (patch: SnapshotPatch) => {
      if (delivery.update(patch, windows())) {
        shortcuts.sync(delivery.latest!.preferences);
        followLanguage(delivery.latest!);
        hidePopups(delivery.latest!);
        followGlass(delivery.latest!);
        restorePinned(delivery.latest!);
        followTermLayer(delivery.latest!);
        notifier.observe(delivery.latest!);
        builtinPrefsChanged?.();
        notifyReplies?.officeChanged();
      }
      // A change that does not start from what is held here (e.g. the collector restarted).
      else void bridge.call('snapshot').then(publish, () => {});
    });
    bridge.on('failure', (message) => {
      console.error('Collector worker:', message);
      for (const w of BrowserWindow.getAllWindows())
        if (!w.isDestroyed()) w.webContents.send('office:health', m().shared.api.checkConnection);
    });
    petSpot = loadPetSpot();
    ({ tiny: dockTiny, pinned: dockPinned, mode: dockMode } = loadDockPrefs());
    createMain();
    setupIPC();
    const icon = nativeImage.createFromDataURL(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAABXUlEQVQ4T6WTsUoDQRRFz8yuJGKhSLEKCgYK/gMLC5sQv8BCsPEHbCxs7WwsLC3sLSz8BxYSa2uxCIJYCCKCYmwUzGRnHLGZnWQFV3hmzpw7d96bBcEEIAIwBPQBHEWzXxdQB2ABuAK8eAsaASaADWAB2LVNgAkgC+QF2AGWQgCWgCeArYhS2K1ICxzqfwEOI+gjmgGmAW0xDdCUkcSOKuAMQF9EQ0ClCzgFlEVSJr9wAU8BxSLmBRwnDEAzABeAWUKBggaITRXoBgRbVKktsCsA50XMpPMCUFdIj68twDxAb8AOoAfolOEhGnT0EMH2noPnsSqTOIVmIZdGTuOA1V8PqxCAY4AkOmR01YAQdBgXMSbMNTE62CEawEqGwGUyJvrb1+ksHlEGQ6MvCSAaQAuCpTOZY/gjgNP17c/gDKr0jdGwXuMK4FnAUjQYZ4wA75pM3fEn8rwAPcApYOvPCZ3hF1cCPzdlP+RhAAAAAElFTkSuQmCC',
    );
    if (process.platform === 'darwin') icon.setTemplateImage(true);
    const trayIcon =
      process.platform === 'win32'
        ? nativeImage
            .createFromPath(path.join(root, 'dist', 'icon.png'))
            .resize({ width: 20, height: 20 })
        : icon;
    tray = new Tray(trayIcon);
    buildTray();
    tray.on('click', () => showMain());
    // Left pinned: the dock is back beside the big office, in the look it had.
    arrangeWindows('start');
    nativeTheme.on('updated', () => {
      if (process.platform === 'darwin') return;
      const style = windowStyle(process.platform, nativeTheme.shouldUseDarkColors);
      for (const w of [main, settingsWindow]) {
        if (!w || w.isDestroyed()) continue;
        w.setBackgroundColor(style.backgroundColor!);
        if (process.platform === 'win32')
          w.setTitleBarOverlay(style.titleBarOverlay as Electron.TitleBarOverlay);
      }
    });
    // Displays, resolution or the macOS Dock changed: re-seat the pet/row inside a work area.
    const reseat = () => {
      if (dock && !dock.isDestroyed() && !drag) dock.setBounds(roomyBounds(dockMode));
      cards.reseat();
      shellWindows.reseat();
      termWindows.reseat();
      termManager.reseat();
      readerWindows.reseat();
    };
    screen.on('display-removed', reseat);
    screen.on('display-metrics-changed', reseat);
  });
}
/** The app version with its build's commit (release.json), told to a daemon this app starts. */
function daemonVersion() {
  let commit: string | null = null;
  try {
    const file = path.join(process.resourcesPath ?? '', 'release.json');
    commit = buildDetails(JSON.parse(readFileSync(file, 'utf8'))).commit;
  } catch {
    /* Development builds have no release metadata. */
  }
  return commit ? `${app.getVersion()}+${commit.slice(0, 12)}` : app.getVersion();
}
/**
 * Ends a terminal daemon that no longer answers (#458, a restart the person confirmed): the
 * process serving this app's socket (by the pid it last reported, or its `--socket` argument),
 * SIGTERM, then SIGKILL. Only a process that is a terminal host is ever signalled.
 */
async function terminateDaemon(builtin: TermBuiltin, knownPid?: number): Promise<boolean> {
  const table = await runCommand('/bin/ps', ['-axo', 'pid=,command='], {
    maxBuffer: 16_000_000,
  }).catch(() => '');
  const pids = daemonPids(table, builtin.socketPath, knownPid);
  if (!pids.length) return false;
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const gone = async (ms: number) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (!pids.some(alive)) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    return !pids.some(alive);
  };
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      /* already gone */
    }
  }
  if (await gone(6_000)) return true;
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
  return gone(2_000);
}
/** Opens the terminal manager (set once the built-in terminal views exist). */
let openTermManager: (() => Promise<unknown>) | undefined;
/**
 * Chooses a session in the terminal manager window that asked (its page's id), only if that very
 * window is still open, never opening or focusing it (a session its "+" started, #496; set with
 * the views).
 */
let selectInManager: ((session: string, from: number) => Promise<boolean>) | undefined;
/** Remembers which conversation a built-in launch started in a session (#458, set with the views). */
let rememberLaunch: ((session: string, target: LaunchTarget) => void) | undefined;
/** The office's settings changed (#494: the restore option turned off clears its snapshot). */
let builtinPrefsChanged: (() => void) | undefined;
/**
 * Asleep built-in sessions as a send sees them (#535, desktop/wake-send.ts; set with the views):
 * the record a send to a conversation would wake, and the wake itself (`TermSleeper.wake`).
 */
let asleepSends:
  | {
      recordFor: (officeId: string) => SleptSession | undefined;
      /** That record is still listed asleep (not forgotten, not woken meanwhile). */
      stillAsleep: (record: SleptSession) => boolean;
      /** A session of it is on its way: asleep, being woken, or woken a moment ago. */
      coming: (officeId: string) => boolean;
      wake: (record: SleptSession, options?: WakeOptions) => Promise<string | null>;
      /** The wake of it under way now (shared by the sends that come meanwhile). */
      waking: (officeId: string) => Promise<unknown> | undefined;
      /** A wake of it under way, or one that started its session a moment ago (not live yet). */
      settling: (officeId: string) => boolean;
      hidden: () => boolean;
      enabled: () => boolean;
    }
  | undefined;
/** The tray's line while the terminal daemon needs the person (#458): an earlier version, no answer. */
let trayDaemon: { label: string; click: () => void } | null = null;
function setTrayDaemon(item: { label: string; click: () => void } | null) {
  if (trayDaemon?.label === item?.label) return;
  trayDaemon = item;
  buildTray();
}
/** The tray's 터미널 관리 창 item is live only with the experimental setting on, and while content shows. */
const termTrayOn = (prefs = delivery.latest?.preferences) =>
  builtinSupported() && prefs?.builtinTerminal === true && !prefs?.privacy;
let trayTermShown: boolean | undefined;
/** Tray labels are rebuilt whenever the office language changes (or the terminal setting does). */
function buildTray(prefs = delivery.latest?.preferences) {
  if (!tray || tray.isDestroyed()) return;
  const t = m().desktop.tray;
  trayTermShown = termTrayOn(prefs);
  tray.setToolTip(trayDaemon ? `${t.tooltip} · ${trayDaemon.label}` : t.tooltip);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(trayDaemon
        ? [
            { label: `⚠︎ ${trayDaemon.label}`, click: trayDaemon.click },
            { type: 'separator' as const },
          ]
        : []),
      { label: t.open, click: () => showMain() },
      { label: t.pet, click: () => arrangeWindows('show-dock', 'pet') },
      { label: t.row, click: () => arrangeWindows('show-dock', 'row') },
      { label: t.floor, click: () => arrangeWindows('show-dock', 'floor') },
      { type: 'separator' },
      {
        label: t.termManager,
        enabled: trayTermShown,
        click: () =>
          void openTermManager?.().catch((e: Error) =>
            dialog.showErrorBox(t.termManager, e.message),
          ),
      },
      { label: t.settings, click: () => showSettings() },
      { type: 'separator' },
      {
        label: t.quit,
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
}
const delivery = new SnapshotDelivery();
/** Excluded from the office now (its project, its agent turned off); null: not known yet. */
const excludedFromOffice = (e: Pick<SleptSession, 'provider' | 'officeProject'>) => {
  const p = delivery.latest?.preferences;
  if (!p) return null;
  if (!p.enabledProviders.includes(e.provider as Provider)) return true;
  if (e.officeProject === undefined) return false;
  const project = canonicalProject(e.officeProject);
  return p.excludedProjects.some((x) => canonicalProject(x) === project);
};
const defaultClaudeDir = () => process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
/** The extra Claude config folders in the settings (src/shared/claude-dirs.ts). */
const extraClaudeDirs = () => claudeExtraDirs(delivery.latest?.preferences, defaultClaudeDir());
/**
 * A conversation of an extra Claude folder runs in that folder (`LaunchTarget.home`). One whose
 * record is in neither the default folder nor one read now (a folder taken out of the settings)
 * is refused, never started in the default folder, where it is not.
 */
const inClaudeDir = (
  provider: string,
  from: Partial<Pick<Session, 'sourcePath'>> | undefined,
): { home?: string } => {
  if (provider !== 'claude') return {};
  const dir = claudeDirFor(extraClaudeDirs(), from?.sourcePath);
  if (dir) return { home: dir };
  const file = from?.sourcePath;
  if (file && path.isAbsolute(file) && !sameOrInside(file, defaultClaudeDir()))
    throw new Error(m().claudeDirs.notRead);
  return {};
};
/** A Claude record in a folder read now: the default one, or one of the settings. */
const inReadClaudeDir = (file: string) =>
  !!claudeDirFor(extraClaudeDirs(), file) || sameOrInside(file, defaultClaudeDir());
/** A resumed or forked conversation keeps its folder; a new one starts in the default. */
const withClaudeDir = (t: LaunchTarget): LaunchTarget =>
  t.kind === 'new' ? t : { ...t, ...inClaudeDir(t.provider, t.from) };
const onScreen = (w: BrowserWindow) => !w.isDestroyed() && w.isVisible() && !w.isMinimized();
const viewers = new WeakMap<BrowserWindow, Viewer>();
function viewer(w: BrowserWindow): Viewer {
  let v = viewers.get(w);
  if (!v) {
    const id = w.webContents.id;
    v = {
      id,
      shown: () => onScreen(w),
      send: (s) => w.webContents.send('office:snapshot', s),
    };
    viewers.set(w, v);
  }
  return v;
}
/**
 * Snapshots go only to windows on screen (`document.hidden` is not reliable for a hidden
 * Electron window), and the page is told when it shows or hides so its clocks and polls rest.
 */
function watch(w: BrowserWindow) {
  const v = viewer(w);
  const tell = () => {
    if (w.isDestroyed()) return;
    w.webContents.send('office:visibility', onScreen(w));
    delivery.reveal(v);
  };
  w.on('show', tell);
  w.on('hide', tell);
  w.on('minimize', tell);
  w.on('restore', tell);
  w.on('closed', () => delivery.forget(v.id));
}
function secure(w: BrowserWindow) {
  // A web page link (target=_blank) opens in the browser; nothing opens inside the app.
  w.webContents.setWindowOpenHandler(({ url }) => {
    const link = webLink(url);
    if (link) void shell.openExternal(link);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e) => e.preventDefault());
  // The only frames inside a page are an HTML output's sandboxed preview (#350): it shows its
  // own document and never goes anywhere else.
  w.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && e.url !== 'about:srcdoc') e.preventDefault();
  });
  w.webContents.session.setPermissionRequestHandler((_wc, _permission, cb) => cb(false));
  // Electron has no right-click menu of its own: copy what is selected, and handle links.
  // Built on each click, so the labels follow the current language.
  w.webContents.on('context-menu', (_e, params) => {
    const t = m().desktop.menu;
    const link = webLink(params.linkURL);
    const items: Electron.MenuItemConstructorOptions[] = [];
    if (link)
      items.push(
        { label: t.openLink, click: () => void shell.openExternal(link) },
        { label: t.copyLink, click: () => clipboard.writeText(link) },
        { type: 'separator' },
      );
    if (params.isEditable)
      items.push(
        { label: t.cut, role: 'cut', enabled: params.editFlags.canCut },
        { label: t.copy, role: 'copy', enabled: params.editFlags.canCopy },
        { label: t.paste, role: 'paste', enabled: params.editFlags.canPaste },
        { label: t.selectAll, role: 'selectAll' },
      );
    else if (params.selectionText.trim())
      items.push({ label: t.copy, role: 'copy' }, { label: t.selectAll, role: 'selectAll' });
    while (items.at(-1)?.type === 'separator') items.pop();
    if (items.length) Menu.buildFromTemplate(items).popup({ window: w });
  });
}
/** The big office's smallest size, lowered only for a display smaller than this. */
/** The card's glass: the clearer `popover` once the person chose a glass level. */
const cardMaterial = (s: Snapshot | null): CardMaterial =>
  glassLevel(s?.preferences) === null ? 'under-window' : 'popover';
const MAIN_MIN = { width: 1050, height: 740 };
function createMain() {
  main = new BrowserWindow({
    width: 1440,
    height: 970,
    minWidth: MAIN_MIN.width,
    minHeight: MAIN_MIN.height,
    title: 'Agent Branch Office',
    icon: path.join(root, 'dist', 'icon.png'),
    show: !quiet,
    autoHideMenuBar: process.platform !== 'darwin',
    ...windowStyle(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  dropAppMenu(main);
  tagWindow(main, 'office');
  secure(main);
  watch(main);
  if (quiet) main.showInactive();
  void main.loadFile(index);
  main.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      main?.hide();
      // Someone who keeps the dock gets it back, in the look they left it in, when the big
      // office goes away.
      arrangeWindows('close-office');
    }
  });
  // However it came back: the taskbar and the Dock restore a window without asking the app.
  const here = () => arrangeWindows('office-here');
  main.on('restore', here);
  main.on('show', here);
  main.on('focus', here);
}
/**
 * Opened from another window (the desk pet, the row, a card), the big office comes to that
 * window's display, never back to whichever monitor it was last on. Same size and relative
 * spot (moveOntoArea); a maximized or full-screen office is that again on the new display.
 */
function bringMainOnto(origin: Rect) {
  const window = main;
  if (!window || window.isDestroyed()) return;
  const to = screen.getDisplayMatching(origin);
  const from = screen.getDisplayMatching(window.getBounds());
  if (from.id === to.id) return;
  const place = () => {
    if (window.isDestroyed()) return;
    const normal = window.getNormalBounds();
    // A display smaller than the office's usual minimum (1050×740) lowers it, so the window fits.
    window.setMinimumSize(
      Math.min(MAIN_MIN.width, to.workArea.width),
      Math.min(MAIN_MIN.height, to.workArea.height),
    );
    window.setBounds(moveOntoArea(normal, screen.getDisplayMatching(normal).workArea, to.workArea));
  };
  if (window.isFullScreen()) {
    window.once('leave-full-screen', () => {
      place();
      if (!window.isDestroyed()) window.setFullScreen(true);
    });
    window.setFullScreen(false);
  } else if (window.isMaximized()) {
    window.unmaximize();
    place();
    window.maximize();
  } else place();
}
function showMain(
  id?: string,
  {
    keepDock = false,
    from,
    bookmark,
  }: { keepDock?: boolean; from?: Rect; bookmark?: { eventId: string; at: number } } = {},
) {
  if (!main || main.isDestroyed()) createMain();
  // A pinned dock stays where it is being dragged to.
  stopDrag(dockPinned);
  arrangeWindows(keepDock ? 'open-office-beside' : 'open-office');
  const window = main!;
  if (window.isMinimized()) window.restore();
  if (from) bringMainOnto(from);
  present(window);
  if (id) {
    const select = () => {
      if (window.isDestroyed()) return;
      if (bookmark) window.webContents.send('office:select', id, bookmark);
      else window.webContents.send('office:select', id);
    };
    if (window.webContents.isLoadingMainFrame()) window.webContents.once('did-finish-load', select);
    else select();
  }
}
/**
 * A colleague asked for from outside the office (a notification, the terminal manager #573).
 * Someone working with the desk pet or row gets the colleague's card there (shown, never toggled
 * closed if already open); otherwise the big office opens at that colleague, on the display of
 * `from`. No one colleague (a summary): the big office beside the dock, which stays.
 * Not `fromOffice`: a clicked notification may activate the app, and focus the big office, first.
 */
function openColleague(id: string | undefined, from?: Rect) {
  const beside = () => {
    const docked = dockShown();
    showMain(id, { keepDock: docked, from: docked ? placeOf(dock!) : from });
  };
  if (!id) return beside();
  // The terminal manager says where from; a notification has nowhere.
  placeColleague(id, { byClick: !from }, (place) => {
    if (place === 'card') cards.reveal({ id }, placeOf(dock!));
    // Beside a pinned dock with that card open already: brought forward where it is.
    else if (dockShown()) showMain(id);
    else beside();
  });
}
/**
 * The settings window (#87): the same Settings as the big office's page, as top tabs. Unlike
 * the card window it stays open when it loses focus, so it can sit beside the work it tunes.
 */
const settingsReady = new WeakSet<BrowserWindow>();
function showSettings(section: SettingsSection | null = null) {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    const window = settingsWindow;
    // Still loading: ready-to-show shows it, never a blank window before that.
    if (settingsReady.has(window)) {
      if (window.isMinimized()) window.restore();
      present(window);
    }
    const tell = () => !window.isDestroyed() && window.webContents.send('office:settings', section);
    if (window.webContents.isLoadingMainFrame()) window.webContents.once('did-finish-load', tell);
    else tell();
    return;
  }
  const window = new BrowserWindow({
    width: 680,
    height: 760,
    minWidth: 520,
    minHeight: 480,
    title: m().settings.window.title,
    icon: path.join(root, 'dist', 'icon.png'),
    show: false,
    autoHideMenuBar: process.platform !== 'darwin',
    fullscreenable: false,
    ...windowStyle(process.platform, nativeTheme.shouldUseDarkColors),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  settingsWindow = window;
  tagWindow(window, 'settings');
  if (process.platform !== 'darwin') window.removeMenu();
  secure(window);
  watch(window);
  window.once('ready-to-show', () => {
    settingsReady.add(window);
    present(window);
  });
  window.on('closed', () => {
    if (settingsWindow === window) settingsWindow = null;
  });
  void window.loadFile(index, { hash: section ? `settings=${section}` : 'settings' });
}
const petFile = () =>
  path.join(process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'), 'desk-pet.json');
function loadPetSpot(): Point | null {
  try {
    return readPetSpot(JSON.parse(readFileSync(petFile(), 'utf8')));
  } catch {
    return null;
  }
}
async function savePetSpot() {
  try {
    await mkdir(path.dirname(petFile()), { recursive: true, mode: 0o700 });
    await writeFile(petFile(), JSON.stringify({ v: 2, ...petSpot }), { mode: 0o600 });
  } catch (e) {
    console.error('Desk pet position:', e);
  }
}
const dockFile = () =>
  path.join(process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'), 'dock.json');
function loadDockPrefs() {
  try {
    return readDockPrefs(JSON.parse(readFileSync(dockFile(), 'utf8')));
  } catch {
    return readDockPrefs(null);
  }
}
// Writes run one after another (a quick on/off must never land out of order), each writing
// what is current when it runs, through a temp file so a crash never leaves half a file.
let dockSaving: Promise<void> = Promise.resolve();
function saveDockPrefs() {
  dockSaving = dockSaving.then(async () => {
    try {
      const file = dockFile();
      await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}.tmp`;
      const prefs = writeDockPrefs({ tiny: dockTiny, pinned: dockPinned, mode: dockMode });
      await writeFile(temp, JSON.stringify(prefs), { mode: 0o600 });
      await rename(temp, file);
    } catch (e) {
      console.error('Dock settings:', e);
    }
  });
  return dockSaving;
}
/** What the dock last saved is on disk, or `ms` went by: a disk that hangs never holds the quit. */
async function dockSaved(ms = 1000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([dockSaving, new Promise((done) => (timer = setTimeout(done, ms)))]);
  clearTimeout(timer);
}
const workAreaFor = (b: Rect) => screen.getDisplayMatching(b).workArea;
function dockBounds(mode: DockMode): Rect {
  // The display under the pet's feet (the nearest one if that display is gone).
  const area = petSpot
    ? workAreaFor({ x: petSpot.x - 1, y: petSpot.y - 1, width: 2, height: 2 })
    : screen.getPrimaryDisplay().workArea;
  const pet = petBounds(petSpot, area);
  // The row (or the floor desks) opens along the bottom of whichever display the pet is on.
  return mode === 'pet' ? pet : rowBounds(area, dockHeight(mode === 'floor', dockTiny));
}
/**
 * A dialog open in the row or floor (a tiny strip is too short for one), or the 보기 menu over
 * any look (the pet's window has no room above its tools for it): grow upward.
 */
let dockRoom = false;
/** Which edge of the (grown) pet window the pet stands at. */
let petSide: PetSide = 'right';
function roomyBounds(mode: DockMode): Rect {
  const b = dockBounds(mode);
  if (!dockRoom) return b;
  // The desks and the pet stand on the window's bottom edge: keep it, take the room above.
  const area = workAreaFor(b);
  if (mode !== 'pet') return roomyRect(b, area, DOCK_ROOM_HEIGHT);
  const { rect, side } = petRoomRect(b, area, PET_ROOM_HEIGHT, PET_ROOM_WIDTH);
  // Told before the window grows: at the pet's own width either side draws it the same.
  if (side !== petSide) {
    petSide = side;
    if (dock && !dock.isDestroyed()) dock.webContents.send('office:dock-side', side);
  }
  return rect;
}
/**
 * Where a window is, for what opens beside it (a card, the big office on its display): the pet
 * itself, not the room its window may hold around it.
 */
const dockShown = () => !!dock && !dock.isDestroyed() && dock.isVisible();
/** Settings (the page or its window) and the shortcut help show a binding another app holds. */
function tellShortcut(channel: string) {
  return (status: ShortcutStatus) => {
    for (const w of [main, settingsWindow])
      if (w && !w.isDestroyed()) w.webContents.send(channel, status);
    // The terminal manager's shortcut help (#577).
    termManager?.shortcutChanged(channel, status);
  };
}
const shortcuts = new AppShortcuts({
  app,
  // Electron's own, looked up on each use: only there once the app is ready.
  keys: {
    register: (keys, press) => globalShortcut.register(keys, press),
    unregister: (keys) => globalShortcut.unregister(keys),
  },
  mac: process.platform === 'darwin',
  quiet,
  testRun: recordNotifications,
  now: () => ({ prefs: delivery.latest?.preferences, dockShown: dockShown() }),
  quickSwitch: {
    press: () => quickSwitch?.toggle(),
    changed: tellShortcut('office:quick-switch-status'),
  },
  nextTodo: { press: () => nextTodo.press(), changed: tellShortcut('office:next-todo-status') },
});
/** The big office list's sort, as its page reports it: the next to-do goes by it too. */
let walkSort: WalkSort = 'recent';
/**
 * The next to-do (#574). A colleague opens as one chosen in the quick switch does
 * (`QuickSwitchWindow.select`: its card, or the big office with no dock). Nobody waiting: the quick
 * switch opens and says so, whether its own shortcut is on or not.
 */
const nextTodo = new NextTodo({
  office: () => delivery.latest,
  sort: () => walkSort,
  here: () => {
    const inOffice = !!main && !main.isDestroyed() && main.isFocused();
    return cards.focused() ?? (inOffice ? mainSelected : null);
  },
  open: (id) => quickSwitch?.select(id),
  nobody: (known) => quickSwitch?.open({ nobody: known }),
});
/**
 * A command chosen in the quick switch (src/shared/palette-commands.ts): what the dock's view
 * menu, the tray and the big office's ⌘K do for it.
 */
async function runSwitchCommand(id: SwitchCommand, value?: boolean) {
  const prefs = delivery.latest?.preferences;
  const docked = dockShown();
  if (id === 'next-todo') nextTodo.press();
  // As the dock's own button does: the big office on the dock's display.
  else if (id === 'main') showMain(undefined, { from: docked ? placeOf(dock!) : undefined });
  else if (id === 'dock-pet' || id === 'dock-row' || id === 'dock-floor') {
    const mode = id.slice('dock-'.length) as DockMode;
    // As the dock's view menu does: only the look changes, a big office shown beside it stays.
    if (docked) setDockMode(mode);
    else arrangeWindows('show-dock', mode);
  } else if (id === 'dock-tiny') {
    // Resizes the row or the floor on screen only, to the size the command named.
    if (!docked || dockMode === 'pet' || typeof value !== 'boolean')
      throw new Error(m().desktop.badRequest);
    setDockTiny(value);
  } else if (id === 'settings-window') showSettings();
  else if (id === 'term-manager') {
    if (!termTrayOn(prefs) || !openTermManager) throw new Error(m().desktop.badRequest);
    await openTermManager();
  } else if (id === 'privacy' || id === 'motion') {
    // Set to what the command said it does (its label), never a toggle of what main has.
    if (typeof value !== 'boolean') throw new Error(m().desktop.badRequest);
    // Awaited: a setting that was not saved says so in the switch window, still open.
    await bridge.call('preferences', [
      id === 'privacy' ? { privacy: value } : { reducedMotion: value },
    ]);
  }
}
function placeOf(w: BrowserWindow): Rect {
  const b = w.getBounds();
  return w === dock && dockMode === 'pet' ? petStand(b, petSide) : b;
}
function setDockRoom(on: boolean) {
  if (dockRoom === on) return;
  dockRoom = on;
  // A pet being dragged keeps following the cursor; its drop re-seats it.
  if (dock && !dock.isDestroyed() && !drag) dock.setBounds(roomyBounds(dockMode));
}
/** The big office's dock button names the look it goes back to: tell it each change. */
function tellDockLook() {
  if (main && !main.isDestroyed()) main.webContents.send('office:dock-look', dockLook());
}
const dockLook = (): DockLook => ({ mode: dockMode, tiny: dockTiny });
function keepDockMode(mode: DockMode) {
  const changed = dockMode !== mode;
  dockMode = mode;
  // Only a pinned dock comes back in its look at the next start.
  if (changed && dockPinned) void saveDockPrefs();
  tellDockLook();
}
function setDockMode(mode: DockMode) {
  stopDrag(false);
  keepDockMode(mode);
  if (!dock || dock.isDestroyed()) return;
  dock.setBounds(roomyBounds(mode));
  // Start see-through; the renderer claims the mouse again over drawn things.
  dock.setIgnoreMouseEvents(true, { forward: true });
  dock.webContents.send('office:dock', mode, dockTiny);
}
function setDockTiny(tiny: boolean) {
  if (dockTiny === tiny) return;
  dockTiny = tiny;
  void saveDockPrefs();
  tellDockLook();
  // The pet keeps its size; the row or floor resizes and re-renders at once.
  if (dockMode === 'pet') return;
  // Shrinking: let the renderer draw tiny before the window shrinks, so the full-size row
  // never shows clipped for a frame (growing is safe: the window gets taller first).
  if (tiny && dock && !dock.isDestroyed()) dock.webContents.send('office:dock', dockMode, true);
  setDockMode(dockMode);
}
/**
 * Carries out who is on screen after `ask` (src/shared/dock-pin.ts decides): every way the dock or
 * the big office comes and goes passes here. `mode`: the look the dock shows in.
 */
function arrangeWindows(ask: WindowAsk, mode: DockMode = dockMode) {
  const plan = planWindows(ask, {
    pinned: dockPinned,
    wanted: petEnabled,
    yields: dockYields,
    dock: dockShown(),
  });
  petEnabled = plan.wanted;
  dockYields = plan.yields;
  if (dockPinned !== plan.pinned) {
    dockPinned = plan.pinned;
    void saveDockPrefs();
    for (const w of [main, dock])
      if (w && !w.isDestroyed()) w.webContents.send('office:dock-pin', dockPinned);
  }
  if (plan.dock === 'show') raiseDock(mode);
  else if (plan.dock === 'hide' && dock && !dock.isDestroyed()) {
    stopDrag(false);
    dock.hide();
  }
  if (plan.office === 'hide') main?.hide();
}
/**
 * Whether the big office is on screen on the desktop (Space) the person is on. macOS shows a window
 * left on another one as visible, and it may still be the focused one: the window server is asked
 * now (a window can be moved in Mission Control at any moment, with no change of Space); unread,
 * what is known since the last change of Space counts.
 */
async function officeHere() {
  if (!main || !onScreen(main)) return false;
  const listed = await readSpaces(process.platform, true);
  return !!main && onScreen(main) && onThisSpace(main, listed);
}
/**
 * Where a colleague asked for opens (`colleagueOpensIn`), told at once unless it hangs on where the
 * big office is: only beside a pinned dock. While that is read the person may go to another app or
 * desktop: then nothing opens there (as the quick switch drops an open they left). `byClick`: a
 * clicked notification activates the app itself, which may change the desktop too — only another
 * app now in front means they left. `left` is told when they did.
 */
function placeColleague(
  id: string,
  {
    fromOffice = false,
    byClick = false,
    left,
  }: { fromOffice?: boolean; byClick?: boolean; left?: () => void },
  open: (place: 'card' | 'office') => void,
) {
  // Whose card the big office has open takes the whole office model: once, unless it changed.
  let read: { selected: string | null; latest: Snapshot | null; same: boolean } | undefined;
  const openInOffice = () => {
    const [selected, latest] = [mainSelected, delivery.latest];
    if (read?.selected !== selected || read.latest !== latest)
      read = { selected, latest, same: !!selected && sameColleague(latest, id, selected) };
    return read.same;
  };
  const place = (office: boolean) => {
    const at = { pinned: dockPinned, dock: dockShown(), office, fromOffice };
    const matters = at.pinned && at.dock && office && !fromOffice;
    return colleagueOpensIn({ ...at, openInOffice: matters && openInOffice() });
  };
  if (!main || !onScreen(main) || place(true) === place(false)) return open(place(false));
  const mark = { foreground: foregroundChanges(), space: spaceGeneration() };
  void (async () => {
    let here = await officeHere();
    // The click changed the desktop: that reading told nothing of the one they are on now.
    if (byClick && spaceGeneration() !== mark.space) here = await officeHere();
    const otherApp = foregroundChanges() !== mark.foreground;
    if (byClick ? otherApp && !app.isActive() : otherApp || spaceGeneration() !== mark.space)
      return left?.();
    open(place(here));
  })();
}
/** Shows the dock without the focus: the window the person works in keeps the keys. */
function raiseDock(mode: DockMode) {
  if (!dock || dock.isDestroyed()) {
    keepDockMode(mode);
    dock = new BrowserWindow({
      ...dockBounds(mode),
      show: false,
      resizable: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      // A macOS panel can float over fullscreen apps without hiding the app's Dock icon.
      type: process.platform === 'darwin' ? 'panel' : undefined,
      acceptFirstMouse: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    tagWindow(dock, 'dock');
    secure(dock);
    watch(dock);
    dock.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    dock.setIgnoreMouseEvents(true, { forward: true });
    dock.on('closed', () => {
      stopDrag(false);
      dockRoom = false;
      dock = null;
      shortcuts.sync();
    });
    // The quick switch's shortcut is held only while the dock is on screen (#466).
    dock.on('show', () => shortcuts.sync());
    dock.on('hide', () => shortcuts.sync());
    // The renderer follows the main process; tell it the mode it may have missed while loading.
    // A reloaded page has no dialog open: drop any room an earlier one asked for.
    dock.webContents.on('did-finish-load', () => {
      setDockRoom(false);
      dock?.webContents.send('office:dock-side', petSide);
      dock?.webContents.send('office:dock', dockMode, dockTiny);
    });
    void dock.loadFile(index, {
      hash: mode === 'pet' ? 'mini' : `mini=${mode}${dockTiny ? '&tiny' : ''}`,
    });
  } else setDockMode(mode);
  dock.showInactive();
}
// Dragging follows the OS cursor from the main process, so a fast flick never loses the pet.
function startDrag() {
  if (!dock || dock.isDestroyed() || dockMode !== 'pet') return;
  stopDrag(false);
  const cursor = screen.getCursorScreenPoint();
  const [x, y] = dock.getPosition();
  const offset = { x: cursor.x - x, y: cursor.y - y };
  const started = Date.now();
  drag = setInterval(() => {
    if (!dock || dock.isDestroyed() || Date.now() - started > 30_000) return stopDrag(true);
    const c = screen.getCursorScreenPoint();
    dock.setPosition(c.x - offset.x, c.y - offset.y);
  }, 16);
}
function stopDrag(save: boolean) {
  if (!drag) return;
  clearInterval(drag);
  drag = null;
  if (!save || !dock || dock.isDestroyed() || dockMode !== 'pet') return;
  // The window may hold room (above and left of the pet) or have just given it back mid-drag:
  // judge the pet's own box, then size the window around the new spot.
  const b = petStand(dock.getBounds(), petSide);
  const feet = petFeet(clampInto(b, workAreaFor(b)));
  if (petSpot?.x !== feet.x || petSpot?.y !== feet.y) {
    petSpot = feet;
    void savePetSpot();
  }
  // Room asked for (or given back) mid-drag waited for the drop: take it now, at the new spot.
  dock.setBounds(roomyBounds(dockMode));
}
const finite = (n: unknown, max = 100_000) =>
  typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= max;
function trusted(e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
  if (
    (![main?.webContents, dock?.webContents, settingsWindow?.webContents].includes(e.sender) &&
      !cards.owns(e.sender)) ||
    e.senderFrame !== e.sender.mainFrame
  )
    throw new Error(m().desktop.untrustedWindow);
}
/** What a reader window may ask the service: the office it shows and the bookmark it reads. */
const READER_CALLS = new Set(['snapshot', 'bookmarkById', 'outputPreview']);
/** What the quick switch window may ask the service: the office and the records search (#466). */
const SWITCH_CALLS = new Set(['snapshot', 'search']);
/** The quick switch window, from its own top frame: only the few channels it uses. */
const fromSwitch = (e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) =>
  !!quickSwitch?.owns(e.sender) && e.senderFrame === e.sender.mainFrame;
/**
 * The bookmark reader's IPC (its window, the office's reads, copying and opening links) also
 * trusts the reader windows; nothing else does.
 */
function trustedReader(e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
  if (readerWindows.owns(e.sender) && e.senderFrame === e.sender.mainFrame) return;
  trusted(e);
}
/**
 * Opening a file named in session text (`office:open-file`) also trusts the terminal windows
 * (built-in, terminal manager, mini terminal): a ⌘-clicked path or OSC 8 file link (#552).
 * What opens is still main's call (documents in their app, anything else only revealed).
 */
function trustedFileOpener(e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
  const terminal =
    shellWindows.owns(e.sender) || termWindows.owns(e.sender) || termManager.owns(e.sender);
  if (terminal && e.senderFrame === e.sender.mainFrame) return;
  trustedReader(e);
}
/** The built-in terminal's view IPC trusts its own windows (and the terminal manager) only. */
function trustedTerm(e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
  if (
    (termWindows.owns(e.sender) || termManager.owns(e.sender)) &&
    e.senderFrame === e.sender.mainFrame
  )
    return;
  throw new Error(m().desktop.untrustedWindow);
}
/** The terminal manager's own IPC (its list, selection, previews) trusts that window only. */
function trustedManager(e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
  if (fromManager(e)) return;
  throw new Error(m().desktop.untrustedWindow);
}
/** The terminal manager window, from its own top frame. */
const fromManager = (e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) =>
  fromManagerFrame({
    manager: !!termManager?.owns(e.sender),
    mainFrame: e.senderFrame === e.sender.mainFrame,
  });
/**
 * The launch sheet's IPC (launching, its options, going to or copying what it started) also
 * trusts the terminal manager, whose "+" opens the same sheet (#496).
 */
function trustedLauncher(e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
  if (fromManager(e)) return;
  trusted(e);
}
/** The mini terminal's IPC also trusts its own windows (and nothing else does). */
function trustedShell(e: Pick<Electron.IpcMainInvokeEvent, 'sender' | 'senderFrame'>) {
  if (shellWindows.owns(e.sender) && e.senderFrame === e.sender.mainFrame) return;
  trusted(e);
}
/**
 * The mini terminal (docs/development/TERMINAL.md · Mini terminal). A window names a local
 * session (its folder is read here, never taken from the window), an existing shell, or its own
 * attachment; keystrokes reach only the PTY that window attached.
 */
function setupMiniShell() {
  const shells = new MiniShells();
  app.on('before-quit', () => shells.dispose());
  if (!shells.supported) return;
  const watched = new WeakSet<Electron.WebContents>();
  const watch = (sender: Electron.WebContents) => {
    if (watched.has(sender)) return;
    watched.add(sender);
    const id = sender.id;
    // A closed or reloaded window leaves its clients behind: end them, keep the shells.
    sender.once('destroyed', () => shells.detachOwner(id));
    sender.on('did-start-loading', () => shells.detachOwner(id));
  };
  const sinkFor = (sender: Electron.WebContents) => ({
    data: (ptyId: string, data: string) => {
      if (!sender.isDestroyed()) sender.send('office:shell-data', ptyId, data);
    },
    exit: (ptyId: string) => {
      if (!sender.isDestroyed()) sender.send('office:shell-exit', ptyId);
    },
  });
  // A terminal window per folder shell, beside the window that asked for it (shell-windows.ts).
  ipcMain.handle('office:shell-window', async (e, what: unknown, raw: unknown) => {
    trustedShell(e);
    if (what === 'target') return shellWindows.target(e.sender);
    if (what === 'close' || what === 'focus') return shellWindows.action(e.sender, what);
    // Its own on-top toggle: only a terminal window reads or sets its own.
    if (what === 'top') return shellWindows.onTop(e.sender);
    if (what === 'top-on' || what === 'top-off')
      return shellWindows.setOnTop(e.sender, what === 'top-on');
    if (what === 'close-all') {
      // The big office turning into the sample office lets go of every real shell.
      if (e.sender !== main?.webContents) throw new Error(m().desktop.untrustedWindow);
      return shellWindows.closeAll();
    }
    if (what !== 'open') throw new Error(m().desktop.badRequest);
    let target;
    try {
      target = parseShellWindowTarget(raw);
    } catch {
      throw new Error(m().desktop.badRequest);
    }
    if (delivery.latest?.preferences?.privacy) throw new Error(m().shell.hidden);
    let key: string, cwd: string;
    if (target.name) {
      const found = (await shells.list()).find((s) => s.name === target.name);
      if (!found) throw new Error(m().shell.gone);
      ({ name: key, cwd } = found);
    } else {
      if (isRemoteId(target.id!)) throw new Error(m().federation.readOnly);
      // The folder is read here, never taken from the window.
      const session: Session = await bridge.call('detail', [target.id]);
      if (!session?.cwd || session.remote) throw new Error(m().shell.folderMissing);
      ({ name: key, cwd } = describeShell(session.cwd));
    }
    // Privacy may have come on while the folder was looked up: never open a window after it.
    if (delivery.latest?.preferences?.privacy) throw new Error(m().shell.hidden);
    const from = BrowserWindow.fromWebContents(e.sender);
    if (!from || from.isDestroyed()) return;
    shellWindows.open(key, { ...target, cwd }, from.getBounds(), {
      // Only beside a window that floats (a preview card, a card pinned on top, the desk dock, a
      // popup set on top) does it float too: a plain pinned card, the big office or an ordinary
      // terminal window give an ordinary window. Its own header toggle changes it later.
      float: popupFloats({ main: from === main, alwaysOnTop: from.isAlwaysOnTop() }),
    });
  });
  ipcMain.handle('office:shell', async (e, raw) => {
    trustedShell(e);
    // A terminal never attaches while screen content is hidden.
    const kind = (raw as { type?: unknown } | null)?.type;
    if (delivery.latest?.preferences?.privacy && (kind === 'open' || kind === 'attach'))
      throw new Error(m().shell.hidden);
    let command;
    try {
      command = parseShellCommand(raw);
    } catch {
      throw new Error(m().desktop.badRequest);
    }
    const owner = e.sender.id;
    switch (command.type) {
      case 'list':
        return shells.list();
      case 'open': {
        if (isRemoteId(command.id)) throw new Error(m().federation.readOnly);
        // Track the window and note its lifetime before the first await: a reload while the
        // session is read makes this request stale, and it then opens nothing.
        watch(e.sender);
        const since = shells.epoch(owner);
        const session: Session = await bridge.call('detail', [command.id]);
        if (!session?.cwd || session.remote) throw new Error(m().shell.folderMissing);
        return shells.open(
          owner,
          session.cwd,
          command.cols,
          command.rows,
          sinkFor(e.sender),
          since,
        );
      }
      case 'attach':
        watch(e.sender);
        return shells.attach(owner, command.name, command.cols, command.rows, sinkFor(e.sender));
      case 'resize':
        return shells.resize(owner, command.ptyId, command.cols, command.rows);
      case 'flow':
        return shells.flow(owner, command.ptyId, command.paused);
      case 'detach':
        return shells.detach(owner, command.ptyId);
      case 'kill':
        return shells.kill(command.name, async (shell) => {
          const t = m().shell;
          const window = BrowserWindow.fromWebContents(e.sender);
          const options = {
            type: 'warning' as const,
            title: t.killTitle,
            message: t.killConfirm,
            detail: `${t.folder}: ${shell.cwd}\n${t.name}: ${shell.name}\n\n${t.killDetail}`,
            buttons: [t.cancel, t.killButton],
            defaultId: 0,
            cancelId: 0,
          };
          const end = cards.dialog(e.sender);
          try {
            const result = window
              ? await dialog.showMessageBox(window, options)
              : await dialog.showMessageBox(options);
            return result.response === 1;
          } finally {
            end();
          }
        });
    }
  });
  ipcMain.on('office:shell-input', (e, ptyId: unknown, data: unknown) => {
    try {
      trustedShell(e);
    } catch {
      return;
    }
    if (validShellInput(ptyId, data)) shells.write(e.sender.id, ptyId as string, data);
  });
}
/**
 * Each provider's own lookup of where its live conversation runs (its adapter), for finding
 * which conversations run in a built-in session. A provider without one is never matched.
 */
const hostLocators: Partial<
  Record<Provider, (nativeId: string, fresh: boolean) => Promise<{ host: TerminalHost } | null>>
> = {
  claude: (nativeId, fresh) => locateTerminal(nativeId, { fresh }),
  codex: (nativeId, fresh) => findCodexTerminal(nativeId, { fresh }),
  antigravity: (nativeId, fresh) => findAgyTerminal(nativeId, { fresh }),
};
const terminalLocators = (fresh: boolean): Partial<Record<string, TerminalLocator>> =>
  Object.fromEntries(
    Object.entries(hostLocators).map(([provider, locate]) => [
      provider,
      (nativeId: string) => locate!(nativeId, fresh),
    ]),
  );
/**
 * The live terminal a follow-up is typed into, per agent (its adapter's lookup). Codex takes
 * follow-ups through its queue instead, so it has none here.
 */
const typedTerminals: Partial<
  Record<Provider, (nativeId: string, fresh: boolean) => Promise<TerminalLookup<LiveTerminal>>>
> = {
  claude: (nativeId, fresh) => lookupTerminal(nativeId, { fresh }),
  antigravity: (nativeId, fresh) => lookupAgyTerminal(nativeId, { fresh }),
};
/**
 * The built-in terminal's windows (#401, docs/development/TERM-HOST.md): each shows one session
 * main chose (a jump, a launch), attached through a connection of its own only while it is shown.
 * A window names nothing: it attaches, resizes, types into and ends only its own session.
 */
function setupBuiltinViews(
  builtin: TermBuiltin,
  resumeAsleep: (
    record: SleptSession,
    ended?: boolean,
    options?: WakeOptions,
  ) => Promise<string | null>,
): DaemonControl | undefined {
  const views = new TermViews({ connect: () => builtin.connectView() });
  app.on('before-quit', () => views.dispose());
  if (!builtinSupported()) return;
  const watched = new WeakSet<Electron.WebContents>();
  const watch = (sender: Electron.WebContents) => {
    if (watched.has(sender)) return;
    watched.add(sender);
    const id = sender.id;
    // A closed or reloaded window leaves its views behind: end them, keep the sessions.
    sender.once('destroyed', () => views.detachOwner(id));
    sender.on('did-start-loading', () => views.detachOwner(id));
  };
  const sinkFor = (sender: Electron.WebContents) => ({
    data: (viewId: string, data: Uint8Array) => {
      if (!sender.isDestroyed()) sender.send('office:term-data', viewId, data);
    },
    resync: (viewId: string, restore: string, cols: number, rows: number) => {
      if (!sender.isDestroyed()) sender.send('office:term-resync', viewId, restore, cols, rows);
    },
    exit: (viewId: string, exit: { code: number | null; signal: number | null }) => {
      if (!sender.isDestroyed())
        sender.send('office:term-exit', viewId, { code: exit.code, signal: exit.signal });
    },
    lost: (viewId: string) => {
      if (!sender.isDestroyed()) sender.send('office:term-lost', viewId);
    },
  });
  /**
   * Beside the window in front. `float`: whether that one floats (as every popup opens); the
   * terminal's windows follow it only with 'Keep terminal windows above other windows' on, else
   * they open as ordinary windows (#523, `followsOpener` in `PopupWindows`).
   */
  /**
   * The window that asked, read before any lookup (`popupOpener`): the focus may move meanwhile,
   * and the window it lands on is not the opener.
   */
  const asking = (inactive: boolean) =>
    popupOpener(BrowserWindow.getFocusedWindow(), main, inactive);
  const placement = ({ from, putAway }: ReturnType<typeof asking>) => {
    const shown = !!from && !from.isDestroyed();
    return {
      anchor: shown ? from.getBounds() : screen.getPrimaryDisplay().workArea,
      float: shown && popupFloats({ main: from === main, alwaysOnTop: from.isAlwaysOnTop() }),
      // Only placeable under the floating card that asked for it: that card goes if it is a
      // passing preview (as after a terminal jump); a pinned card stays. Never on an inactive
      // request, and never another card the focus moved to (#523).
      covered: () => {
        if (putAway && !putAway.isDestroyed()) cards.putAwayFor(putAway);
      },
    };
  };
  /** A session's own window (refused while hidden, or once the session is gone). */
  const showWindow = async (session: string, inactive = false) => {
    if (delivery.latest?.preferences?.privacy) throw new TerminalFocusError(m().shell.term.hidden);
    const asked = asking(inactive);
    const stats = await builtin.session(session).catch(() => null);
    if (!stats) throw new TerminalFocusError(m().shell.gone);
    // Hidden while it was looked up: its title and folder never show after that.
    if (delivery.latest?.preferences?.privacy) throw new TerminalFocusError(m().shell.term.hidden);
    const { anchor, float, covered } = placement(asked);
    termWindows.open(session, { session, title: termTitle(stats), cwd: stats.cwd }, anchor, {
      float,
      inactive,
      covered,
    });
    return m().desktop.terminal.builtinOpened;
  };
  /** What the manager's requests read (desktop/term-list.ts); refusals in today's language. */
  const managerDeps: TermManagerDeps = {
    hidden: () => !!delivery.latest?.preferences?.privacy,
    listing: (fresh) => builtin.listing(fresh),
    screen: (id) => builtin.screen(id),
    get messages() {
      return { hidden: m().shell.term.hidden, gone: m().shell.gone };
    },
  };
  /**
   * The terminal manager, showing `session` when one is named (refused while hidden). `previous`:
   * the session it replaces, when it is not the person who asked for it.
   */
  const showManager = async (session?: string, inactive = false, previous?: string) => {
    if (delivery.latest?.preferences?.privacy) throw new TerminalFocusError(m().shell.term.hidden);
    const asked = asking(inactive);
    const target = session ? await managerSelect(managerDeps, session) : undefined;
    const { anchor, float, covered } = placement(asked);
    termManager.show(anchor, target, { float, inactive, covered }, previous);
    return m().desktop.terminal.builtinOpened;
  };
  openTermManager = () => showManager();
  selectInManager = async (session, from) => {
    const asked = () => {
      const page = webContents.fromId(from);
      return !!page && !page.isDestroyed() && termManager.owns(page);
    };
    if (delivery.latest?.preferences?.privacy || !asked()) return false;
    const target = await managerSelect(managerDeps, session);
    // Checked again right before: closed (or replaced by another manager) meanwhile, nothing.
    if (!asked() || delivery.latest?.preferences?.privacy) return false;
    return termManager.choose(target);
  };
  /**
   * "Go to its terminal" for a built-in session: the terminal manager showing it, or its own
   * window, as Settings chose (터미널로 이동 시). Refused while screen content is hidden, or once
   * the session is gone.
   */
  builtin.show = async (session) => {
    if (delivery.latest?.preferences?.builtinTerminalOpenIn === 'window')
      return showWindow(session);
    try {
      return await showManager(session);
    } catch (error) {
      if (error instanceof TerminalFocusError) throw error;
      throw new TerminalFocusError((error as Error).message);
    }
  };
  /**
   * The office's conversations running in built-in sessions (their folders' conversations,
   * located as for a jump through each provider's lookup): for the end-it confirmation and the
   * Settings list.
   */
  const agentsIn = (sessions: { id: string; cwd: string }[], fresh: boolean) =>
    officeAgentsIn(sessions, delivery.latest?.sessions ?? [], terminalLocators(fresh));
  const conversationsIn = async (session: string, cwd: string) =>
    ((await agentsIn([{ id: session, cwd }], true)).get(session) ?? []).map((a) => a.name);
  /**
   * Ends a session on purpose (the person's 종료, a sleep, a handover): out of the restore's
   * snapshot (#494) until it is seen gone, and back in if the end failed.
   */
  const endAndForget = async (session: string): Promise<boolean> => {
    restorer.forget(session);
    let ended = false;
    try {
      ended = await builtin.kill(session);
      return ended;
    } finally {
      if (!ended) restorer.keep(session);
    }
  };
  /** Asks the person in main's dialog, then ends the session (still the same one). */
  const confirmKill = async (session: string, sender: Electron.WebContents) => {
    const stats = await builtin.session(session);
    if (!stats) throw new Error(m().shell.gone);
    const t = m().shell;
    const names = await conversationsIn(session, stats.cwd);
    // Screen content hidden (read after the lookups): the dialog names no folder, program or
    // conversation, as the list it may come from does not.
    const hidden = !!delivery.latest?.preferences?.privacy;
    const window = BrowserWindow.fromWebContents(sender);
    const options = {
      type: 'warning' as const,
      title: t.term.killTitle,
      message: t.term.killConfirm(hidden ? '' : names.join(', ')),
      detail: hidden
        ? t.term.killDetail
        : [
            `${t.term.agent}: ${path.basename(stats.argv[0] ?? '')}`,
            `${t.folder}: ${stats.cwd}`,
            // The session's own hooks named, not spelled out (#537), then cut.
            `${t.term.command}: ${shownWords([
              path.basename(stats.argv[0] ?? ''),
              ...stats.argv.slice(1),
            ])
              .join(' ')
              .slice(0, 300)}`,
            '',
            t.term.killDetail,
          ].join('\n'),
      buttons: [t.cancel, t.term.killButton],
      defaultId: 0,
      cancelId: 0,
    };
    const response = window
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options);
    if (response.response !== 1) return false;
    // The person agreed to end that very session: still the same one now (ids are unique).
    if (!(await builtin.session(session))) throw new Error(m().shell.gone);
    // Ended on request: never reported as a launch that failed.
    daemonCtl.endedOnRequest(session);
    // Ended on purpose: never listed again after a daemon restart (#494); back if it failed.
    return endAndForget(session);
  };
  /**
   * Sleeping idle sessions (desktop/term-sleep.ts): with Settings › 내장 터미널's option on, a quiet
   * session whose conversation can be resumed has its agent ended and stays listed as asleep;
   * opening it resumes the conversation in a new session. Asleep ones are kept in a file of the
   * app's data folder, so they stay listed after a restart.
   */
  const sleepPrefs = () => {
    const p = delivery.latest?.preferences;
    return {
      // Collection paused: the office's states are old, so nothing is judged idle from them.
      enabled: builtinSleepOn(p) && !p?.paused,
      minutes: builtinSleepMinutes(p?.builtinTerminalSleepMinutes),
    };
  };
  /** The 지금 재우기 and the rows' offer of it: the option itself, paused collection or not. */
  const sleepOffered = () => {
    return builtinSleepOn(delivery.latest?.preferences);
  };
  const sleeperStore = new SleepStore(
    sleepFile(process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData')),
  );
  /**
   * A background helper of a Claude conversation, as collected (its record under the record
   * that started it: `subagent:<that record's id>:<agent id>`): done once it shows its ✓
   * (`helperResponded`); not collected: not known (#536 review 7).
   */
  const backgroundHelperDone = (agentId: string, file: string, now: number) => {
    const nativeId = `subagent:${path.basename(file, '.jsonl')}:${agentId}`;
    const helper = delivery.latest?.sessions.find(
      (s) => !s.remote && s.provider === 'claude' && s.nativeId === nativeId,
    );
    return helper ? helperResponded(helper, isWorking(helper, now)) : null;
  };
  const sleeper = new TermSleeper({
    prefs: sleepPrefs,
    listing: () => builtin.listing(true),
    // Fresh (no cached terminal lookups) for the look right before an end.
    conversationsIn: async (sessions, fresh) => {
      const found = await agentsIn(sessions, !!fresh);
      const office = new Map((delivery.latest?.sessions ?? []).map((c) => [c.id, c]));
      // Its agent's collection not running (paused, missing, failing): its state may be old.
      const collecting = new Set(
        delivery.latest?.preferences?.paused
          ? []
          : (delivery.latest?.connectors ?? [])
              .filter((x) => x.state === 'connected')
              .map((x) => x.provider),
      );
      const out = new Map<string, SleepConversation[]>();
      for (const [session, agents] of found)
        out.set(
          session,
          agents.flatMap((a) => {
            const c = office.get(a.id);
            if (!c || c.remote) return [];
            return [
              {
                id: c.id,
                provider: c.provider,
                nativeId: c.nativeId,
                status: c.status,
                ...(c.runtime?.phase && { phase: c.runtime.phase }),
                updatedAt: c.updatedAt,
                ...(!collecting.has(c.provider) && { stale: true }),
                name: a.name,
                ...(a.alias && { alias: a.alias }),
                ...(a.title && { title: a.title }),
                ...(a.project && { project: a.project }),
              },
            ];
          }),
        );
      return out;
    },
    shown: (id) => termWindows.has(id) || termManager.selected?.session === id,
    // One process table for all of them: what runs under each agent (desktop/term-sleep.ts).
    trees: async (pids) => {
      const table = await runCommand('/bin/ps', ['-axo', 'pid=,ppid=,pgid=,command='], {
        maxBuffer: 16_000_000,
      }).catch(() => '');
      return new Map(pids.map((pid) => [pid, table ? processTree(table, pid) : 'unknown']));
    },
    // Asleep now (its own record), or handed over: never restored as well (#494).
    kill: (id) => endAndForget(id),
    resume: (record, options) => resumeAsleep(record, false, options),
    // Its agent's own clock (#535): the adapter reads the conversation's records.
    timers: (c) =>
      agentTimers(c.provider).pending(
        {
          nativeId: c.nativeId,
          // Every part of the conversation (#536 review 6): one not read is not known.
          sourcePaths: ((s) => s?.sourcePaths ?? (s?.sourcePath ? [s.sourcePath] : undefined))(
            delivery.latest?.sessions.find((s) => s.id === c.id),
          ),
          // A helper it started in the background: done only as the office shows it (its ✓).
          helperDone: (agentId, file) => backgroundHelperDone(agentId, file, Date.now()),
        },
        Date.now(),
      ),
    store: sleeperStore,
  });
  // A look once a minute, only while the option is on (it never starts a daemon).
  const sleepTimer = setInterval(() => void sleeper.tick().catch(() => undefined), 60_000);
  sleepTimer.unref?.();
  app.on('before-quit', () => clearInterval(sleepTimer));
  /** 지금 재우기 and 깨우기 refused, in today's language. */
  const sleepMessage = (error: unknown) => {
    if (!(error instanceof SleepError)) return error;
    const t = m().shell.term;
    const text = {
      busy: t.sleepBusy,
      scheduled: t.sleepScheduled,
      unknown: t.sleepUnknown,
      gone: t.sleepGone,
      ended: t.sleepGone,
      waking: t.waking,
      shown: t.sleepBusy,
      active: t.sleepActive,
    }[error.code];
    return new Error(text);
  };
  /**
   * A row's 지금 재우기 and 깨우기 (Settings, the manager). A woken session shows where "go to
   * terminal" opens it, or in the manager when the manager asked.
   */
  const sleepActions = (inManager: boolean) => ({
    asleep: (id: string) => sleeper.has(id),
    forget: (id: string) => sleeper.forget(id),
    sleep: (id: string) => {
      // Only with the option on: a page that offers it while off is refused here too.
      if (!sleepOffered()) throw new Error(m().shell.term.sleepOff);
      return sleeper.sleep(id).catch((error) => {
        throw sleepMessage(error);
      });
    },
    wake: async (id: string): Promise<string | undefined> => {
      if (delivery.latest?.preferences?.privacy) throw new Error(m().shell.term.hidden);
      if (delivery.latest?.preferences?.builtinTerminal !== true)
        throw new Error(m().shell.term.wakeOff);
      const next = await sleeper.wake(id).catch((error) => {
        throw sleepMessage(error);
      });
      // It may have started without being seen yet: said so, the row is gone (never twice).
      if (!next) return m().launch.builtinUncertain;
      await (inManager ? showManager(next) : builtin.show!(next));
      return undefined;
    },
  });
  /**
   * The daemon's health and handing it over (#458, desktop/term-daemon-control.ts): an earlier
   * install's daemon is said (banners, a notification, the tray) and moved to a new one, by
   * itself when nothing would be asked, else through main's dialogs; a session that ended right
   * after it started is explained.
   */
  const daemonCtl = new DaemonControl({
    builtin,
    handover: {
      look: async () => ((await builtin.listing(true, false)) ? sleeper.look() : null),
      canResume: () => delivery.latest?.preferences?.builtinTerminal === true,
      // Names only while screen content shows (the dialogs then say "Session 1, 2").
      name: (c) => {
        if (delivery.latest?.preferences?.privacy) return '';
        const a = c.conversations[0];
        return a ? a.alias || a.name || a.title || c.program : c.program;
      },
      view: (id) => ({
        window: termWindows.has(id),
        manager: termManager.selected?.session === id,
      }),
      handOver: (id, view, force, quietMs) => sleeper.handOver(id, view, force, quietMs),
      records: () => sleeper.asleep().filter((r) => r.handover),
      wake: async (id) => {
        const next = await sleeper.wake(id);
        // The same conversation goes on there: in the manager's list it keeps its number (#572).
        if (next) termManager.replaced(next, id);
        return next;
      },
      // In place of the old one: its window (now on an ended session) is replaced by the new
      // session's, and the manager switches to it; both when both showed it.
      reattach: async (id, view, previous) => {
        if (delivery.latest?.preferences?.privacy) return;
        // Each view takes the keyboard only if it still has it now (the person may have moved on
        // meanwhile, or this is a leftover woken at the next start).
        if (view.window) {
          const had = termWindows.focused(previous);
          termWindows.close(previous);
          await showWindow(id, !had).catch(() => undefined);
        }
        if (view.manager) await showManager(id, !termManager.focused(), previous);
      },
    },
    prefs: () => delivery.latest?.preferences ?? null,
    // The restore is set up below (it reads what the lists remember); asked only later.
    ending: {
      forget: (id) => restorer.forget(id),
      keep: (id) => restorer.keep(id),
    },
    notify: (notice) => notifier?.app(notice),
    openSettings: () => showSettings('builtin'),
    // The manager shows ended sessions too (an own window needs a live one).
    show: (id) => showManager(id),
    openSystem: (url) => shell.openExternal(url),
    tray: (item) => setTrayDaemon(item),
    terminate: (): Promise<boolean> => terminateDaemon(builtin, daemonCtl.status().pid),
    home: os.homedir(),
    platform: process.platform,
    // A development build never takes the installed app's daemon by itself.
    packaged: app.isPackaged,
  });
  builtin.observer = (list) => daemonCtl.observe(list);
  // A resume knows its conversation before any list finds it (an ended row can still resume it).
  rememberLaunch = (session, target) => {
    // Its conversation by agent and id, known before any list finds it: a resume's own, or the
    // id a new or forked one was started with (resolved once the office has collected it).
    const nativeId = target.kind === 'resume' ? target.nativeId : target.sessionId;
    if (nativeId) launchedAs.set(session, { provider: target.provider, nativeId, at: Date.now() });
    const from = target.from;
    if (target.kind !== 'resume' || !from || from.remote) return;
    ranInAt.set(session, Date.now());
    ranIn.set(session, [
      {
        id: from.id,
        name: from.alias || from.title || from.provider,
        provider: from.provider,
        ...(from.alias && { alias: from.alias }),
        ...(from.title && { title: from.title }),
      },
    ]);
  };
  // A first look shortly after start (an earlier install's daemon is found then), then only
  // while there is something to watch (an idle daemon is left alone to exit).
  const daemonStart = setTimeout(() => {
    void daemonCtl
      .tick()
      .then(() => daemonCtl.resumeLeftovers())
      .catch(() => undefined);
  }, 5_000);
  const daemonTimer = setInterval(
    () => void daemonCtl.tick().catch(() => undefined),
    HEALTH_TICK_MS,
  );
  daemonTimer.unref?.();
  app.on('before-quit', () => {
    clearTimeout(daemonStart);
    clearInterval(daemonTimer);
  });
  /** Main's dialog, over the window that asked (or on its own). */
  const askFrom =
    (sender?: Electron.WebContents): Ask =>
    async (options) => {
      const window = sender ? BrowserWindow.fromWebContents(sender) : null;
      const answer = window
        ? await dialog.showMessageBox(window, options)
        : await dialog.showMessageBox(options);
      return answer.response;
    };
  /**
   * The daemon's state and actions, for Settings, the manager and a terminal window (its failure
   * card): `health`, `act` (update, restart, cancel, the Files and Folders pane) and `failure`
   * (why the window's own session ended right after it started).
   */
  ipcMain.handle('office:term-daemon', async (e, op: unknown, arg: unknown) => {
    const fromTerm =
      (termWindows.owns(e.sender) || termManager.owns(e.sender)) &&
      e.senderFrame === e.sender.mainFrame;
    if (!fromTerm) trusted(e);
    switch (op) {
      case 'health':
        return daemonCtl.details();
      case 'act': {
        let action;
        try {
          action = parseDaemonAction(arg);
        } catch {
          throw new Error(m().desktop.badRequest);
        }
        return daemonCtl.act(action, askFrom(e.sender));
      }
      case 'failure': {
        if (!fromTerm) throw new Error(m().desktop.untrustedWindow);
        // The window's own session, or the one the manager shows.
        const session = termManager.owns(e.sender)
          ? termManager.selected?.session
          : termWindows.target(e.sender).session;
        return session ? daemonCtl.failure(session) : null;
      }
      default:
        throw new Error(m().desktop.badRequest);
    }
  });
  /**
   * Settings › 내장 터미널: the daemon's sessions (desktop/term-list.ts) and the actions on one.
   * Only the office's own windows ask; nothing here starts a daemon.
   */
  /**
   * Ended sessions (#458): which conversation ran in each live session is remembered while it
   * runs (the office finds it only while its process is there), so an ended row still names
   * it and can resume it (이어서 다시 열기). 닫기 takes an ended row off the list at once; the
   * daemon forgets it a few minutes later by itself (its protocol has no release).
   */
  const ranIn = new Map<string, BuiltinSessionAgent[]>();
  /** When each `ranIn` was seen (a list found it, a launch started it): newer evidence wins. */
  const ranInAt = new Map<string, number>();
  /** The conversation a launch started in a session, by agent and id (#458). */
  const launchedAs = new Map<string, { provider: string; nativeId: string; at: number }>();
  const dismissed = new Set<string>();
  /** Whether an ended agent asked to be restarted (read once from its kept last screen). */
  const restartAsked = new Map<string, boolean>();
  const askedRestart = async (session: string, argv0: string) => {
    const known = restartAsked.get(session);
    if (known !== undefined) return known;
    const provider = agentOf(argv0);
    const asked = provider
      ? agentAskedRestart(
          provider,
          (await builtin.lastScreen(session).catch(() => null))?.lines ?? [],
        )
      : false;
    restartAsked.set(session, asked);
    return asked;
  };
  /** The one conversation an ended session can be resumed as (null: none, or not here). */
  const endedConversation = (session: string) => {
    let agents = ranIn.get(session) ?? [];
    // Never listed while it ran: the conversation its launch started, once collected.
    const launched = launchedAs.get(session);
    if (!agents.length && launched) {
      const c = (delivery.latest?.sessions ?? []).find(
        (x) => !x.remote && x.provider === launched.provider && x.nativeId === launched.nativeId,
      );
      if (c) agents = [{ id: c.id, name: c.alias || c.title || c.provider, provider: c.provider }];
    }
    if (agents.length !== 1) return null;
    const c = (delivery.latest?.sessions ?? []).find((x) => x.id === agents[0].id);
    if (!c || c.remote) return null;
    if (agentRefusal({ kind: 'resume', provider: c.provider, nativeId: c.nativeId })) return null;
    return { agent: agents[0], conversation: c };
  };
  /**
   * Sessions open before the daemon went away (#494, desktop/term-restore.ts): every list the app
   * reads anyway refreshes a snapshot of the live sessions that could be resumed (their
   * conversation as remembered above, no lookup of its own); a list from another daemon (or
   * none) lists the snapshot's sessions again as asleep, marked as open before the restart.
   */
  /** The office conversations of these agents, as the restore keeps them (null: not known). */
  const asConversations = (agents: BuiltinSessionAgent[]): SleepConversation[] | null => {
    const office = new Map((delivery.latest?.sessions ?? []).map((c) => [c.id, c]));
    // Not known now (the office has not collected it yet).
    if (!agents.length || agents.some((a) => !office.has(a.id))) return null;
    return agents.flatMap((a) => {
      const c = office.get(a.id)!;
      // Known, but another office's: never resumed from here.
      if (c.remote) return [];
      return [
        {
          id: c.id,
          provider: c.provider,
          nativeId: c.nativeId,
          status: c.status,
          updatedAt: c.updatedAt,
          name: a.name,
          ...(a.alias && { alias: a.alias }),
          ...(a.title && { title: a.title }),
          ...(a.project && { project: a.project }),
          officeProject: c.project,
        },
      ];
    });
  };
  const knownConversations = (sessions: { id: string }[]) => {
    const out = new Map<string, { conversations: SleepConversation[]; at: number }>();
    for (const s of sessions) {
      let agents = ranIn.get(s.id) ?? [];
      const launched = launchedAs.get(s.id);
      // When it was seen: its agent may have switched since (a newer look wins).
      let at = ranInAt.get(s.id) ?? 0;
      if (!agents.length && launched) {
        at = launched.at;
        const c = (delivery.latest?.sessions ?? []).find(
          (x) => !x.remote && x.provider === launched.provider && x.nativeId === launched.nativeId,
        );
        if (c)
          agents = [{ id: c.id, name: c.alias || c.title || c.provider, provider: c.provider }];
      }
      // Not known now (the app restarted, or the office has not collected it yet).
      const conversations = asConversations(agents);
      if (conversations) out.set(s.id, { conversations, at });
    }
    return out;
  };
  asleepSends = {
    // As listed (a restored one excluded from the office now is not offered, #494).
    recordFor: (officeId) => asleepFor(shownAsleep(sleeper.asleep(), excludedFromOffice), officeId),
    stillAsleep: (record) =>
      shownAsleep(sleeper.asleep(), excludedFromOffice).some((r) => r.id === record.id),
    // Asleep as listed (an excluded restored one is not on its way), or woken a moment ago.
    coming: (officeId) =>
      !!asleepFor(shownAsleep(sleeper.asleep(), excludedFromOffice), officeId) ||
      !!sleeper.wakingFor(officeId) ||
      sleeper.wokenWithin(officeId, WOKEN_HOLD_MS),
    waking: (officeId) => sleeper.wakingFor(officeId),
    settling: (officeId) =>
      !!sleeper.wakingFor(officeId) || sleeper.wokenWithin(officeId, WOKEN_HOLD_MS),
    // Nothing is shown: the person is writing in a card (the manager's list shows the new row).
    wake: (record, options) => sleeper.wake(record.id, options),
    hidden: () => !!delivery.latest?.preferences?.privacy,
    enabled: () => delivery.latest?.preferences?.builtinTerminal === true,
  };
  const restorer = new TermRestorer({
    enabled: () => {
      // Not read yet (the app just started): unknown, never taken as off.
      const p = delivery.latest?.preferences;
      if (!p) return null;
      return p.builtinTerminal === true && p.builtinTerminalRestoreAfterRestart !== false;
    },
    conversations: knownConversations,
    // A live agent session main does not know (its conversation found by no list or launch):
    // the cached lookups the list uses, a few sessions at a time (desktop/term-restore.ts).
    locate: async (sessions) => {
      const found = await agentsIn(
        sessions.map((s) => ({ id: s.id, cwd: s.cwd })),
        false,
      );
      const out = new Map<string, SleepConversation[]>();
      for (const [id, agents] of found) {
        const conversations = asConversations(agents);
        if (conversations) out.set(id, conversations);
      }
      return out;
    },
    // Excluded from the office (its project, its agent turned off): its row could never wake.
    excluded: (e) => excludedFromOffice(e),
    // A row is made only when its wake can succeed here (its agent's duplicate check can prove
    // it is not running on this platform): the adapter says, no provider named here.
    wakeable: (e) => livenessProvesAbsence(e.provider as Provider, process.platform),
    store: sleeperStore,
    file: sleepFile(
      process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      'term-restore.json',
    ),
  });
  /**
   * The sessions open before a restart, resumed all at once (#528, desktop/term-restore-resume.ts):
   * asked once per restart in main's own dialog (shown with or without a window open, whatever
   * the notification settings; a count only, no names: the dialog is not hidden with screen
   * content), then woken one after another by the usual wake, unattended (nothing asked, no
   * window, no focus taken). How it went is said in an app notification, counts only.
   */
  const restoreOffer = new RestoreOffer({
    records: () => sleeper.asleep(),
    // Restored ones excluded from the office are not listed (`shownAsleep`): never offered.
    hidden: (r) => !!r.restored && excludedFromOffice(r) === true,
    step: () => restoreStep(delivery.latest?.preferences ?? null),
    ask: async (batch) => {
      // A quiet test run never puts a dialog on the person's screen: asked in a later run.
      if (quiet) return null;
      const t = m().termDaemon;
      const { response } = await dialog.showMessageBox({
        type: 'question',
        title: t.restoreAskTitle,
        message: t.restoreAskMessage(batch.records.length),
        detail: t.restoreAskDetail,
        buttons: [t.restoreAskLater, t.restoreAskResume],
        // Not asked for by the person: Enter and Escape both leave them asleep.
        defaultId: 0,
        cancelId: 0,
      });
      return response === 1;
    },
    // Errors as thrown (`wakeOutcome` tells a row woken meanwhile from a failure).
    wake: (id, stillWanted) => sleeper.wake(id, { unattended: true, stillWanted }),
    report: (result, batch) => {
      const t = m().termDaemon;
      const woke = result.woke.length;
      const trouble = result.failed > 0 || result.uncertain > 0 || result.attention > 0;
      // Counts only: a reason may name a folder or an Orca workspace (the rows say why).
      const details = [
        result.attention ? t.restoreNeedsLook(result.attention) : '',
        result.uncertain ? t.wakeUncertain(result.uncertain) : '',
        result.failed ? t.wakeFailed(result.failed) : '',
      ];
      notifier?.app({
        key: `restore-resume:${batch.keys.join(',')}`,
        ...(result.stopped
          ? {
              title: t.restoreStopped,
              body: [
                woke ? `${t.restoreResumed(woke)}.` : '',
                t.restoreStoppedBody(result.left),
                ...details,
              ]
                .filter(Boolean)
                .join(' '),
            }
          : trouble
            ? {
                title: t.restoreResumeFailed,
                body: [woke ? `${t.restoreResumed(woke)}.` : '', ...details]
                  .filter(Boolean)
                  .join(' '),
              }
            : { title: t.restoreResumed(woke), body: t.restoreResumedBody }),
        // The manager lists them all (the first one woken selected).
        click: () => void showManager(result.woke[0]).catch(() => undefined),
      });
    },
    file: sleepFile(
      process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      'term-restore-asked.json',
    ),
  });
  // Quitting: a batch under way stops before its next wake (no daemon connected or started).
  app.on('before-quit', () => restoreOffer.abort());
  /**
   * Sleeping is on by default now (#535): said once, by an app notification (its click opens the
   * manager), else in the terminal manager when it next opens (`office:term-manager` `notice`).
   */
  const sleepNotice = new SleepNotice(
    sleepFile(process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'), 'term-sleep-told.json'),
  );
  const sleepNoticeText = () =>
    m().shell.term.sleepNotice(
      builtinSleepMinutes(delivery.latest?.preferences?.builtinTerminalSleepMinutes),
    );
  const offerSleepNotice = () =>
    sleepNotice.offer(
      delivery.latest?.preferences,
      (seen) =>
        !quiet &&
        // This snapshot's own notification settings: off, it is said in the manager instead.
        notifyPreferences(delivery.latest?.preferences).calls &&
        !!notifier?.app({
          key: 'sleep-default-on',
          title: m().shell.term.sleepNoticeTitle,
          body: sleepNoticeText(),
          click: () => void showManager().catch(() => undefined),
          // Said only once it really showed; else the manager says it when it opens.
          seen,
        }),
    );
  const offerRestored = () => void restoreOffer.check().catch(() => undefined);
  builtinPrefsChanged = () => {
    restorer.prefsChanged();
    offerSleepNotice();
    termManager.prefsChanged(delivery.latest?.preferences);
    // Settings now known, privacy off, the feature on: a batch waiting is asked about now.
    offerRestored();
  };
  // Every list read (the health watch's own minute included) refreshes the snapshot (#494).
  builtin.seen = (list) => {
    try {
      restorer.observe(list);
    } catch {
      /* the snapshot is a convenience: never in the way of a list */
    }
    // Sessions it just listed again as asleep (or ones from before a relaunch, not asked yet).
    offerRestored();
    offerSleepNotice();
  };
  const endedActions = (inManager: boolean) => ({
    dismiss: (id: string) => {
      dismissed.add(id);
      termWindows.close(id);
      return true;
    },
    reopen: async (id: string): Promise<string | undefined> => {
      if (delivery.latest?.preferences?.privacy) throw new Error(m().shell.term.hidden);
      if (delivery.latest?.preferences?.builtinTerminal !== true)
        throw new Error(m().shell.term.wakeOff);
      const ended = (await builtin.listing(true))?.sessions.find((s) => s.id === id && s.exit);
      if (!ended) throw new Error(m().shell.gone);
      const found = endedConversation(id);
      if (!found) throw new Error(m().termDaemon.reopenUnknown);
      const { agent, conversation } = found;
      const next = await resumeAsleep(
        {
          id,
          provider: conversation.provider,
          nativeId: conversation.nativeId,
          cwd: ended.cwd,
          program: path.basename(ended.argv[0] ?? ''),
          startedAt: ended.createdAt,
          at: Date.now(),
          officeId: conversation.id,
          name: agent.name,
          ...(agent.alias && { alias: agent.alias }),
          ...(agent.title && { title: agent.title }),
          ...(agent.project && { project: agent.project }),
          // As it ran before (its own skip flag), never today's setting.
          skipPermissions: agentSkips(conversation.provider, ended.argv),
        },
        true,
      );
      // The new session replaces the ended row, its window and the manager's view.
      dismissed.add(id);
      const hadWindow = termWindows.has(id);
      termWindows.close(id);
      if (!next) return m().launch.builtinUncertain;
      if (inManager) await showManager(next);
      else if (hadWindow) await showWindow(next);
      else await builtin.show!(next);
      return undefined;
    },
  });
  const rss = psRss(runCommand);
  /** Each session's own window: what a list row opens, hides and shows as open. */
  const ownWindows: SessionWindows = {
    open: showWindow,
    close: (id) => termWindows.close(id),
    has: (id) => termWindows.has(id),
  };
  /** `selected`: the session the manager shows, when the list is for it (its replies to read). */
  const listing = async (selected?: string | null) => {
    // An asleep record whose session still runs long after (the app stopped mid-sleep) is awake.
    const daemon = await builtin.listing(false).catch(() => null);
    if (daemon) sleeper.reconcile(daemon.sessions.filter((s) => !s.exit).map((s) => s.id));
    const result = await builtinListing({
      supported: builtinSupported(),
      listing: (fresh) => builtin.listing(fresh),
      hidden: () => !!delivery.latest?.preferences?.privacy,
      windowOpen: (id) => ownWindows.has(id),
      agents: (sessions) => agentsIn(sessions, false),
      memory: rss,
      project: (cwd) =>
        folderProject(
          cwd,
          delivery.latest?.sessions ?? [],
          delivery.latest?.preferences?.zoneRules ?? [],
        ),
      preview: () => delivery.latest?.preferences?.builtinTerminalPreview,
      rowLine: () => termRowLine(delivery.latest?.preferences?.builtinTerminalRowLine),
      reading: () => cardReadSettings(delivery.latest?.preferences),
      widthsResetAt: () => delivery.latest?.preferences?.panelWidthsResetAt,
      asleep: () => {
        const office = new Map((delivery.latest?.sessions ?? []).map((c) => [c.id, c]));
        // A restored one whose conversation is excluded from the office now could never wake:
        // not shown (#494).
        const shown = shownAsleep(sleeper.asleep(), excludedFromOffice);
        return shown.map((r) => {
          const c = office.get(r.officeId);
          return asleepRow(r, c && !c.remote ? conversationSaid(c) : '', sleeper.isWaking(r.id));
        });
      },
      sleeping: () => sleepOffered(),
      foldAsleep: () => builtinFoldAsleep(delivery.latest?.preferences),
      wakeable: () => delivery.latest?.preferences?.builtinTerminal === true,
    });
    // The daemon's state (banners, Settings' status line), and rows that ended right after they
    // started (a failure the card explains).
    result.health = daemonCtl.status();
    for (const row of result.sessions)
      if (row.exit && quickExit(row) && !daemonCtl.endedByRequest(row.id))
        row.failed = daemonCtl.known(row.id)?.kind ?? 'generic';
    // Ended rows: closed ones left out, the conversation that ran there kept (#458).
    // Forgotten only once the daemon's own list (not a failed one) no longer has them.
    if (!result.error && result.daemon) {
      const listed = new Set(result.sessions.map((r) => r.id));
      for (const id of dismissed) if (!listed.has(id)) dismissed.delete(id);
      for (const id of [...ranIn.keys()]) if (!listed.has(id)) ranIn.delete(id);
      for (const id of [...ranInAt.keys()]) if (!listed.has(id)) ranInAt.delete(id);
      for (const id of [...launchedAs.keys()]) if (!listed.has(id)) launchedAs.delete(id);
      for (const id of [...restartAsked.keys()]) if (!listed.has(id)) restartAsked.delete(id);
    }
    result.sessions = result.sessions.filter((r) => !(r.exit && dismissed.has(r.id)));
    const resumable = delivery.latest?.preferences?.builtinTerminal === true;
    for (const row of result.sessions) {
      if (!row.exit && !row.asleep && row.agents.length) {
        ranIn.set(row.id, row.agents);
        ranInAt.set(row.id, Date.now());
      }
      if (!row.exit) continue;
      if (!result.hidden && !row.agents.length && ranIn.has(row.id)) {
        row.agents = ranIn.get(row.id)!;
        if (row.agents[0]?.project) row.project = row.agents[0].project;
      }
      if (result.hidden) continue;
      if (resumable && endedConversation(row.id)) row.reopen = true;
      const daemonRow = (await builtin.listing(false).catch(() => null))?.sessions.find(
        (s) => s.id === row.id,
      );
      if (daemonRow && (await askedRestart(row.id, daemonRow.argv[0] ?? ''))) row.restart = true;
    }
    // The office's say on it, last: hiding turned on during any of these lookups, who waits for
    // the person and whose result is unread (#572), an ended row's conversation (`ranIn`) too.
    const told = officeListing(result, delivery.latest, { selected });
    if (told.hidden) return told;
    // An asleep conversation running again in a live session (resumed some other way) is
    // forgotten: its row would only offer to start it twice.
    sleeper.prune(
      told.sessions
        .filter((r) => !r.exit && !r.asleep)
        .flatMap((r) => r.agents.map((a) => ({ session: r.id, conversation: a.id }))),
    );
    // What this list found running in each session reaches the restore's snapshot now (#494);
    // the latest list seen is used, so a newer one is never overwritten by this one.
    restorer.refresh();
    return told;
  };
  ipcMain.handle(
    'office:builtin-terminals',
    async (e, op: unknown, session: unknown, act: unknown) => {
      trusted(e);
      if (op === 'list') return listing();
      // Settings › 내장 터미널, the command palette: the terminal manager.
      if (op === 'manager') return showManager();
      if (op !== 'act') throw new Error(m().desktop.badRequest);
      let request;
      try {
        request = parseBuiltinAction(session, act);
      } catch {
        throw new Error(m().desktop.badRequest);
      }
      return builtinAction(
        // A row opens the session's own window (whatever "go to terminal" opens), so its
        // state and 숨기기 refer to that very window.
        rowActions(
          ownWindows,
          (id) => confirmKill(id, e.sender),
          sleepActions(false),
          endedActions(false),
        ),
        request.session,
        request.action,
      );
    },
  );
  /**
   * The manager's "빈 터미널" (#496, desktop/term-add.ts): the folders it offers are the built-in
   * sessions' and the office's local conversations' (newest first), then home.
   */
  const shellDeps: TermShellDeps = {
    supported: builtinSupported(),
    enabled: () => delivery.latest?.preferences?.builtinTerminal === true,
    hidden: () => !!delivery.latest?.preferences?.privacy,
    home: os.homedir(),
    folders: async () =>
      shellFolders({
        rows: [
          ...((await builtin.listing(false).catch(() => null))?.sessions ?? []).map((s) => ({
            cwd: s.cwd,
            at: s.createdAt,
          })),
          ...sleeper.asleep().map((r) => ({ cwd: r.cwd, at: r.at })),
        ],
        sessions: delivery.latest?.sessions ?? [],
        home: os.homedir(),
      }),
    loginShell: () => loginShell(),
    directory: defaultResumeDeps.directory,
    terminals: builtin,
    // `preflight` is given per request: its dialog goes over the manager window that asked.
  };
  /** What a row of the manager does, for one session or for each of several. */
  const managerActions = (sender: Electron.WebContents) =>
    rowActions(ownWindows, (id) => confirmKill(id, sender), sleepActions(true), endedActions(true));
  /**
   * The terminal manager's own requests: the same list as Settings, which session it shows
   * (checked against the daemon's list), previews of a few others, the same actions as
   * Settings (its own window, hiding that window, ending after main's confirmation), some of them
   * for a whole project at once, and a colleague's work card.
   */
  ipcMain.handle(
    'office:term-manager',
    async (e, op: unknown, arg: unknown, act: unknown): Promise<unknown> => {
      trustedManager(e);
      switch (op) {
        case 'adds':
          return termAddOptions(shellDeps);
        case 'shell': {
          let session: string;
          try {
            // Its confirmation (a protected folder) is a sheet over this manager window.
            session = await startShell(
              {
                ...shellDeps,
                preflight: (cwd) => daemonCtl.preflight({ cwd }, askFrom(e.sender)),
              },
              arg,
            );
          } catch (error) {
            throw new Error(
              (error as Error).message === 'bad shell folder'
                ? m().desktop.badRequest
                : (error as Error).message,
            );
          }
          // Ended right after it started: said, and the manager shows why.
          daemonCtl.watchLaunch(session);
          await selectInManager?.(session, e.sender.id).catch(() => undefined);
          return session;
        }
        case 'list':
          return managerListed.tell(() => listing(termManager.selected?.session));
        case 'selected':
          return termManager.selected?.session ?? null;
        // Sleeping on by default (#535), said here once when no notification could say it.
        case 'notice':
          return sleepNotice.say(delivery.latest?.preferences) ? sleepNoticeText() : null;
        case 'select': {
          const target = await managerSelect(managerDeps, arg).catch((error: Error) => {
            throw new Error(
              error.message.startsWith('bad ') ? m().desktop.badRequest : error.message,
            );
          });
          termManager.select(target);
          return target;
        }
        case 'preview':
          try {
            return await managerPreviews(managerDeps, arg);
          } catch {
            throw new Error(m().desktop.badRequest);
          }
        case 'act': {
          let request;
          try {
            request = parseBuiltinAction(arg, act);
          } catch {
            throw new Error(m().desktop.badRequest);
          }
          return builtinAction(managerActions(e.sender), request.session, request.action);
        }
        // A whole project's idle sessions put to sleep, or its ended ones closed (#573).
        case 'each': {
          let request;
          try {
            request = parseEach(arg, act);
          } catch {
            throw new Error(m().desktop.badRequest);
          }
          return eachAction(managerActions(e.sender), request.sessions, request.action);
        }
        // The work card of the colleague in one of its rows (#573).
        case 'card': {
          const colleague = managerListed.colleague(arg, delivery.latest);
          if (!colleague) throw new Error(m().shell.manager.noColleague);
          const window = BrowserWindow.fromWebContents(e.sender);
          openColleague(colleague, window ? placeOf(window) : undefined);
          return;
        }
        default:
          throw new Error(m().desktop.badRequest);
      }
    },
  );
  /** A terminal window's, or the manager's, own window actions. */
  const termPopups = (sender: Electron.WebContents) =>
    termManager.owns(sender) ? termManager : termWindows;
  ipcMain.handle('office:term-window', async (e, what: unknown) => {
    trustedTerm(e);
    const popups = termPopups(e.sender);
    if (what === 'target') {
      if (popups === termWindows) return termWindows.target(e.sender);
      return termManager.selected;
    }
    if (what === 'close' || what === 'focus') return popups.action(e.sender, what);
    // A terminal window on an ended session (#458): what it can do, 이어서 다시 열기, 닫기.
    if (popups === termWindows && (what === 'ended' || what === 'reopen' || what === 'dismiss')) {
      const session = termWindows.target(e.sender).session;
      if (what === 'ended') {
        if (delivery.latest?.preferences?.privacy) return { reopen: false, restart: false };
        // Asked on its exit event: a fresh list (a cached one may still show it running).
        const ended = (await builtin.listing(true).catch(() => null))?.sessions.find(
          (s) => s.id === session && s.exit,
        );
        if (!ended) return null;
        return {
          reopen:
            delivery.latest?.preferences?.builtinTerminal === true && !!endedConversation(session),
          restart: await askedRestart(session, ended.argv[0] ?? ''),
        };
      }
      const actions = endedActions(false);
      if (what === 'dismiss') return actions.dismiss(session);
      return (await actions.reopen(session)) ?? '';
    }
    if (what === 'top') return popups.onTop(e.sender);
    if (what === 'top-on' || what === 'top-off')
      return popups.setOnTop(e.sender, what === 'top-on');
    throw new Error(m().desktop.badRequest);
  });
  // A terminal window's right-click Paste: main's own paste into that window, where xterm takes
  // it like ⌘V (bracketed paste included). The page never reads the clipboard itself.
  ipcMain.handle('office:term-paste', (e) => {
    const owned =
      shellWindows.owns(e.sender) || termWindows.owns(e.sender) || termManager.owns(e.sender);
    if (!owned || e.senderFrame !== e.sender.mainFrame)
      throw new Error(m().desktop.untrustedWindow);
    e.sender.paste();
  });
  ipcMain.handle('office:term', async (e, raw) => {
    trustedTerm(e);
    let command;
    try {
      command = parseTermCommand(raw);
    } catch {
      throw new Error(m().desktop.badRequest);
    }
    // A terminal never attaches while screen content is hidden.
    if (delivery.latest?.preferences?.privacy && command.type === 'attach')
      throw new Error(m().shell.term.hidden);
    const owner = e.sender.id;
    // A terminal window's session is fixed; the manager's is the one it selected last, and a
    // command naming another (a view left behind by a switch) is refused.
    const session = termManager.owns(e.sender)
      ? termManager.selected?.session
      : termWindows.target(e.sender).session;
    if (!session) throw new Error(m().shell.gone);
    if ('session' in command && command.session !== undefined && command.session !== session)
      throw new Error(m().shell.gone);
    switch (command.type) {
      case 'attach': {
        // Its lifetime before the first await: a reload meanwhile makes this request stale.
        watch(e.sender);
        const since = views.epoch(owner);
        return views.attach(
          owner,
          session,
          { cols: command.cols, rows: command.rows },
          sinkFor(e.sender),
          since,
        );
      }
      case 'resize':
        return views.resize(owner, command.viewId, command.cols, command.rows);
      case 'flow':
        return views.flow(owner, command.viewId, command.paused);
      case 'detach':
        return views.detach(owner, command.viewId);
      case 'kill':
        return confirmKill(session, e.sender);
    }
  });
  ipcMain.on('office:term-input', (e, viewId: unknown, data: unknown) => {
    try {
      trustedTerm(e);
    } catch {
      return;
    }
    if (validTermInput(viewId, data)) views.write(e.sender.id, viewId as string, data);
  });
  return daemonCtl;
}
/**
 * The bookmark reader's windows (docs/development/POPUP-CARDS.md · 옆에 뜨는 팝업 창): a window
 * names only a bookmark id; the reader reads the bookmark itself through the office API, and
 * "open in office" reads it again here, so the service decides what is there to show.
 */
function setupReader() {
  ipcMain.handle('office:reader-window', async (e, what: unknown, raw: unknown) => {
    trustedReader(e);
    const reader = readerWindows.owns(e.sender);
    if (what === 'target') return readerWindows.target(e.sender);
    if (what === 'close' || what === 'focus') return readerWindows.action(e.sender, what);
    // Its own on-top toggle: only a reader window reads or sets its own.
    if (what === 'top') return readerWindows.onTop(e.sender);
    if (what === 'top-on' || what === 'top-off')
      return readerWindows.setOnTop(e.sender, what === 'top-on');
    if (what === 'go') {
      if (!reader) throw new Error(m().desktop.untrustedWindow);
      const { id, kind } = readerWindows.target(e.sender);
      // An output's reader has nowhere in the office to go.
      if (kind === 'output') throw new Error(m().desktop.badRequest);
      const b: Bookmark | null = await bridge.call('bookmarkById', [id]);
      if (!b) throw new Error(m().memory.readerGoneTitle);
      // Like the in-page reader's "open": the big office at that message, on this display.
      const from = BrowserWindow.fromWebContents(e.sender);
      showMain(b.sessionId, {
        from: from ? placeOf(from) : undefined,
        bookmark: { eventId: b.eventId, at: b.at },
      });
      return;
    }
    if (what !== 'open') throw new Error(m().desktop.badRequest);
    let target;
    try {
      target = parseReaderTarget(raw);
    } catch {
      throw new Error(m().desktop.badRequest);
    }
    if (delivery.latest?.preferences?.privacy)
      throw new Error(
        target.kind === 'output' ? m().outputs.previewHidden : m().memory.readerHidden,
      );
    const from = BrowserWindow.fromWebContents(e.sender);
    if (!from || from.isDestroyed()) return;
    openReader(target, from);
  });
}
/**
 * A reader window beside `from`. An output's reader that is already open is told to read the
 * file again (`office:reader-refresh`): previewing it again shows what the file holds now.
 */
function openReader(target: ReaderTarget, from: BrowserWindow) {
  const key = readerKey(target);
  const done = readerWindows.open(key, target, from.getBounds(), {
    float: popupFloats({ main: from === main, alwaysOnTop: from.isAlwaysOnTop() }),
  });
  if (rereadsOnReopen(done, target)) readerWindows.send(key, 'office:reader-refresh');
}
function setupIPC() {
  let health: ReturnType<typeof readAppHealth> | undefined;
  ipcMain.handle('office:app-health', (e) => {
    trusted(e);
    // Read only when Settings is opened, once per application process. No background polling.
    return (health ??= readAppHealth(
      app.getVersion(),
      app.isPackaged,
      process.resourcesPath,
      path.dirname(path.dirname(path.dirname(process.execPath))),
    ));
  });
  ipcMain.handle('office:privacy-settings', async (e, pane: unknown) => {
    trusted(e);
    const url = privacyPane(pane);
    if (process.platform !== 'darwin' || !url) throw new Error(m().desktop.badRequest);
    await shell.openExternal(url);
  });
  ipcMain.on('office:selected', (e, id: unknown) => {
    if (!main || e.sender !== main.webContents || e.senderFrame !== e.sender.mainFrame) return;
    mainSelected = typeof id === 'string' && id.length <= 400 ? id : null;
  });
  ipcMain.on('office:recording-shortcut', (e, on: unknown) => {
    if (e.sender !== main?.webContents && e.sender !== settingsWindow?.webContents) return;
    if (e.senderFrame !== e.sender.mainFrame) return;
    shortcuts.recording.set(e.sender, on === true);
  });
  ipcMain.on('office:walk', (e, sort: unknown) => {
    if (!main || e.sender !== main.webContents || e.senderFrame !== e.sender.mainFrame) return;
    walkSort = readSort(sort);
  });
  ipcMain.handle('office:open-artifact', async (e, url) => {
    trustedReader(e);
    const artifact = typeof url === 'string' ? parseArtifact(url) : null;
    if (!artifact) throw new Error(m().desktop.unsupportedLink);
    await shell.openExternal(artifact.url);
  });
  ipcMain.handle('office:open-link', async (e, url) => {
    trustedReader(e);
    const link = webLink(url);
    if (!link) throw new Error(m().desktop.webLinksOnly);
    await shell.openExternal(link);
  });
  // A file named in session text, on the person's click: documents open in their app; anything
  // else (an app, a script, any folder — X.app is one) is only shown in its folder, never run.
  // Judged by the real path, so a link named like a document can't open what it points to.
  ipcMain.handle('office:open-file', async (e, raw) => {
    trustedFileOpener(e);
    // A file: URL may name this computer by its host name (`ls --hyperlink`, #552).
    const named = fileLink(raw, os.hostname());
    if (!named) throw new Error(m().desktop.badRequest);
    const given = path.resolve(
      named.startsWith('~/') ? path.join(os.homedir(), named.slice(2)) : named,
    );
    // Checked again once resolved ("/Users/../net/host" is /net/host): never mount a share.
    if (automountPath(given)) throw new Error(m().desktop.badRequest);
    const file = await realpath(given).catch(() => null);
    const found = file ? await stat(file).catch(() => null) : null;
    if (!file || !found) return 'missing';
    if (found.isFile() && OPENABLE_FILE.test(file) && !(await shell.openPath(file)))
      return 'opened';
    shell.showItemInFolder(file);
    return 'revealed';
  });
  // An output a session made (#350), by its recorded id only: main reads the real path from the
  // collector (never from the page) and acts on that. Opening runs nothing: a file opens in its
  // app only when it really is a document kind (judged by where it really is), a link only when
  // it is a Claude Artifact. Reading it is the reader window's (markdown, HTML in a sandbox).
  ipcMain.handle('office:output', async (e, what: unknown, id: unknown) => {
    trustedReader(e);
    if (
      !['open', 'reveal', 'copy', 'preview'].includes(what as string) ||
      typeof id !== 'string' ||
      !id.length ||
      id.length > 100
    )
      throw new Error(m().desktop.badRequest);
    // Nothing of an output is opened or copied while the screen content is hidden.
    if (delivery.latest?.preferences?.privacy) throw new Error(m().outputs.hiddenAction);
    const o: StoredOutput | null = await bridge.call('outputTarget', [id]);
    if (!o) throw new Error(m().outputs.gone);
    if (what === 'copy') {
      clipboard.writeText(o.key);
      return 'copied';
    }
    if (o.kind === 'link') {
      const link = claudeArtifactLink(o.key);
      if (!link || what !== 'open') throw new Error(m().desktop.badRequest);
      await shell.openExternal(link);
      return 'opened';
    }
    const file = await realpath(o.key).catch(() => null);
    const found = file ? await stat(file).catch(() => null) : null;
    if (!file || !found?.isFile()) return 'missing';
    if (what === 'reveal') {
      shell.showItemInFolder(file);
      return 'revealed';
    }
    const ext = extensionOf(file);
    if (what === 'preview') {
      if (!previewFormat(ext)) throw new Error(m().desktop.badRequest);
      const from = BrowserWindow.fromWebContents(e.sender);
      if (!from || from.isDestroyed()) return 'missing';
      openReader({ id, kind: 'output' }, from);
      return 'previewed';
    }
    if (OUTPUT_EXTENSIONS.has(ext) && !(await shell.openPath(file))) return 'opened';
    shell.showItemInFolder(file);
    return 'revealed';
  });
  ipcMain.handle('office:copy', (e, text) => {
    if (!fromManager(e)) trustedReader(e);
    if (typeof text !== 'string' || text.length > 200_000) throw new Error(m().desktop.badRequest);
    clipboard.writeText(text);
  });
  // Settings › App (default on). Off: no request leaves the app. Before the first
  // pushed snapshot the collector is asked, so a launch never checks while the setting is off.
  // The preview channel (#525, default off) also offers pre-releases; switching it asks again.
  const releases = releaseChecker(
    app.getVersion(),
    async () => (delivery.latest ?? ((await bridge.call('snapshot')) as Snapshot))?.preferences,
  );
  ipcMain.handle('office:startup-release', (e) => {
    trusted(e);
    if (e.sender !== main?.webContents || !app.isPackaged || quiet || recordNotifications)
      return null;
    return releases.startup();
  });
  // "Check now" in Settings (the big office's page or the settings window): asked for, so it
  // runs even with the startup check off. Unpackaged builds and test runs have no release to
  // compare: they say so ("unavailable") rather than claim to be up to date.
  ipcMain.handle('office:check-release', (e): Promise<ReleaseCheck> | ReleaseCheck => {
    trusted(e);
    if (e.sender !== main?.webContents && e.sender !== settingsWindow?.webContents)
      throw new Error(m().desktop.untrustedWindow);
    if (!app.isPackaged || quiet || recordNotifications) return { status: 'unavailable' };
    return releases.now();
  });
  // Whether this page's window is on screen right now (the page also hears each change).
  ipcMain.handle('office:visible', (e) => {
    if (!fromSwitch(e)) trustedReader(e);
    const w = BrowserWindow.fromWebContents(e.sender);
    return w ? onScreen(w) : true;
  });
  ipcMain.handle('office:call', async (e, method, args) => {
    if (readerWindows.owns(e.sender) && !READER_CALLS.has(method))
      throw new Error(m().desktop.untrustedWindow);
    if (quickSwitch?.owns(e.sender)) {
      if (!fromSwitch(e) || !SWITCH_CALLS.has(method)) throw new Error(m().desktop.untrustedWindow);
    } else if (termManager?.owns(e.sender)) {
      if (!fromManager(e) || !managerMayCall(method, args))
        throw new Error(m().desktop.untrustedWindow);
      // Read only what it shows, whatever it asks for (#572).
      if (method === 'notices') {
        const reads = managerListed.reads(
          args[0],
          termManager.selected?.session,
          delivery.latest?.preferences,
        );
        if (!reads.length) return null;
        args = [reads, 'read'];
      }
    } else trustedReader(e);
    if (
      typeof method !== 'string' ||
      [
        'federation',
        'remote-send',
        'remote-targets',
        'remote-launch',
        // An output's real path stays in main (#350): pages get the redacted list only.
        'outputTarget',
        // What main confirmed on the terminals' screens (#537): main's alone to tell.
        'confirmedDialogs',
      ].includes(method) ||
      !Array.isArray(args) ||
      args.length > 3
    )
      throw new Error(m().desktop.badRequest);
    return bridge.call(method, args);
  });
  ipcMain.handle('office:federation', async (e, command) => {
    trusted(e);
    if (JSON.stringify(command)?.length > 30000) throw new Error(m().desktop.badRequest);
    return bridge.call('federation', [command]);
  });
  ipcMain.handle('office:window', (e, action, id) => {
    trusted(e);
    // Back to the look the person left the dock in (the tray still names one outright).
    if (action === 'mini') arrangeWindows('back-to-dock');
    // From the pet, the row or a card: on that window's display (the big office's own
    // window matches itself, so nothing moves).
    else if (action === 'main')
      showMain(typeof id === 'string' ? id : undefined, {
        from: ((w) => (w ? placeOf(w) : undefined))(BrowserWindow.fromWebContents(e.sender)),
      });
    else if (action === 'hide') {
      if (e.sender === dock?.webContents) arrangeWindows('hide-dock');
      else BrowserWindow.fromWebContents(e.sender)?.hide();
    } else if (action === 'quit') {
      quitting = true;
      app.quit();
    }
  });
  ipcMain.handle('office:settings', (e, section: unknown) => {
    // The terminal manager's ⚙ panel (#535) links to Settings › 내장 터미널 as well.
    if (!fromManager(e)) trusted(e);
    if (section !== null && !isSettingsSection(section)) throw new Error(m().desktop.badRequest);
    showSettings(section);
  });
  ipcMain.handle('office:dock-look', (e) => {
    trusted(e);
    return dockLook();
  });
  // The dock's pin, asked and set from the dock and the big office alike.
  ipcMain.handle('office:dock-pin', (e, on?: unknown) => {
    trusted(e);
    if (e.sender !== main?.webContents && e.sender !== dock?.webContents)
      throw new Error(m().desktop.untrustedWindow);
    if (on === undefined) return dockPinned;
    if (typeof on !== 'boolean') throw new Error(m().desktop.badRequest);
    arrangeWindows(on ? 'pin' : 'unpin');
    // Off, the dock steps aside for a big office in sight (pressed there, it is); one on another
    // desktop leaves the dock here until the person goes to it.
    if (on) return;
    if (e.sender === main?.webContents) arrangeWindows('office-here');
    else return officeHere().then((here) => void (here && arrangeWindows('office-here')));
  });
  ipcMain.handle('office:dock', (e, action: DockAction) => {
    trusted(e);
    if (!dock || e.sender !== dock.webContents) throw new Error(m().desktop.untrustedWindow);
    if (action === 'pet' || action === 'row' || action === 'floor') setDockMode(action);
    else if (action === 'tiny-on' || action === 'tiny-off') setDockTiny(action === 'tiny-on');
    else if (action === 'drag-start') startDrag();
    else if (action === 'drag-end') stopDrag(true);
    else if (action === 'solid') dock.setIgnoreMouseEvents(false);
    else if (action === 'through') dock.setIgnoreMouseEvents(true, { forward: true });
    else if (action === 'room-on' || action === 'room-off') setDockRoom(action === 'room-on');
    else throw new Error(m().desktop.badRequest);
  });
  /** Settings shows each one's row; the terminal manager's shortcut help (#577) asks only this. */
  function shortcutStatus(e: Electron.IpcMainInvokeEvent, which: 'quickSwitch' | 'nextTodo') {
    if (!fromManager(e)) trusted(e);
    shortcuts.retry();
    return shortcuts[which].status();
  }
  ipcMain.handle('office:quick-switch', (e, action: unknown, id: unknown, value: unknown) => {
    if (!quickSwitch) throw new Error(m().desktop.badRequest);
    // Only the switch window closes itself or picks a session; nothing else of the app's.
    if (!fromSwitch(e)) {
      if (action === 'status') return shortcutStatus(e, 'quickSwitch');
      trusted(e);
      // ⌘K inside the dock or a card window.
      if (action === 'open') return void quickSwitch.open();
      throw new Error(m().desktop.untrustedWindow);
    }
    if (action === 'close') return void quickSwitch.close();
    if (action === 'select' && typeof id === 'string' && id.length && id.length <= 400)
      return void quickSwitch.select(id);
    if (
      action === 'command' &&
      isSwitchCommand(id) &&
      (value === undefined || typeof value === 'boolean')
    )
      return quickSwitch.command(id, value);
    if (action === 'context') return quickSwitch.context();
    throw new Error(m().desktop.badRequest);
  });
  ipcMain.handle('office:next-todo', (e, action: unknown) => {
    if (action === 'status') return shortcutStatus(e, 'nextTodo');
    trusted(e);
    throw new Error(m().desktop.badRequest);
  });
  ipcMain.handle('office:card-state', (e) => {
    trusted(e);
    return cards.state(e.sender);
  });
  ipcMain.handle('office:card-warm', (e) => {
    trusted(e);
    cards.warm(e.sender);
  });
  // The card's own page: something typed in it is not saved, or no longer.
  ipcMain.on('office:card-unsaved', (e, on: unknown) => {
    if (e.senderFrame === e.sender.mainFrame && cards.owns(e.sender))
      cards.unsaved(e.sender, on === true);
  });
  ipcMain.handle('office:card-brief', (e, request) => {
    trusted(e);
    const open = (request as { open?: unknown } | null)?.open;
    const width = (request as { width?: unknown } | null)?.width;
    if (typeof open !== 'boolean' || typeof width !== 'number' || !Number.isFinite(width))
      throw new Error(m().desktop.badRequest);
    cards.brief(e.sender, open, width);
  });
  ipcMain.handle('office:card', async (e, action, target, anchor) => {
    trusted(e);
    if (typeof action !== 'string') throw new Error(m().desktop.badRequest);
    if (action === 'open' || action === 'select' || action === 'reveal' || action === 'expand') {
      if (
        !target ||
        typeof target.id !== 'string' ||
        !target.id.length ||
        target.id.length > 400 ||
        (target.conversation !== undefined && typeof target.conversation !== 'boolean') ||
        (target.compose !== undefined && typeof target.compose !== 'boolean')
      )
        throw new Error(m().desktop.badRequest);
      if (
        target.bookmark !== undefined &&
        (!target.bookmark ||
          typeof target.bookmark.eventId !== 'string' ||
          !target.bookmark.eventId.length ||
          target.bookmark.eventId.length > 1000 ||
          typeof target.bookmark.at !== 'number' ||
          !Number.isSafeInteger(target.bookmark.at) ||
          target.bookmark.at < 0)
      )
        throw new Error(m().desktop.badRequest);
    }
    const chosen: CardTarget | undefined = target && {
      id: target.id,
      ...(target.conversation ? { conversation: true } : {}),
      ...(target.compose ? { compose: true } : {}),
      ...(target.bookmark
        ? { bookmark: { eventId: target.bookmark.eventId, at: target.bookmark.at } }
        : {}),
    };
    if (action !== 'open') {
      // The card's spot before it closes: the big office opens on its display.
      const from = BrowserWindow.fromWebContents(e.sender)?.getBounds();
      const expanded = await cards.action(e.sender, action, chosen);
      if (expanded) showMain(expanded, { from });
      return;
    }
    if (e.sender !== dock?.webContents) throw new Error(m().desktop.untrustedWindow);
    if (
      !anchor ||
      !finite(anchor.x) ||
      !finite(anchor.y) ||
      !finite(anchor.width, 10_000) ||
      !finite(anchor.height, 10_000) ||
      anchor.width < 0 ||
      anchor.height < 0
    )
      throw new Error(m().desktop.badRequest);
    cards.open(chosen!, {
      x: Math.round(anchor.x),
      y: Math.round(anchor.y),
      width: Math.round(anchor.width),
      height: Math.round(anchor.height),
    });
  });
  ipcMain.handle('office:reveal', async (e, id) => {
    trusted(e);
    if (isRemoteId(id)) throw new Error(m().federation.readOnly);
    const s: Session = await bridge.call('detail', [id]);
    shell.showItemInFolder(s.sourcePath);
  });
  ipcMain.handle('office:resume', async (e, id) => {
    trusted(e);
    if (isRemoteId(id)) throw new Error(m().federation.readOnly);
    return (await resume(await bridge.call('detail', [id]))).text;
  });
  const tmuxResume = new TmuxResume();
  /** The person's choice in Settings, read when a launch starts. */
  const skipPermissions = () => delivery.latest?.preferences?.tmuxSkipPermissions === true;
  const skipNote = (on: boolean) => (on ? '\n\n' + m().tmux.skipPermissions : '');
  const orcaLaunch = new OrcaLaunch(() => defaultTerminalDeps().bin('orca'));
  /**
   * Its tab in a sleeping Orca workspace (#342), matched by its last request, last answer or
   * title against the office's other local conversations. Orca not answering is no evidence.
   */
  const sleepingIn = async (session: Session, fresh: boolean): Promise<SleepingLookup> => {
    if (session.remote) return { kind: 'none' };
    const workspaces = await orcaLaunch.workspaces(fresh);
    return workspaces
      ? matchSleeping(
          workspaces,
          session,
          (delivery.latest?.sessions ?? []).filter((other) => !other.remote),
        )
      : { kind: 'none' };
  };
  /**
   * The duplicate-launch check for a saved conversation (desktop/launch-guard.ts): its agent
   * process (per-agent liveness adapter), its Orca tab, and the app's own tmux session for it.
   */
  const duplicateCheck =
    (session: Session) =>
    (fresh: boolean): Promise<DuplicateCheck> =>
      checkDuplicate(
        {
          agent: (f) => livenessFor(session.provider).lookup(session.nativeId, f),
          // A launch of it that may still start (once Orca shows its tab) or started unseen.
          pending: () => orcaLaunch.pending.state(session),
          orcaTab: async (f) => {
            const tab = await lookupOrcaTab(
              session,
              defaultTerminalDeps(),
              f,
              (delivery.latest?.sessions ?? []).filter((other) => !other.remote),
            );
            // Orca not installed or not running: none of its tabs runs anything right now.
            if (tab.kind === 'unknown' && !(await orcaLaunch.reachable(f))) return { kind: 'none' };
            return tab;
          },
          orcaSleeping: (f) => sleepingIn(session, f),
          ownTmux: async () => {
            try {
              // Its panes too: a verified agent terminal in one of them runs it there.
              const own = await tmuxResume.ownPanes(session);
              return own ? { kind: 'found', terminal: own.at } : { kind: 'none' };
            } catch (error) {
              // No tmux installed: there is no own session.
              if ((error as Error).message === m().tmux.missing) return { kind: 'none' };
              throw error;
            }
          },
        },
        fresh,
      );
  /**
   * New conversations a launch outside tmux named, by the id it chose for them (Claude
   * `--session-id`): the name becomes their alias once the office sees them (the naming timer
   * below). tmux summons carry their name on the session instead (`aliasFor`).
   */
  const launchedNames = new Map<string, { alias: string; until: number }>();
  const shellDeps = {
    platform: process.platform,
    run: runCommand,
    directory: defaultResumeDeps.directory,
    binary: defaultResumeDeps.binary,
    copy: (text: string) => clipboard.writeText(text),
  };
  /**
   * The built-in terminal (#401, docs/development/TERM-HOST.md): a launch here starts its daemon;
   * every lookup (who runs where, a reply's screen and keys) only connects to one that runs, so
   * sessions started before stay recognised with the setting off.
   */
  const builtinTerminals = new TermBuiltin({
    dataDir: process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
    // Told to a daemon this app starts and compared with a running one (#458).
    version: daemonVersion(),
  });
  useBuiltinTerminals(builtinTerminals);
  // Sessions of the extra Claude folders are found in their terminals too.
  useClaudeExtraSessionsDirs(() => extraClaudeDirs().map((dir) => path.join(dir, 'sessions')));
  // Signal files of sessions long gone (#513): looked at once, a minute after start.
  setTimeout(() => {
    builtinTerminals
      .sessions(true)
      .then((list) => builtinTerminals.pruneSignals(new Set(list?.sessions.map((s) => s.id))))
      .catch(() => undefined);
  }, 60_000).unref();
  // What its sessions are writing now, before their record has it: kept in this process and given
  // only to the windows showing that conversation. A session tells it only
  // while this app listens (its mark is there).
  // Left out by the project the collector resolves (a subfolder, a worktree), never by the
  // folder's own name.
  const livePlaces = new LivePlaces(
    (places) => bridge.call('projectsAt', [places]),
    () => liveReplies.refresh(),
    Date.now,
    () => !bridge.dead,
  );
  const liveReplies: LiveReplies = new LiveReplies({
    dir: path.join(process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'), 'term-live'),
    adapters: LIVE_REPLY_ADAPTERS,
    allowed: (who) =>
      mayTell(
        who,
        livePlaces.of,
        (officeProject) => excludedFromOffice({ provider: who.provider, officeProject }) === false,
        (record) => who.provider !== 'claude' || inReadClaudeDir(record),
      ),
  });
  app.on('will-quit', () => liveReplies.stop());
  // Its sessions keep running in the daemon: only this app's connection ends.
  app.on('before-quit', () => builtinTerminals.close());
  const daemonControl = setupBuiltinViews(builtinTerminals, (record, ended, options) =>
    resumeAsleep(record, ended, options),
  );
  /** Every launch of this app (#318): one core, one queue, one pending record. */
  const launchCore = new LaunchCore({
    destinations: {
      orca: orcaDestination(orcaLaunch),
      tmux: tmuxDestination(tmuxResume),
      builtin: builtinDestination({
        platform: process.platform,
        enabled: () => delivery.latest?.preferences?.builtinTerminal === true,
        terminals: builtinTerminals,
        binary: defaultResumeDeps.binary,
        version: cliVersion,
        directory: defaultResumeDeps.directory,
        // An earlier install's daemon cannot read protected folders: handed over first (#458).
        preflight: async (target) =>
          daemonControl?.preflight(
            target,
            // A remote office's launch, or one nobody watches (#528): never a dialog.
            target.background || target.unattended
              ? null
              : async (options) => (await dialog.showMessageBox(options)).response,
          ),
        diagnose: async (id) => (await daemonControl?.launchMessage(id)) ?? null,
        // Its agent's own hooks tell the cards which dialog is open (#513); none if unwritable.
        signals: (id) => {
          try {
            return builtinTerminals.signalsFile(id);
          } catch {
            return undefined;
          }
        },
        liveReply: (id, cwd, argv) => liveReplies.begin(id, cwd, argv),
        created: (id, target) => rememberLaunch?.(id, target),
        // A new session's window opens unless the person chose to start it hidden. A wake from
        // sleep shows its session itself (where it was asked from).
        opened: (id, target) => {
          // Ended right after it started: said, and its window or the manager says why.
          daemonControl?.watchLaunch(id);
          const wake = waking.get(`${target.provider}:${target.nativeId ?? ''}`);
          if (wake) return wake(id);
          // Started from the terminal manager's "+" (#496): selected there if it is still open,
          // never reopened or brought forward (the person may have closed it or moved on).
          if (target.shownIn)
            return void selectInManager?.(id, target.shownIn.manager).catch(() => undefined);
          if (delivery.latest?.preferences?.builtinTerminalWindow !== false)
            void builtinTerminals.show?.(id).catch(() => undefined);
        },
      }),
      terminalApp: terminalAppDestination(shellDeps),
      copy: copyDestination(shellDeps),
    },
    pending: orcaLaunch.pending,
    conversationCheck: (target) => (target.from ? duplicateCheck(target.from) : undefined),
    remembered: () => delivery.latest?.preferences?.launchDestination,
    remember: async (destination) => {
      if (delivery.latest?.preferences?.launchDestination !== destination)
        await bridge.call('preferences', [{ launchDestination: destination }]);
    },
  });
  /** Wakes from sleep under way, by conversation: told the new session's id once it starts. */
  const waking = new Map<string, (session: string) => void>();
  /**
   * Wakes an asleep built-in session (desktop/term-sleep.ts): its conversation resumed through
   * the built-in destination, in its folder, by the one launch pipeline (queue, duplicate check,
   * pending record). The person asked by opening it, so no sheet is shown; a conversation that
   * runs or is open somewhere else is refused with the reason, never started twice. The
   * destination is not remembered as the person's choice.
   */
  const resumeAsleep = async (
    record: SleptSession,
    ended = false,
    options: WakeOptions = {},
  ): Promise<string | null> => {
    const provider = record.provider as Provider;
    const known: Session | null = await bridge.call('detail', [record.officeId]).catch(() => null);
    const from =
      known && known.provider === provider && known.nativeId === record.nativeId && !known.remote
        ? known
        : undefined;
    // Without its saved session the whole duplicate check (its process, Orca tab, own tmux)
    // cannot run: never started blind.
    if (!from) throw new Error(m().launch.noConversation);
    const target: LaunchTarget = {
      kind: 'resume',
      provider,
      nativeId: record.nativeId,
      cwd: record.cwd,
      name: from.alias || record.alias,
      title: from.title ?? record.title,
      // As it ran before it slept (its own skip flag), never today's setting; unknown: prompts.
      skipPermissions: record.skipPermissions === true,
      from,
      // Nobody watches it (#528): nothing is asked, a launch needing the person is refused,
      // and one no longer wanted once out of the queue does not start.
      ...(options.unattended && { unattended: true }),
      ...(options.stillWanted && { stillWanted: options.stillWanted }),
      ...inClaudeDir(provider, from),
    };
    const key = `${provider}:${record.nativeId}`;
    if (waking.has(key)) throw new SleepError('waking', m().shell.term.waking);
    // Moved by a handover (#458): its old session ended with the old daemon, so a reservation of
    // its own recent built-in start is no duplicate (one anywhere else still is).
    const reserved = { provider, nativeId: record.nativeId, cwd: record.cwd };
    // The same for an ended session resumed from its row (이어서 다시 열기): it ended; and for one
    // open before its daemon went away (#494): it ended with that daemon.
    // Only the reservation of that very session's start (it names the session it created): one
    // of a newer launch of the conversation still guards it, and one without a session (a start
    // not seen) is left to expire.
    if (
      (record.handover || record.restored || ended) &&
      orcaLaunch.pending.state(reserved)?.where === 'builtin' &&
      orcaLaunch.pending.state(reserved)?.session === record.id
    )
      orcaLaunch.pending.clear(reserved);
    let started: string | null = null;
    let seen: DuplicateCheck | null = null;
    waking.set(key, (id) => void (started = id));
    try {
      const outcome = await launchCore.start(target, 'builtin', {
        // Open somewhere already (an Orca tab, a launch still starting): not started twice.
        // Not verified either way (`unknown`): never started blind, the reason is said.
        confirm: async (_probe, check) => {
          seen = check;
          return check.state === 'none';
        },
        remember: false,
      });
      if (outcome.state === 'refused')
        // Running or open somewhere already: for the person to look at, not a failure.
        throw options.unattended && outcome.error instanceof DuplicateLaunchError
          ? new LaunchAttentionError(outcome.error.message)
          : outcome.error;
      if (outcome.state === 'cancelled') {
        const why = duplicateNote(seen ?? { state: 'unknown' }).trim() || m().shell.gone;
        // Open somewhere, or not verified: for the person to look at, not a failure.
        throw options.unattended ? new LaunchAttentionError(why) : new Error(why);
      }
      return started;
    } finally {
      waking.delete(key);
    }
  };
  /** The launch of a window's intent, resolved from saved sessions only. */
  const launchTarget = async (raw: unknown): Promise<LaunchTarget> => {
    const parsed = launchIntentSchema.safeParse(raw);
    if (!parsed.success) throw new Error(m().desktop.badRequest);
    const intent = parsed.data;
    const id = intent.kind === 'new' ? intent.at : intent.session;
    if (isRemoteId(id)) throw new Error(m().federation.readOnly);
    const s: Session = await bridge.call('detail', [id]);
    const base = { cwd: s.cwd ?? '', skipPermissions: skipPermissions() };
    if (intent.kind === 'new')
      return {
        ...base,
        kind: 'new',
        provider: intent.provider,
        name: intent.name.normalize('NFC'),
        initialMessage: intent.initialMessage,
      };
    if (intent.kind === 'resume')
      return {
        ...base,
        kind: 'resume',
        provider: s.provider,
        nativeId: s.nativeId,
        name: s.alias,
        title: s.title,
        from: s,
      };
    // A fork runs in its original's folder: the same project, the same context.
    return {
      ...base,
      kind: 'fork',
      provider: s.provider,
      nativeId: s.nativeId,
      name: intent.name.normalize('NFC'),
      initialMessage: intent.initialMessage,
      from: s,
    };
  };
  /** Native confirmations warn about an open tab or an unverifiable check. */
  const dialogType = (check: DuplicateCheck) =>
    check.state === 'none' ? ('question' as const) : ('warning' as const);
  /**
   * The native confirmation of any launch: what starts (title, question and introduction per
   * destination and intent), where, the command a shell types, and every warning (skipped
   * permissions, a duplicate, other agents already in the project).
   */
  const launchConfirm =
    (e: Electron.IpcMainInvokeEvent, target: LaunchTarget, destination: LaunchDestinationId) =>
    async (probe: DestinationProbe, check: DuplicateCheck): Promise<boolean> => {
      const t = m().tmux;
      const l = m().launch;
      const place = l.destination[destination];
      const plan = (probe.detail ?? {}) as { info?: { name?: string; cwd?: string } };
      // The wording the older sheets had for tmux and Orca; the others say it generally.
      const words = (
        {
          'tmux:resume': [t.title, t.confirm, t.intro, t.caution, t.start],
          'tmux:new': [t.summonTitle, t.summonConfirm, t.summonIntro, t.summonHint, t.summonStart],
          'orca:resume': [t.orcaTitle, t.orcaConfirm, t.orcaIntro, t.caution, t.orcaStart],
          'orca:new': [t.summonTitle, t.summonOrcaConfirm, t.summonOrcaIntro, '', t.summonOrca],
        } as Record<string, string[] | undefined>
      )[`${destination}:${target.kind}`] ?? [
        l.title[target.kind],
        l.confirm[target.kind](place),
        l.intro[target.kind],
        target.kind === 'resume' ? t.caution : '',
        l.start(place),
      ];
      const [title, message, intro, hint, button] = words;
      // A native box neither scrolls nor caps its height: long fields are clipped (#434).
      const clip = (text: string, limits: ClipLimits) => clipText(text, limits, l.omitted);
      // tmux shows its reconnect command elsewhere; the others type `command` into a shell.
      const typed = destination !== 'tmux' && probe.command;
      const connections =
        destination === 'tmux' && target.kind !== 'fork'
          ? (await projectConnections(target.cwd)).filter(
              (c) => target.kind === 'new' || c.id === target.from?.id,
            )
          : [];
      const lines = [
        intro,
        [
          ...(target.kind !== 'resume' ? [target.provider] : []),
          ...(target.kind === 'fork' && target.from
            ? [`${l.forkOf}: ${target.from.alias || target.from.title}`]
            : []),
          // tmux: its session name; elsewhere the new colleague's name.
          ...(destination === 'tmux' && plan.info?.name
            ? [`${t.name}: ${plan.info.name}`]
            : target.kind !== 'resume' && target.name
              ? [`${t.agentName}: ${target.name}`]
              : []),
          `${t.folder}: ${plan.info?.cwd ?? target.cwd}`,
          ...(typed ? [`${t.orcaCommand}: ${clip(typed, LAUNCH_CONFIRM_LIMITS.command)}`] : []),
        ].join('\n'),
        hint,
        skipNote(target.skipPermissions === true).trim(),
        duplicateNote(check).trim(),
        target.kind !== 'resume' && target.initialMessage?.trim()
          ? `${t.initialMessage}:\n${clip(target.initialMessage.trim(), LAUNCH_CONFIRM_LIMITS.message)}`
          : '',
        connections.length
          ? `${t.existingConfirm}\n${clip(connections.map((c) => c.name + ' · ' + c.label).join('\n'), LAUNCH_CONFIRM_LIMITS.list)}`
          : '',
      ];
      // Still a sheet on a card: a free-standing box would sit below a floating card's level.
      const owner = BrowserWindow.fromWebContents(e.sender);
      const options = {
        type: dialogType(check),
        title,
        message,
        detail: lines.filter(Boolean).join('\n\n'),
        buttons: [t.cancel, button],
        defaultId: 0,
        cancelId: 0,
      };
      const endCardDialog = cards.dialog(e.sender);
      try {
        const result = owner
          ? await dialog.showMessageBox(owner, options)
          : await dialog.showMessageBox(options);
        return result.response === 1;
      } finally {
        endCardDialog();
      }
    };
  /** Starts through the core; a new conversation named outside tmux is named once it shows. */
  const launch = async (
    e: Electron.IpcMainInvokeEvent,
    target: LaunchTarget,
    destination: LaunchDestinationId,
    remember?: false,
  ) => {
    const outcome = await launchCore.start(target, destination, {
      confirm: launchConfirm(e, target, destination),
      ...(remember === false && { remember: false }),
    });
    if (
      destination !== 'tmux' &&
      outcome.sessionId &&
      target.name &&
      target.kind !== 'resume' &&
      ['launched', 'uncertain', 'copied'].includes(outcome.state)
    ) {
      launchedNames.set(`${target.provider}:${outcome.sessionId}`, {
        alias: target.name,
        until: Date.now() + 24 * 3600_000,
      });
      if (launchedNames.size > 200) launchedNames.delete(launchedNames.keys().next().value!);
    }
    return outcome;
  };
  /**
   * A launch's own place brought to the front, nothing started (the launch sheet's "open in a
   * terminal" and "go there"): tmux opens its running session (a resume's, or the new/fork
   * slot of that name) in Terminal; Orca switches to a resume's own tab, matched again now
   * (never a jump's fallback). A failure throws with its reason.
   */
  const openLaunch = async (
    e: Electron.IpcMainInvokeEvent,
    target: LaunchTarget,
    destination: LaunchDestinationId,
  ): Promise<LaunchResult> => {
    if (destination === 'tmux') {
      await tmuxResume.open(tmuxSession(target));
      return { state: 'opened', destination, message: m().launch.tmuxOpened };
    }
    if (destination === 'orca' && target.kind === 'resume' && target.from) {
      try {
        const text = await focusOrcaTab(
          target.from,
          defaultTerminalDeps(),
          (delivery.latest?.sessions ?? []).filter((other) => !other.remote),
        );
        cards.afterJump(e.sender);
        return { state: 'opened', destination, message: text };
      } catch (error) {
        if (error instanceof TerminalFocusError) throw new Error(error.message);
        throw new Error(m().desktop.terminal.jumpFailed('Orca'));
      }
    }
    throw new Error(m().desktop.badRequest);
  };
  ipcMain.handle('office:launch', async (e, raw: unknown): Promise<LaunchResult> => {
    trustedLauncher(e);
    const request = launchRequestSchema.safeParse(raw);
    if (!request.success) throw new Error(m().desktop.badRequest);
    const { destination, action } = request.data;
    const target: LaunchTarget = {
      ...withClaudeDir(await launchTarget(request.data.intent)),
      // From the terminal manager's "+": a built-in session it starts is selected there.
      ...(fromManager(e) && { shownIn: { manager: e.sender.id } }),
    };
    if (action === 'probe')
      return { state: 'probed', destination, probe: await launchCore.probe(target, destination) };
    if (action === 'open') return openLaunch(e, target, destination);
    return launchResult(destination, await launch(e, target, destination, request.data.remember));
  });
  ipcMain.handle('office:launch-support', (e): LaunchSupport => {
    trustedLauncher(e);
    return launchCore.support();
  });
  ipcMain.handle('office:launch-options', async (e, raw: unknown): Promise<LaunchOptions> => {
    trustedLauncher(e);
    return launchCore.options(withClaudeDir(await launchTarget(raw)));
  });
  setupMiniShell();
  setupReader();
  ipcMain.handle('office:remote-launch', async (e, id, action, value) => {
    trusted(e);
    if (
      typeof id !== 'string' ||
      id.length > 400 ||
      !isRemoteId(id) ||
      !['status', 'start'].includes(action)
    )
      throw Error(m().desktop.badRequest);
    const spec = launchSpecSchema.parse(value);
    const authorize = async () => {
      trusted(e);
      if (!(await terminalSendEnabled())) throw Error(m().desktop.terminal.enableFirst);
    };
    await authorize();
    const info = (await bridge.call('remote-launch', [id, spec], authorize)) as RemoteLaunchInfo;
    if (action === 'status') return info;
    if (!info.hosts[spec.host]) throw Error(m().tmux.remoteUnavailable);
    const t = m().tmux;
    const owner = BrowserWindow.fromWebContents(e.sender);
    const options = {
      type: 'question' as const,
      title: spec.resume ? t.wake : t.summonTitle,
      message: spec.resume ? t.wakeConfirm : t.remoteConfirm,
      detail: spec.resume
        ? `${info.office} · ${spec.host} · Codex\n${delivery.latest?.sessions.find((s) => s.id === id)?.title ?? info.project}\n${info.cwd}`
        : `${info.office} · ${spec.host} · ${spec.provider}\n${t.folder}: ${info.cwd}\n${t.agentName}: ${spec.name}\n\n${t.remoteHint}\n\n${spec.initialMessage}`,
      buttons: [t.cancel, spec.resume ? t.wake : t.remoteStart],
      defaultId: 0,
      cancelId: 0,
    };
    const end = cards.dialog(e.sender);
    let response: number;
    try {
      response = (
        owner ? await dialog.showMessageBox(owner, options) : await dialog.showMessageBox(options)
      ).response;
    } finally {
      end();
    }
    if (response !== 1) return { ...info, status: 'cancelled' };
    return bridge.call(
      'remote-launch',
      [id, spec, { epoch: info.epoch, plan: info.plan, requestId: randomUUID() }],
      authorize,
    );
  });
  /**
   * Brings Orca to the front. With a conversation's id (#380) whose tab sleeps, or may, in an
   * Orca workspace, that workspace is woken and shown, and its tab switched to when matched.
   * main finds the workspace again, fresh: a window names the conversation, never a folder.
   */
  ipcMain.handle('office:orca-reveal', async (e, id?: unknown): Promise<OrcaRevealResult> => {
    trustedLauncher(e);
    if (typeof id !== 'string' || id.length > 400 || isRemoteId(id)) return orcaLaunch.reveal();
    const s: Session | undefined = await bridge.call('detail', [id]).catch(() => undefined);
    const found: SleepingLookup = s
      ? await sleepingIn(s, true).catch((): SleepingLookup => ({ kind: 'none' }))
      : { kind: 'none' };
    if (found.kind === 'none') return orcaLaunch.reveal();
    return orcaLaunch.reveal({
      path: found.path,
      ...(found.kind === 'found' && { paneKey: found.paneKey }),
    });
  });
  /**
   * The card's main action (#342): whether this conversation's tab rests, or may rest, in a
   * sleeping Orca workspace (the whole duplicate check says so), with that workspace's name.
   * Read-only.
   */
  ipcMain.handle('office:orca-sleeping', async (e, id) => {
    trusted(e);
    if (typeof id !== 'string' || id.length > 400 || isRemoteId(id)) return null;
    const s: Session | undefined = await bridge.call('detail', [id]).catch(() => undefined);
    if (!s || s.remote) return null;
    const check = await duplicateCheck(s)(false).catch(() => null);
    return check ? sleepingWorkspace(check) : null;
  });
  // Live terminals are desktop-only: OfficeService.call is shared with the web preview.
  const identities = new Map<string, SessionIdentity>();
  /** Who these sessions are: one light read (no events) for all of those not known yet. */
  const identify = async (ids: string[]) => {
    const found = new Map<string, SessionIdentity>();
    const unknown: string[] = [];
    for (const id of ids) {
      if (isRemoteId(id)) continue;
      const known = identities.get(id);
      if (known) found.set(id, known);
      else if (id.length <= 400) unknown.push(id); // longer ones are no session's id
    }
    if (unknown.length)
      for (const known of (await bridge.call('identities', [unknown])) as SessionIdentity[]) {
        found.set(known.id, known);
        identities.set(known.id, known);
        if (identities.size > 500) identities.delete(identities.keys().next().value!);
      }
    return found;
  };
  const identity = async (id: unknown) => {
    if (typeof id !== 'string') throw new Error(m().desktop.badRequest);
    if (isRemoteId(id)) throw new Error(m().federation.readOnly);
    const known = (await identify([id])).get(id);
    if (!known) throw new Error(m().server.store.notFound);
    return known;
  };
  const live = async (known: SessionIdentity, fresh = false) => {
    const lookup = await typedTerminals[known.provider]?.(known.nativeId, fresh);
    return lookup?.kind === 'found' ? lookup.terminal : null;
  };
  /** Why `live` found no terminal, when the agent's records can tell (else the generic note). */
  const noTerminal = async (known: SessionIdentity) =>
    (known.provider === 'claude'
      ? await claudeNoTerminalReason(known.nativeId).catch(() => null)
      : null) ?? m().desktop.terminal.noTarget;
  const codex = (known: SessionIdentity, fresh = false) =>
    known.provider === 'codex'
      ? findCodexDestination(known.nativeId, known.sourcePath, { fresh })
      : null;
  /**
   * Its agent takes input now (#535: a session just woken from sleep): its adapter says how a
   * follow-up reaches it — its queue answers, or its box shows in a verified terminal as the
   * adapter reads it (`composerReady`). Only looked at, never typed into.
   */
  const inputReady = async (known: SessionIdentity) => {
    const composer = composerFor(known.provider);
    const how = composer.capabilities(null).delivery;
    if (how === 'queue') return !!(await codex(known, true));
    if (how !== 'terminal') return false;
    const terminal = await live(known, true);
    return !!terminal && composerReady(await previewTerminalDraft(terminal, composer));
  };
  /**
   * The conversation's Orca tab when no live agent process vouches for a terminal: a jump
   * destination only. Sending never uses it; it keeps requiring `live` or the Codex queue.
   */
  const orcaTab = (s: Session | undefined, fresh = false) =>
    s && !s.remote
      ? findOrcaTab(
          s,
          defaultTerminalDeps(),
          fresh,
          (delivery.latest?.sessions ?? []).filter((other) => !other.remote),
        ).catch(() => null)
      : null;
  const latestSession = (id: string) => delivery.latest?.sessions.find((s) => s.id === id);
  /**
   * The screen a live agent process vouches for. Only `none` (no live process, or every Codex
   * screen read and none shows the thread) lets the Orca tab stand in; `unknown` never does.
   */
  const screenOf = (
    known: SessionIdentity,
    fresh = false,
  ): Promise<TerminalLookup<{ host: TerminalHost }>> =>
    known.provider === 'codex'
      ? lookupCodexTerminal(known.nativeId, { fresh })
      : (typedTerminals[known.provider]?.(known.nativeId, fresh) ??
        Promise.resolve({ kind: 'none' }));
  const sendTargets = async (ids: unknown, focus = true) => {
    if (!Array.isArray(ids) || ids.length > 200 || ids.some((id) => typeof id !== 'string'))
      throw new Error(m().desktop.badRequest);
    const unique = [...new Set(ids as string[])];
    const found = await identify(unique).catch(() => new Map<string, SessionIdentity>());
    const wanted = new Set(unique);
    const sessions = new Map(
      (delivery.latest?.sessions ?? []).filter((s) => wanted.has(s.id)).map((s) => [s.id, s]),
    );
    const entries = await Promise.all(
      unique.map(async (id) => {
        try {
          const known = found.get(id);
          if (!known) return [id, null] as const;
          const unknown = { kind: 'unknown' } as const;
          // Nowhere live and no Orca tab to jump to, but asleep in the built-in terminal (or
          // woken a moment ago): a send wakes it there, or waits for it (#535). Only while
          // waking is possible (the built-in terminal on, screen content shown).
          const canWake = !!asleepSends && asleepSends.enabled() && !asleepSends.hidden();
          const asleep = () =>
            !!asleepSends?.recordFor(known.id) || !!asleepSends?.coming(known.id);
          const sleeping = () =>
            asleepTarget(composerFor(known.provider).capabilities(null).images);
          if (known.provider !== 'codex') {
            const lookup =
              (await typedTerminals[known.provider]?.(known.nativeId, false).catch(
                () => unknown,
              )) ?? ({ kind: 'none' } as const);
            if (lookup.kind === 'found')
              return [id, terminalTarget(lookup.terminal, composerFor(known.provider))] as const;
            // Not verified yet (a session just woken is still starting): kept as asleep while
            // it is on its way, so the card does not flicker to nowhere (#535).
            if (lookup.kind !== 'none')
              return [id, canWake && asleepSends?.coming(known.id) ? sleeping() : null] as const;
            const tab = await orcaTab(sessions.get(id));
            return [
              id,
              fallbackTarget({
                tab: tab ? orcaTabTarget(tab) : null,
                canWake,
                asleep,
                asleepTarget: sleeping,
              }),
            ] as const;
          }
          // Mobile only needs the message transport; terminal screen discovery can take
          // seconds and must not delay an already available Desktop/queue destination.
          if (!focus) {
            const thread = await codex(known);
            if (thread) return [id, codexDestinationTarget(thread)] as const;
            return [
              id,
              fallbackTarget({ tab: null, canWake, asleep, asleepTarget: sleeping }) ??
                codexDestinationTarget(thread),
            ] as const;
          }
          // A screen can be present even while the queue's loaded-thread lookup is unavailable.
          const [thread, screen] = await Promise.all([
            Promise.resolve(codex(known)).catch(() => null),
            lookupCodexTerminal(known.nativeId).catch(() => unknown),
          ]);
          // With no screen at all, its Orca tab can still be jumped to (the queue stays the send).
          const tab = screen.kind === 'none' ? await orcaTab(sessions.get(id)) : null;
          // Nowhere to send: its Orca tab to jump to first, else asleep (the same order as above).
          if (!thread && screen.kind === 'none') {
            const fallback = fallbackTarget({
              tab: tab ? codexDestinationTarget(null, tab) : null,
              canWake,
              asleep,
              asleepTarget: sleeping,
            });
            if (fallback) return [id, fallback] as const;
          }
          const host =
            screen.kind === 'found'
              ? screen.terminal.host
              : screen.kind === 'none'
                ? (tab ?? undefined)
                : undefined;
          return [id, codexDestinationTarget(thread, host)] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    );
    const remote = unique.filter(isRemoteId);
    const remoteTargets = remote.length ? await bridge.call('remote-targets', [remote]) : {};
    return { ...Object.fromEntries(entries), ...remoteTargets };
  };
  const projectConnections = async (cwd: string | null) => {
    const snapshot: Snapshot = await bridge.call('snapshot');
    const candidates = snapshot.sessions.filter(
      (s) =>
        !s.remote &&
        s.cwd &&
        cwd &&
        path.resolve(s.cwd) === path.resolve(cwd) &&
        !!hostLocators[s.provider],
    );
    const connections: NonNullable<import('../src/shared/types.js').TmuxResumeInfo['connections']> =
      [];
    const seenTmux = new Set<string>();
    for (const s of candidates) {
      const terminal = await hostLocators[s.provider]!(s.nativeId, true);
      if (terminal) {
        connections.push({ id: s.id, name: s.alias || s.title, label: hostName(terminal.host) });
        if (terminal.host.kind === 'tmux') seenTmux.add(terminal.host.label.split(':')[0]);
      }
    }
    if (cwd)
      connections.push(
        ...(await tmuxResume.connections(cwd)).filter((c) => !seenTmux.has(c.label)),
      );
    return connections;
  };
  // Adopt a launch name only once, after an exact native-session -> owned tmux pane match.
  // It is stored as the normal personal alias; later manual edits (including clearing) win.
  // The same match also tags the summoned tmux session with the conversation it runs, so its
  // resume, jump and the duplicate-launch check find that session by the conversation's id.
  // The tag follows whichever conversation the pane runs now (a pane can switch back and forth),
  // so it is re-checked every round; `adopt` writes only when it changed.
  // A launch elsewhere (Orca, Terminal, a copied command) knows its new conversation by the id
  // it chose (`launchedNames`): that name is adopted the same way, once, when it shows up.
  let naming = false;
  const named = new Set<string>();
  const nameLaunched = async () => {
    const now = Date.now();
    for (const [key, entry] of launchedNames) if (entry.until < now) launchedNames.delete(key);
    if (!launchedNames.size) return;
    const snapshot: Snapshot = await bridge.call('snapshot');
    for (const s of snapshot.sessions) {
      const key = `${s.provider}:${s.nativeId}`;
      const entry = launchedNames.get(key);
      if (!entry || s.remote) continue;
      launchedNames.delete(key);
      const current: Session = await bridge.call('detail', [s.id]);
      if (!current.alias) await bridge.call('patch', [s.id, { alias: entry.alias }]);
    }
  };
  const nameTimer = setInterval(async () => {
    if (naming) return;
    naming = true;
    try {
      await nameLaunched().catch(() => undefined);
      const folders = await tmuxResume.namedFolders();
      if (!folders.size) return;
      const snapshot: Snapshot = await bridge.call('snapshot');
      for (const s of snapshot.sessions.filter(
        (s) => !s.remote && s.cwd && folders.has(path.resolve(s.cwd)) && !!hostLocators[s.provider],
      )) {
        const terminal = await hostLocators[s.provider]!(s.nativeId, false);
        if (!terminal || terminal.host.kind !== 'tmux') continue;
        await tmuxResume.adopt(terminal.host, s.provider, s.nativeId).catch(() => false);
        if (named.has(s.id)) continue;
        const alias = await tmuxResume.aliasFor(terminal.host, s.id).catch(() => null);
        if (!alias) continue;
        const current: Session = await bridge.call('detail', [s.id]);
        if (!current.alias) await bridge.call('patch', [s.id, { alias }]);
        await tmuxResume.claimAlias(terminal.host, s.id);
        named.add(s.id);
      }
    } catch {
      /* A collector restart or disappearing terminal retries next time. */
    } finally {
      naming = false;
    }
  }, 10000);
  nameTimer.unref();
  app.once('before-quit', () => clearInterval(nameTimer));
  ipcMain.handle('office:terminals', (e, ids) => {
    trusted(e);
    return sendTargets(ids);
  });
  ipcMain.handle('office:jump', async (e, id): Promise<JumpResult> => {
    trustedLauncher(e);
    const known = await identity(id);
    // The message queue and the visible screen are separate destinations.
    const screen = await screenOf(known, true);
    const tab = screen.kind === 'none' ? await orcaTab(latestSession(known.id), true) : null;
    const terminal = screen.kind === 'found' ? screen.terminal : tab ? { host: tab } : null;
    if (!terminal) {
      // Its process lives but no terminal of it was verified (#376): go where it runs (the app
      // read from its process), never hand out a resume command that would start a second copy.
      const place =
        screen.kind === 'unknown' ? await runningPlace(known.provider, known.nativeId) : null;
      if (!place) return resume(known);
      try {
        const result = await reachHost(
          place,
          defaultTerminalDeps(),
          async () => (await orcaTab(latestSession(known.id), true)) ?? null,
        );
        if (result.action === 'focused') cards.afterJump(e.sender);
        return result;
      } catch (error) {
        if (error instanceof TerminalFocusError) throw new TerminalInputError(error.message);
        throw new Error(m().desktop.terminal.jumpFailed(hostPlaceName(place.host)));
      }
    }
    try {
      const text = await focusTerminal(terminal);
      // From the dock card, the terminal is where the person goes next.
      cards.afterJump(e.sender);
      return { action: 'focused', text };
    } catch (error) {
      if (error instanceof TerminalInputError) throw error;
      throw new Error(m().desktop.terminal.jumpFailed(hostName(terminal.host)));
    }
  });
  // The setting lives in the desktop profile, not in the shared preferences, so the web preview
  // can never turn it on. It is on by default; turning it back on always goes through a
  // native confirmation.
  ipcMain.handle('office:terminal-send', async (e, enable) => {
    trusted(e);
    if (typeof enable !== 'boolean') return terminalSendEnabled();
    // Already on (another window turned it on meanwhile): no second confirmation.
    if (enable && (await terminalSendEnabled())) return true;
    if (enable) {
      const owner = BrowserWindow.fromWebContents(e.sender);
      const t = m().desktop.terminal.confirm;
      const options: Electron.MessageBoxOptions = {
        type: 'warning',
        buttons: [t.enable, t.cancel],
        defaultId: 1,
        cancelId: 1,
        message: t.message,
        detail: t.detail,
      };
      const { response } = owner
        ? await dialog.showMessageBox(owner, options)
        : await dialog.showMessageBox(options);
      if (response !== 0) return terminalSendEnabled();
    }
    await writeFile(terminalSendFile(), JSON.stringify({ enabled: enable }), { mode: 0o600 });
    desktopSettingsChanged();
    return enable;
  });
  ipcMain.handle('office:inspect-draft', async (e, id) => {
    trusted(e);
    if (!(await terminalSendEnabled()) || isRemoteId(id)) return null;
    const known = await identity(id);
    const composer = composerFor(known.provider);
    if (composer.capabilities(null).delivery !== 'terminal') return null;
    const terminal = await live(known, true);
    return terminal ? inspectTerminalDraft(terminal, composer) : null;
  });
  // What the session's terminal input box holds, for the card's preview: read-only, from the
  // terminal verified as for a send, only while sending is on. Reads share a short cache in
  // terminals.ts, so several windows polling the same card cost one screen read.
  ipcMain.handle('office:composer-draft', async (e, id): Promise<ComposerDraftView> => {
    trusted(e);
    if (!(await terminalSendEnabled())) return { kind: 'unknown', reason: 'off' };
    if (typeof id !== 'string' || isRemoteId(id)) return { kind: 'unknown', reason: 'unsupported' };
    const known = await identity(id);
    const composer = composerFor(known.provider);
    // Each agent's adapter says whether its box is read and submitted from here at all.
    if (!composer.capabilities(null).canSubmitDraft)
      return { kind: 'unknown', reason: 'unsupported' };
    const terminal = await live(known);
    if (!terminal) return { kind: 'unknown', reason: 'no-terminal' };
    return previewTerminalDraft(terminal, composer);
  });
  // [Send as is]: Enter only, after main read the box again and found exactly `text` there.
  // [Send suggestion] (`suggestion`): Tab while the box holds only that suggestion, then Enter
  // only once it holds exactly `text` as typed.
  ipcMain.handle(
    'office:submit-draft',
    async (e, id, text, options): Promise<DraftSubmitResult> => {
      trusted(e);
      if (typeof text !== 'string' || text.length > 20000) throw new Error(m().desktop.badRequest);
      const suggestion =
        typeof options === 'object' &&
        options !== null &&
        (options as { suggestion?: unknown }).suggestion === true;
      if (!(await terminalSendEnabled())) throw new Error(m().desktop.terminal.enableFirst);
      const known = await identity(id);
      const composer = composerFor(known.provider);
      if (!composer.capabilities(null).canSubmitDraft)
        throw new Error(m().desktop.terminal.unsupportedAgent(composer.agent));
      const terminal = await live(known, true);
      if (!terminal) throw new Error(await noTerminal(known));
      try {
        return await submitTerminalDraft(terminal, text, undefined, {
          composer,
          allowed: terminalSendEnabled,
          suggestion,
        });
      } catch (error) {
        if (error instanceof TerminalInputError) throw error;
        // Enter may have gone in; a retry presses only while the box still holds the text.
        throw new Error(m().desktop.terminal.unconfirmed(hostName(terminal.host)));
      } finally {
        forgetTerminal(terminal.process.sessionId);
      }
    },
  );
  // The renderer hands over an image's bytes; main checks them and keeps the file. Only an
  // opaque id goes back: a send names ids, never paths.
  ipcMain.handle('office:attach-image', async (e, bytes) => {
    trusted(e);
    try {
      return await attachments().save(bytes);
    } catch (error) {
      if (error instanceof AttachmentError) throw error;
      throw new Error(m().desktop.badFile);
    }
  });
  // A thumbnail again, for a composer window that was recreated: bytes of this store's own
  // files only, by id. Never a path, never a file elsewhere.
  ipcMain.handle('office:attachment-preview', async (e, id) => {
    trusted(e);
    return attachments().preview(id);
  });
  const sendMessage = async (
    id: unknown,
    text: unknown,
    options?: {
      replaceDraft?: string;
      allowPartialDraft?: boolean;
      exactDraft?: boolean;
      images?: unknown;
    },
    /** Another device's authority, or what stops a notification's reply (#575): asked again last. */
    authorized?: () => Promise<void>,
    /**
     * The other device's request ended (#535), or the app is quitting (#575): a wake under way
     * sends nothing after it.
     */
    signal?: AbortSignal,
  ): Promise<SendResult> => {
    if (typeof text !== 'string' || text.length > 20000) throw new Error(m().desktop.badRequest);
    // Ids only, resolved to this app's own files; anything else refuses the send.
    const images = await attachments().resolveAll(options?.images);
    const replaceDraft: unknown = options?.replaceDraft;
    const allowPartialDraft: unknown = options?.allowPartialDraft;
    const exactDraft: unknown = options?.exactDraft;
    if (
      (options != null && typeof options !== 'object') ||
      (exactDraft !== undefined && typeof exactDraft !== 'boolean') ||
      (exactDraft === true && replaceDraft === undefined) ||
      (allowPartialDraft !== undefined && typeof allowPartialDraft !== 'boolean') ||
      (allowPartialDraft === true && replaceDraft === undefined) ||
      (replaceDraft !== undefined &&
        (typeof replaceDraft !== 'string' || replaceDraft.length > 20000))
    )
      throw new Error(m().desktop.badRequest);
    if (!(await terminalSendEnabled())) throw new Error(m().desktop.terminal.enableFirst);
    await authorized?.();
    /**
     * The last word before anything is typed (and again before Enter): another device's authority
     * still holds, and its request is still open (#535: a page that gave up, or a link that
     * dropped, gets nothing typed after it). Refused before typing: nothing sent (`blocked`).
     */
    const mayType = sendGate(
      authorized,
      signal,
      () => new TerminalInputError(m().desktop.terminal.wakeCancelled),
    );
    if (isRemoteId(id)) {
      if (images.length) throw new Error(m().desktop.terminal.imagesUnsupported);
      if (replaceDraft !== undefined) throw new Error(m().federation.remoteDraft);
      // Right before the other office dispatches: sending still on, then the request still
      // open (#536 review 9).
      return throughLastWord(
        afterLooking(
          terminalSendEnabled,
          () => new Error(m().desktop.terminal.enableFirst),
          mayType,
        ),
        (lastWord) => bridge.call('remote-send', [id, text, randomUUID()], lastWord),
      );
    }
    const known = await identity(id);
    // Each agent's adapter says how a follow-up reaches it: its queue (Codex, no composer
    // involved) or its terminal (the composer is read, and cleared only when confirmed).
    const composer = composerFor(known.provider);
    const delivery = composer.capabilities(null).delivery;
    if (delivery === 'none') throw new Error(m().desktop.terminal.unsupportedAgent(composer.agent));
    // Each adapter says whether images reach its agent at all (the Codex transports both do).
    if (images.length && !composer.capabilities(null).images)
      throw new Error(m().desktop.terminal.imagesUnsupported);
    /**
     * The usual send to where it runs now. `wake`: with nowhere to send, a conversation whose
     * built-in session sleeps is woken first and sent to once its agent takes input (#535).
     */
    /**
     * `guard` (a send after a wake, #535): its own conditions (deadline, screen hidden, built-in
     * terminal on, request still open), looked at again after these lookups and by the
     * transport right before typing and before Enter. Nothing is typed once they fail.
     */
    const deliver = async (
      wake: boolean,
      guard?: () => void,
      left?: () => number,
    ): Promise<SendResult> => {
      const thread = delivery === 'queue' ? await codex(known, true) : null;
      const terminal = delivery === 'terminal' ? await live(known, true) : null;
      guard?.();
      const lastWord = async () => {
        await mayType();
        guard?.();
      };
      /**
       * Every transport's last word (#536 review 10): sending still on (looked at first, it may
       * take a moment), then the request and the wake's own conditions. Off: nothing sent.
       */
      const lastLook = afterLooking(
        terminalSendEnabled,
        () =>
          Object.assign(new TerminalInputError(m().desktop.terminal.enableFirst), {
            nothingSent: true,
          }),
        lastWord,
      );
      // Where it runs now, else asleep (woken first), else being woken a moment ago (waited for).
      const route = sendRoute({
        live: !!thread || !!terminal,
        canWake: wake && !!asleepSends,
        asleep: () => !!asleepSends?.recordFor(known.id),
        coming: () => !!asleepSends?.coming(known.id),
        // Just woken, its process already seen: waited for until its input box is ready
        // (#536 review 9), only while a wake would be allowed (else sent as usual).
        // Only a wake under way or one that ended a moment ago: an asleep record still listed
        // beside a live session (resumed by other means) is sent to at once (#536 review 10).
        settling: () =>
          !!asleepSends &&
          asleepSends.enabled() &&
          !asleepSends.hidden() &&
          asleepSends.settling(known.id),
      });
      if (route === 'wake') return wakeThenDeliver(asleepSends!.recordFor(known.id) ?? null);
      if (route === 'wait') return wakeThenDeliver(null);
      if (route === 'none')
        throw new Error(
          delivery === 'queue' ? m().desktop.terminal.noTarget : await noTerminal(known),
        );
      if (thread)
        try {
          return {
            status: 'sent',
            message: await sendToCodex(thread, text, undefined, lastLook, images, left),
            ...(!codexRecordsRequest(thread, text, images) && { unrecorded: true }),
          };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            throw new Error(m().desktop.terminal.codexMissing);
          throw sendFailure(error, m().desktop.terminal.codexUnconfirmed);
        }
      const found = terminal!;
      try {
        return await sendToTerminal(found, text, undefined, {
          composer,
          replaceDraft,
          allowPartialDraft: allowPartialDraft === true,
          exactDraft: exactDraft === true,
          beforeSend: lastLook,
          // The main process writes the clipboard: no permission prompt, nothing in the renderer.
          backup: async (draft) => clipboard.writeText(draft),
          clipboardText: () => clipboard.readText(),
          images,
        });
      } catch (error) {
        // The text may already be in the terminal; never invite a blind resend.
        throw sendFailure(error, m().desktop.terminal.unconfirmed(hostName(found.host)));
      } finally {
        forgetTerminal(found.process.sessionId);
      }
    };
    /**
     * Wakes its asleep built-in session (same folder, conversation, queue and duplicate checks,
     * its own permission flag), or with none (`null`) waits for the wake of it under way; then
     * waits until its agent takes input (its adapter's own read of the box, or its queue) and
     * sends as usual. Nothing typed otherwise; the card keeps the text. A send from another
     * device (`authorized`) wakes it unattended (nothing asked on this Mac), all within its
     * request's time, and sends nothing once that request has ended (`signal`).
     */
    const wakeThenDeliver = async (asleep: SleptSession | null): Promise<SendResult> => {
      const t = m().desktop.terminal;
      const sends = asleepSends!;
      /** Why it stopped before anything was typed, said as the card shows it. */
      const said = (error: WakeSendError) => {
        const why = {
          hidden: t.wakeHidden,
          off: t.wakeOff,
          gone: t.wakeGone,
          cancelled: t.wakeCancelled,
          'not-ready': t.wakeNotReady,
          failed: t.wakeFailed(error.message),
        }[error.code];
        // Called off before its session started: nothing was woken, and why.
        return error.withdrawn ? t.wakeWithdrawn(t.withdrawnWhy[error.code]) : why;
      };
      /**
       * A refusal as the transports take it: refused before typing, nothing was sent
       * (`nothingSent`, blocked on another device); before Enter, the transport says the text is
       * in the box and was not submitted.
       */
      const refusal = (error: WakeSendError) =>
        Object.assign(new TerminalInputError(said(error)), { nothingSent: true });
      try {
        const sent = await wakeAndSend(asleep, {
          hidden: () => sends.hidden(),
          enabled: () => sends.enabled(),
          cancelled: () => !!signal?.aborted,
          stillAsleep: (record) => sends.stillAsleep(record),
          coming: () => sends.coming(known.id),
          waking: () => sends.waking(known.id),
          // The transport's own check first (the very one it runs): a send that could never go
          // wakes nothing. The Codex queue keeps its own rule.
          validate: () =>
            void (delivery === 'queue'
              ? cleanInput(text, { allowEmpty: images.length > 0 })
              : terminalText(text, composer, images)),
          wake: async (record, stillWanted) => {
            await authorized?.();
            return sends.wake(record, {
              ...(authorized && { unattended: true }),
              stillWanted,
            });
          },
          ready: () => inputReady(known),
          deliver: async (guard, left) => {
            await mayType();
            if (!(await terminalSendEnabled())) throw new TerminalInputError(t.enableFirst);
            return deliver(
              false,
              () => {
                try {
                  guard();
                } catch (error) {
                  throw error instanceof WakeSendError ? refusal(error) : error;
                }
              },
              left,
            );
          },
          wait: (ms) => new Promise((done) => setTimeout(done, ms)),
          ...(authorized && { totalMs: WAKE_SEND_UNATTENDED_MS }),
        });
        return sent.status === 'sent' ? { ...sent, message: t.wokeAndSent(sent.message) } : sent;
      } catch (error) {
        // Stopped before anything was typed: why. A failure of the send itself comes as is.
        if (!(error instanceof WakeSendError)) throw error;
        throw refusal(error);
      }
    };
    return deliver(true);
  };
  ipcMain.handle('office:send', (e, id, text, options) => {
    trusted(e);
    return sendMessage(id, text, options);
  });
  // Replying from a notification (#575): the very send above, with the screen lock, the settings
  // and an open dialog looked at again right before anything is typed.
  const replyShelf = new ReplyShelf(
    sleepFile(
      process.env.AGENT_OFFICE_DATA_DIR ?? app.getPath('userData'),
      'notification-replies.json',
    ),
  );
  const repliesKept = () => {
    for (const w of [main, ...cards.windows()])
      if (w && !w.isDestroyed()) w.webContents.send('office:kept-replies');
  };
  let screenLocked = false;
  powerMonitor.on('lock-screen', () => (screenLocked = true));
  powerMonitor.on('unlock-screen', () => (screenLocked = false));
  notifyReplies = new NotifyReplies({
    snapshot: () => delivery.latest,
    // The idle state too: the app may have started behind the lock screen.
    locked: () => screenLocked || powerMonitor.getSystemIdleState(60) === 'locked',
    sendEnabled: terminalSendEnabled,
    target: async (id) => (await sendTargets([id], false))[id] ?? null,
    send: (id, text, authorized, signal) => sendMessage(id, text, undefined, authorized, signal),
    read: (id) => bridge.call('readReplies', [id, Date.now()]),
    shelf: replyShelf,
    kept: repliesKept,
    say: (item, seen) => notifier.say(item, seen),
  });
  // Test runs type in a notification of a colleague no terminal runs, which gets no field.
  if (quiet || recordNotifications)
    (globalThis as { __agentOfficeNotifyReply?: unknown }).__agentOfficeNotifyReply = (
      id: string,
      text: string,
    ) => notifyReplies!.answer(id, text);
  ipcMain.handle('office:kept-replies', (e) => {
    trusted(e);
    // The big office shows the card it has open, in sight or not; a card window comes first.
    const open = cards.openCards();
    if (mainSelected && main && !main.isDestroyed())
      open.push({
        window: main.webContents.id,
        card: mainSelected,
        focused: main.isFocused(),
      });
    return notifyReplies!.handOut(e.sender.id, open);
  });
  ipcMain.handle('office:kept-reply-done', (e, key) => {
    trusted(e);
    if (typeof key === 'string') replyShelf.drop(key);
  });
  // Renames the agent's own session (#384): its rename command, typed as one line into its live
  // terminal by the same send as a follow-up. Local sessions only; the agent's adapter decides
  // the command and whether it is taken mid-turn (src/shared/session-rename.ts).
  ipcMain.handle('office:rename-session', async (e, id, title): Promise<SendResult> => {
    trusted(e);
    if (!(await terminalSendEnabled())) throw new Error(m().desktop.terminal.enableFirst);
    const known = await identity(id);
    let sessionId: string | undefined;
    try {
      return await renameSession(title, {
        composer: composerFor(known.provider),
        command: sessionRenameFor(known.provider),
        live: async () => {
          const terminal = await live(known, true);
          sessionId = terminal?.process.sessionId;
          return terminal;
        },
        noTerminal: () => noTerminal(known),
        send: (terminal, line, options) => sendToTerminal(terminal, line, undefined, options),
      });
    } finally {
      if (sessionId) forgetTerminal(sessionId);
    }
  });
  mobile = new MobileServer(app.getPath('userData'), path.join(root, 'dist'), {
    snapshot: () => bridge.call('snapshot'),
    detail: (id, page) => bridge.call('detail', [id, page]),
    targets: (ids) => sendTargets(ids, false),
    send: (id, text, authorized, signal) => sendMessage(id, text, undefined, authorized, signal),
    sendEnabled: terminalSendEnabled,
  });
  void mobile.restore();
  ipcMain.handle('office:mobile', (e, command) => {
    trusted(e);
    return mobile!.command(command);
  });

  // Answering a calling session's dialog by its own keys: desktop-only like sending, off until
  // the person agrees (a native confirmation, per kind), and checked against the screen. Which
  // agent and terminal is the adapter's business; nothing here depends on the provider.
  const asking = async (id: string) =>
    openRequest((await bridge.call('detail', [id])) as SessionDetail);
  const settingFor = (kind: InputRequest['kind']): keyof AnswerSettings =>
    kind === 'permission' ? 'permissions' : 'questions';
  const askAnswers = async (e: Electron.IpcMainInvokeEvent, which: keyof AnswerSettings) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const t = m().prompts.confirm;
    const options: Electron.MessageBoxOptions = {
      type: 'warning',
      buttons: [t.enable, t.cancel],
      defaultId: 1,
      cancelId: 1,
      message: t[which].message,
      detail: t[which].detail,
    };
    const endCardDialog = cards.dialog(e.sender);
    try {
      const { response } = win
        ? await dialog.showMessageBox(win, options)
        : await dialog.showMessageBox(options);
      return response === 0;
    } finally {
      endCardDialog();
    }
  };
  /**
   * Turns one setting on or off. Settings changes (from Settings and from a first answer) run
   * one at a time, each re-reading the file and writing back only its own field.
   */
  const changeSetting = (
    e: Electron.IpcMainInvokeEvent,
    which: keyof AnswerSettings,
    on: boolean,
  ): Promise<AnswerSettings> =>
    serially(async () => {
      if (on && (await answerSettings())[which] !== 'on' && !(await askAnswers(e, which)))
        return answerSettings();
      const next = { ...(await answerSettings()), [which]: on ? 'on' : 'off' };
      await writeFile(answerSettingsFile(), JSON.stringify(next), { mode: 0o600 });
      desktopSettingsChanged();
      return next;
    });
  ipcMain.handle('office:answer-settings', async (e, patch): Promise<AnswerSettings> => {
    trusted(e);
    if (patch == null) return answerSettings();
    if (typeof patch !== 'object') throw new Error(m().desktop.badRequest);
    let settings = await answerSettings();
    for (const key of ['questions', 'permissions'] as const) {
      const value: unknown = (patch as Record<string, unknown>)[key];
      if (value === undefined) continue;
      if (typeof value !== 'boolean') throw new Error(m().desktop.badRequest);
      settings = await changeSetting(e, key, value);
    }
    return settings;
  });
  ipcMain.handle('office:prompt', async (e, id): Promise<PromptView> => {
    trusted(e);
    const known = await identity(id);
    const adapter = promptsFor(known.provider);
    const open = await asking(known.id);
    const setting = open ? (await answerSettings())[settingFor(open.request.kind)] : 'unset';
    return inspectPrompt(adapter, open, await adapter.target(known, false), setting);
  });
  // Dialogs the sessions' own signals and screens agree are open (#537): the office shows them as
  // calling even while the agent's record says busy. Only terminals that give signals are read.
  const liveDialogs = new LiveDialogs({
    // No daemon: no session (null); a failed read throws (what was confirmed is kept a while).
    sessions: async () => (await builtinTerminals.sessions())?.sessions.map((s) => s.id) ?? [],
    signals: (session) => builtinTerminals.signals(session),
    adapters: () => PROVIDER_IDS.map((provider) => ({ provider, adapter: promptsFor(provider) })),
    conversation: async (provider, nativeId) => {
      const c = (delivery.latest?.sessions ?? []).find(
        (x) => !x.remote && x.provider === provider && x.nativeId === nativeId,
      );
      return c ? ((await identify([c.id])).get(c.id) ?? null) : null;
    },
    report: (list) => bridge.call('confirmedDialogs', [list]),
  });
  // A collector that failed or started again has none of it: the next look tells it again.
  bridge.on('failure', () => liveDialogs.forget());
  bridge.on('restarted', () => liveDialogs.forget());
  const dialogTimer = setInterval(() => void liveDialogs.look().catch(() => undefined), 1500);
  dialogTimer.unref();
  app.once('before-quit', () => clearInterval(dialogTimer));
  // Replies being written (desktop/live-replies.ts): listened to while they may be shown at all.
  const liveViews = new LiveReplyViews(liveReplies, (id) => {
    const c = (delivery.latest?.sessions ?? []).find((x) => x.id === id && !x.remote);
    return c ? { provider: c.provider, nativeId: c.nativeId } : null;
  });
  liveReplies.onChange = (provider, nativeId) => liveViews.changed(provider, nativeId);
  const followLive = () => {
    const p = delivery.latest?.preferences;
    if (p && builtinTerminals.supported)
      liveReplies.listen(p.liveReply !== false && !p.privacy && !p.paused);
  };
  followLive();
  bridge.on('snapshot', followLive);
  bridge.on('patch', followLive);
  // The collector is gone: nothing can be told open until it is back.
  bridge.on('failure', () => liveReplies.refresh());
  const liveTimer = setInterval(() => {
    followLive();
    if (!liveReplies.on) return;
    void builtinTerminals
      .sessions()
      .then((list) =>
        Promise.all(
          (list?.sessions ?? []).map(async ({ id, cwd, argv }) => {
            // No hook of ours in it (a shell, another agent, an older launch): nothing to read.
            if (!LIVE_REPLY_ADAPTERS.some((a) => a.launched(argv))) return { id, cwd, argv };
            // Its conversation may be another than it was launched with.
            const signals = await builtinTerminals.signals(id).catch(() => null);
            return { id, cwd, argv, nativeId: signals ? lastSignalled(signals) : undefined };
          }),
        ),
      )
      .then(
        (sessions) => liveReplies.alive(sessions),
        () => liveReplies.alive(null),
      );
  }, 1500);
  liveTimer.unref();
  app.once('before-quit', () => clearInterval(liveTimer));
  const liveWindows = new WeakSet<Electron.WebContents>();
  ipcMain.on('office:live-reply', (e, what, id) => {
    try {
      trusted(e);
    } catch {
      return;
    }
    if (typeof id !== 'string' || !id || id.length > 400) return;
    const page = e.sender;
    if (what === 'close') return liveViews.close(page.id, id);
    if (what !== 'open') return;
    if (!liveWindows.has(page)) {
      liveWindows.add(page);
      const viewer = page.id;
      page.once('destroyed', () => liveViews.forget(viewer));
      // A page that starts over opens what it shows again.
      page.on('did-start-navigation', (d) => {
        if (d.isMainFrame && !d.isSameDocument) liveViews.forget(viewer);
      });
    }
    liveViews.open(
      {
        id: page.id,
        send: (of, replies) => {
          if (!page.isDestroyed()) page.send('office:live-replies', of, replies);
        },
      },
      id,
    );
  });
  const answering = new Set<string>();
  ipcMain.handle('office:answer', async (e, id, choice): Promise<AnswerResult> => {
    trusted(e);
    if (choice == null || typeof choice !== 'object' || JSON.stringify(choice).length > 20000)
      throw new Error(m().desktop.badRequest);
    const t = m().prompts.result;
    const known = await identity(id);
    const adapter = promptsFor(known.provider);
    if (!adapter.answers('tmux').size && !adapter.answers('orca').size)
      throw new Error(t.unsupported(adapter.agent));
    const open = await asking(known.id);
    if (!open) throw new Error(t.notWaiting);
    if (answering.has(known.id)) throw new Error(t.busy);
    // Held from the confirmation on: a second click meanwhile is refused, never queued.
    answering.add(known.id);
    let target: PromptTarget | null = null;
    try {
      const which = settingFor(open.request.kind);
      if ((await answerSettings())[which] !== 'on') {
        // Not on yet (never asked, or turned off): this press asks natively, and agreeing turns
        // the kind on (kept in the desktop profile). Declining sends nothing and changes nothing.
        if ((await changeSetting(e, which, true))[which] !== 'on')
          return { status: 'cancelled', message: '' };
        // The dialog may have changed while the confirmation was open: the same call, or nothing.
        const again = await asking(known.id);
        if (!again || again.id !== open.id || again.callId !== open.callId)
          throw new TerminalInputError(t.changed);
      }
      target = await adapter.target(known, true);
      if (!target) throw new TerminalInputError(t.noTarget);
      return await answerRequest(adapter, open, target, choice);
    } catch (error) {
      if (surelyNotSent(error) || !target) throw error;
      // Keys may already be in the terminal; never invite a blind retry.
      throw new Error(t.unconfirmed(target.where));
    } finally {
      answering.delete(known.id);
      forgetTerminal(known.nativeId);
    }
  });
  ipcMain.handle('office:export', async (e, name, content) => {
    trusted(e);
    if (typeof content !== 'string' || content.length > 30000 || typeof name !== 'string')
      throw new Error(m().desktop.badFile);
    const win = BrowserWindow.fromWebContents(e.sender)!;
    const endCardDialog = cards.dialog(e.sender);
    let result: Electron.SaveDialogReturnValue;
    try {
      result = await dialog.showSaveDialog(win, {
        defaultPath: path.basename(name).replace(/[^\p{L}\p{N}._ -]/gu, '_'),
        filters: [{ name: 'Markdown', extensions: ['md'] }],
      });
    } finally {
      endCardDialog();
    }
    if (result.canceled || !result.filePath) return false;
    await writeFile(result.filePath, content, { mode: 0o600 });
    return true;
  });
}
/**
 * The desktop-only settings (terminal send, answering) live outside the shared snapshot; after
 * one changes, every app window re-reads them so a switch flipped in one window shows in all.
 */
function desktopSettingsChanged() {
  for (const w of [main, dock, settingsWindow, ...(cards?.windows() ?? [])])
    if (w && !w.isDestroyed()) w.webContents.send('office:desktop-settings');
}
const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";
const terminalSendFile = () => path.join(app.getPath('userData'), 'terminal-send.json');
let attachmentStore: AttachmentStore | undefined;
/** Images attached in the composer: `<userData>/attachments`, files this app wrote only. */
const attachments = () =>
  (attachmentStore ??= new AttachmentStore(path.join(app.getPath('userData'), 'attachments')));
/**
 * On unless the person turned it off: no file means the default (on), and the file records
 * their choice. A file that can't be read counts as off. Turning it back on asks for
 * confirmation again.
 */
async function terminalSendEnabled() {
  let saved: string;
  try {
    saved = await readFile(terminalSendFile(), 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT';
  }
  try {
    return JSON.parse(saved).enabled !== false;
  } catch {
    return false;
  }
}
const answerSettingsFile = () => path.join(app.getPath('userData'), 'answer-prompts.json');
/**
 * Never asked (no file, no value), on, or off. A file that cannot be read counts as off. Kept
 * in the desktop profile, never in the preferences the web preview shares.
 */
async function answerSettings(): Promise<AnswerSettings> {
  let text: string;
  try {
    text = await readFile(answerSettingsFile(), 'utf8');
  } catch (e) {
    const missing = (e as NodeJS.ErrnoException).code === 'ENOENT';
    return missing
      ? { questions: 'unset', permissions: 'unset' }
      : { questions: 'off', permissions: 'off' };
  }
  try {
    const saved = JSON.parse(text);
    return {
      questions: decodeSetting(saved?.questions),
      permissions: decodeSetting(saved?.permissions),
    };
  } catch {
    return { questions: 'off', permissions: 'off' };
  }
}
/** One settings change at a time (from Settings and from first answers alike). */
let settingsQueue: Promise<unknown> = Promise.resolve();
function serially<T>(change: () => Promise<T>): Promise<T> {
  const next = settingsQueue.then(change, change);
  settingsQueue = next.catch(() => undefined);
  return next;
}
async function resume(
  s: Pick<Session, 'provider' | 'nativeId'> & Partial<Pick<Session, 'sourcePath'>>,
): Promise<JumpResult> {
  if (s.provider === 'codex' && /^[\w-]+$/.test(s.nativeId)) {
    await shell.openExternal(`codex://threads/${s.nativeId}`);
    return { action: 'opened', text: m().desktop.codexOpened };
  }
  // A live background session is opened where it runs: `--resume` would start a second copy.
  const attach =
    s.provider === 'claude' ? await claudeAttachCommand(s.nativeId).catch(() => null) : null;
  if (attach) return { action: 'copy', text: attach };
  // A conversation the office only reads (an Antigravity app one): why, never a copy.
  const refusal = agentRefusal({ kind: 'resume', ...s });
  // Claude as before, whatever its id (a subagent's too); OpenClaw its session id to look up.
  if (s.provider === 'claude') {
    // A conversation of an extra Claude folder resumes in that folder.
    const { home } = inClaudeDir(s.provider, s);
    const prefix = home ? `CLAUDE_CONFIG_DIR=${shellQuote(home)} ` : '';
    return { action: 'copy', text: `${prefix}claude --resume ${shellQuote(s.nativeId)}` };
  }
  if (s.provider === 'openclaw')
    return { action: 'copy', text: m().desktop.openclawSession(s.nativeId) };
  if (refusal) throw new Error(refusal);
  // An agy already running it where the office cannot go (Terminal.app, two copies): a resume
  // command would start one more, so the person is told where it is instead.
  if (
    s.provider === 'antigravity' &&
    (await agyRunning(s.nativeId, { fresh: true })).kind === 'found'
  )
    throw new Error(m().launch.antigravityRunning);
  // Otherwise the command that resumes it, in the agent's own words, its id quoted.
  const words = agentWords({ kind: 'resume', provider: s.provider, nativeId: s.nativeId }).args;
  return {
    action: 'copy',
    text: [agentBin(s.provider), ...words.map((w) => (w === s.nativeId ? shellQuote(w) : w))].join(
      ' ',
    ),
  };
}
app.on('activate', () => showMain());
/** The collector has stopped (or timed out): quitting may go on. */
let collectorClosed = false;
/** A stop is in flight: repeated quit requests (a second ⌘Q, tray Quit) wait for it too. */
let collectorClosing = false;
app.on('before-quit', (event) => {
  quitting = true;
  if (collectorClosed || !bridge) return;
  // Let the collector finish its pass and write what it staged, then quit for real.
  event.preventDefault();
  if (collectorClosing) return;
  collectorClosing = true;
  void (async () => {
    // A reply from a notification on its way gets a moment too (#575).
    await Promise.all([notifyReplies?.close(), mobile?.close()]);
    await bridge.close();
    // The pinned cards written down on the way out (`CardWindows.dispose`) are on disk.
    // So is the dock's pin, pressed just before (`saveDockPrefs`).
    await Promise.all([cards?.flushed(), dockSaved()]);
  })().finally(() => {
    collectorClosed = true;
    app.quit();
  });
});
app.on('window-all-closed', () => {
  if (quitting) app.quit();
});
