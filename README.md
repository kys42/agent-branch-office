<div align="center">

<img src="public/abo-desk.png" width="180" alt="ABO" />

# Agent Branch Office

Your coding agents have a branch office. It’s on your desktop.

[한국어](README.ko.md) · [Homepage](https://kys42.github.io/agent-branch-office/) · [Try the sample office](https://kys42.github.io/agent-branch-office/demo/?demo&lang=en) · [Everyday feature list](#more-things-i-built-for-everyday-use)

</div>

[![A desktop pet unfolds into the team’s desks above an editor. Sample sessions.](docs/images/en/desktop.gif)](https://kys42.github.io/agent-branch-office/#desk-modes)

Claude Code, Codex, OpenClaw and Antigravity sessions share desks by project and Git branch. Keep browsing while they work. Click a coworker to read a question, send a reply or open its terminal.

## Get the desktop preview

The current preview installer uses the original **Agent Office** name.

| Computer | Download | Install |
| --- | --- | --- |
| macOS · Apple Silicon | [Signed and notarized DMG](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg) | Drag Agent Office to Applications. |
| Windows · x64 | [Portable ZIP · unsigned](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-Windows-x64-a32ca77.zip) | Extract the whole folder, then open `Agent Office.exe`. |

[Release notes & SHA-256 checksums](https://github.com/kys42/agent-branch-office/releases/tag/v0.1.0-preview.1) · [Windows feature support](docs/development/WINDOWS.md) · [Watch the 28-second desktop highlights](https://kys42.github.io/agent-branch-office/assets/showcase/desktop-highlights-en.mp4)

## From one desktop pet to a whole office

Open **Guide** on your first launch, or enter the sample office above. Click the pet to unfold the team, then click a desk to open its work card. The tour below uses sample sessions.

<table>
  <tr>
    <td width="24%" align="center" valign="middle">
      <img src="docs/images/en/desk-pet.png" alt="Desk pet" /><br/>
      <sub><b>Desk pet</b><br/>waits in a corner and turns into whoever has news</sub>
    </td>
    <td width="76%" valign="middle">
      <img src="docs/images/en/desk-row.png" alt="Desk row" /><br/>
      <sub><b>Desk row</b> — one click and the whole team rolls out along the bottom of your screen, at real size.</sub><br/><br/>
      <img src="docs/images/en/desk-floor.png" alt="Floor desks" /><br/>
      <sub><b>Floor desks</b> — even lower: just the desks standing on the screen edge, zones as flags.</sub>
    </td>
  </tr>
</table>

**Tiny mode** shrinks the desks while you read or code. Drag a project flag to move its team together. An incoming request lands as a stack of papers, long-running work heats up and a finished reply leaves a dot until you check in. [Try the desktop modes](https://kys42.github.io/agent-branch-office/#desk-modes)

[![Miniature desks on the sample desktop. Click to try the interactive modes.](website/assets/showcase/tiny-en.webp)](https://kys42.github.io/agent-branch-office/#desk-modes)

## Inside the office

Projects occupy floor zones. Sessions on the same branch or worktree share desks, and active helpers sit beside their parent. Switch to the list to find the most recent activity. Idle coworkers move to the lounge and archive on the schedule you choose.

![Open a teammate’s work card and find another session with the command palette.](docs/images/en/hero.gif)

| Find a session with the command palette | Off-duty coworkers in the lounge |
| --- | --- |
| ![Find a session with the command palette](docs/images/en/palette.png) | ![Off-duty coworkers in the lounge](docs/images/en/lounge.png) |

| Reply in the coworker’s popup | Return to the built-in terminal |
| --- | --- |
| ![Reply in the coworker’s popup](website/assets/showcase/chat-en.webp) | ![Return to the built-in terminal](website/assets/showcase/terminal-en.webp) |

## Pick up where you left off

| When you want to… | In the office |
| --- | --- |
| Answer the teammate waiting on you | Open the desk’s popup. Read your request, progress and final answer separately. Drafts stay with each session. [Try popup chat](https://kys42.github.io/agent-branch-office/#popup-chat) |
| Get back to a running process | Start a supported CLI in the experimental built-in terminal on macOS or Linux, hide the window and reattach later. Jump to a verified Orca tab or tmux pane for an existing session. [Terminal support](docs/development/TERMINAL.md) |
| Hand work to another agent | Search Memory across providers, bookmark a reply, add a decision note and export a Markdown handoff. MCP clients can search the same index. [MCP setup](docs/development/MCP.md) |
| Review what changed | Open the session’s artifacts, PRs or issues. Check its worktree, token usage and estimated cost. Account limits and renewal times appear when the provider reports them. [Usage and workspace](docs/development/USAGE-AND-WORKSPACE.md) |
| Check in from another device | Pair offices over a trusted network. Remote follow-ups require send permission on the owning office. The optional mobile web view also works with the Android client. [Multiple offices](docs/development/MULTI-OFFICE.md) · [Mobile web](docs/development/MOBILE-WEB.md) |

[Product feature guide (Korean)](docs/FEATURES.ko.md) · [Interactive desktop](https://kys42.github.io/agent-branch-office/#desk-2)

## More things I built for everyday use

**Remember yesterday’s work**

- **Memory search** — Look up a phrase across providers, even if you forget which agent said it.
- **Bookmarks and notes** — Save an answer alongside the reason for a decision or the next thing to check.
- **Session briefs** — Read a short recap of recent requests and replies beside the work card. This opt-in beta uses the CLI you choose.
- **Handoffs** — Select several messages for another coworker’s draft, or export notes and supporting evidence as Markdown.
- **Outputs** — Find generated documents, pages and images. Open Markdown in the reader or inspect HTML with scripts restricted.
- **GitHub cards and activity** — Check linked PR and issue titles and states, then follow requests and replies across teammates in chronological order.

**Spend less time switching windows**

- **Popup replies and saved drafts** — Reply to the same session from its desk. Each coworker keeps unfinished text when you close the popup.
- **Built-in terminal manager** — Find terminals by project. Use the manager’s + button to launch an agent or an empty terminal. After a host restart, previous entries appear asleep.
- **External terminals** — Jump back to a supported Orca tab or tmux pane. Start, resume or fork supported sessions from the launch sheet.
- **Keyboard navigation** — Switch coworkers even in small modes, find projects and sessions in the command palette, or press <kbd>?</kbd> for shortcuts.
- **MCP access** — Give another agent read-only search over the local office index and let it pick up a handoff.
- **Remote offices and mobile** — Connect a coworker on another computer and send follow-ups when that office permits it. Check in from mobile web or Android.

**Keep the office open all day**

- **Usage limits and cost rankings** — Check reported Claude and Codex allowances and reset times. Rank sessions by token usage or estimated cost.
- **Monorepo zones and Git context** — Group teams by folder, worktree or branch pattern. See the recorded branch alongside the current checkout.
- **Pin, hide and clock out** — Keep a familiar coworker at their desk, hide another until their next conversation, or set when quiet sessions move to the lounge and archive.
- **Coworker wardrobe** — Give sessions distinctive skins and colors so you can recognize a regular even in tiny mode.
- **Screen sharing and collection controls** — Mask names and content during a presentation. Choose which projects and providers the collector can read.

## How it works

Provider adapters read local session records. A worker normalizes their events into a shared SQLite index. The office, popups and search use that same session identity, so a continued conversation keeps its desk. MCP opens the index read-only. [Architecture](docs/development/ARCHITECTURE.md) · [Collector and reference modules](docs/development/SESSION-INGESTION.md)

## Where the data goes

The desktop collector reads local session records and indexes them in SQLite. The browser demo uses sample sessions. Optional features make their own connections: Claude usage checks contact Anthropic, GitHub cards use your existing `gh` login, and multi-office sharing connects the peers you configure. The **session brief (beta, off by default)** sends recent messages of your sessions to the provider of the CLI you pick (Claude Code or Codex, with your existing login) to write a short brief of each; tool output is not sent. You can pause a provider or exclude a project in Settings.

The MCP server exposes read-only search, session details, bookmarks and handoffs over that same local index. Terminal replies and remote sharing have separate controls. [MCP setup](docs/development/MCP.md) · [Terminal support](docs/development/TERMINAL.md) · [Connect offices](docs/development/MULTI-OFFICE.md)

### Search from an agent or check in from your phone

An MCP client can locate a session with `office_search`, read its evidence with `office_get_session`, then use `office_prepare_handoff` to prepare a handoff at that revision. [Claude Code and Codex configuration examples](docs/development/MCP.md)

On your computer, enable mobile web. Open the displayed address on your phone over the same network or a connected tailnet and enter the access code. Desktop-to-desktop office pairing has its own setup and permissions. [Mobile access](docs/development/MOBILE-WEB.md) · [Office pairing](docs/development/MULTI-OFFICE.md)

<a id="build"></a>

## Build from source

Use Node.js 24 or later. Open the app once to collect your local sessions.

```bash
git clone https://github.com/kys42/agent-branch-office.git
cd agent-branch-office
npm ci
npm run build
npm start
```

For a UI-only preview, run `npx vite --host 127.0.0.1` and open [the local sample office](http://127.0.0.1:5173/?demo&lang=en). Use `npm run dev` when you want to run the local collector alongside the UI.

### Development checks

Run the checks from the repository root. UI tests use Playwright headlessly. Desktop window smoke tests run in CI. English and Korean copy live in [typed language catalogs](src/shared/i18n/locales).

```bash
npm run typecheck
npm test
npx playwright install chromium
npm run test:ui
```

[Architecture](docs/development/ARCHITECTURE.md) · [Session ingestion](docs/development/SESSION-INGESTION.md) · [Status policy](docs/golden/STATUS-POLICY.md) · [macOS signing and packaging](docs/development/MACOS-RELEASE.md) · [All documentation](docs/README.md)

**License** · [PolyForm Noncommercial 1.0.0](LICENSE.md). Source is available for noncommercial use. Bundled third-party materials retain [their own licenses](THIRD_PARTY_NOTICES.md).
