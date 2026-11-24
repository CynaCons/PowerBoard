import { describe, expect, it } from 'vitest';
import {
  BOARD_BATCH_MAX_OPS,
  createBoardCommands,
  createMemoryAdapter,
  type BoardBatchOutcome,
  type BoardBatchResult,
  type BoardReadResult,
  type CardListEntry,
  type PresenceSink,
} from './index';
import { createBoard } from '../core';

// board_batch: many card writes in one call, written once (REQ-PB-142).

function setup() {
  const adapter = createMemoryAdapter([{ id: 'b1', title: 'Board', board: createBoard() }]);
  let writes = 0;
  const counted = { ...adapter, updateBoard: (id: string, fn: Parameters<typeof adapter.updateBoard>[1]) => {
    writes += 1;
    adapter.updateBoard(id, fn);
  } };
  const actions: Array<{ actor: string; cardId?: string }> = [];
  const presence: PresenceSink = {
    recordAction: (actor, info) => actions.push({ actor, cardId: info?.cardId }),
    leave: () => {},
    lastBoardOf: () => undefined,
  };
  const commands = createBoardCommands(counted, presence);
  const batch = (params: Record<string, unknown>) =>
    commands.board_batch({ boardId: 'b1', actor: 'planner', ...params }) as BoardBatchResult;
  const cards = () => (commands.board_read({ boardId: 'b1' }) as BoardReadResult).cards;
  return { commands, batch, cards, writes: () => writes, actions, adapter };
}

describe('board_batch REQ-PB-142', () => {
  it('REQ-PB-142 runs ops in order, resolves "$n" and writes the board once', () => {
    const { batch, cards, writes, actions } = setup();
    const result = batch({
      ops: [
        { tool: 'card_create', args: { title: 'Parse config', labels: ['core'], checklist: ['Lexer'] } },
        { tool: 'card_create', args: { title: 'Write tests' } },
        { tool: 'card_claim', args: { card: '$0' } },
        { tool: 'card_move', args: { card: '$0', to: 'doing' } },
        { tool: 'card_check', args: { card: '$0', item: 1, done: true } },
        { tool: 'card_note', args: { card: '#2', text: 'after #1' } },
      ],
    });
    expect(result).toMatchObject({ boardId: 'b1', atomic: true, applied: 6 });
    expect(result.results).toHaveLength(6);
    expect(writes()).toBe(1);
    expect(cards().map((card) => [card.number, card.title, card.column, card.assignee])).toEqual([
      [2, 'Write tests', 'todo', undefined],
      [1, 'Parse config', 'doing', 'planner'],
    ]);
    expect((result.results[4] as CardListEntry).checklist).toEqual({ done: 1, total: 1 });
    expect(actions.every((entry) => entry.actor === 'planner')).toBe(true);
    expect(actions.some((entry) => entry.cardId === (result.results[0] as CardListEntry).id)).toBe(true);
  });

  it('REQ-PB-142 atomic: a failing op writes nothing and is named with its own error code', () => {
    const { batch, cards, writes } = setup();
    expect(() =>
      batch({
        ops: [
          { tool: 'card_create', args: { title: 'Kept?' } },
          { tool: 'card_move', args: { card: '$0', to: 'waiting' } },
        ],
      }),
    ).toThrow(expect.objectContaining({ code: 'QUESTION_REQUIRED', message: expect.stringMatching(/^op 1 \(card_move\): /) }));
    expect(cards()).toEqual([]);
    expect(writes()).toBe(0);
  });

  it('REQ-PB-142 atomic:false applies what succeeds and reports each op', () => {
    const { batch, cards, writes } = setup();
    const result = batch({
      atomic: false,
      ops: [
        { tool: 'card_create', args: { title: 'One' } },
        { tool: 'card_note', args: { card: 99, text: 'nobody' } },
        { tool: 'card_create', args: { title: '' } },
        { tool: 'card_note', args: { card: '$2', text: 'refers to a failed op' } },
        { tool: 'card_archive', args: { card: '$0' } },
      ],
    });
    const outcomes = result.results as BoardBatchOutcome[];
    expect(outcomes.map((entry) => (entry.ok ? 'ok' : entry.error.code))).toEqual([
      'ok', 'NOT_FOUND', 'INVALID', 'INVALID', 'ok',
    ]);
    expect(outcomes[3]).toMatchObject({ ok: false, error: { message: expect.stringMatching(/earlier op that succeeded/) } });
    expect(result.applied).toBe(2);
    expect(writes()).toBe(1);
    expect(cards()).toEqual([]);
  });

  it('REQ-PB-142 rejects bad batches before touching the board', () => {
    const { batch, commands, writes } = setup();
    expect(() => batch({ ops: [] })).toThrow(/"ops" must be an array of 1 to 50/);
    expect(() => batch({ ops: Array.from({ length: BOARD_BATCH_MAX_OPS + 1 }, () => ({ tool: 'card_create', args: { title: 'x' } })) })).toThrow(/1 to 50/);
    expect(() => batch({ ops: [{ tool: 'card_get', args: { card: 1 } }] })).toThrow(/op 0: "tool" must be one of card_create/);
    expect(() => batch({ ops: [{ tool: 'board_batch' }] })).toThrow(/op 0: "tool"/);
    expect(() => batch({ ops: [{ tool: 'card_create', args: 'x' }] })).toThrow(/"args" must be an object/);
    expect(() => batch({ ops: [{ tool: 'card_create', args: { title: 'x', boardId: 'b2' } }] })).toThrow(/"boardId" is set once on the batch/);
    expect(() => batch({ ops: [{ tool: 'card_create', args: { title: 'x', me: 'someone-else' } }] })).toThrow(/"me" is set once/);
    expect(() => batch({ ops: [{ tool: 'card_claim', args: { card: '$0' } }] })).toThrow(/earlier op/);
    expect(() => commands.board_batch({ boardId: 'b1', ops: [{ tool: 'card_create', args: { title: 'x' } }] })).toThrow(
      expect.objectContaining({ code: 'NAME_REQUIRED' }),
    );
    expect(() => batch({ boardId: 'nope', ops: [{ tool: 'card_create', args: { title: 'x' } }] })).toThrow(
      expect.objectContaining({ code: 'NOT_FOUND' }),
    );
    expect(writes()).toBe(0);
  });

  it('REQ-PB-142 events and history match the same ops sent one by one', () => {
    const one = setup();
    const many = setup();
    one.batch({ ops: [
      { tool: 'card_create', args: { title: 'A' } },
      { tool: 'card_move', args: { card: '$0', to: 'done' } },
    ] });
    many.commands.card_create({ boardId: 'b1', title: 'A', actor: 'planner' });
    many.commands.card_move({ boardId: 'b1', card: 1, to: 'done', actor: 'planner' });
    const types = (s: ReturnType<typeof setup>) =>
      s.adapter.getBoard('b1')!.board.events.map((event) => [event.type, event.actor, event.to]);
    expect(types(one)).toEqual(types(many));
  });
});
