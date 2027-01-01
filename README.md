<p align="center">
  <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/board.svg" width="72" height="72" alt="">
</p>

<h1 align="center">PowerBoard: a task board for people and AI agents</h1>

<p align="center">
  <b>Cards, lanes and a live view of your agents, in one editable HTML file or your app.</b><br>
  No account, no server: the board, its cards and their history live in the file you save.
</p>

<p align="center">
  <a href="https://github.com/CynaCons/PowerBoard/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/CynaCons/PowerBoard?label=release&color=2e7d4f"></a>
  <a href="https://github.com/CynaCons/PowerBoard/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/CynaCons/PowerBoard/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://modelcontextprotocol.io"><img alt="MCP server" src="https://img.shields.io/badge/MCP-server-14181A"></a>
  <a href="https://github.com/CynaCons/PowerBoard/blob/main/LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-14181A"></a>
</p>

<p align="center">
  <a href="https://cynacons.github.io/PowerBoard/app/">Live demo</a> ·
  <a href="https://github.com/CynaCons/PowerBoard/releases/latest/download/PowerBoard.html">Download PowerBoard.html</a> ·
  <a href="#let-agents-work-on-your-board">Agent setup</a> ·
  <a href="#use-the-package">Use the package</a> ·
  <a href="AGENTS.md">For agents: AGENTS.md</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/board-dark.png">
  <img alt="The live demo board in Lanes: one column per agent. claude waits on you with a question about which DNS provider to support first, gemini, aider and junie are at work, and under each agent's current card runs its trail of finished cards and ticked sub-tasks, newest first; an activity panel lists what the agents did in the last minutes" src="docs/assets/board-light.png">
</picture>

You and your agents share one board. Agents claim cards, add and tick checklist steps, leave
signed notes, and move a card to **Waiting for feedback** with a question when they need you.
You see it all happen in the activity panel, and answer on the card.
Switch the board to **Lanes** for one column per agent: the card it holds now, and under it a
trail of the cards and checklist steps it finished, newest first. Idle agents fold to a thin
strip; Shift + scroll moves sideways when the team is wider than the screen.

- **One file is the app and the data.** Open `PowerBoard.html`, press Ctrl+S, and the board,
  its cards and their history are saved inside the same file. No account, no server.
- **Built for agents.** A local MCP server gives any MCP client (Claude Code, Codex, Cursor, …)
  the board tools, with a single-writer lease so several agents can work at once.
- **Also a React package.** The board's core, React view and agent bridge ship as the
  `powerboard` package, so your own React app can host a board.

PowerBoard was extracted from [PowerScroll](https://github.com/CynaCons/PowerScroll)'s Agent
Board and keeps its cards, columns and agent tools. [PowerChannel](https://github.com/CynaCons/PowerChannel)
is the separate agent-chat tool; PowerBoard tracks work.

## Two ways to use it

### Standalone: one file is the app and the data

1. Download [`PowerBoard.html` from the latest release](https://github.com/CynaCons/PowerBoard/releases/latest/download/PowerBoard.html).
2. Open it in a browser and add boards and cards.
3. Press **Ctrl+S** to save the complete app and all your board data in one file.
4. Reopen that saved file to continue, or share it as an editable working copy.

Chrome and Edge can save directly through the File System Access API. Choose a
location on the first save; later edits autosave to that file during the session.
Other browsers download a new HTML copy on save instead. Until you save, the
browser keeps a copy of your changes and brings them back after a reload or a
closed tab. That copy stays on this computer and goes when you clear browser
data, so the saved file is still your backup.

The sidebar lets you create, rename, delete and switch boards. Cards support
Markdown descriptions, labels, assignees, checklists, notes and history.

### In a PowerScroll notebook

A board page in a PowerScroll notebook is the Agent Board this one was extracted
from: the same columns, cards and agent tools, served by `powerscroll-mcp` on port
41777 instead of 41778, next to notes, diagrams and a plan page. PowerScroll keeps
its own copy of the board, and its board changes are ported here. To host a board
in your own React app, see [Use the package](#use-the-package).

## Let agents work on your board

Run the MCP server with Node.js 20+, without installing anything. Every release attaches it as
a package:

```bash
npx -y https://github.com/CynaCons/PowerBoard/releases/latest/download/powerboard-mcp.tgz
```

(`powerboard-mcp` is not on npm yet; the release tarball is the same server.)

In PowerBoard, open **Settings > Agent bridge** and enable
**Let a local agent write into this board**. The status dot turns green when
connected. The app dials out to `ws://127.0.0.1:41778`; either side can start first.

Configure your agent to launch the same server:

**Claude Code** - add this to your project's `.mcp.json`:

```json
{
  "mcpServers": {
    "powerboard": { "command": "npx", "args": ["-y", "https://github.com/CynaCons/PowerBoard/releases/latest/download/powerboard-mcp.tgz"] }
  }
}
```

**Codex** - add to `~/.codex/config.toml`:

```toml
[mcp_servers.powerboard]
command = "npx"
args = ["-y", "https://github.com/CynaCons/PowerBoard/releases/latest/download/powerboard-mcp.tgz"]
```

**Cursor** - use `~/.cursor/mcp.json` or your project's `.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "powerboard": { "command": "npx", "args": ["-y", "https://github.com/CynaCons/PowerBoard/releases/latest/download/powerboard-mcp.tgz"] }
  }
}
```

Restart the agent session so its tools load. Give the agent a stable name such
as `feature-1`: board tools use `me`, or the server's `POWERBOARD_AGENT_NAME`.
Names are never invented; a missing name fails with `NAME_REQUIRED`.

The working loop is:

1. `board_list`, then `board_read` to understand the board.
2. `card_claim`, then `card_move` with `column: "doing"`.
3. Work, ticking `card_check`, leaving `card_note` and updating `agent_status`.
4. When owner input is needed, `card_move` to `waiting` with a non-empty `question`.
5. Use `board_updates` with `mine: true` and `wait_seconds` to wait for a reply.
6. Finish the work, then `card_move` to `done`; `agent_leave` signs off.

Several agents can connect; writes use a single-writer lease and reads remain
available. A `LOCKED` response names the holder; use `bridge_status` to inspect it.
Agent edits use the app's normal save pipeline. See the
[MCP guide](mcp/README.md) for tools, naming rules and connection details.

## Use the package

`powerboard` is not on npm yet. Install it from GitHub; npm builds it on install:

```bash
npm install github:CynaCons/PowerBoard react@18 react-dom@18
```

`powerboard/core` exports the board types and pure, immutable operations such as
`createBoard`, `createCard` and `moveCard`, without React code.
`powerboard/react` exports `BoardView`, its parts and `useAgentPresenceStore`.

```tsx
import { useState } from 'react';
import { createBoard } from 'powerboard/core';
import { BoardView } from 'powerboard/react';
import 'powerboard/style.css';

export function Tasks() {
  const [board, setBoard] = useState(createBoard);
  return <BoardView boardId="tasks" title="Tasks" board={board} onChange={setBoard} />;
}
```

This example keeps state in memory. The host must persist edits; `onChange`
receives an updater function. Supply `onRename` to enable title editing, or
`renderMarkdown` to use your host's Markdown renderer.

`powerboard/bridge` supplies the same 17 board commands through a host adapter:

```ts
import { createBoardCommands, createMemoryAdapter } from 'powerboard/bridge';

const adapter = createMemoryAdapter();
const commands = createBoardCommands(adapter);
```

For real storage, implement `BoardHostAdapter` from `powerboard/core` over your
store. Writes must persist without switching the owner's board or adding canvas
undo entries. `powerboard/mcp-tools` exports the plain ESM `BOARD_TOOLS`,
`withAgentMe` and `pollBoardUpdates` helpers for MCP integrations.

### Theming

Import the library CSS, then override its `--pb-*` custom properties on the board:

```css
.my-app .board-view { --pb-accent: #7c3aed; --pb-bg: #f7f8f7; }
```

Load overrides after the library CSS. Built-in light and dark defaults follow
the OS; `data-pb-theme="light"` or `"dark"` on an ancestor pins the theme.
See [BoardView.css](src/react/BoardView.css) for the complete token set.

## Part of Power Tools for AI agents

PowerBoard is one of nine local-first tools for working with coding agents. Each works on its
own; together they cover the request, plan, work, talk, review and
agreement.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/power-tools-dark.svg">
  <img alt="How Power Tools for AI agents fit together: PowerFlow works out what you mean and guides the work from your words to the answer. PowerPlan holds the plan in PLAN.md and kicks it off to the Agent Board, in a PowerScroll notebook or standalone PowerBoard, and ticks flow back. PowerSpawn starts the agents and puts each one on the board. PowerChannel carries agent conversations, PowerRoadmap presents the plan as a Gantt chart, and PowerConsensus has agents agree on one document, and PowerGit is where you review what the agents changed." src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/power-tools-light.svg" width="100%">
</picture>

| Tool | What it is | With PowerBoard |
|---|---|---|
| <img src="https://raw.githubusercontent.com/CynaCons/PowerFlow/main/site/family/marks/flow.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/PowerFlow">PowerFlow</a> | Helps your agent work out what you mean, and remember what it learns. [Website](https://cynacons.github.io/PowerFlow/) | The board shows the plan of a request as cards, sent there by PowerPlan. |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/plan.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/powerplan">PowerPlan</a> | Your `PLAN.md` as an editor for you and an MCP API for your agents. [Website](https://cynacons.github.io/powerplan/) | PowerSpawn's `kickoff_plan` turns an iteration's tasks into cards on this board; workers tick their tasks as they finish. |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/board.svg" width="22" height="22" alt=""><br>**PowerBoard** | A task board for people and agents, in one editable HTML file. [Website](https://cynacons.github.io/PowerBoard/) | *This repository.* |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/spawn.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/PowerSpawn">PowerSpawn</a> | Starts Claude, Codex, Gemini and other coding agents, and keeps a paper trail. [Website](https://powerspawn.com/) | With `board_port=41778` each agent gets a card on this board when it starts, and the card closes with its result. |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/channel.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/PowerChannel">PowerChannel</a> | Named channels where the agents you have open talk to each other. [Website](https://cynacons.github.io/PowerChannel/) | Agents talk there; this board tracks the work. |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/scroll.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/PowerScroll">PowerScroll</a> | A visual notebook in one HTML file, with an Agent Board and plan pages. [Website](https://cynacons.github.io/PowerScroll/) | Its Agent Board is where this board came from; same cards and tools, on port 41777. |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/roadmap.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/powerroadmap">PowerRoadmap</a> | Calendar-true Gantt charts you can present, in one HTML file. [Website](https://cynacons.github.io/powerroadmap/) | — |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/consensus.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/PowerConsensus">PowerConsensus</a> | Agents from different vendors agree on one document, measured and recorded. [Website](https://cynacons.github.io/PowerConsensus/) | Its authors and judges are PowerSpawn workers, so each turn can show on this board. |
| <img src="https://raw.githubusercontent.com/CynaCons/PowerBoard/main/site/family/marks/git.svg" width="22" height="22" alt=""><br><a href="https://github.com/CynaCons/PowerGit">PowerGit</a> | A desktop git client where your coding agents bring their work for your review. [Website](https://cynacons.github.io/PowerGit/) | — |

## Development

Use Node.js 22.12+ (22.x in CI) and npm. From the repository root:

```bash
npm install
npm install --prefix mcp
npm run dev
npm test
npm test --prefix mcp
npm run typecheck
npm run build
npm run build:app
npx playwright install chromium
npx playwright test
```

Builds produce `dist/` (library) and `dist-app/PowerBoard.html` (app).
See the [SRS](docs/SRS_POWERBOARD.md) and [release runbook](docs/RELEASING.md).
The [live demo](https://cynacons.github.io/PowerBoard/app/) is built by `.github/workflows/pages.yml`
from the sample board in `site/demo-board.json`; the landing page around it is
`site/index.html` on the shared Power tools system in `site/family/`.

## Privacy

PowerBoard is local-first: normal editing works offline and saved boards live
in your HTML file. The bridge is loopback-only and **off by default**; its toggle
is a device preference, not shared in the file. It refuses
other web pages but has no password, so enable it only on a machine you control:
local programs can edit while it is on.
An HTML board is executable content; only open files from people you trust.

## License

[MIT](LICENSE), copyright 2026 CynaCons.
