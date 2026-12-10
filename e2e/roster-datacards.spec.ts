import { expect, test, type Page } from '@playwright/test';

/** Open the roster workbench and pick a kill team by name. */
async function openTeam(page: Page, name: string) {
  await page.goto('/');
  await expect(page.locator('svg.board-main')).toBeVisible();
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Rosters/ }).click();
  await page.getByRole('searchbox', { name: 'Search kill teams' }).fill(name);
  await page.locator('.team-list button').filter({ hasText: name }).first().click();
}

test('each operative has its datacard, and a leader picked from the list is listed once', async ({ page }, info) => {
  await openTeam(page, 'Deathwatch');
  // One Watch Sergeant row, not two (the leader is one of the five from the list).
  await expect(page.getByRole('button', { name: 'Datacard: Watch Sergeant' })).toHaveCount(1);

  await page.getByRole('button', { name: 'Datacard: Watch Sergeant' }).click();
  const sheet = page.getByRole('dialog', { name: /Datacard: .*Watch Sergeant/i });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Plasma pistol');
  await expect(sheet).toContainText('Abilities');
  await expect(sheet).toContainText(/APL 3/);
  await page.waitForTimeout(400); // let the sheet's slide-in finish
  await page.screenshot({ path: `test-results/datacard-${info.project.name}.png` });

  // Add straight from the datacard.
  await sheet.getByRole('button', { name: /Add Watch Sergeant/ }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator('.op-chip')).toHaveCount(1);
  await expect(page.locator('.op-chip .op-sub').first()).toHaveText('fixed weapons');
  // The validator counts it as the leader.
  await expect(page.locator('.tag', { hasText: /1\/1 leader/ })).toBeVisible();
});

test('operatives with weapon choices say so until the choice is made', async ({ page }, info) => {
  await openTeam(page, 'Kasrkin');
  // Five Gunner entries, each told apart by its weapon.
  await expect(page.getByRole('button', { name: 'Datacard: Gunner' }).filter({ hasText: 'Meltagun' })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Datacard: Gunner' }).filter({ hasText: 'Flamer' })).toHaveCount(1);
  const sergeant = page.getByRole('button', { name: /Datacard: .*Sergeant/ }).first();
  await expect(sergeant).toContainText('weapon choice');
  await page.locator('button.add:not([disabled])').first().click();
  const chip = page.locator('.op-chip').first();
  // The builder starts every operative on its default loadout, and says so.
  await expect(chip).toHaveClass(/default-choice/);
  await expect(chip.locator('.op-sub')).toHaveText('default weapons');
  await page.screenshot({ path: `test-results/needs-choice-${info.project.name}.png` });

  // Change it on the operative's card under "Your kill team": the chip updates.
  const select = page.locator('.op-card select').first();
  const options = await select.locator('option').evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
  const current = await select.inputValue();
  const other = options.find((v) => v && v !== current)!;
  await select.selectOption(other);
  await expect(chip).not.toHaveClass(/default-choice/);
  await expect(chip.locator('.op-sub')).toHaveText('weapons chosen');
});
