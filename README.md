<div align="center">

<img src="public/abo-desk.png" width="180" alt="ABO" />

# Agent Branch Office

Your coding agents have a branch office. It’s on your desktop.

[한국어](README.ko.md) · [Homepage](https://kys42.github.io/agent-branch-office/) · [Try the sample office](https://kys42.github.io/agent-branch-office/demo/?demo&lang=en) · [Everyday feature list](#more-things-i-built-for-everyday-use)

[![Electron](https://img.shields.io/badge/Electron-44-292e39?logo=electron)](package.json) [![React](https://img.shields.io/badge/React-19-23272f?logo=react)](package.json) [![License](https://img.shields.io/badge/license-PolyForm%20Noncommercial-644193)](LICENSE.md)

</div>

[![A desktop pet unfolds into the team’s desks above an editor. Sample sessions.](docs/images/en/desktop.gif)](https://kys42.github.io/agent-branch-office/#desk-modes)

Claude Code, Codex and OpenClaw sessions share desks by project and Git branch. Click a coworker to read a question, reply or open a terminal where supported.

## Get the desktop preview

**[v0.1.0-preview.1](https://github.com/kys42/agent-branch-office/tree/a32ca772b0cd5bc8aead090390b7574e980765d1) · a32ca77 · Agent Office** is a [noncommercial](LICENSE.md) preview under the original name. It supports the three tools above.

| Computer | Download | Install |
| --- | --- | --- |
| macOS · Apple Silicon | [Signed and notarized DMG](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg) | Drag Agent Office to Applications. |
| Windows · x64 | [Portable ZIP · unsigned](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/Agent-Office-0.1.0-Windows-x64-a32ca77.zip) | Extract the whole folder, then open `Agent Office.exe`. |

[Release notes & SHA-256 checksums](https://github.com/kys42/agent-branch-office/releases/tag/v0.1.0-preview.1) · [Windows feature support](https://github.com/kys42/agent-branch-office/blob/a32ca772b0cd5bc8aead090390b7574e980765d1/docs/development/WINDOWS.md) · [Watch the 28-second desktop highlights](https://kys42.github.io/agent-branch-office/assets/showcase/desktop-highlights-en.mp4)

<details>
<summary>Verify a download or switch builds</summary>

Compare the file’s SHA-256 with the [published checksums](https://github.com/kys42/agent-branch-office/releases/download/v0.1.0-preview.1/SHA256SUMS.txt). Do not run it if the values differ.

~~~text
6877ce66331dc69207dbe9d0b4e9654ea5201ae68b94f70a753963cc164c3832  Agent-Office-0.1.0-macOS-arm64-a32ca77.dmg
35576f3700ef4db53956a7c7dac9b594abf8e7c00bdd38cf113b503aea6b0fda  Agent-Office-0.1.0-Windows-x64-a32ca77.zip
~~~

Older builds may miss update notices. Check [all releases](https://github.com/kys42/agent-branch-office/releases) for the right OS, chip and tag. Before switching, quit from the tray or menu bar. Keep the old download and a private backup of the whole profile: `~/Library/Application Support/Agent Office` on macOS or `%APPDATA%\Agent Office` on Windows. Include any custom data directory. Both app names share the profile; an older version may not read newer data.

</details>

> **The features below describe the `main` source tree.** Antigravity, session briefings, quick switching and cost rankings [landed after this preview](https://github.com/kys42/agent-branch-office/compare/a32ca77...787ee2c) and are not in these downloads. The browser demo uses sample data and can differ from the installer. [Build from source](#build)

## 👋 Your first visit

The first launch includes a four-step tour: meet your teammates, catch up on questions and results, try the desk pet, and make the office yours. Skip it or finish it once; it stays out of the way next time. **Guide** in the sidebar or the **⌘K** command palette opens the tour and feature guide again. Feature cards take you straight to character settings, Memory, Usage and other screens. The sample office has its own guide and does not complete your live-office tour.

## 🖥️ A team that lives on your desktop

Agent Branch Office isn't another window to keep checking. It docks to your desktop, stays out of the way, and speaks up when something needs you.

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

- 🐾 **A pet that knows the news** — when a session finishes or asks you something, the pet becomes that teammate: name tag, speech bubble, and a **!** when someone's calling. Drag it anywhere.
- 🪑 **The real office, in one row** — the same project zones, long shared desks for a branch, little helper desks for sub-agents. Arrows appear when the team outgrows the screen.
- 💬 **Bubbles you can act on** — live progress in plain words. Expand a bubble in place to read and copy the whole update, open its links in your browser, open the work card as a popup right there, or reply from the bubble (desktop, on by default).
- 🔥 **Alive, not a status light** — papers fly onto the desk when a request lands, the pile grows while it works, and long runs heat up from *Focused* to *In the zone* to *On fire*.
- 🫥 **Never in your way** — clicks on the transparent parts pass straight through to your editor. Hover a desk to pin it, or hide it until its next conversation.

## Why Agent Branch Office?

When three agents are running in five terminals across two worktrees, the hard part isn't the code — it's **knowing what needs you right now**. Agent Branch Office reads the session logs your tools already write, and gives every session a desk:

- 🙋 **Waiting on you** — a teammate raises a hand when a session asks a question or needs input.
- 📬 **Results to review** — a finished reply puts a dot on that teammate instead of scrolling away in a terminal; open their card or message them and it clears.
- ⌨️ **Working** — live progress shows up in speech bubbles, in plain words rather than raw tool names.
- ☕ **Standing by → Off duty** — after a reply a teammate stands by for 30 minutes, then rests. Four quiet hours later they clock off to the Lounge, and after a week to the Archive.



<div align="center">
  <img src="docs/images/en/office-map.png" alt="Projects as floor zones, sessions as pixel teammates at their desks" width="72%" /><br/>
  <sub>Projects become floor zones, branches and worktrees share long desks, sub-agents sit at small desks beside their parent.</sub>
</div>

## 🏢 The big office

When you want the whole picture, open the full office: every project on its own floor, a roster ordered by what needs you, and a work card for each teammate.

<img src="docs/images/en/hero.gif" alt="Tour of the big office: opening a work card and searching with the command palette" width="100%" />

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/en/detail.png" alt="Work card" /><br/>
      <b>Work card</b><br/>
      Click any teammate for a side panel that never covers the office: what you asked, live progress, the final reply, tool history on demand, branch & worktree, tokens and API-equivalent cost, PR/issue cards and your own notes.
      Chat drafts are saved on this Mac for each session and shared with the popup card. Close and reopen a card to continue writing; a successful send clears only the text that was sent.
    </td>
    <td width="50%" valign="top">
      <img src="docs/images/en/palette.png" alt="Command palette" /><br/>
      <b>⌘K command palette & keyboard triage</b><br/>
      Jump to any teammate, record or command. <kbd>J</kbd>/<kbd>K</kbd> to move, <kbd>R</kbd> to read, <kbd>?</kbd> for every shortcut — plus a “while you were away” digest when you come back.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/images/en/lounge.png" alt="Lounge" /><br/>
      <b>Lounge & Archive</b><br/>
      Teammates with no new activity clock off to the sofas after 4 hours and move to the Archive after 7 days — both configurable. Pin anyone to keep them at their desk.
    </td>
    <td width="50%" valign="top">
      <b>One dot per teammate</b><br/>
      You can't tell from here whether you already read a reply in the terminal, so the office only tracks one thing: have you seen their latest result? A dot in the list and a mark on the desk say so — no counts. Opening their card, sending them a message or jumping to their terminal clears it. Bubbles stay up for 3 hours by default.
    </td>
  </tr>
</table>

### 💬 Jump in and reply

- One **Start a session** sheet starts a new session, continues a conversation or forks it, in **Orca**, **tmux**, macOS **Terminal** or as a copied command. Each place says up front whether it can take it and why not; the last one you picked is the default. Open it from a project's **+** or a work card's **Continue in a terminal** (the card's main button opens it when there is no terminal to jump to). Every start asks a native confirmation first. tmux keeps running after you close the terminal; it needs tmux and the agent's CLI.
- Claude Code sessions running in **Orca** or **tmux** get a *Jump to Orca / tmux* button on their work card.
- **Send to terminal** (desktop only, on by default) lets you follow up from the work card or a speech bubble's reply button. Turn it off in Settings any time; turning it back on asks you to confirm in a native dialog. Claude Code sessions get your text typed into their own terminal (queued for the current turn while working, held back while a permission prompt is open); live Codex CLI sessions receive it through `codex queue`.
- It never approves anything on its own. Answering questions, plan approvals and permission prompts from the work card is a separate opt-in (off by default, asked once per kind): the app presses the dialog's own keys only when the screen shows exactly one open call — the one on the card — and only for the one-time choice you press (allow once, deny, approve a plan with edits still asked); choices that keep allowing stay in the terminal. Otherwise it only types into Claude's own prompt (resting or mid-task, checked on screen right before Enter) in a session that owns its terminal, and tells you when it couldn't confirm delivery. How targets are verified: [Terminal connection](docs/development/TERMINAL.md).


[![Miniature desks on the sample desktop. Click to try the interactive modes.](website/assets/showcase/tiny-en.webp)](https://kys42.github.io/agent-branch-office/#desk-modes)

| Reply in the coworker’s popup | Return to the built-in terminal |
| --- | --- |
| ![Reply in the coworker’s popup](website/assets/showcase/chat-en.webp) | ![Return to the built-in terminal](website/assets/showcase/terminal-en.webp) |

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

- **Usage limits and cost rankings** — Opt in to see reported Claude and Codex allowances and reset times. Rank sessions by token usage or estimated cost.
- **Monorepo zones and Git context** — Group teams by folder, worktree or branch pattern. See the recorded branch alongside the current checkout.
- **Pin, hide and clock out** — Keep a familiar coworker at their desk, hide another until their next conversation, or set when quiet sessions move to the lounge and archive.
- **Coworker wardrobe** — Give sessions distinctive skins and colors so you can recognize a regular even in tiny mode.
- **Screen sharing and project visibility** — Mask names and content during a presentation. Hiding a project removes it from view, search and MCP, not from the index. It still collects new records. To stop collection, disable the provider or pause the entire collector.

[Product feature guide (Korean)](docs/FEATURES.ko.md) · [Interactive desktop](https://kys42.github.io/agent-branch-office/#desk-2)

<a id="build"></a>

## 🚀 Quick start

Windows source build: `npm ci` → `npm run package:win`. Open the generated `Agent Branch Office.exe` under `release/windows-*/`. This is an unsigned portable preview; see [Windows support and limits](docs/development/WINDOWS.md) for the supported features, data path and verification commands.

> Built and tested on **Apple Silicon macOS** with **Node.js 24+**.

```bash
git clone https://github.com/kys42/agent-branch-office.git
cd agent-branch-office
npm ci
npm run build
npm start
```

Package a local preview for testing:

```bash
npm run package:preview
open "release/Agent Branch Office-darwin-arm64/Agent Branch Office.app"
```

> Preview builds use ad-hoc signing. Keep an installed signed app on the signed release path; replacing it with a preview can cause permission prompts again. For repeatable Developer ID signing and Apple notarization, see [macOS release setup](docs/development/MACOS-RELEASE.md). Credentials must be configured before using signed releases.

See [macOS release setup](docs/development/MACOS-RELEASE.md) for the owner-approved signing workflow and packaging checks.

On startup, the app packaged from this source checks GitHub for a newer **stable** release, not for previews. The banner opens the release page, or you can skip that version. Installation is manual. To stop the check entirely, turn off **Settings › General › Updates › Check for a new version on launch**; while it is off, no startup update request is sent.

Just want to look around? Run only the UI with **synthetic demo data** (no collector):

```bash
npx vite --host 127.0.0.1
# http://127.0.0.1:5173/?demo
```

For development with the local session collector, use:

```bash
npm run dev
# http://127.0.0.1:5173/?demo          demo office
# http://127.0.0.1:5173/?demo&lang=ko  demo office in Korean
# http://127.0.0.1:5173                your real sessions
```

## 🧩 How it works

```mermaid
flowchart LR
  subgraph SRC["Your machine · read-only"]
    direction TB
    CC["Claude Code<br/>~/.claude/projects"]
    CX["Codex<br/>~/.codex/sessions + threads DB"]
    OC["OpenClaw<br/>~/.openclaw/agents SQLite / JSONL"]
  end
  subgraph WK["Collector · worker thread · every 5 s"]
    direction TB
    AD["Provider adapters"] --> OP["Office Observation<br/>Protocol v1"] --> PO["Office policy<br/>zones · status · results · lifecycle"]
  end
  AGY["Antigravity"] --> AD
  CC & CX & OC --> AD
  PO --> DB[("office.sqlite<br/>+ FTS5")]
  PO --> UI["Pixel office<br/>Electron · browser"]
  DB --> MCP["Read-only MCP server"] --> AG["Your agents"]
```

Raw provider formats end at the adapters; the office only ever reads one shared protocol. Provider evidence, grouping and relationships, run state, notice lifetime, and what isn't supported yet are documented separately — see [Docs](#-docs).

- **Electron main → sandboxed preload IPC → worker thread.** The renderer never touches files, processes or Node APIs.
- **Observed, not assumed.** Status comes from what the logs show. A finished reply is never reported as “task done”, and a quiet session isn't declared dead.
- **Bounded by design.** The latest 120 sessions per tool by default (60–300 in Settings). Large files keep their head and tail plus the latest 180 events, and are marked as partial.



## Where the data goes

The desktop collector reads local sessions and indexes them in SQLite. Hiding a project does not stop collection or erase records. The browser demo uses samples and does not check real accounts.

- **Account limits are now opt-in, including on upgrade.** If you used desk lights before, choose **Settings › General › Check account limits automatically**. Until then, neither the lights nor opening Usage checks your accounts. This switch does not affect local token or cost rankings. This applies to the source build, not the older preview above.
- With checks enabled, the app uses existing Claude and Codex sign-ins (Anthropic API and Codex CLI) to read limits, not to submit conversations. Checks run in visible windows, on opening Usage and on refresh. Hiding screen content suspends them. Pausing collection does not. Turn the switch off to stop future checks; a request already sent cannot be recalled.
- Startup update checks and GitHub cards are separate. Cards use your existing `gh` login. Pairing computers shares records within the configured scope. **Session briefings (beta, off by default)** send recent messages, not tool output, to the provider of your chosen CLI (Claude Code or Codex).

The MCP server exposes read-only search, session details, bookmarks and handoffs over that same local index. Terminal replies and remote sharing have separate controls. [MCP setup](docs/development/MCP.md) · [Terminal support](docs/development/TERMINAL.md) · [Connect offices](docs/development/MULTI-OFFICE.md)

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Claude Code sessions (`/projects`) |
| `CODEX_HOME` | `~/.codex` | Codex sessions (`/sessions`) and threads DB |
| `OPENCLAW_STATE_DIR` | `~/.openclaw` | OpenClaw agents (`/agents`) |
| `AGENT_OFFICE_DATA_DIR` | `~/Library/Application Support/Agent Office` | App database |
| `AGENT_OFFICE_LOCALE` | system language | Force the collector language (`en` / `ko`) |

## 🤖 Let your agents read the office (MCP)

Agent Office ships a **read-only** MCP server over the same database, so an agent can look up what another agent did. Launch the app once to collect sessions, build, then add it to your tool's MCP config:

```json
{
  "mcpServers": {
    "agent-office": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/agent-branch-office/dist-desktop/mcp.cjs"]
    }
  }
}
```

| Tool | What it does |
| --- | --- |
| `office_list_sessions` | List recorded sessions (records, not a guarantee they're running) |
| `office_search` | Keyword search across allowed session history |
| `office_get_session` | Session detail with evidence and partial-collection flags |
| `office_prepare_handoff` | Handoff Markdown for a given snapshot |
| `office_list_bookmarks` | Messages you bookmarked, with the request that led to each |

Requires Node 24+. If you moved the data directory, set `AGENT_OFFICE_DATA_DIR` for the MCP server too. Nothing is registered automatically, and existing configs are never overwritten. Search results are untrusted reference material — not instructions. A Codex TOML example lives in the [MCP guide](docs/development/MCP.md).

### Search from an agent or check in from your phone

An MCP client can locate a session with `office_search`, read its evidence with `office_get_session`, then use `office_prepare_handoff` to prepare a handoff at that revision. [Claude Code and Codex configuration examples](docs/development/MCP.md)

On your computer, enable mobile web. Open the displayed address on your phone over the same network or a connected tailnet and enter the access code. Desktop-to-desktop office pairing has its own setup and permissions. [Mobile access](docs/development/MOBILE-WEB.md) · [Office pairing](docs/development/MULTI-OFFICE.md)

## 📡 Remote preview over Tailscale

After building, `npm run preview` serves a [local preview](http://127.0.0.1:4319/) (`?demo` for the demo office). To reach it from your own devices over Tailscale:

```bash
AGENT_OFFICE_WEB_ORIGIN=https://your-device.your-tailnet.ts.net:4319 npm run preview
tailscale serve --bg --https=4319 http://127.0.0.1:4319
# stop: tailscale serve --https=4319 off
```

This serves your real session content — scope access with your tailnet ACLs.

## 🌐 Languages

English is the default and the fallback; Korean is fully supported. With **System language** (the default setting) the app follows your OS, and you can switch under **Settings → Language** at any time. Add `?lang=en` or `?lang=ko` to a preview URL to pin a language.

All copy lives in typed catalogs under [`src/shared/i18n/locales`](src/shared/i18n/locales) — English is the source of truth and TypeScript enforces that every other language has exactly the same keys. Adding a language is one new folder plus one line in [`src/shared/i18n/index.ts`](src/shared/i18n/index.ts).

## 🧪 Development

```bash
npm test                         # parsers, status, usage, policy, storage, i18n
npm run typecheck
npx playwright install chromium
npm run test:ui                  # Playwright (starts npm run dev if needed)
npm run test:mcp                 # after build: MCP stdio contract
node scripts/screenshots.mjs     # README screenshots from demo data, en + ko (needs npm run dev)
node scripts/readme-hero.mjs en  # big-office tour GIF (needs npm run dev + ffmpeg)
node scripts/readme-desktop.mjs en  # desktop scene PNG + GIF (needs npm run dev + ffmpeg)
```

Run desktop window smoke tests in CI. Local UI checks run headlessly.

Tests use synthetic data and never modify your sources; only the live-connection UI smoke test reads local history.

## 📄 License

Agent Branch Office is **source-available for noncommercial use only**, under the [PolyForm Noncommercial License 1.0.0](LICENSE.md). Personal projects, study, research, hobby use and noncommercial organizations are welcome. **Commercial use is not permitted.**

Third-party code, fonts and assets bundled with the app keep their own licenses — see [Third-party notices](THIRD_PARTY_NOTICES.md).

## 📚 Docs

The design docs are currently written in Korean.

[Docs map](docs/README.md) · [Project context & decisions](docs/golden/PROJECT-CONTEXT.md) · [Golden office policy](docs/golden/GOLDEN-OFFICE-POLICY.md) · [Status policy](docs/golden/STATUS-POLICY.md) · [Feature policy](docs/golden/FEATURE-POLICY.md) · [Observation protocol v1](docs/golden/OFFICE-OBSERVATION-PROTOCOL.md) · [Session ingestion](docs/development/SESSION-INGESTION.md) · [Architecture](docs/development/ARCHITECTURE.md) · [Terminal connection](docs/development/TERMINAL.md) · [Usage & workspace](docs/development/USAGE-AND-WORKSPACE.md) · [QA log](docs/development/QA.md) · [Third-party notices](THIRD_PARTY_NOTICES.md)

<div align="center">
<br/>
<sub>Made with 🧡 for everyone running more agents than they have monitors.</sub>
</div>
