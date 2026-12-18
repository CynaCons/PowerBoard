/**
 * Covers: REQ-PB-144 (PowerScroll REQ-BOARD-083)
 *
 * Owner request 2026-12-18: "I want a trail (vertical one) showing the tasks or sub tasks completed
 * by agents. At the top, always the freshest and current task." Ported from PowerScroll's
 * tests/board/270-lanes-trail.spec.ts.
 */
import { expect, test } from '@playwright/test';
import { openBoard, runBridge } from '../helpers';

test('The trail lists steps and finished cards newest first under the Now card; Rows shows cards only', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('powerboard-lanes-bubble', 'off'));
  const boardId = await openBoard(page);
  const made = async (title: string, checklist: string[]) => {
    const result = await runBridge<any>(page, 'card_create', { boardId, title, checklist, actor: 'planner' });
    return (result?.card?.number ?? result?.number) as number;
  };
  const actor = 'feature-1';
  const held = await made('Held now', ['Read the code', 'Write the fix', 'Tests']);
  const side = await made('Side job', []);
  // Events a few milliseconds apart, so their order in time is not a tie.
  const step = () => page.waitForTimeout(15);

  await runBridge(page, 'card_claim', { boardId, card: held, actor });
  await runBridge(page, 'card_move', { boardId, card: held, to: 'doing', actor });
  await step();
  await runBridge(page, 'card_check', { boardId, card: held, item: 1, done: true, actor });
  await step();
  await runBridge(page, 'card_claim', { boardId, card: side, actor });
  await runBridge(page, 'card_move', { boardId, card: side, to: 'done', actor });
  await step();
  await runBridge(page, 'card_check', { boardId, card: held, item: 2, done: true, actor });
  // The lane still holds the first card.
  await runBridge(page, 'card_claim', { boardId, card: held, actor });

  await page.getByTestId('board-view-lanes').click();
  await expect(page.getByTestId('agent-lanes')).toHaveAttribute('data-orientation', 'columns');
  await expect(page.getByTestId('agent-lane-now-feature-1')).toContainText('Held now');

  const tape = page.getByTestId('agent-lane-tape-feature-1');
  const steps = tape.getByTestId('agent-lane-step-feature-1');
  await expect(steps).toHaveCount(2);
  const entries = () => tape.locator('> li').evaluateAll((items) => items.map((item) => {
    const chip = item.querySelector('[data-testid^="agent-lane-chip-"]');
    return chip ? `card:${chip.textContent}` : `step:${item.querySelector('.agent-lane__step-text')?.textContent}@${item.getAttribute('data-card')}`;
  }));
  // Newest first: the second tick, the finished card, the first tick.
  expect(await entries()).toEqual([
    `step:Write the fix@${held}`,
    `card:✓#${side} Side job`,
    `step:Read the code@${held}`,
  ]);
  // Each step names its card.
  await expect(steps.first()).toContainText(`#${held}`);
  // The freshest entry sits under the Now card, which stays on top.
  const now = await page.getByTestId('agent-lane-now-feature-1').boundingBox();
  const first = await steps.first().boundingBox();
  const chip = await page.getByTestId(`agent-lane-chip-${side}`).boundingBox();
  expect(now!.y + now!.height).toBeLessThanOrEqual(first!.y);
  expect(first!.y + first!.height).toBeLessThanOrEqual(chip!.y + 1);

  // Unticking an item takes its step off the trail.
  await runBridge(page, 'card_check', { boardId, card: held, item: 1, done: false, actor });
  await expect(steps).toHaveCount(1);
  expect(await entries()).toEqual([`step:Write the fix@${held}`, `card:✓#${side} Side job`]);

  // Rows keeps the tape of finished cards only.
  await page.getByTestId('agent-lanes-orientation-rows').click();
  await expect(page.getByTestId('agent-lanes')).toHaveAttribute('data-orientation', 'rows');
  await expect(page.getByTestId('agent-lane-step-feature-1')).toHaveCount(0);
  await expect(page.getByTestId('agent-lane-tape-feature-1').getByTestId(`agent-lane-chip-${side}`)).toBeVisible();
});
