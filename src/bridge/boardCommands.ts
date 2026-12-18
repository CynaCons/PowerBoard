/**
 * Board/card bridge commands. These update the board in place through the
 * `BoardHostAdapter` and never switch the owner's active page or flush any
 * canvas.
 *
 * Ported from PowerScroll's `src/bridge/boardCommands.ts`. The logic,
 * validation and error codes/messages are unchanged; only the workspace
 * store and the presence store are replaced by the host adapter and the
 * optional presence sink.
 */

import type { BoardCard, BoardColumnId, BoardData, BoardHostAdapter, BoardRef } from '../core';
import {
  addChecklistItem,
  depthOf,
  generateId,
  moveChecklistItem,
  parseChecklistText,
  removeChecklistItem,
  renameChecklistItem,
  replaceChecklist,
  setChecklistItemDepth,
  subtreeEnd,
  type ChecklistEntry,
  addNote,
  archiveCard,
  BOARD_COLUMNS,
  BoardOperationError,
  claimCard,
  createCard,
  liveCards,
  moveCard,
  recordAgentLeave,
  releaseCard,
  resolveCardRef,
  resolveCheckItem,
  restoreCard,
  setChecklistItem,
  updateCard,
} from '../core';
import { BridgeCommandError } from './types';
import type {
  AgentLeaveResult,
  AgentStatusResult,
  BoardCardDetail,
  BoardCommandName,
  BoardCreateResult,
  BoardListResult,
  BoardReadResult,
  BoardUpdatesResult,
  CardBatchResult,
  CardGetManyResult,
  CardGetResult,
  CardListEntry,
  CheckItemEntry,
  ChecklistEditResult,
} from './types';

const ACTOR_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const COLUMNS = new Set<BoardColumnId>(BOARD_COLUMNS.map((column) => column.id));

/** Most cards `card_get` reads, or ops `card_batch` runs, in one call. */
const MAX_BATCH = 50;

/** The card writes `card_batch` can run. */
const BATCH_OPS = new Set<BoardCommandName>([
  'card_create',
  'card_update',
  'card_claim',
  'card_release',
  'card_move',
  'card_note',
  'card_check',
  'card_checklist_add',
  'card_checklist_update',
  'card_checklist_remove',
  'card_checklist_move',
  'card_checklist_set',
  'card_archive',
  'card_restore',
]);

/**
 * Where the commands report agent activity. The host passes its presence
 * store; without one every call is a no-op (e.g. in tests or a headless
 * bridge).
 */
export interface PresenceSink {
  recordAction(actor: string, info?: { cardId?: string; boardId?: string; status?: string }): void;
  leave(name: string): void;
  /** Replaces `useAgentPresenceStore...actors[actor]?.boardId`. */
  lastBoardOf(actor: string): string | undefined;
}

/**
 * Names an MCP server used to generate (agent-<8 hex>) or gives to unnamed
 * processes. They change on every restart, so one agent reconnecting would
 * fill the board with strangers — agents must say who they are.
 */
const GENERATED_NAME_RE = /^(agent|unnamed)-[0-9a-f]{8}$/;

export function createBoardCommands(
  adapter: BoardHostAdapter,
  presence?: PresenceSink,
): Record<BoardCommandName, (params: Record<string, unknown>) => unknown> {
  function requireActor(params: Record<string, unknown>): string {
    const raw = params.actor ?? params.me;
    const missing = raw === undefined || raw === null || raw === '';
    if (missing || (typeof raw === 'string' && GENERATED_NAME_RE.test(raw))) {
      throw new BridgeCommandError(
        'NAME_REQUIRED',
        'Tell PowerScroll who you are: pass "me" with your agent name (e.g. "feature-1"), ' +
          'the same name every session.',
      );
    }
    if (typeof raw !== 'string' || !ACTOR_RE.test(raw)) {
      throw new BridgeCommandError(
        'INVALID',
        '"me" / "actor" must match ^[a-z0-9][a-z0-9._-]{0,39}$',
      );
    }
    return raw;
  }

  function requireString(params: Record<string, unknown>, key: string): string {
    const value = params[key];
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new BridgeCommandError('INVALID', `"${key}" must be a non-empty string`);
    }
    return value.trim();
  }

  function optionalString(params: Record<string, unknown>, key: string): string | undefined {
    const value = params[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string') {
      throw new BridgeCommandError('INVALID', `"${key}" must be a string when provided`);
    }
    return value;
  }

  function optionalBool(params: Record<string, unknown>, key: string): boolean | undefined {
    const value = params[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'boolean') {
      throw new BridgeCommandError('INVALID', `"${key}" must be a boolean when provided`);
    }
    return value;
  }

  function optionalInt(params: Record<string, unknown>, key: string): number | undefined {
    const value = params[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new BridgeCommandError('INVALID', `"${key}" must be a non-negative integer`);
    }
    return value;
  }

  function optionalStringList(params: Record<string, unknown>, key: string): string[] | undefined {
    const value = params[key];
    if (value === undefined || value === null) return undefined;
    if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
      throw new BridgeCommandError('INVALID', `"${key}" must be an array of strings`);
    }
    return value;
  }

  /** Checklist entries: strings, or { text, done?, depth? } (REQ-BOARD-042). */
  function optionalChecklistEntries(params: Record<string, unknown>, key: string): ChecklistEntry[] | undefined {
    const value = params[key];
    if (value === undefined || value === null) return undefined;
    const invalid = () =>
      new BridgeCommandError('INVALID', `"${key}" must be an array of strings or { text, done?, depth? } items`);
    if (!Array.isArray(value)) throw invalid();
    return value.map((entry) => {
      if (typeof entry === 'string') return { text: entry };
      if (!entry || typeof entry !== 'object' || typeof entry.text !== 'string') throw invalid();
      const { text, done, depth } = entry as Record<string, unknown>;
      if (done !== undefined && typeof done !== 'boolean') throw invalid();
      if (depth !== undefined && (typeof depth !== 'number' || !Number.isInteger(depth) || depth < 0)) throw invalid();
      return { text: text as string, done: done as boolean | undefined, depth: depth as number | undefined };
    });
  }

  function requireItemRef(params: Record<string, unknown>, key = 'item'): string | number {
    const ref = params[key];
    if (
      !(typeof ref === 'string' && ref.trim().length > 0)
      && !(typeof ref === 'number' && Number.isInteger(ref))
    ) {
      throw new BridgeCommandError('INVALID', `"${key}" must be a checklist item id or 1-based index`);
    }
    return typeof ref === 'string' ? ref.trim() : ref;
  }

  function requireCardRef(params: Record<string, unknown>): string | number {
    const card = params.card;
    if (typeof card === 'number' && Number.isInteger(card) && card > 0) return card;
    if (typeof card === 'string' && card.trim().length > 0) return card.trim();
    throw new BridgeCommandError('INVALID', '"card" must be a card id or number (15 or "#15")');
  }

  function optionalColumnId(
    params: Record<string, unknown>,
    key = 'column',
  ): BoardColumnId | undefined {
    const value = params[key];
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value !== 'string' || !COLUMNS.has(value as BoardColumnId)) {
      throw new BridgeCommandError(
        'INVALID',
        `"${key}" must be one of ${BOARD_COLUMNS.map((column) => column.id).join(', ')}`,
      );
    }
    return value as BoardColumnId;
  }

  /** A host page that is not a board → PRECONDITION (PowerScroll's wording); nothing at all → NOT_FOUND. */
  function notABoardOrMissing(id: string): BridgeCommandError {
    const title = adapter.pageTitle?.(id);
    return title !== undefined
      ? new BridgeCommandError('PRECONDITION', `Page "${title}" is not a board`)
      : new BridgeCommandError('NOT_FOUND', `No page with id "${id}"`);
  }

  function requireBoard(boardId: string): BoardRef {
    const ref = adapter.getBoard(boardId);
    if (!ref) {
      throw notABoardOrMissing(boardId);
    }
    if (!ref.board) {
      throw new BridgeCommandError('PRECONDITION', `Page "${ref.title}" is not a board`);
    }
    return ref;
  }

  function runBoardOp<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      if (err instanceof BoardOperationError) {
        throw new BridgeCommandError(err.code, err.message);
      }
      throw err;
    }
  }

  function recordAction(
    actor: string,
    info: { boardId?: string; cardId?: string; status?: string },
  ): void {
    presence?.recordAction(actor, info);
  }

  function lastNote(card: BoardCard): CardListEntry['lastNote'] {
    const note = card.notes[card.notes.length - 1];
    if (!note) return undefined;
    return { author: note.author, text: note.text, at: note.at };
  }

  function summariseCard(card: BoardCard): CardListEntry {
    return {
      id: card.id,
      number: card.number,
      title: card.title,
      column: card.column,
      order: card.order,
      assignee: card.assignee,
      labels: card.labels,
      checklist: {
        done: card.checklist.filter((item) => item.done).length,
        total: card.checklist.length,
      },
      question: card.question,
      lastNote: lastNote(card),
      updatedAt: card.updatedAt,
      archivedAt: card.archivedAt,
    };
  }

  function checkItems(card: BoardCard): CheckItemEntry[] {
    return card.checklist.map((item, index) => ({
      id: item.id,
      index: index + 1,
      text: item.text,
      done: item.done,
      depth: depthOf(item),
    }));
  }

  function checklistResult(board: BoardData, cardId: string, itemId?: string): ChecklistEditResult {
    const card = board.cards.find((entry) => entry.id === cardId)!;
    const items = checkItems(card);
    const item = itemId ? items.find((entry) => entry.id === itemId) : undefined;
    return { ...summariseCard(card), items, ...(item ? { item } : {}) };
  }

  function cardDetail(board: BoardData, card: BoardCard): BoardCardDetail {
    return {
      id: card.id,
      number: card.number,
      title: card.title,
      description: card.description,
      column: card.column,
      order: card.order,
      assignee: card.assignee,
      labels: card.labels,
      checklist: checkItems(card),
      notes: card.notes.map((note) => ({
        id: note.id,
        author: note.author,
        at: note.at,
        text: note.text,
      })),
      question: card.question,
      createdBy: card.createdBy,
      createdAt: card.createdAt,
      updatedAt: card.updatedAt,
      archivedAt: card.archivedAt,
      history: board.events
        .filter((event) => event.cardId === card.id)
        .map((event) => ({
          seq: event.seq,
          at: event.at,
          actor: event.actor,
          type: event.type,
          from: event.from,
          to: event.to,
          text: event.text,
        })),
    };
  }

  function countsOf(board: BoardData) {
    const live = liveCards(board.cards);
    return {
      todo: live.filter((card) => card.column === 'todo').length,
      doing: live.filter((card) => card.column === 'doing').length,
      waiting: live.filter((card) => card.column === 'waiting').length,
      done: live.filter((card) => card.column === 'done').length,
    };
  }

  function editBoard(
    boardId: string,
    actor: string,
    cardId: string | undefined,
    fn: (board: BoardData) => BoardData,
  ): BoardData {
    const next = runBoardOp(() => fn(requireBoard(boardId).board));
    adapter.updateBoard(boardId, () => next);
    recordAction(actor, { boardId, cardId });
    return requireBoard(boardId).board;
  }

  function boardList(): BoardListResult {
    const boards = adapter.listBoards().map((ref) => ({
      id: ref.id,
      title: ref.title,
      sectionId: ref.sectionId ?? '',
      section: ref.section ?? '',
      counts: countsOf(ref.board),
    }));
    return { boards };
  }

  function boardCreate(params: Record<string, unknown>): BoardCreateResult {
    const actor = requireActor(params);
    const title = requireString(params, 'title');
    const sectionId = optionalString(params, 'sectionId');
    // The "active section" default belongs to the adapter now: pass a section
    // only when the caller named one.
    const ref = adapter.createBoard(title, sectionId === undefined ? undefined : { sectionId });
    recordAction(actor, { boardId: ref.id });
    return { boardId: ref.id, title: ref.title, sectionId: ref.sectionId ?? sectionId ?? '' };
  }

  function boardRead(params: Record<string, unknown>): BoardReadResult {
    const boardId = requireString(params, 'boardId');
    const ref = requireBoard(boardId);
    const board = ref.board;
    const column = optionalColumnId(params);
    const assignee = optionalString(params, 'assignee');
    const includeArchived = optionalBool(params, 'include_archived') === true;
    let cards = (includeArchived ? board.cards : liveCards(board.cards)).slice().sort((left, right) => {
      if (left.column === right.column) return left.order - right.order;
      return (
        BOARD_COLUMNS.findIndex((item) => item.id === left.column)
        - BOARD_COLUMNS.findIndex((item) => item.id === right.column)
      );
    });
    if (column) cards = cards.filter((card) => card.column === column);
    if (assignee) cards = cards.filter((card) => card.assignee === assignee);
    return {
      boardId: ref.id,
      title: ref.title,
      cards: cards.map(summariseCard),
    };
  }

  /**
   * Who a card an agent creates is assigned to (REQ-PB-142): the agent itself,
   * unless the card goes to To do, which stays open for anyone to pick up. An
   * explicit "assignee" wins: a name assigns that name, "" or null leaves it unassigned.
   */
  function createAssignee(
    params: Record<string, unknown>,
    column: BoardColumnId,
    actor: string,
  ): string | undefined {
    if (Object.prototype.hasOwnProperty.call(params, 'assignee')) {
      const explicit = optionalString(params, 'assignee')?.trim();
      return explicit ? explicit : undefined;
    }
    return column === 'todo' ? undefined : actor;
  }

  function cardCreate(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const title = requireString(params, 'title');
    const column = optionalColumnId(params) ?? 'todo';
    const description = optionalString(params, 'description');
    const labels = optionalStringList(params, 'labels');
    const checklist = optionalChecklistEntries(params, 'checklist');
    const assignee = createAssignee(params, column, actor);
    const now = Date.now();
    let createdNumber = 0;
    const board = editBoard(boardId, actor, undefined, (current) => {
      createdNumber = current.nextNumber;
      return createCard(
        current,
        { title, column, description, labels, checklist, assignee },
        actor,
        now,
      );
    });
    const card = board.cards.find((item) => item.number === createdNumber)!;
    recordAction(actor, { boardId, cardId: card.id });
    return summariseCard(card);
  }

  /**
   * One card (`card`), or up to MAX_BATCH cards in one round trip (`cards`).
   * A batch never fails on one bad reference: those come back in `missing`.
   */
  function cardGet(params: Record<string, unknown>): CardGetResult | CardGetManyResult {
    const boardId = requireString(params, 'boardId');
    const { board } = requireBoard(boardId);
    if (params.cards === undefined) {
      const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
      return { boardId, card: cardDetail(board, card) };
    }
    if (params.card !== undefined) {
      throw new BridgeCommandError('INVALID', 'Pass "card" or "cards", not both');
    }
    const refs = params.cards;
    if (!Array.isArray(refs) || refs.length === 0 || refs.length > MAX_BATCH) {
      throw new BridgeCommandError(
        'INVALID',
        `"cards" must be an array of 1 to ${MAX_BATCH} card ids or numbers`,
      );
    }
    const cards: BoardCardDetail[] = [];
    const missing: Array<{ card: unknown; error: string }> = [];
    const seen = new Set<string>();
    for (const ref of refs) {
      try {
        const card = runBoardOp(() => resolveCardRef(board, requireCardRef({ card: ref })));
        if (seen.has(card.id)) continue;
        seen.add(card.id);
        cards.push(cardDetail(board, card));
      } catch (err) {
        const code = err instanceof BridgeCommandError ? err.code : 'INTERNAL';
        missing.push({ card: ref, error: `${code}: ${(err as Error).message}` });
      }
    }
    return { boardId, cards, missing };
  }

  function cardUpdate(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const title = optionalString(params, 'title');
    const description = optionalString(params, 'description');
    const labels = optionalStringList(params, 'labels');
    const next = editBoard(boardId, actor, card.id, (current) =>
      updateCard(current, { cardId: card.id, title, description, labels }, actor, Date.now()),
    );
    return summariseCard(next.cards.find((item) => item.id === card.id)!);
  }

  function cardClaim(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const next = editBoard(boardId, actor, card.id, (current) =>
      claimCard(current, { cardId: card.id }, actor, Date.now()),
    );
    return summariseCard(next.cards.find((item) => item.id === card.id)!);
  }

  function cardRelease(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const next = editBoard(boardId, actor, card.id, (current) =>
      releaseCard(current, { cardId: card.id }, actor, Date.now()),
    );
    return summariseCard(next.cards.find((item) => item.id === card.id)!);
  }

  function cardMove(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const to = optionalColumnId(params, 'to');
    if (!to) {
      throw new BridgeCommandError('INVALID', '"to" must be one of todo, doing, waiting, done');
    }
    const question = optionalString(params, 'question');
    const position = optionalInt(params, 'position');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const remaining = board.cards.filter((item) => item.id !== card.id && item.column === to).length;
    const index = position ?? remaining;
    const next = editBoard(boardId, actor, card.id, (current) =>
      moveCard(current, { cardId: card.id, to, index, question }, actor, Date.now()),
    );
    return summariseCard(next.cards.find((item) => item.id === card.id)!);
  }

  function cardNote(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const text = requireString(params, 'text');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const next = editBoard(boardId, actor, card.id, (current) =>
      addNote(current, { cardId: card.id, text }, actor, Date.now()),
    );
    return summariseCard(next.cards.find((item) => item.id === card.id)!);
  }

  function cardCheck(params: Record<string, unknown>): ChecklistEditResult {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const done = optionalBool(params, 'done');
    if (done === undefined) {
      throw new BridgeCommandError('INVALID', '"done" must be a boolean');
    }
    const itemRef = requireItemRef(params);
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const item = runBoardOp(() => resolveCheckItem(card, itemRef));
    const next = editBoard(boardId, actor, card.id, (current) =>
      setChecklistItem(current, { cardId: card.id, itemId: item.id, done }, actor, Date.now()),
    );
    return checklistResult(next, card.id, item.id);
  }

  /**
   * Adds an item: `under` an item (as its last sub-item), at a 1-based
   * `position` (a sibling of the item there unless `depth` says otherwise), or
   * at the end.
   */
  function cardChecklistAdd(params: Record<string, unknown>): ChecklistEditResult {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const text = requireString(params, 'text');
    const position = optionalInt(params, 'position');
    const depth = optionalInt(params, 'depth');
    const done = optionalBool(params, 'done');
    if (position === 0) throw new BridgeCommandError('INVALID', '"position" is 1-based');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const list = card.checklist;
    let index = list.length;
    let level = depth ?? 0;
    if (params.under !== undefined && params.under !== null) {
      const parent = runBoardOp(() => resolveCheckItem(card, requireItemRef(params, 'under')));
      index = subtreeEnd(list, list.indexOf(parent));
      level = depthOf(parent) + 1;
    } else if (position !== undefined) {
      index = Math.min(position - 1, list.length);
      level = depth ?? (list[index] ? depthOf(list[index]) : 0);
    }
    const id = generateId();
    const next = editBoard(boardId, actor, card.id, (current) =>
      addChecklistItem(current, { cardId: card.id, text, index, depth: level, done, id }, actor, Date.now()),
    );
    return checklistResult(next, card.id, id);
  }

  /** Changes an item's text, done state or level; at least one is required. */
  function cardChecklistUpdate(params: Record<string, unknown>): ChecklistEditResult {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const itemRef = requireItemRef(params);
    const text = optionalString(params, 'text');
    const done = optionalBool(params, 'done');
    const depth = optionalInt(params, 'depth');
    if (text === undefined && done === undefined && depth === undefined) {
      throw new BridgeCommandError('INVALID', 'Pass "text", "done" or "depth" to change');
    }
    if (text !== undefined && !text.trim()) {
      throw new BridgeCommandError('INVALID', '"text" must be a non-empty string');
    }
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const item = runBoardOp(() => resolveCheckItem(card, itemRef));
    const now = Date.now();
    const next = editBoard(boardId, actor, card.id, (current) => {
      let edited = current;
      const args = { cardId: card.id, itemId: item.id };
      if (text !== undefined) edited = renameChecklistItem(edited, { ...args, text }, actor, now);
      if (done !== undefined && done !== item.done) edited = setChecklistItem(edited, { ...args, done }, actor, now);
      if (depth !== undefined) edited = setChecklistItemDepth(edited, { ...args, depth }, actor, now);
      return edited;
    });
    return checklistResult(next, card.id, item.id);
  }

  /** Removes an item; its sub-items stay, one level up. */
  function cardChecklistRemove(params: Record<string, unknown>): ChecklistEditResult {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const itemRef = requireItemRef(params);
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const item = runBoardOp(() => resolveCheckItem(card, itemRef));
    const next = editBoard(boardId, actor, card.id, (current) =>
      removeChecklistItem(current, { cardId: card.id, itemId: item.id }, actor, Date.now()),
    );
    return checklistResult(next, card.id);
  }

  /** Moves an item, alone, to a 1-based position. */
  function cardChecklistMove(params: Record<string, unknown>): ChecklistEditResult {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const itemRef = requireItemRef(params);
    const position = optionalInt(params, 'position');
    if (position === undefined || position < 1) {
      throw new BridgeCommandError('INVALID', '"position" must be a 1-based integer');
    }
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const item = runBoardOp(() => resolveCheckItem(card, itemRef));
    const next = editBoard(boardId, actor, card.id, (current) =>
      moveChecklistItem(current, { cardId: card.id, itemId: item.id, index: position - 1 }, actor, Date.now()),
    );
    return checklistResult(next, card.id, item.id);
  }

  /** Replaces the whole checklist from `items` or PowerPlan-style `text`. */
  function cardChecklistSet(params: Record<string, unknown>): ChecklistEditResult {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const fromItems = optionalChecklistEntries(params, 'items');
    const fromText = optionalString(params, 'text');
    if ((fromItems === undefined) === (fromText === undefined)) {
      throw new BridgeCommandError('INVALID', 'Pass either "items" or "text"');
    }
    const items = fromItems ?? parseChecklistText(fromText!);
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const next = editBoard(boardId, actor, card.id, (current) =>
      replaceChecklist(current, { cardId: card.id, items }, actor, Date.now()),
    );
    return checklistResult(next, card.id);
  }

  function cardArchive(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const next = editBoard(boardId, actor, card.id, (current) =>
      archiveCard(current, { cardId: card.id }, actor, Date.now()),
    );
    return summariseCard(next.cards.find((item) => item.id === card.id)!);
  }

  function cardRestore(params: Record<string, unknown>): CardListEntry {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const { board } = requireBoard(boardId);
    const card = runBoardOp(() => resolveCardRef(board, requireCardRef(params)));
    const next = editBoard(boardId, actor, card.id, (current) =>
      restoreCard(current, { cardId: card.id }, actor, Date.now()),
    );
    return summariseCard(next.cards.find((item) => item.id === card.id)!);
  }

  function agentLeave(params: Record<string, unknown>): AgentLeaveResult {
    const actor = requireActor(params);
    const boardIdParam = optionalString(params, 'boardId');
    const note = optionalString(params, 'note');
    const knownBoardId = boardIdParam ?? presence?.lastBoardOf(actor);
    if (knownBoardId) {
      const located = adapter.getBoard(knownBoardId);
      if (boardIdParam) {
        if (!located) {
          throw notABoardOrMissing(knownBoardId);
        }
        if (!located.board) {
          throw new BridgeCommandError('PRECONDITION', `Page "${located.title}" is not a board`);
        }
      }
      if (located?.board) {
        const currentBoard = located.board;
        const next = runBoardOp(() =>
          recordAgentLeave(currentBoard, actor, Date.now(), note),
        );
        adapter.updateBoard(knownBoardId, () => next);
      }
    }
    presence?.leave(actor);
    return { me: actor, boardId: knownBoardId };
  }

  function agentStatus(params: Record<string, unknown>): AgentStatusResult {
    const actor = requireActor(params);
    const text = requireString(params, 'text');
    const boardId = optionalString(params, 'boardId');
    const cardRef = params.card;
    let cardId: string | undefined;
    if (boardId && (typeof cardRef === 'string' || typeof cardRef === 'number')) {
      const { board } = requireBoard(boardId);
      cardId = runBoardOp(() => resolveCardRef(board, cardRef)).id;
    } else if (cardRef !== undefined && cardRef !== null && cardRef !== '') {
      throw new BridgeCommandError('INVALID', '"card" requires "boardId"');
    }
    recordAction(actor, { boardId, cardId, status: text });
    return { me: actor, text, boardId, cardId };
  }

  function boardUpdates(params: Record<string, unknown>): BoardUpdatesResult {
    const boardId = requireString(params, 'boardId');
    const { board } = requireBoard(boardId);
    const since = optionalInt(params, 'since');
    const mine = optionalBool(params, 'mine') === true;
    const me = optionalString(params, 'me') ?? optionalString(params, 'actor');
    const cursor = board.events.length ? board.events[board.events.length - 1].seq : 0;

    if (since === undefined) {
      return { events: [], cursor };
    }

    let events = board.events.filter((event) => event.seq > since);
    if (mine) {
      if (!me) {
        throw new BridgeCommandError('INVALID', '"mine" requires "me"');
      }
      events = events.filter((event) => {
        if (!event.cardId) return false;
        const card = board.cards.find((item) => item.id === event.cardId);
        return card?.assignee === me;
      });
    }

    return {
      events: events.map((event) => ({
        seq: event.seq,
        at: event.at,
        actor: event.actor,
        type: event.type,
        cardId: event.cardId,
        card: event.cardId
          ? board.cards.find((item) => item.id === event.cardId)?.number
          : undefined,
        from: event.from,
        to: event.to,
        text: event.text,
      })),
      cursor: events.length ? events[events.length - 1].seq : cursor,
    };
  }

  /**
   * Runs several card writes on one board as one command: one round trip, one
   * lease, all or nothing. Each op is a card tool's arguments plus `op` (the
   * tool name, with or without "card_"); `boardId` and `me` come from the
   * batch. If any op fails the board is put back as it was before the batch and
   * the error names the op.
   */
  function cardBatch(params: Record<string, unknown>): CardBatchResult {
    const actor = requireActor(params);
    const boardId = requireString(params, 'boardId');
    const ops = params.ops;
    if (!Array.isArray(ops) || ops.length === 0 || ops.length > MAX_BATCH) {
      throw new BridgeCommandError('INVALID', `"ops" must be an array of 1 to ${MAX_BATCH} operations`);
    }
    const plan = ops.map((raw, index) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new BridgeCommandError('INVALID', `ops[${index}] must be an object`);
      }
      const { op, ...args } = raw as Record<string, unknown>;
      const name = typeof op === 'string' ? (op.startsWith('card_') ? op : `card_${op}`) : '';
      if (!BATCH_OPS.has(name as BoardCommandName)) {
        throw new BridgeCommandError(
          'INVALID',
          `ops[${index}].op must be one of ${[...BATCH_OPS].map((n) => n.slice(5)).join(', ')}`,
        );
      }
      if (args.boardId !== undefined && args.boardId !== boardId) {
        throw new BridgeCommandError('INVALID', `ops[${index}] is on another board; a batch stays on one board`);
      }
      return { name: name as BoardCommandName, args: { ...args, boardId, actor, me: actor } };
    });
    const before = requireBoard(boardId).board;
    const results: Array<{ op: string; result: unknown }> = [];
    for (let index = 0; index < plan.length; index += 1) {
      const { name, args } = plan[index];
      try {
        results.push({ op: name, result: commands[name](args) });
      } catch (err) {
        adapter.updateBoard(boardId, () => before);
        const code = err instanceof BridgeCommandError ? err.code : 'INTERNAL';
        throw new BridgeCommandError(
          code,
          `ops[${index}] (${name}) failed, nothing was applied: ${(err as Error).message}`,
        );
      }
    }
    return { boardId, applied: results.length, results };
  }

  const commands: Record<BoardCommandName, (params: Record<string, unknown>) => unknown> = {
    board_list: boardList,
    board_create: boardCreate,
    board_read: boardRead,
    card_create: cardCreate,
    card_get: cardGet,
    card_update: cardUpdate,
    card_claim: cardClaim,
    card_release: cardRelease,
    card_move: cardMove,
    card_note: cardNote,
    card_check: cardCheck,
    card_checklist_add: cardChecklistAdd,
    card_checklist_update: cardChecklistUpdate,
    card_checklist_remove: cardChecklistRemove,
    card_checklist_move: cardChecklistMove,
    card_checklist_set: cardChecklistSet,
    card_archive: cardArchive,
    card_restore: cardRestore,
    agent_status: agentStatus,
    agent_leave: agentLeave,
    board_updates: boardUpdates,
    card_batch: cardBatch,
  };
  return commands;
}
