import { expect, test } from '@playwright/test';

/** Table view: the board is turned so your drop zone is at the bottom; the button turns it. */
test('the board starts in table view and the rotate button turns it a quarter at a time', async ({ page }) => {
  await page.goto('/');
  const board = page.locator('svg.board-main');
  await expect(board).toBeVisible();
  const turns = async () => Number(await board.getAttribute('data-turns'));
  const dims = async () => [Number(await board.getAttribute('data-board-w')), Number(await board.getAttribute('data-board-h'))];

  // The first killzone has Player 1's drop zone on its right-hand edge: one quarter turn.
  const start = await turns();
  expect(start).toBe(1);
  expect(await dims()).toEqual([22, 30]);

  const rotate = page.getByRole('button', { name: 'Rotate the board' });
  const box = await rotate.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  await rotate.click();
  expect(await turns()).toBe(2);
  expect(await dims()).toEqual([30, 22]);
  await rotate.click();
  await rotate.click();
  await rotate.click();
  expect(await turns()).toBe(start);
});
