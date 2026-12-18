/**
 * REQ-PB-150 card_get reads many cards in one call.
 * REQ-PB-151 card_batch runs many card writes in one call, all or nothing.
 */
import { describe, expect, it } from 'vitest';
import {
  BridgeCommandError,
  createBoardCommands,
  createMemoryAdapter,
  type CardBatchResult,
  type CardGetManyResult,
  type CardListEntry,
} from './index';
import { createBoard, type BoardRef } from '../core';

const ME = 'agent-1';

function setup() {
  const ref: BoardRef = { id: 'b1', title: 'Board', board: createBoard() };
  const adapter = createMemoryAdapter([ref]);
  const commands = createBoardCommands(adapter);
  for (const title of ['One', 'Two', 'Three']) {
    commands.card_create({ boardId: 'b1', title, me: ME, actor: ME });
  }
  return { adapter, commands };
}

function bridgeError(fn: () => unknown): BridgeCommandError {
  try {
    fn();
  } catch (error) {
    if (error instanceof BridgeCommandError) return error;
    throw error;
  }
  throw new Error('expected BridgeCommandError');
}

describe('card_get with cards (REQ-PB-150)', () => {
  it('returns every card asked for, in order, and lists the ones not found', () => {
    const { commands } = setup();
    const result = commands.card_get({ boardId: 'b1', cards: [3, '#1', 99, 1] }) as CardGetManyResult;
    expect(result.cards.map((card) => card.title)).toEqual(['Three', 'One']);
    expect(result.cards[0].history.length).toBeGreaterThan(0);
    expect(result.missing).toHaveLength(1);
    expect(result.missing[0].card).toBe(99);
    expect(result.missing[0].error).toMatch(/^NOT_FOUND/);
  });

  it('keeps the single-card shape when called with card', () => {
    const { commands } = setup();
    const result = commands.card_get({ boardId: 'b1', card: 2 }) as { card: { title: string } };
    expect(result.card.title).toBe('Two');
  });

  it('rejects card and cards together, and empty or oversized lists', () => {
    const { commands } = setup();
    expect(bridgeError(() => commands.card_get({ boardId: 'b1', card: 1, cards: [2] })).code).toBe('INVALID');
    expect(bridgeError(() => commands.card_get({ boardId: 'b1', cards: [] })).code).toBe('INVALID');
    const many = Array.from({ length: 51 }, (_, i) => i + 1);
    expect(bridgeError(() => commands.card_get({ boardId: 'b1', cards: many })).code).toBe('INVALID');
  });
});

describe('card_batch (REQ-PB-151)', () => {
  it('runs every op in order with the batch actor and returns each result', () => {
    const { adapter, commands } = setup();
    const result = commands.card_batch({
      boardId: 'b1',
      me: ME,
      actor: ME,
      ops: [
        { op: 'claim', card: 1 },
        { op: 'card_move', card: 1, to: 'doing' },
        { op: 'note', card: 1, text: 'started' },
        { op: 'checklist_set', card: 1, text: '- [ ] a\n- [x] b' },
        { op: 'create', title: 'Four', column: 'done' },
      ],
    }) as CardBatchResult;
    expect(result.applied).toBe(5);
    expect(result.results.map((entry) => entry.op)).toEqual([
      'card_claim',
      'card_move',
      'card_note',
      'card_checklist_set',
      'card_create',
    ]);
    const board = adapter.getBoard('b1')!.board;
    const one = board.cards.find((card) => card.number === 1)!;
    expect(one.column).toBe('doing');
    expect(one.assignee).toBe(ME);
    expect(one.notes[0].author).toBe(ME);
    expect(one.checklist.map((item) => item.done)).toEqual([false, true]);
    const four = result.results[4].result as CardListEntry;
    expect(four.assignee).toBe(ME);
  });

  it('applies nothing when one op fails, and names that op', () => {
    const { adapter, commands } = setup();
    const before = adapter.getBoard('b1')!.board;
    const error = bridgeError(() =>
      commands.card_batch({
        boardId: 'b1',
        me: ME,
        actor: ME,
        ops: [
          { op: 'move', card: 1, to: 'doing' },
          { op: 'create', title: 'Five' },
          { op: 'move', card: 2, to: 'waiting' },
        ],
      }),
    );
    expect(error.code).toBe('QUESTION_REQUIRED');
    expect(error.message).toMatch(/ops\[2\] \(card_move\)/);
    expect(adapter.getBoard('b1')!.board).toEqual(before);
  });

  it('rejects unknown ops, other boards and a missing actor before touching the board', () => {
    const { commands } = setup();
    expect(bridgeError(() => commands.card_batch({ boardId: 'b1', me: ME, ops: [{ op: 'delete', card: 1 }] })).code).toBe('INVALID');
    expect(bridgeError(() => commands.card_batch({ boardId: 'b1', me: ME, ops: [{ op: 'note', boardId: 'b2', card: 1, text: 'x' }] })).code).toBe('INVALID');
    expect(bridgeError(() => commands.card_batch({ boardId: 'b1', me: ME, ops: [] })).code).toBe('INVALID');
    expect(bridgeError(() => commands.card_batch({ boardId: 'b1', ops: [{ op: 'claim', card: 1 }] })).code).toBe('NAME_REQUIRED');
  });
});
