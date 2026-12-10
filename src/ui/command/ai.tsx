/**
 * The screen while the built-in AI is taking its turn. Nothing to tap: `aiDriver` plays the
 * move after a short pause so the board and the log can be followed.
 */
import type { PlayerId } from '../../core/types.ts';
import type { CommandArgs } from './index.tsx';
import type { CommandPlan } from './types.ts';

const LABEL: Record<PlayerId, string> = { p1: 'Player 1', p2: 'Player 2' };

export function aiThinkingPlan({ store }: CommandArgs, player: PlayerId): CommandPlan {
  const { state } = store;
  const seat = store.seats.seats[player];
  const teamId = state.teams[player].teamId || store.seats.teams[player] || '';
  const team = (store.ctx.teams.get(teamId) as { data?: { name?: string } } | undefined)?.data?.name ?? 'AI';
  const doing =
    state.phase === 'setup'
      ? 'setting up'
      : state.pending[0]?.who === player
        ? 'deciding'
        : state.phase === 'strategy'
          ? 'choosing a gambit'
          : 'playing';
  const recent = state.log.slice(-4).reverse();
  return {
    id: 'ai.thinking',
    step: state.phase === 'setup' ? 'Setup' : `Turning point ${state.turningPoint}`,
    title: `${team} (AI · ${seat}) is ${doing}…`,
    help: `${LABEL[player]} is the built-in AI. Its moves appear on the board and in the battle log; tap a log line to see the rule behind it.`,
    frame: null,
    detent: 'rest',
    turnOf: player,
    actions: [],
    body: (
      <div class="card">
        <h2>Latest</h2>
        {recent.map((l) => (
          <p key={l.seq} class="muted" style={{ margin: '2px 0' }}>
            {l.text}
          </p>
        ))}
      </div>
    ),
  };
}
