# PowerBoard

**Goal:** A task board for people and AI agents: standalone single-file PowerBoard.html plus the powerboard npm package that PowerScroll embeds, with powerboard-mcp for agents.

**Philosophy:** Port PowerScroll's board as-is first, then generalize behind the pinned contract (src/contract.ts). Free OpenCode agents implement; the coordinator pins specs, reviews and gates.

---

## v0.1 — Extract PowerBoard from PowerScroll
> Rebrand plan (2026-10-16): the board feature becomes the standalone PowerBoard; PowerScroll embeds the package. Plan: C:\Users\cynak\.claude\plans\cheeky-finding-tide.md

### v0.1.0 — Package + standalone app + powerboard-mcp (released 2026-10-16) (COMPLETE)
**Goal:** powerboard package (core/react/bridge/mcp-tools), PowerBoard.html and powerboard-mcp pass the ported PowerScroll tests; an OpenCode agent works a card live on the standalone board.
- [x] W0 contract.ts, SRS_POWERBOARD.md, AGENTS.md (coordinator)
- [x] B1 scaffold: vite lib build with subpath exports, vitest, playwright, tsconfig, CI, single-file app build
- [x] B2 core: port boardOps.ts + vitest unit tests (REQ-PB-102)
- [x] B3 react: port BoardView and parts behind BoardViewProps; presence store (REQ-PB-104)
- [x] B4 CSS token pass: --pb-* custom properties, light/dark (REQ-PB-105)
- [x] B5 bridge: createBoardCommands(adapter), 17 commands + unit tests (REQ-PB-103)
- [x] B6 mcp-tools: tool definitions + withAgentMe + pollBoardUpdates as plain ESM
- [x] B7 powerboard-mcp server on 41778 + node tests (REQ-PB-130/131)
- [x] B8 app shell: multi-board sidebar, file format, open/save/autosave (REQ-PB-110..114)
- [x] B9 app bridge client + settings toggle (REQ-PB-120/121)
- [x] B10 Playwright: port T209-T218 against the standalone app [agent: cp-board-b10]
- [x] B11 README, release workflow (GitHub release PowerBoard.html, npm publish) [agent: cp-board-b11]

## v0.2 — Boards that agents work in

### v0.2.0 — Nested checklists that agents edit (released 2026-10-23) (COMPLETE)
**Goal:** Port PowerScroll v0.90.0: checklists nest, agents add, edit, move and remove items.
- [x] Port checklist depth and the new operations to core [agent: claude]
- [x] Port the checklist bridge commands and MCP tool definitions [agent: claude]
- [x] Card shows nesting with Indent and Outdent [agent: claude]
- [x] Unit, MCP and Playwright checks [agent: claude]
- [x] Release v0.2.0 [agent: claude]

### v0.3.0 — Swim lanes by label (released 2026-10-23) (COMPLETE)
**Goal:** Port PowerScroll v0.91.0: swim lanes per label, a card in each of its labels' lanes.
- [x] Lanes as rows across the columns, collapsible [agent: claude]
- [x] Drag into another lane swaps the card's label [agent: claude]
- [x] Unit and Playwright checks [agent: claude]
- [x] Release v0.3.0 [agent: claude]

### v0.4.0 — Cards an agent creates are its own
**Goal:** Port PowerScroll v0.99.4 (owner request 2026-12-04, asked for by his agents): a card an agent creates in doing, waiting or done is assigned to it; todo cards stay unassigned; an explicit `assignee` wins.
- [x] `card_create` assigns the creating agent outside todo; `assignee` argument overrides [agent: claude]
- [x] REQ-PB-142, unit checks, release v0.4.0 [agent: claude]

## v0.5 — See each agent at work

### v0.5.0 — Agent lanes, standing up
**Goal:** Owner request 2026-12-17: "Can we try having lanes which are vertical instead on PowerScroll agent board and in PowerBoard? Will be more readable." Port PowerScroll's Lanes view (v0.99.0–v0.99.2) with its new Columns layout (PowerScroll v0.101.0, designed by Fable 5.2).
- [x] Cards | Lanes switch; Lanes shows one column per agent (Columns | Rows), inactive agents fold, Needs me applies, Active lanes first [agent: claude-opus-5-5]
- [x] Lane colours as --pb-lanes-* tokens with light and dark values (REQ-PB-105) [agent: claude-opus-5-5]
- [x] REQ-PB-143, T269, checks [agent: claude-opus-5-5]
- [x] Release v0.5.0 (2026-12-18, PR #13) [agent: claude-opus-5-5]

## v0.6 — Fewer round trips

### v0.6.0 — Batch board reads and writes
**Goal:** Owner request 2026-12-18: "evaluate all our Powertools and look for examples where we can batch operations in our bridges and MCPs. Like for power board or powerscroll boards get API." An agent that reads five cards or claims, moves and notes a card should not pay one MCP call, one bridge round trip and one lease per step.
- [x] `card_get` takes `cards` (up to 50) and returns `{cards, missing}` (REQ-PB-150) [agent: claude-opus-5-5]
- [x] `card_batch`: up to 50 card writes in one command, all or nothing (REQ-PB-151) [agent: claude-opus-5-5]
- [x] Unit + MCP tests, docs [agent: claude-opus-5-5]
- [x] Release v0.6.0 (2026-12-18, PR #15) [agent: claude-opus-5-5]

### v0.7.0 — Each agent's trail
**Goal:** Port PowerScroll v0.103.0 (owner request 2026-12-18: "a trail (vertical one) showing the tasks or sub tasks completed by agents. At the top, always the freshest and current task").
- [x] Columns trail: finished cards and ticked checklist items on one line under the Now card, newest first [agent: claude-opus-5-5]
- [x] REQ-PB-144, T270, checks [agent: claude-opus-5-5]
- [x] Idle lanes shrink to strips, busy columns 256–440 px, Shift + wheel scrolls sideways (REQ-PB-145, T271) [agent: claude-opus-5-5]
- [x] Release v0.7.0 (2026-12-18, PR #17) [agent: claude-opus-5-5]

### v0.7.1 — Lanes on a busy demo board
**Goal:** Owner request 2026-12-18: "The new vertical plus agent trail is very very good. We should have this highlighted on a real complex example."
- [x] Live demo board replaced by PowerScroll's busy Pulse board (nine agents, trails of ticked sub-tasks, one waiting on you, a strip, two inactive) [agent: claude-opus-5-5]
- [x] The live demo opens in Lanes on a first visit, keeping a view the visitor chose [agent: claude-opus-5-5]
- [x] Fix: an open idle lane was squeezed to about 110 px when columns overflowed; now 232 px (REQ-PB-145, T271) [agent: claude-opus-5-5]
- [x] REQ-PB-146, src/core/demoBoard.test.ts [agent: claude-opus-5-5]
- [x] Release v0.7.1 (2026-12-18, PR #19) [agent: claude-opus-5-5]

### v0.7.2 — Nothing lost, nobody uninvited
**Goal:** Two blockers from the 2026-12-31 readiness assessment, which the owner asked to fix and release: a card added and not yet saved was gone after a reload, and a web page could join the agent bridge as if it were an agent.
- [x] Unsaved changes are kept in the browser and restored after a reload or a closed tab, with a way back to the saved file (REQ-PB-116) [agent: claude-opus-5-6]
- [x] An edit made during a save stays unsaved and is saved next; Open asks before it drops unsaved work [agent: claude-opus-5-6]
- [x] The bridge refuses other web pages, and no browser page can join as an agent (REQ-PB-134) [agent: claude-opus-5-6]
- [x] MCP dependencies updated: npm audit reports 0 vulnerabilities (cross-spawn, ws) [agent: claude-opus-5-6]
- [x] Release v0.7.2 (2026-12-31) [agent: claude-opus-5-6]

### v0.7.3 — A title that says what it does
**Goal:** Owner request 2026-12-31: the tool names drown in gaming results when people search. The name stays; every title now says what the tool does, and the family is called "Power Tools for AI agents".
- [x] "PowerBoard: a task board for people and AI agents" on the site, in the README and as the MCP Registry title [agent: claude-opus-5-6]
- [x] "Power Tools for AI agents" in the family bar, section, footer and diagram (`site/family/`, same copy in all nine repos) [agent: claude-opus-5-6]
- [x] Release v0.7.3; no change to how the tool works [agent: claude-opus-5-6]

## Future (Backlog)
- [ ] npm publish powerboard + powerboard-mcp 0.1.0 (owner npm login; swap mcp's file:.. dependency for ^0.1.0 first, see docs/RELEASING.md)
- [ ] PowerScroll: merge C1-C3 branches (feat/powerboard-branding) once the PowerScroll session can pause; then pin powerboard to the v0.1.0 tag
- [ ] Re-run the standalone E2E with a real free-model agent once OpenCode quota is back (board bookends already verified without an LLM)
- [ ] Optional: say PowerBoard instead of 'board page' in the shared mcp-tools descriptions
