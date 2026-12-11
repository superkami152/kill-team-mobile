/**
 * Faction equipment reaches the game, and "select one additional equipment option" abilities
 * raise the four-option allowance. Both through the real `createGameContext`, which is what
 * the app and the headless runner build.
 */
import { describe, expect, it } from 'vitest';
import { createGameContext } from '../src/core/game.ts';
import { BASE_EQUIPMENT_LIMIT, equipmentAllowance, equipmentSelectionProblem } from '../src/core/equipment/allowance.ts';
import { reduce } from '../src/core/reducer.ts';
import { SeededRng } from '../src/core/rng.ts';
import { ALL_TEAM_MODULES } from '../src/teams/index.ts';
import { battle, rosterIncluding } from './teams/harness.ts';
import { testMap } from './fixtures.ts';
import type { KtTeamModule } from '../src/teams/helpers.ts';

const contextFor = (teams: KtTeamModule[]) =>
  createGameContext({ rng: new SeededRng(3), teams, datacards: teams.flatMap((t) => t.datacards), maps: [testMap()] });

const team = (id: string): KtTeamModule => {
  const t = ALL_TEAM_MODULES.find((m) => m.id === id);
  if (!t) throw new Error(`no team ${id}`);
  return t;
};

function game(p1: string, p1Picks: string[] | undefined, p2 = 'kasrkin') {
  const a = team(p1);
  const b = team(p2);
  const ctx = contextFor([a, b]);
  const state = battle({ ctx, p1: { module: a, ...(p1Picks ? { picks: rosterIncluding(a, p1Picks) } : {}) }, p2: { module: b } });
  return { ctx, state };
}

describe('faction equipment', () => {
  it('every team module’s equipment is registered by createGameContext', () => {
    const ctx = contextFor(ALL_TEAM_MODULES);
    for (const t of ALL_TEAM_MODULES) {
      for (const eq of t.equipmentDefs) expect(ctx.equipment.get(eq.id)?.name, `${t.id} ${eq.id}`).toBe(eq.name);
    }
    expect([...ctx.equipment.values()].some((e) => e.scope === 'universal')).toBe(true);
  });

  it('a kill team can select its own faction equipment', () => {
    const { ctx, state } = game('deathwatch', undefined);
    const own = team('deathwatch').equipmentDefs[0]!.id;
    const out = reduce(state, { t: 'SelectEquipment', player: 'p1', equipment: [own] }, ctx);
    expect(out.ok).toBe(true);
    expect(out.state.teams.p1.equipment).toEqual([own]);
  });
});

describe('equipment allowance', () => {
  it('is four for a roster without an extra-option ability', () => {
    const { ctx, state } = game('kasrkin', undefined, 'deathwatch');
    expect(equipmentAllowance(ctx, state, 'p1')).toEqual({ max: BASE_EQUIPMENT_LIMIT, extra: [] });
    const five = [...team('kasrkin').equipmentDefs.map((e) => e.id).slice(0, 4), 'eq.ammoCache'];
    expect(equipmentSelectionProblem(ctx, state, 'p1', five)).toBe('you can select up to four equipment options');
  });

  it('Deathwatch with its Watch Sergeant may take five, faction and universal mixed', () => {
    const { ctx, state } = game('deathwatch', ['deathwatch.watch-sergeant']);
    const allowance = equipmentAllowance(ctx, state, 'p1');
    expect(allowance.max).toBe(5);
    expect(allowance.extra[0]).toMatchObject({ ruleName: 'Adaptable Armoury' });
    expect(allowance.extra[0]!.restriction).toBeUndefined();
    const five = [...team('deathwatch').equipmentDefs.map((e) => e.id).slice(0, 4), 'eq.utilityGrenades'];
    expect(reduce(state, { t: 'SelectEquipment', player: 'p1', equipment: five }, ctx).ok).toBe(true);
  });

  it('Spectre Squad’s Prepared Killzone extra option must be an Ammo Cache or terrain equipment', () => {
    const { ctx, state } = game('spectre-squad', ['spectre-squad.guide']);
    const allowance = equipmentAllowance(ctx, state, 'p1');
    expect(allowance.max).toBe(5);
    expect(allowance.extra[0]!.restriction).toMatch(/Ammo Cache/);
    const four = team('spectre-squad').equipmentDefs.map((e) => e.id).slice(0, 4);
    expect(equipmentSelectionProblem(ctx, state, 'p1', [...four, 'eq.ammoCache'])).toBeNull();
    expect(equipmentSelectionProblem(ctx, state, 'p1', [...four, 'eq.utilityGrenades'])).toMatch(/must be an Ammo Cache/);
    // Four options never need the restriction.
    expect(equipmentSelectionProblem(ctx, state, 'p1', four)).toBeNull();
  });
});
