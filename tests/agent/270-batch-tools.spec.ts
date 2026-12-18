/**
 * Covers: REQ-PB-150, REQ-PB-151
 *
 * card_get with `cards` and card_batch run in the real app: one command reads
 * several cards, one command applies several writes and the board shows them,
 * and a failing op leaves the board exactly as it was.
 */
import { expect, test } from '@playwright/test';
import { getBoard, getFile, openApp, runBridge, runBridgeExpectingError } from '../helpers';

test.describe('270 - Batch board tools', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test('REQ-PB-150/151 one card_get reads many cards; one card_batch applies many writes, or none', async ({ page }) => {
    const boardId = (await getFile(page)).activeBoardId as string;
    for (const title of ['Alpha', 'Beta', 'Gamma']) {
      await runBridge(page, 'card_create', { boardId, title, actor: 'feature-1' });
    }

    const read = await runBridge<{ cards: Array<{ title: string }>; missing: Array<{ card: unknown }> }>(
      page,
      'card_get',
      { boardId, cards: ['#3', 1, 42] },
    );
    expect(read.cards.map((card) => card.title)).toEqual(['Gamma', 'Alpha']);
    expect(read.missing.map((entry) => entry.card)).toEqual([42]);

    const batch = await runBridge<{ applied: number }>(page, 'card_batch', {
      boardId,
      actor: 'feature-1',
      ops: [
        { op: 'claim', card: 1 },
        { op: 'move', card: 1, to: 'doing' },
        { op: 'note', card: 1, text: 'Starting' },
        { op: 'move', card: 2, to: 'done' },
      ],
    });
    expect(batch.applied).toBe(4);
    await expect(page.getByTestId('board-card-1')).toContainText('Alpha');
    const board = await getBoard(page, boardId);
    const alpha = board.cards.find((card) => card.number === 1)!;
    expect(alpha.column).toBe('doing');
    expect(alpha.assignee).toBe('feature-1');
    expect(board.cards.find((card) => card.number === 2)!.column).toBe('done');

    const failed = await runBridgeExpectingError(page, 'card_batch', {
      boardId,
      actor: 'feature-1',
      ops: [
        { op: 'move', card: 3, to: 'doing' },
        { op: 'move', card: 3, to: 'waiting' },
      ],
    });
    expect(failed.code).toBe('QUESTION_REQUIRED');
    expect(failed.message).toContain('ops[1]');
    expect(await getBoard(page, boardId)).toEqual(board);
  });
});
