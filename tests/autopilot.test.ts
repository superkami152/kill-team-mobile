import { describe, expect, it } from 'vitest';
import { makeAgent } from '../src/ai/agent.ts';
import { HUMAN_SEATS, nextAutopilotIntent, seatToAct, type SeatConfig } from '../src/ai/autopilot.ts';
import { flowIntent } from '../src/ai/runner.ts';
import type { Agent } from '../src/ai/types.ts';
import { createBattle } from '../src/core/init.ts';
import type { Intent } from '../src/core/intents.ts';
import { reduce } from '../src/core/reducer.ts';
import type { GameState, PlayerId } from '../src/core/types.ts';
import { contextFor, loadMaps, teamById } from '../src/headless/catalog.ts';
import { applyRosterLoadouts } from '../src/headless/session.ts';
import { defaultRosterSpec } from '../src/teams/defaultRoster.ts';
import { loadoutOf } from '../src/teams/selection.ts';

/**
 * Drive a battle the way the app does: the autopilot answers for AI seats, and a stand-in
 * for the person at the screen presses the shared buttons (roll-off, begin deployment,
 * finish setup, turning-point flow) and plays any human seat with its own agent.
 */
function drive(cfg: SeatConfig, seed: number, humanAgent?: Agent) {
  const map = loadMaps().get('volkus-1')!;
  const ctx = contextFor([teamById(cfg.teams.p1 ?? 'angel-of-death'), teamById(cfg.teams.p2 ?? 'kasrkin')], map, seed);
  let state: GameState = createBattle(ctx, { map, seed, critOpId: 'crit.secure', mode: 'match' });
  const agents = new Map<PlayerId, Agent>();
  const agentFor = (p: PlayerId) => {
    if (!agents.has(p)) agents.set(p, makeAgent(cfg.seats[p] === 'human' ? 'veteran' : (cfg.seats[p] as 'elite')));
    return agents.get(p)!;
  };
  const rolled = new Set<number>();
  const byAi: Intent['t'][] = [];
  let rejected = 0;
  const dispatch = (intent: Intent): boolean => {
    const out = reduce(state, intent, ctx);
    state = out.state;
    if (!out.ok) rejected++;
    else applyRosterLoadouts(state, intent);
    return out.ok;
  };

  for (let guard = 0; guard < 8000 && state.phase !== 'battleEnd'; guard++) {
    const ai = nextAutopilotIntent(ctx, state, cfg, agentFor, rolled);
    if (ai) {
      byAi.push(ai.intent.t);
      dispatch(ai.intent);
      continue;
    }
    // The person at the screen.
    const who = seatToAct(state);
    if (state.phase === 'setup') {
      const s = state.setup;
      if (s.step === 'rollOff') dispatch({ t: 'RollOff', kind: 'initiative' });
      else if (who && cfg.seats[who] === 'human') {
        if (s.step === 'chooseDropZone')
          dispatch(state.initiative === undefined ? { t: 'ChooseInitiative', player: who, choice: who } : { t: 'ChooseDropZone', player: who, zone: who });
        else if (state.teams[who].operativeIds.length === 0) {
          const spec = defaultRosterSpec(teamById('angel-of-death'));
          dispatch({ t: 'SelectRoster', player: who, teamId: spec.teamId, operatives: spec.operatives });
        } else if (!state.teams[who].tacOpId) dispatch({ t: 'SelectTacOp', player: who, tacOpId: 'tac.dominate' });
        else if (s.step === 'placeEquipment') dispatch({ t: 'SkipEquipmentPlacement', player: who });
        else if (s.step === 'deploy') {
          const op = Object.values(state.operatives).find((o) => o.player === who && o.pos.x < -50)!;
          // Reuse the AI's deployment helper for the stand-in human.
          const pos = nextAutopilotIntent(ctx, state, { ...cfg, seats: { ...cfg.seats, [who]: 'veteran' } }, agentFor, rolled);
          if (pos) dispatch(pos.intent);
          else expect.fail(`no deploy for ${op.id}`);
        }
      } else if (s.step === 'selectOperatives' || s.step === 'selectEquipment' || s.step === 'selectTacOp')
        dispatch({ t: 'BeginDeployment' });
      else if (s.step === 'deploy' || s.step === 'placeEquipment') dispatch({ t: 'FinishSetup' });
      else expect.fail(`stuck in setup step ${s.step}`);
      continue;
    }
    if (who && cfg.seats[who] === 'human') {
      const i = (humanAgent ?? agentFor(who)).act(ctx, state, who);
      if (i) {
        dispatch(i);
        continue;
      }
    }
    if (!flowIntent(state, rolled, dispatch)) expect.fail(`stalled in ${state.phase}`);
  }
  return { state, byAi, rejected };
}

describe('seat autopilot', () => {
  it('does nothing when every seat is human', () => {
    const map = loadMaps().get('volkus-1')!;
    const ctx = contextFor([teamById('kasrkin')], map, 1);
    const s = createBattle(ctx, { map, seed: 1, critOpId: 'crit.secure' });
    expect(nextAutopilotIntent(ctx, s, HUMAN_SEATS, () => makeAgent('recruit'), new Set())).toBeNull();
  });

  it('plays the AI side of a whole battle, setup included, against a human seat', () => {
    const { state, byAi, rejected } = drive(
      { seats: { p1: 'human', p2: 'elite' }, teams: { p2: 'kasrkin' } },
      4,
    );
    expect(state.phase).toBe('battleEnd');
    expect(state.teams.p2.teamId).toBe('kasrkin');
    expect(state.teams.p2.tacOpId).toBeDefined();
    expect(state.teams.p2.operativeIds.length).toBeGreaterThanOrEqual(10);
    for (const t of ['SelectRoster', 'SelectTacOp', 'DeployOperative']) expect(byAi).toContain(t);
    expect(byAi.length).toBeGreaterThan(50);
    expect(rejected).toBe(0);
    // AI loadouts were applied (the sergeant carries its loadout, not every card weapon).
    expect(loadoutOf(state, 'p2-0')?.length).toBeGreaterThan(0);
  }, 120_000);

  it('can run both sides (AI vs AI) with only the shared buttons pressed', () => {
    const { state, rejected } = drive(
      { seats: { p1: 'veteran', p2: 'recruit' }, teams: { p1: 'angel-of-death', p2: 'kasrkin' } },
      9,
    );
    expect(state.phase).toBe('battleEnd');
    expect(rejected).toBe(0);
  }, 120_000);
});
