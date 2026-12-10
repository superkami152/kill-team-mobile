import { it, expect } from 'vitest';
import { makeAgent, playGame } from '../../src/ai/index.ts';
import { angelOfDeath } from '../../src/teams/angel-of-death/index.ts';
import { kasrkin } from '../../src/teams/kasrkin/index.ts';
import { defaultRoster } from '../../src/teams/selection.ts';
import { mapById } from '../teams/harness.ts';
import { createGameContext } from '../../src/core/game.ts';
import { SeededRng } from '../../src/core/rng.ts';

for (const seed of [1, 2, 3]) {
  it(`AoD vs Kasrkin, volkus-1, Secure, seed ${seed}`, () => {
    const map = mapById('volkus-1');
    const ctx = createGameContext({ rng: new SeededRng(seed), datacards: [...angelOfDeath.datacards, ...kasrkin.datacards], maps: [map], teams: [angelOfDeath, kasrkin] });
    for (const mod of [angelOfDeath, kasrkin]) for (const eq of mod.equipmentDefs) ctx.equipment.set(eq.id, eq);
    const spec = (m: typeof kasrkin) => ({
      teamId: m.id,
      operatives: defaultRoster(m.data).map((p) => ({ datacardId: p.datacardId })),
      equipment: m.equipment.slice(0, 2).map((e) => e.id),
      tacOpId: m === kasrkin ? 'tac.rout' : 'tac.dominate',
    });
    const r = playGame({
      ctx, map, seed, critOpId: 'crit.secure',
      rosters: { p1: spec(angelOfDeath), p2: spec(kasrkin) },
      agents: { p1: makeAgent('elite'), p2: makeAgent('elite') },
      maxIntents: 6000,
    });
    console.log(JSON.stringify({ seed, winner: r.winner, vp: r.vp, survivors: r.survivors, tp: r.turningPoints, intents: r.intents, rejected: r.rejected.length, secs: (r.elapsedMs/1000).toFixed(1), error: r.error }));
    expect(r.error).toBeUndefined();
    expect(r.rejected).toHaveLength(0);
  }, 600_000);
}