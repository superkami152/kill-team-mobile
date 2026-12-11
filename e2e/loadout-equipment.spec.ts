import { expect, test } from '@playwright/test';

/**
 * The secret loadout screen lists the kill team's own faction equipment alongside the
 * universal options. Faction equipment was never registered into the game, so this list
 * used to hold the universal options only.
 */
test('the loadout screen offers faction equipment as well as universal equipment', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('svg.board-main')).toBeVisible();
  await page.getByRole('button', { name: /Roll off/ }).click();
  const take = page.getByRole('button', { name: /Take initiative/ });
  if (await take.count()) await take.click();
  await page.getByRole('button', { name: /Take the orange drop zone/ }).click();

  for (const who of [/I am Player 1/, /I am Player 2/]) {
    const handover = page.getByRole('button', { name: who });
    if (await handover.count()) await handover.click();
    await page.locator('.team-list button').first().click();
    for (let i = 0; i < 20; i++) {
      const add = page.locator('button.add:not([disabled])').first();
      if (!(await add.count())) break;
      await add.click();
    }
    await page.getByRole('button', { name: /Lock in Player/ }).click();
  }

  const handover = page.getByRole('button', { name: /I am Player 1/ });
  if (await handover.count()) await handover.click();
  await expect(page.locator('.prompt-title').first()).toContainText(/equipment and tac op/i);

  const faction = page.locator('.equipment-group.faction .equipment-options button');
  const universal = page.locator('.equipment-group.universal .equipment-options button');
  expect(await faction.count()).toBeGreaterThan(0);
  expect(await universal.count()).toBeGreaterThan(0);
  await expect(page.getByText(/Equipment — up to \d \(0\/\d\)/)).toBeVisible();

  // A faction option and a universal one count against the same allowance.
  await faction.first().click();
  await universal.first().click();
  await expect(page.getByText(/Equipment — up to \d \(2\/\d\)/)).toBeVisible();
});
