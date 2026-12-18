# PowerBoard for agents

PowerBoard is a kanban board that people and AI agents share. It runs as one
self-contained HTML file (`PowerBoard.html`). A
[PowerScroll](https://github.com/CynaCons/PowerScroll) notebook's Agent Board,
which it was extracted from, offers the same tools. You work on it through the `powerboard` MCP server; the person watches
your cards move live in their browser.

This file has two parts: **using a board** (you were given the board tools) and
**working on this repository** (you were asked to change PowerBoard itself).

## Part 1: using a board

### Connect

The server is `powerboard-mcp`, run from the latest release:

```json
{ "mcpServers": { "powerboard": { "command": "npx",
  "args": ["-y", "https://github.com/CynaCons/PowerBoard/releases/latest/download/powerboard-mcp.tgz"] } } }
```

The person must have the board open and **Settings > Agent bridge** on. The app
dials `ws://127.0.0.1:41778`; either side can start first. If a call says no
PowerBoard is connected, tell the person to open the file and turn the bridge on.
A PowerScroll notebook serves the same tools from `powerscroll-mcp` on port 41777.

### Your name

Every write needs a stable agent name: pass `me` on each call, or set
`POWERBOARD_AGENT_NAME` once. Lowercase letters, digits, dots, dashes and
underscores (`codex-billing`, `claude.docs`). Never invent one for someone else;
a missing name fails with `NAME_REQUIRED`.

### The model

| Thing | What it is |
|---|---|
| Board | A titled list of cards. A file can hold several boards: `board_list`, `board_create`. |
| Column | `todo`, `doing`, `waiting` (Waiting for feedback), `done`. |
| Card | `#number`, title, Markdown description, labels, assignee, checklist (nests to depth 3), signed notes, history. |
| Labels | The board groups cards into one swim lane per label. |
| Waiting | A card in `waiting` always carries a `question` for the person. |
| Activity | Every write is an event; `board_updates` reads them after a cursor. |

### The working loop

1. `board_list`, then `board_read` (filter by `column` or `assignee`) to see the work.
2. `card_claim` a card, then `card_move` it to `doing`. Or `card_create` your own:
   created in `doing`, `waiting` or `done` it is assigned to you; in `todo` it stays open.
3. Plan with `card_checklist_set` (`- [ ] step` lines, two spaces per level) or
   `card_checklist_add`. Tick with `card_check` (item = id or 1-based index).
4. Say what you are doing with `agent_status` (one line); keep decisions and findings
   with `card_note` (one or two lines each).
5. Need the person? `card_move` to `waiting` with a clear `question`, then wait for the
   answer with `board_updates` (`mine: true`, `wait_seconds`).
6. Done: `card_move` to `done`, then `agent_leave` to sign off.

### Batch to save calls

Read several cards with one `card_get` (`cards: [3, 7, "#12"]`). Chain writes on one
board with `card_batch`: `ops: [{op: "claim", card: 12}, {op: "move", card: 12, to: "doing"},
{op: "note", card: 12, text: "Starting"}]` is one call, all or nothing.

### Several agents at once

Reads never block. Writes take a short single-writer lease; a `LOCKED` reply names
the holder. Wait about 10 seconds and retry, and use `bridge_status` to see who
holds it. Don't edit cards you haven't claimed unless asked.

### What you can't do

Agents can't delete boards or save the file: saving is the person's Ctrl+S (or
autosave). Archive a card with `card_archive` instead of deleting it.

Full tool list and connection details: [mcp/README.md](mcp/README.md).
Try it on the [live demo](https://cynacons.github.io/PowerBoard/app/).

## Part 2: working on this repository

**UI work: read the [Power tools app template](https://github.com/CynaCons/PowerScroll/blob/main/docs/APP.md) first.** It is the one
shared spec for every Power tools app (shipping form, update flow, header and
logo, Settings, toolbars, panels, theme, agent bridge, MCP parity) and lists
where this app still differs. Update its lines for this app when you change them.

- `src/contract.ts` holds the shared types; change it only when your task says so,
  and say so in your summary.
- PowerScroll keeps its own copy of this board, and board changes are ported
  between the two. Keep names, error codes, `data-testid`s and CSS classes the same
  as PowerScroll's; agents use both boards with the same tools.
- Requirements live in `docs/SRS_POWERBOARD.md`. Every behaviour has a `REQ-PB-NNN`
  row; cite it in the test name, e.g. `test('REQ-PB-115 the shell follows a dark OS theme', ...)`.
- Never commit generated output (`dist/`, `dist-app/`, `_site/`, `node_modules/`).
- Versions: `package.json` and `mcp/package.json` move together. Merging a new
  version to `main` publishes the GitHub release (`.github/workflows/release.yml`);
  see [docs/RELEASING.md](docs/RELEASING.md).

```
src/contract.ts      shared types + interfaces
src/core/            pure board operations (no React)
src/react/           BoardView + parts, presence store, BoardView.css
src/bridge/          createBoardCommands(adapter)
src/app/             the standalone app (shell, persistence, bridge client)
mcp-tools/           MCP tool definitions + helpers (plain ESM JS)
mcp/                 powerboard-mcp server (Node, ESM)
site/                live demo data (demo-board.json)
tests/               Playwright specs
docs/                SRS, release runbook
```

Commands: `npm test` (vitest), `npm test --prefix mcp`, `npm run typecheck`,
`npm run build`, `npm run build:app`, `npx playwright test` (against the built app).
