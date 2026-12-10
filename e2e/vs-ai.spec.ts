import { expect, test, type Page } from '@playwright/test';

/**
 * Playing against the built-in AI: pick it on the first screen, set up your own kill team,
 * and the AI selects, deploys and plays Player 2 by itself.
 */

const promptTitle = (page: Page) => page.locator('.prompt-title').first();
const screenId = (page: Page) => page.locator('.topbar').getAttribute('data-screen');

/** Screen points spread over the current drop-zone spotlight (unused: kept for manual runs). */
async function zonePoints(page: Page) {
  return page.evaluate(() => {
    const svg = document.querySelector('svg.board-main')!;
    const r = svg.getBoundingClientRect();
    const [vx, vy, vw, vh] = (svg.getAttribute('viewBox') ?? '').split(' ').map(Number);
    const poly = document.querySelector('.zone-spotlight polygon:last-of-type') as SVGGraphicsElement | null;
    if (!poly) return [];
    const b = poly.getBBox();
    const toScreen = (wx: number, wy: number) => ({
      x: r.left + ((wx - vx!) / vw!) * r.width,
      y: r.top + ((22 - wy - vy!) / vh!) * r.height,
    });
    const pts = [];
    for (let fy = 0.1; fy < 0.95; fy += 0.11) for (let fx = 0.08; fx < 0.95; fx += 0.09) pts.push(toScreen(b.x + b.width * fx, b.y + b.height * fy));
    return pts;
  });
}

test.describe.configure({ mode: 'serial' });

test('the opponent can be changed from the peek on a phone', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'pixel-7', 'phone layout');
  await page.goto('/');
  await expect(page.locator('svg.board-main')).toBeVisible();
  const opp = page.locator('[data-action="opponent"]');
  await expect(opp).toHaveText(/Opponent: A person/);
  await opp.click();
  await expect(opp).toHaveText(/Opponent: AI · Recruit/);
  await opp.click();
  await opp.click();
  await expect(opp).toHaveText(/Opponent: AI · Elite/);
  await opp.click();
  await expect(opp).toHaveText(/Opponent: A person/);
});

test('the AI plays Player 2: setup, deployment and its turns', async ({ page }, testInfo) => {
  // The desktop layout shows the battle log beside the board, which this test reads.
  test.skip(testInfo.project.name !== 'desktop', 'reads the desktop log rail');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await page.goto('/');
  await expect(page.locator('svg.board-main')).toBeVisible();

  // Choose the opponent before the roll-off.
  await page.getByRole('button', { name: 'AI · Veteran', exact: true }).click();
  await expect(page.getByRole('button', { name: 'AI · Veteran', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('select').selectOption('kasrkin');

  await page.getByRole('button', { name: /Roll off/ }).click();
  // If we won the roll-off we choose; if the AI won, it chooses by itself.
  // Whoever won the roll-off: if it was us, take initiative and a drop zone; if it was the AI,
  // it does both by itself and we land on "Choose your kill team".
  const choose = page.getByRole('button', { name: /Choose kill team/ });
  for (let i = 0; i < 40 && !(await choose.isVisible()); i++) {
    const take = page.getByRole('button', { name: /Take initiative/ });
    const zone = page.getByRole('button', { name: /Take the .* drop zone/ }).first();
    if (await take.isVisible()) await take.click();
    else if (await zone.isVisible()) await zone.click();
    else await page.waitForTimeout(250);
  }

  // Our kill team: no "hand the device over" with a single human.
  await page.getByRole('button', { name: /Choose kill team/ }).click();
  await page.locator('.team-list button').first().click();
  for (let i = 0; i < 20; i++) {
    const add = page.locator('button.add:not([disabled])').first();
    if (!(await add.count())) break;
    await add.click();
  }
  await page.getByRole('button', { name: /Lock in Player 1/ }).click();

  // Loadout for us; the AI picks its kill team and tac op by itself.
  await page.getByRole('button', { name: /^Continue$/ }).click({ timeout: 15_000 });
  await page.locator('.tac-ops button').first().click();
  await page.getByRole('button', { name: /^Confirm — / }).click();
  await page.getByRole('button', { name: /Reveal and deploy/ }).click({ timeout: 15_000 });

  // Deployment alternates. Tap-to-deploy is covered by the smoke suite; here the autopilot
  // places our operatives too (via the debug hook) so the test is about the AI, not tapping.
  await page.evaluate(() => {
    const s = (window as unknown as { __ktStore: { seats: { seats: object; teams: object }; setSeats(c: object): void } }).__ktStore;
    s.setSeats({ seats: { ...s.seats.seats, p1: 'recruit' }, teams: { ...s.seats.teams } });
  });
  let sawAi = false;
  const begin = page.getByRole('button', { name: /Begin the battle/ });
  for (let i = 0; i < 200 && !(await begin.isVisible()); i++) {
    if ((await screenId(page)) === 'ai.thinking') sawAi = true;
    await page.waitForTimeout(150);
  }
  await page.evaluate(() => {
    const s = (window as unknown as { __ktStore: { seats: { seats: object; teams: object }; setSeats(c: object): void } }).__ktStore;
    s.setSeats({ seats: { ...s.seats.seats, p1: 'human' }, teams: { ...s.seats.teams } });
  });
  await begin.click();
  expect(sawAi).toBe(true);

  // Into the battle: the AI takes its own turns (the log grows while it is up).
  await expect.poll(async () => (await screenId(page)) ?? '', { timeout: 20_000 }).not.toMatch(/^setup\./);
  // Desktop layout shows the battle log beside the board.
  const logCount = async () => page.locator('.log > div').count();
  const before = await logCount();
  // Drive our side with whatever primary button the screen offers, until the AI has acted.
  for (let i = 0; i < 60; i++) {
    const id = (await screenId(page)) ?? '';
    if (id === 'ai.thinking') {
      sawAi = true;
      await page.waitForTimeout(300);
      if ((await logCount()) > before + 5) break;
      continue;
    }
    const primary = page.locator('.actions button.primary:not([disabled])').first();
    if (await primary.isVisible().catch(() => false)) await primary.click();
    else await page.waitForTimeout(300);
  }
  expect(await logCount()).toBeGreaterThan(before);

  // "Why?" on a log line opens the rules behind it, with where the words come from.
  const why = page.locator('.log .why').first();
  await why.click();
  const sheet = page.locator('.rules-explainer');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('.rule-card').first()).toBeVisible();
  await expect(sheet.locator('.rule-card .tag').first()).toBeVisible();
  await sheet.getByRole('button', { name: 'Back' }).click();
  await expect(sheet).toHaveCount(0);

  // Raw rule ids never reach the log: gambits and ploys read as their names.
  const logText = await page.locator('.log').innerText();
  expect(logText).not.toMatch(/[a-z-]+\.(sp|fp|rule)\.[a-z-]+/);
  expect(errors).toEqual([]);
});
