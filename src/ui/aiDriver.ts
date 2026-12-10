/**
 * Plays the AI seats in the app. Watches the store; whenever the rules are waiting on an AI
 * seat it asks the autopilot for the next intent and dispatches it after a short pause, so a
 * person can follow what happened on the board and in the log.
 *
 * The AI only reads the context's RNG through `fork` (stateless), so thinking never shifts the
 * battle's dice; the intents it dispatches go through the same reducer as a tap would.
 */
import { isAiSeat, nextAutopilotIntent, seatToAct } from '../ai/autopilot.ts';
import { makeAgent } from '../ai/agent.ts';
import { resetAiCaches } from '../ai/caches.ts';
import type { Agent, Difficulty } from '../ai/types.ts';
import type { PlayerId } from '../core/types.ts';
import { applyRosterLoadouts } from '../headless/session.ts';
import type { Store } from './store.ts';

/** Pauses (ms) so moves are visible: setup is brisk, the battle readable. */
const PACE = { setup: 120, decision: 350, battle: 650 };

export function startAiDriver(store: Store): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let agents = new Map<string, Agent>();
  let rolled = new Set<number>();
  let lastSeed = store.state.seed;
  let lastSeq = store.state.seq;
  /** A state the AI already failed on: do not retry it in a loop. */
  let stuckAt = -1;

  const agentFor = (p: PlayerId): Agent => {
    const difficulty = store.seats.seats[p] as Difficulty;
    const key = `${p}:${difficulty}`;
    let agent = agents.get(key);
    if (!agent) {
      agent = makeAgent(difficulty);
      agent.reset?.();
      agents.set(key, agent);
    }
    return agent;
  };

  const tick = (): void => {
    timer = undefined;
    const state = store.state;
    // A new battle (reset, undo past this point, or a new seed): start the AI afresh.
    if (state.seq < lastSeq || state.seed !== lastSeed) {
      agents = new Map();
      rolled = new Set();
      stuckAt = -1;
      resetAiCaches();
    }
    lastSeq = state.seq;
    lastSeed = state.seed;
    if (stuckAt === state.seq) return;

    let next: ReturnType<typeof nextAutopilotIntent>;
    try {
      next = nextAutopilotIntent(store.ctx, state, store.seats, agentFor, rolled);
    } catch (e) {
      console.error('[ai] failed to choose a move', e);
      stuckAt = state.seq;
      return;
    }
    if (!next) return;
    const ok = store.dispatch(next.intent);
    if (ok) applyRosterLoadouts(store.state, next.intent);
    else {
      console.warn('[ai] move rejected', next.intent, store.lastRejection?.reason);
      stuckAt = store.state.seq;
    }
  };

  const schedule = (): void => {
    if (timer) return;
    const state = store.state;
    const up = seatToAct(state);
    if (!isAiSeat(store.seats, up)) return;
    const pause = state.phase === 'setup' ? PACE.setup : state.pending.length > 0 ? PACE.decision : PACE.battle;
    timer = setTimeout(tick, pause);
  };

  const unsubscribe = store.subscribe(schedule);
  schedule();
  return () => {
    unsubscribe();
    if (timer) clearTimeout(timer);
  };
}
