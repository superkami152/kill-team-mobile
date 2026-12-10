/**
 * Seat autopilot: lets the built-in AI play one (or both) sides of a battle that is being
 * driven step by step from outside, i.e. the app. `playGame` scripts setup itself; here the
 * human drives the shared buttons (roll-off, begin deployment, finish setup, turning-point
 * flow) and the autopilot answers only when the rules say it is the AI player's turn:
 *
 *   setup ......... initiative choice, drop zone, kill team (default roster), tac op,
 *                   equipment placement (skipped), deployment
 *   battle ........ everything `actorFor` assigns to that player: gambits, activations,
 *                   counteracts, On Guard, and its reactive decisions
 *
 * Pure: reads state and returns the next intent; the caller dispatches it.
 */
import type { GameContext } from '../core/context.ts';
import { equipmentToAct } from '../core/equipment/index.ts';
import type { Intent } from '../core/intents.ts';
import { tacOpsForArchetypes } from '../core/ops/index.ts';
import { deployToAct } from '../core/phases.ts';
import type { GameState, PlayerId } from '../core/types.ts';
import { defaultRosterSpec } from '../teams/defaultRoster.ts';
import type { KtTeamModule } from '../teams/helpers.ts';
import { deployPosition } from './deploy.ts';
import { actorFor, flowIntent } from './runner.ts';
import type { Agent, Difficulty } from './types.ts';

export type Seat = 'human' | Difficulty;

export interface SeatConfig {
  seats: Record<PlayerId, Seat>;
  /** The kill team each AI seat brings (default roster). */
  teams: Partial<Record<PlayerId, string>>;
}

export const HUMAN_SEATS: SeatConfig = { seats: { p1: 'human', p2: 'human' }, teams: {} };

export const isAiSeat = (cfg: SeatConfig, p: PlayerId | null | undefined): p is PlayerId =>
  !!p && cfg.seats[p] !== 'human';

/**
 * Who the rules are waiting on right now, as far as the autopilot is concerned. Null when the
 * next step is a shared one the app's buttons drive (roll-off, begin deployment, finish setup,
 * turning-point flow).
 */
export function seatToAct(state: GameState): PlayerId | null {
  if (state.phase === 'setup') {
    const s = state.setup;
    switch (s.step) {
      case 'chooseDropZone':
        return s.toAct ?? null;
      case 'selectOperatives':
      case 'selectEquipment':
      case 'selectTacOp': {
        const roster = (['p1', 'p2'] as PlayerId[]).find((p) => state.teams[p].operativeIds.length === 0);
        if (roster) return roster;
        return (['p1', 'p2'] as PlayerId[]).find((p) => !state.teams[p].tacOpId) ?? null;
      }
      case 'placeEquipment':
        return equipmentToAct(state);
      case 'deploy':
        return deployToAct(state);
      default:
        return null;
    }
  }
  if (state.phase === 'battleEnd') return null;
  return actorFor(state);
}

/** The intent the AI seat that is up should dispatch next, or null if no AI seat is up. */
export function nextAutopilotIntent(
  ctx: GameContext,
  state: GameState,
  cfg: SeatConfig,
  agentFor: (p: PlayerId) => Agent,
  initiativeRolled: Set<number>,
): { player: PlayerId; intent: Intent } | null {
  const player = seatToAct(state);
  if (!isAiSeat(cfg, player)) return null;

  if (state.phase === 'setup') {
    const intent = setupIntent(ctx, state, cfg, player);
    return intent ? { player, intent } : null;
  }

  const intent = agentFor(player).act(ctx, state, player);
  if (intent) return { player, intent };
  // The agent has nothing (e.g. a step only the flow can advance); mirror playGame.
  let flow: Intent | null = null;
  flowIntent(state, initiativeRolled, (i) => {
    flow = i;
    return true;
  });
  return flow ? { player, intent: flow } : null;
}

function setupIntent(ctx: GameContext, state: GameState, cfg: SeatConfig, player: PlayerId): Intent | null {
  const s = state.setup;
  switch (s.step) {
    case 'chooseDropZone':
      // Take initiative, then the drop zone with the same name (as playGame does).
      if (state.initiative === undefined) return { t: 'ChooseInitiative', player, choice: player };
      return { t: 'ChooseDropZone', player, zone: player };
    case 'selectOperatives':
    case 'selectEquipment':
    case 'selectTacOp': {
      if (state.teams[player].operativeIds.length === 0) {
        // Team modules come from the context (the app loads them lazily).
        const team = ctx.teams.get(cfg.teams[player] ?? '') as KtTeamModule | undefined;
        if (!team) return null;
        const spec = defaultRosterSpec(team);
        return { t: 'SelectRoster', player, teamId: spec.teamId, operatives: spec.operatives };
      }
      // `archetypes` is only filled in on the state at the reveal; fall back to the team data.
      const known = state.teams[player].archetypes;
      const module = ctx.teams.get(state.teams[player].teamId) as KtTeamModule | undefined;
      const archetypes = known.length > 0 ? known : (module?.data.archetypes ?? []);
      const tac = tacOpsForArchetypes(archetypes).find((o) => o.archetype) ?? tacOpsForArchetypes(archetypes)[0];
      return tac ? { t: 'SelectTacOp', player, tacOpId: tac.id } : null;
    }
    case 'placeEquipment':
      // The autopilot brings no equipment that needs placing; finish the step.
      return { t: 'SkipEquipmentPlacement', player };
    case 'deploy': {
      const next = Object.values(state.operatives)
        .filter((o) => o.player === player && o.pos.x < -50 && !o.removed)
        .sort((a, b) => a.letter.localeCompare(b.letter))[0];
      if (!next) return null;
      const pos = deployPosition(ctx, state, next);
      return pos ? { t: 'DeployOperative', player, operativeId: next.id, pos } : null;
    }
    default:
      return null;
  }
}
