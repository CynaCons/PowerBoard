/**
 * Covers: REQ-PB-145 (PowerScroll REQ-BOARD-084)
 *
 * Owner answer 2026-12-18: "Idle shrink is good, but also I guess main cards should be a bit wider,
 * if it doesn't fit on a screen we can scroll using Shift Scroll". Ported from PowerScroll's
 * tests/board/271-lanes-width.spec.ts.
 */
import { expect, test } from '@playwright/test';
import { openBoard, runBridge } from '../helpers';

test('idle agents are strips that open and fold; busy columns are wide; Shift + wheel scrolls sideways', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('powerboard-lanes-bubble', 'off'));
  const boardId = await openBoard(page);
  const made = async (title: string, actor = 'planner') => {
    const result = await runBridge<any>(page, 'card_create', { boardId, title, checklist: ['Step'], actor });
    return (result?.card?.number ?? result?.number) as number;
  };
  // planner only creates cards: an idle lane with nothing done.
  for (const name of ['agent-a', 'agent-b', 'agent-c', 'agent-d', 'agent-e']) {
    const card = await made(`Work for ${name}`);
    await runBridge(page, 'card_claim', { boardId, card, actor: name });
    await runBridge(page, 'card_move', { boardId, card, to: 'doing', actor: name });
  }
  await page.getByTestId('board-view-lanes').click();

  const planner = page.getByTestId('agent-lane-planner');
  await expect(planner).toHaveClass(/agent-lane--slim/);
  expect((await planner.boundingBox())!.width).toBeLessThan(60);
  // Busy columns get at least 256 px.
  expect((await page.getByTestId('agent-lane-agent-a').boundingBox())!.width).toBeGreaterThanOrEqual(255);

  // Five busy columns don't fit: the bar says so, and Shift + wheel scrolls sideways.
  await expect(page.getByTestId('agent-lanes-more')).toBeVisible();
  const scroller = page.locator('.agent-lanes__scroll');
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(0);
  await page.getByTestId('agent-lane-agent-b').hover();
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Shift');
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  // A click opens the strip into a lane; a click on its head folds it again.
  await page.getByTestId('agent-lane-open-planner').click();
  await expect(planner).not.toHaveClass(/agent-lane--slim/);
  await expect(page.getByTestId('agent-lane-now-planner')).toBeVisible();
  // An open idle lane is narrower than a busy one but keeps a readable width, even when
  // the columns overflow (it used to be squeezed to about 110 px).
  const open = (await planner.boundingBox())!.width;
  expect(open).toBeGreaterThanOrEqual(230);
  expect(open).toBeLessThan((await page.getByTestId('agent-lane-agent-a').boundingBox())!.width);
  await planner.locator('.agent-lane__head').click();
  await expect(planner).toHaveClass(/agent-lane--slim/);
});
