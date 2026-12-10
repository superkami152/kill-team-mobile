/**
 * Step-wise game session for headless play.
 *
 * `playGame` (src/ai/runner.ts) drives a whole battle in one synchronous call, which suits
 * bot-vs-bot soaks but cannot wait for a player that lives outside the process (an LLM, a
 * Python service, a human on another device). A `GameSession` runs the same loop, but when it
 * reaches a decision that belongs to an EXTERNAL seat it stops and exposes that decision as a
 * `Choice`: a list of fully parameterised, engine-validated candidate intents. The caller
 * answers with `choose(seq, candidateId)` and the session runs on to the next external choice
 * or the end of the battle.
 *
 * What an external seat decides: strategic gambits, which operative activates (and its order),
 * every action/ploy within its activation, counteracts and On Guard interrupts. What it does
 * NOT decide (v1): reactive dice-level prompts (re-rolls, cover vs obscured, defence allocation,
 * initiative cards, primary op). Those are answered by the built-in decision policy
 * (`decideOption`), exactly as the bot does, because they need die-level `data` payloads.
 *
 * Setup (roll-off, drop zone, rosters, deployment) mirrors `playGame` exactly, so a session in
 * which both seats are built-in replays a `playGame` battle intent-for-intent; the test suite
 * holds that equivalence.
 */
import type { GameContext } from '../core/context.ts';
import { createBattle } from '../core/init.ts';
import type { Intent } from '../core/intents.ts';
import { reduce } from '../core/reducer.ts';
import { SeededRng } from '../core/rng.ts';
import { aliveOperatives } from '../core/state.ts';
import { applyLoadouts } from '../teams/selection.ts';
import type { GameState, KillzoneMap, PlayerId } from '../core/types.ts';
import { otherPlayer } from '../core/types.ts';
import { makeAgent } from '../ai/agent.ts';
import { resetAiCaches } from '../ai/caches.ts';
import { DEFAULT_POLICY, decideOption } from '../ai/decide.ts';
import { deployPosition } from '../ai/deploy.ts';
import { enumerateCandidates, interruptCandidates } from '../ai/legal.ts';
import { actorFor, flowIntent, type RosterSpec } from '../ai/runner.ts';
import { DEFAULT_WEIGHTS, type Agent, type Candidate, type Difficulty } from '../ai/types.ts';

/** `external` = decisions come from `choose()`; otherwise a built-in AI of that difficulty. */
export type SeatKind = 'external' | Difficulty;

export interface SessionOptions {
  ctx: GameContext;
  map: KillzoneMap;
  seed: number;
  critOpId?: string;
  rosters: Record<PlayerId, RosterSpec>;
  seats: Record<PlayerId, SeatKind>;
  maxTurningPoints?: number;
  /** Safety valve, as in `playGame`. */
  maxIntents?: number;
  /** Supply your own built-in agents (tests); otherwise `makeAgent(difficulty)`. */
  agents?: Partial<Record<PlayerId, Agent>>;
}

export type ChoiceKind = 'gambit' | 'activate' | 'action' | 'counteract' | 'interrupt';

export interface ChoiceCandidate {
  /** Stable within one choice: `c0`, `c1`, ... */
  id: string;
  kind: string;
  label: string;
  intent: Intent;
  /** Analytic combat estimates the engine already computed (kill probability, damage). */
  meta?: Candidate['meta'];
}

export interface Choice {
  /** `state.seq` when the choice was offered; `choose()` must echo it (stale-answer guard). */
  seq: number;
  player: PlayerId;
  kind: ChoiceKind;
  candidates: ChoiceCandidate[];
}

export type SessionStatus = 'awaiting' | 'finished' | 'error';

export interface DispatchRecord {
  intent: Intent;
  ok: boolean;
  /** Who chose it: a seat, the built-in decision policy on an external seat's behalf, or flow. */
  by: PlayerId | 'auto' | 'flow' | 'setup';
}

export interface SessionResult {
  winner: PlayerId | 'draw' | undefined;
  vp: Record<PlayerId, number>;
  survivors: Record<PlayerId, number>;
  turningPoints: number;
  intents: number;
  rejected: number;
}

export class GameSession {
  readonly ctx: GameContext;
  readonly opts: SessionOptions;
  state: GameState;
  readonly history: DispatchRecord[] = [];
  error: string | undefined;

  private readonly agents: Partial<Record<PlayerId, Agent>> = {};
  private choice: Choice | null = null;
  private readonly initiativeRolled = new Set<number>();
  private stalls = 0;

  constructor(opts: SessionOptions) {
    this.opts = opts;
    this.ctx = opts.ctx;
    resetAiCaches();
    this.ctx.rng = new SeededRng(opts.seed);
    for (const p of ['p1', 'p2'] as PlayerId[]) {
      const seat = opts.seats[p];
      if (seat === 'external') continue;
      const agent = opts.agents?.[p] ?? makeAgent(seat);
      agent.reset?.();
      this.agents[p] = agent;
    }
    this.state = createBattle(this.ctx, {
      map: opts.map,
      seed: opts.seed,
      ...(opts.critOpId ? { critOpId: opts.critOpId } : {}),
      ...(opts.maxTurningPoints !== undefined ? { maxTurningPoints: opts.maxTurningPoints } : {}),
    });
    this.setup();
    this.advance();
  }

  get status(): SessionStatus {
    if (this.error) return 'error';
    if (this.state.phase === 'battleEnd') return 'finished';
    return 'awaiting';
  }

  /** The decision an external seat owes, or null when finished / errored. */
  get awaiting(): Choice | null {
    return this.choice;
  }

  get result(): SessionResult {
    const s = this.state;
    return {
      winner: s.winner,
      vp: { p1: s.teams.p1.vp, p2: s.teams.p2.vp },
      survivors: { p1: aliveOperatives(s, 'p1').length, p2: aliveOperatives(s, 'p2').length },
      turningPoints: s.turningPoint,
      intents: this.history.length,
      rejected: s.rejected.length,
    };
  }

  /** Every dispatched intent in order: with the seed, enough to replay the battle exactly. */
  get intents(): Intent[] {
    return this.history.map((h) => h.intent);
  }

  /**
   * Answer the current choice. Returns an error string (and changes nothing) for a stale or
   * unknown answer; otherwise dispatches the intent and runs on to the next external choice.
   */
  choose(seq: number, candidateId: string): { ok: true } | { ok: false; error: string } {
    const choice = this.choice;
    if (!choice) return { ok: false, error: `no choice is pending (status: ${this.status})` };
    if (seq !== choice.seq) return { ok: false, error: `stale choice: seq ${seq}, current ${choice.seq}` };
    const cand = choice.candidates.find((c) => c.id === candidateId);
    if (!cand) return { ok: false, error: `unknown candidate '${candidateId}'` };
    this.choice = null;
    if (!this.dispatch(cand.intent, choice.player)) {
      // Candidates are pre-validated, so this should never happen; surface it loudly.
      const reason = this.state.rejected.at(-1)?.reason ?? 'rejected';
      this.error = `engine rejected candidate ${candidateId} (${cand.label}): ${reason}`;
      return { ok: false, error: this.error };
    }
    this.advance();
    return { ok: true };
  }

  // -------------------------------------------------------------------------

  private dispatch(intent: Intent, by: DispatchRecord['by']): boolean {
    const out = reduce(this.state, intent, this.ctx);
    this.state = out.state;
    this.history.push({ intent, ok: out.ok, by });
    return out.ok;
  }

  /** Mirrors the setup block of `playGame` (src/ai/runner.ts); keep the two in step. */
  private setup(): void {
    const d = (intent: Intent): boolean => this.dispatch(intent, 'setup');
    d({ t: 'RollOff', kind: 'initiative' });
    const chooser = this.state.setup.toAct ?? 'p1';
    d({ t: 'ChooseDropZone', player: chooser, zone: chooser });
    for (const player of ['p1', 'p2'] as PlayerId[]) {
      const spec = this.opts.rosters[player];
      const roster: Intent = { t: 'SelectRoster', player, teamId: spec.teamId, operatives: spec.operatives };
      if (d(roster)) applyRosterLoadouts(this.state, roster);
      if (spec.equipment && spec.equipment.length > 0) d({ t: 'SelectEquipment', player, equipment: spec.equipment });
      if (spec.tacOpId) d({ t: 'SelectTacOp', player, tacOpId: spec.tacOpId });
    }
    const order: PlayerId[] = [chooser, otherPlayer(chooser)];
    const queues: Record<PlayerId, string[]> = {
      p1: [...this.state.teams.p1.operativeIds],
      p2: [...this.state.teams.p2.operativeIds],
    };
    let guard = 0;
    while ((queues.p1.length > 0 || queues.p2.length > 0) && guard++ < 200) {
      for (const player of order) {
        const id = queues[player].shift();
        if (!id) continue;
        const op = this.state.operatives[id];
        if (!op) continue;
        const pos = deployPosition(this.ctx, this.state, op);
        if (!pos) {
          this.error ??= `no legal deployment position for ${id}`;
          continue;
        }
        d({ t: 'DeployOperative', player, operativeId: id, pos });
      }
    }
    d({ t: 'FinishSetup' });
  }

  /** Run until an external seat must choose, the battle ends, or something breaks. */
  private advance(): void {
    const maxIntents = this.opts.maxIntents ?? 8000;
    const flow = (intent: Intent): boolean => this.dispatch(intent, 'flow');

    while (this.state.phase !== 'battleEnd' && !this.error) {
      if (this.history.length >= maxIntents) {
        this.error = `did not reach battleEnd (${this.history.length} intents)`;
        break;
      }
      const before = this.state.seq;
      const actor = actorFor(this.state);

      if (actor && this.opts.seats[actor] === 'external') {
        const pending = this.state.pending.find((p) => p.who === actor);
        if (pending) {
          const c = decideOption(this.ctx, this.state, pending, DEFAULT_POLICY);
          this.dispatch(
            { t: 'ResolveDecision', decisionId: pending.id, optionId: c.optionId, ...(c.data ? { data: c.data } : {}) },
            'auto',
          );
        } else {
          const choice = this.buildChoice(actor);
          if (choice) {
            this.choice = choice;
            return;
          }
          if (!flowIntent(this.state, this.initiativeRolled, flow)) this.stalls++;
        }
      } else if (actor) {
        const intent = this.agents[actor]!.act(this.ctx, this.state, actor);
        if (intent) this.dispatch(intent, actor);
        else if (!flowIntent(this.state, this.initiativeRolled, flow)) this.stalls++;
      } else if (!flowIntent(this.state, this.initiativeRolled, flow)) {
        this.stalls++;
      }

      if (this.state.seq === before) this.stalls++;
      else this.stalls = 0;
      if (this.stalls > 6) {
        const s = this.state;
        this.error = `stalled in ${s.phase}/${s.strategyStep ?? s.firefightStep ?? '-'}`;
      }
    }
    this.choice = null;
  }

  private buildChoice(player: PlayerId): Choice | null {
    const s = this.state;
    const offer = s.opState['guardOffer'] as { player?: PlayerId } | undefined;
    let raw: Candidate[];
    let kind: ChoiceKind;
    if (offer?.player === player && s.activeOperativeId) {
      raw = interruptCandidates(this.ctx, s, player);
      kind = 'interrupt';
    } else {
      raw = enumerateCandidates(this.ctx, s, player, { weights: DEFAULT_WEIGHTS });
      const active = s.activeOperativeId ? s.operatives[s.activeOperativeId] : undefined;
      if (s.phase === 'strategy') kind = 'gambit';
      else if (active && active.player === player) kind = 'action';
      else if (raw.some((c) => c.kind === 'activate')) kind = 'activate';
      else kind = 'counteract';
    }
    // The move generator can reach one destination by two paths; offer each intent once.
    const seen = new Set<string>();
    const candidates: ChoiceCandidate[] = [];
    for (const c of raw) {
      const key = JSON.stringify(c.intent);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({
        id: `c${candidates.length}`,
        kind: c.kind,
        label: c.label,
        intent: c.intent,
        ...(c.meta && Object.keys(c.meta).length > 0 ? { meta: c.meta } : {}),
      });
    }
    if (candidates.length === 0) return null;
    return { seq: s.seq, player, kind, candidates };
  }
}

/**
 * Re-run a recorded battle from its seed and intent list (what the replay endpoint returns).
 * Pure engine: no agents are consulted, so this is how a saved game is restored.
 */
export function replayIntents(
  ctx: GameContext,
  map: KillzoneMap,
  seed: number,
  intents: Intent[],
  opts: { critOpId?: string; maxTurningPoints?: number } = {},
): GameState {
  ctx.rng = new SeededRng(seed);
  let state = createBattle(ctx, {
    map,
    seed,
    ...(opts.critOpId ? { critOpId: opts.critOpId } : {}),
    ...(opts.maxTurningPoints !== undefined ? { maxTurningPoints: opts.maxTurningPoints } : {}),
  });
  for (const intent of intents) {
    const out = reduce(state, intent, ctx);
    state = out.state;
    if (out.ok) applyRosterLoadouts(state, intent);
  }
  return state;
}

/**
 * The reducer does not keep weapon loadouts; the UI writes them to `opState.loadout` right after
 * `SelectRoster` (src/ui/flow/Setup.tsx). Doing the same from the intent's own `weapons` keeps a
 * recorded intent log self-sufficient for replay. A no-op for picks without weapons.
 */
export function applyRosterLoadouts(state: GameState, intent: Intent): void {
  if (intent.t !== 'SelectRoster') return;
  applyLoadouts(state, state.teams[intent.player].operativeIds, intent.operatives.map((o) => o.weapons ?? []));
}
