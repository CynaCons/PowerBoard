# Keeping PowerScroll in sync

PowerScroll (`CynaCons/PowerScroll`, local `C:\dev\private-repo\PowerNote`) serves the
same board tools from `powernote-mcp/server.js`. `mcp-tools/test/mcp-tools.test.mjs`
("the tool definitions match the source file") compares every board tool definition
there with `mcp-tools/index.js`, character for character. Run it with
`POWERNOTE_MCP_SERVER=<path to powernote-mcp/server.js> npm run test:mcp-tools`.
It fails until PowerScroll carries the change below.

## Pending: `board_batch` (REQ-PB-142, PowerBoard v0.4.0)

### 1. `powernote-mcp/server.js`
- Copy the `board_batch` object from `mcp-tools/index.js` **verbatim**. Put it in
  the board part of `TOOLS`, right after `board_updates` and before the
  `// Board tools require \`me\`` loop. It uses only `BOARD_WORKFLOW` and `ME_PROP`.
- Add `'board_batch'` to the set of board tools that take `me` (after
  `'board_updates'`).
- Leave it out of `READ_ONLY`. It is a write and must hold the lease once for the
  whole batch.
- If the server routes board calls through a list of names, add `board_batch` to
  that list.

### 2. PowerScroll's bridge (the app side)
- **After the PowerBoard merge (C1–C3, `feat/powerboard-branding`)** PowerScroll runs
  board commands through `createBoardCommands` from `powerboard/bridge`. Bump the
  `powerboard` dependency to v0.4.0 and `board_batch` comes along. Nothing else
  to port.
- **Before that merge** port `boardBatch` from `src/bridge/boardCommands.ts` into
  PowerScroll's `src/bridge/boardCommands.ts`, and `'board_batch'` into the command
  name union in `src/bridge/protocol.ts`. Everything carries over except the staging
  adapter: there, run the single-tool handlers against a draft copy of the board
  page, and write the workspace store once at the end.

### 3. Tests and requirements
- Port `src/bridge/batchCommands.test.ts` and the `board_batch` test in
  `mcp/test/board-tools.test.mjs`.
- Add a REQ-BOARD row for the new tool that mirrors REQ-PB-142.
