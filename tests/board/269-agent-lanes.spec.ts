/**
 * Covers: REQ-PB-143 (PowerScroll REQ-BOARD-074, REQ-BOARD-075, REQ-BOARD-076, REQ-BOARD-082)
 *
 * Owner request 2026-12-17: vertical agent lanes in PowerScroll and PowerBoard. PowerBoard gains
 * PowerScroll's Lanes view, one column per agent by default. Ported from PowerScroll's
 * tests/board/257-agent-lanes.spec.ts and 269-lanes-columns.spec.ts.
 */
import { expect, test, type Page } from '@playwright/test';
import { openBoard, runBridge } from '../helpers';

async function create(page: Page, boardId: string, title: string, checklist: string[] = [], labels: string[] = []) {
  const made = await runBridge<any>(page, 'card_create', { boardId, title, checklist, labels, actor: 'planner' });
  return (made?.card?.number ?? made?.number) as number;
}

test('Lanes shows one column per agent: what it holds now over what it finished, and what needs you', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('powerboard-lanes-bubble', 'off'));
  const boardId = await openBoard(page);
  const model = await create(page, boardId, 'Lane model from board events', ['Read contract types', 'Group events by actor', 'Unit tests'], ['lanes']);
  const spec = await create(page, boardId, 'Spec for the lane model', ['Write spec']);
  const fade = await create(page, boardId, 'Trail fades after 10 min', ['Fade curve']);
  await runBridge(page, 'card_claim', { boardId, card: model, actor: 'feature-1' });
  await runBridge(page, 'card_move', { boardId, card: model, to: 'doing', actor: 'feature-1' });
  await runBridge(page, 'card_check', { boardId, card: model, item: 1, done: true, actor: 'feature-1' });
  await runBridge(page, 'card_claim', { boardId, card: spec, actor: 'sonnet-1' });
  await runBridge(page, 'card_move', { boardId, card: spec, to: 'done', actor: 'sonnet-1' });
  await runBridge(page, 'card_claim', { boardId, card: fade, actor: 'sonnet-1' });
  await runBridge(page, 'card_move', { boardId, card: fade, to: 'waiting', question: 'Fade to nothing, or keep a ghost?', actor: 'sonnet-1' });

  await page.getByTestId('board-view-lanes').click();
  const lanes = page.getByTestId('agent-lanes');
  await expect(lanes).toHaveAttribute('data-orientation', 'columns');
  const names = await page.locator('[data-testid^="agent-lane-status-"]').evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute('data-testid')!.replace('agent-lane-status-', '')));
  expect(names).toEqual(['planner', 'feature-1', 'sonnet-1']);

  await expect(page.getByTestId('agent-lane-feature-1')).toHaveAttribute('data-status', 'working');
  await expect(page.getByTestId('agent-lane-now-feature-1')).toContainText(`#${model} Lane model from board events`);
  await expect(page.getByTestId('agent-lane-item-feature-1')).toHaveText('Group events by actor');
  await expect(page.getByTestId('agent-lane-count-feature-1')).toHaveText('1/3 items');
  await expect(page.getByTestId('agent-lane-sonnet-1')).toHaveAttribute('data-status', 'needs');
  await expect(page.getByTestId('agent-lane-question-sonnet-1')).toHaveText('“Fade to nothing, or keep a ghost?”');
  await expect(page.getByTestId('agent-lane-planner')).toHaveAttribute('data-status', 'idle');

  // Columns side by side; in a column the Now card sits above the finished cards.
  const a = (await page.getByTestId('agent-lane-feature-1').boundingBox())!;
  const b = (await page.getByTestId('agent-lane-sonnet-1').boundingBox())!;
  expect(Math.abs(a.y - b.y)).toBeLessThan(2);
  expect(b.x).toBeGreaterThan(a.x + a.width - 2);
  const now = (await page.getByTestId('agent-lane-now-sonnet-1').boundingBox())!;
  const chip = (await page.getByTestId(`agent-lane-chip-${spec}`).boundingBox())!;
  expect(now.y + now.height).toBeLessThanOrEqual(chip.y);

  // Needs me keeps only the lane waiting on the owner.
  await page.getByTestId('board-filter-needs-me').click();
  await expect(page.locator('[data-testid^="agent-lane-status-"]')).toHaveCount(1);
  await expect(page.getByTestId('agent-lane-sonnet-1')).toBeVisible();

  // Rows brings back the horizontal lanes; both choices are kept in this browser.
  await page.getByTestId('agent-lanes-orientation-rows').click();
  await expect(lanes).toHaveAttribute('data-orientation', 'rows');
  expect(await page.evaluate(() => [localStorage.getItem('powerboard-board-view'), localStorage.getItem('powerboard-lanes-orientation')]))
    .toEqual(['lanes', 'rows']);

  // Cards open from a lane; Cards brings the columns back.
  await page.getByTestId('agent-lane-now-sonnet-1').click();
  await expect(page.getByTestId('board-card-overlay')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByTestId('board-view-cards').click();
  await expect(page.getByTestId('board-column-todo')).toBeVisible();
});

test('Lanes says so when no agent has worked on the board yet', async ({ page }) => {
  await openBoard(page);
  await page.getByTestId('board-view-lanes').click();
  await expect(page.getByTestId('agent-lanes')).toContainText('No agent has worked on this board yet');
});
