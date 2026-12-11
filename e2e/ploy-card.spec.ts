import { expect, test } from '@playwright/test';

type DebugStore = {
  state: {
    phase: string;
    strategyStep?: string;
    teams: Record<'p1' | 'p2', { cp: number; gambitsUsedTP: string[] }>;
  };
  seats: { seats: Record<string, string>; teams: Record<string, string> };
  setSeats(c: object): void;
  subscribe(fn: () => void): () => void;
};

/**
 * Tapping a strategic gambit opens its rule card; nothing is spent until Use is pressed.
 * (It used to play the gambit on the first tap, so reading one meant using it.)
 */
test('a strategic gambit can be read before it is used', async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto('/');
  await expect(page.locator('svg.board-main')).toBeVisible();

  // Both seats play themselves through setup and deployment, then hand back to two people the
  // moment the first Gambit step opens, before either AI can choose a gambit.
  await page.evaluate(() => {
    const s = (window as unknown as { __ktStore: DebugStore }).__ktStore;
    s.setSeats({ seats: { p1: 'recruit', p2: 'recruit' }, teams: { p1: 'kasrkin', p2: 'angel-of-death' } });
    const off = s.subscribe(() => {
      if (s.state.phase === 'strategy' && s.state.strategyStep === 'gambit') {
        s.setSeats({ seats: { p1: 'human', p2: 'human' }, teams: { ...s.seats.teams } });
        off();
      }
    });
  });

  // The opening roll-off is always a person's tap; the seats take it from there.
  await page.getByRole('button', { name: /Roll off/ }).click();
  // A few steps stay a person's tap whoever is seated (the reveal, "Begin the battle", the
  // initiative roll-off): press the screen's main button until the Gambit step is up.
  const title = page.locator('.prompt-title').first();
  for (let i = 0; i < 400; i++) {
    if (/strategic gambit/i.test((await title.textContent()) ?? '')) break;
    const main = page.locator('button.primary[data-action]:visible:not([disabled])').first();
    if (await main.count()) await main.click().catch(() => undefined);
    else await page.waitForTimeout(300);
  }
  await expect(title).toContainText(/strategic gambit/i);
  const picker = page.locator('.ploy-picker');
  await expect(picker).toBeVisible();
  const first = picker.locator('button').first();
  const label = (await first.locator('.entry-name').textContent())!.split(' · ')[0]!.trim();

  const spent = () =>
    page.evaluate(() => {
      const s = (window as unknown as { __ktStore: DebugStore }).__ktStore.state;
      return [...s.teams.p1.gambitsUsedTP, ...s.teams.p2.gambitsUsedTP].length;
    });

  // Read it: the card opens with the printed rule, and nothing is spent.
  await first.click();
  const card = page.getByRole('dialog', { name: new RegExp(`^Ploy: ${label}`, 'i') });
  await expect(card).toBeVisible();
  await expect(card.locator('.ploy-text')).not.toBeEmpty();
  await expect(card.getByText('Strategic gambit')).toBeVisible();
  expect(await spent()).toBe(0);

  // Back out: still nothing spent, still in the Gambit step.
  await card.locator('.overlay-foot').getByRole('button', { name: 'Back', exact: true }).click();
  await expect(card).toBeHidden();
  expect(await spent()).toBe(0);
  await expect(page.locator('.prompt-title').first()).toContainText(/strategic gambit/i);

  // Use it from the card.
  await first.click();
  await card.getByRole('button', { name: /^Use / }).click();
  await expect(card).toBeHidden();
  await expect.poll(spent).toBe(1);
});
