/**
 * Compact, JSON-friendly view of a battle from one player's seat: what an external agent (an
 * LLM in particular) needs to pick from a `Choice`, without the engine's internal scratch
 * state. Everything here is derived; nothing is written back.
 *
 * Coordinates are inches on the killzone (x across, y down), `z` is height in inches.
 */
import type { GameContext } from '../core/context.ts';
import { card, markerController, weaponsOf } from '../core/state.ts';
import type { GameState, PlayerId } from '../core/types.ts';
import { otherPlayer } from '../core/types.ts';

export interface OperativeView {
  id: string;
  letter: string;
  name: string;
  player: PlayerId;
  pos: { x: number; y: number };
  z: number;
  wounds: number;
  maxWounds: number;
  apl: number;
  move: number;
  save: number;
  order: string;
  ready: boolean;
  onGuard: boolean;
  weapons: string[];
}

export interface Observation {
  you: PlayerId;
  turningPoint: number;
  maxTurningPoints: number;
  phase: string;
  step: string | null;
  initiative: PlayerId | null;
  critOpId: string | null;
  activeOperativeId: string | null;
  /** The opponent's tac op is secret until revealed, so it is always null for them. */
  teams: Record<PlayerId, { teamId: string; cp: number; vp: number; tacOpId: string | null }>;
  /** Operatives still on the killzone; `incapacitated` lists the ids already removed. */
  operatives: OperativeView[];
  incapacitated: string[];
  markers: { id: string; kind: string; pos: { x: number; y: number }; controller: PlayerId | null }[];
  /**
   * Log lines since `sinceSeq` (what happened since this player last chose). Dice lines are
   * dropped (results show up in the action lines) and so are the OPPONENT's decision lines:
   * the engine logs every resolved decision, including secret ones (primary op, Flank, Envoy,
   * Stake Claim, Reboot), and an agent must not see those.
   */
  recent: { seq: number; tp: number; player?: PlayerId; text: string }[];
}

const round = (n: number): number => Math.round(n * 100) / 100;

export function observe(ctx: GameContext, state: GameState, you: PlayerId, sinceSeq = 0): Observation {
  const operatives: OperativeView[] = [];
  const incapacitated: string[] = [];
  for (const op of Object.values(state.operatives)) {
    if (op.removed) {
      incapacitated.push(op.id);
      continue;
    }
    const dc = card(ctx, op);
    operatives.push({
      id: op.id,
      letter: op.letter,
      name: dc.name,
      player: op.player,
      pos: { x: round(op.pos.x), y: round(op.pos.y) },
      z: round(op.z),
      wounds: op.wounds,
      maxWounds: dc.wounds,
      apl: dc.apl,
      move: dc.move,
      save: dc.save,
      order: op.order,
      ready: op.ready,
      onGuard: op.onGuard,
      weapons: weaponsOf(ctx, state, op).map((w) => w.name),
    });
  }
  const team = (p: PlayerId) => {
    const t = state.teams[p];
    return { teamId: t.teamId, cp: t.cp, vp: t.vp, tacOpId: p === you ? (t.tacOpId ?? null) : null };
  };
  return {
    you,
    turningPoint: state.turningPoint,
    maxTurningPoints: state.maxTurningPoints,
    phase: state.phase,
    step: state.strategyStep ?? state.firefightStep ?? null,
    initiative: state.initiative ?? null,
    critOpId: state.critOpId ?? null,
    activeOperativeId: state.activeOperativeId ?? null,
    teams: { [you]: team(you), [otherPlayer(you)]: team(otherPlayer(you)) } as Observation['teams'],
    operatives,
    incapacitated,
    markers: Object.values(state.markers).map((m) => ({
      id: m.id,
      kind: m.kind,
      pos: { x: round(m.pos.x), y: round(m.pos.y) },
      controller: markerController(ctx, state, m),
    })),
    recent: state.log
      .filter((e) => e.seq > sinceSeq && e.kind !== 'dice' && !(e.kind === 'decision' && e.player !== you))
      .map((e) => ({ seq: e.seq, tp: e.tp, ...(e.player ? { player: e.player } : {}), text: e.text })),
  };
}
