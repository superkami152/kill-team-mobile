import { describe, expect, it } from 'vitest';
import { makeAgent, playGame } from '../../src/ai/index.ts';
import type { Intent } from '../../src/core/intents.ts';
import { SeededRng } from '../../src/core/rng.ts';
import type { PlayerId } from '../../src/core/types.ts';
import { contextFor, defaultRosterSpec, loadMaps, teamById } from '../../src/headless/catalog.ts';
import { observe } from '../../src/headless/observe.ts';
import { GameSession, replayIntents } from '../../src/headless/session.ts';

const MAP_ID = 'volkus-1';
const CRIT = 'crit.secure';
const aod = teamById('angel-of-death');
const kas = teamById('kasrkin');
const rosters = () => ({
  p1: defaultRosterSpec(aod, { tacOpId: 'tac.dominate' }),
  p2: defaultRosterSpec(kas, { tacOpId: 'tac.rout' }),
});
const freshCtx = (seed: number) => contextFor([aod, kas], loadMaps().get(MAP_ID)!, seed);

/** Play a session to the end, answering external choices with a seeded random pick. */
function playOut(session: GameSession, pickSeed: number, onChoice?: (s: GameSession) => void): void {
  const rng = new SeededRng(pickSeed);
  let guard = 0;
  while (session.awaiting && guard++ < 5000) {
    onChoice?.(session);
    const c = session.awaiting;
    const pick = c.candidates[Math.floor(rng.next() * c.candidates.length)]!;
    const out = session.choose(c.seq, pick.id);
    expect(out).toEqual({ ok: true });
  }
}

describe('headless GameSession', () => {
  it('with two built-in seats it replays playGame intent-for-intent', () => {
    const seed = 7;
    const map = loadMaps().get(MAP_ID)!;

    const viaRunner: Intent[] = [];
    const r = playGame({
      ctx: freshCtx(seed),
      map,
      seed,
      critOpId: CRIT,
      rosters: rosters(),
      agents: { p1: makeAgent('recruit'), p2: makeAgent('recruit') },
      onIntent: (i) => viaRunner.push(i),
    });

    const session = new GameSession({
      ctx: freshCtx(seed),
      map,
      seed,
      critOpId: CRIT,
      rosters: rosters(),
      seats: { p1: 'recruit', p2: 'recruit' },
    });

    expect(session.status).toBe('finished');
    expect(session.awaiting).toBeNull();
    expect(session.intents).toEqual(viaRunner);
    expect(session.result.vp).toEqual(r.vp);
    expect(session.result.winner).toEqual(r.winner);
  }, 120_000);

  it('an external seat plays a full battle with zero rejected intents', () => {
    const seed = 11;
    const session = new GameSession({
      ctx: freshCtx(seed),
      map: loadMaps().get(MAP_ID)!,
      seed,
      critOpId: CRIT,
      rosters: rosters(),
      seats: { p1: 'external', p2: 'veteran' },
    });
    const kinds = new Set<string>();
    expect(session.status).toBe('awaiting');
    playOut(session, 99, (s) => {
      const c = s.awaiting!;
      kinds.add(c.kind);
      expect(c.player).toBe('p1');
      expect(c.candidates.length).toBeGreaterThan(0);
      // Candidate intents are unique and ids are positional.
      expect(new Set(c.candidates.map((x) => JSON.stringify(x.intent))).size).toBe(c.candidates.length);
      c.candidates.forEach((x, i) => expect(x.id).toBe(`c${i}`));
    });
    expect(session.error).toBeUndefined();
    expect(session.status).toBe('finished');
    expect(session.result.rejected).toBe(0);
    expect(session.result.turningPoints).toBeGreaterThanOrEqual(4);
    for (const k of ['gambit', 'activate', 'action']) expect(kinds).toContain(k);
  }, 120_000);

  it('two external seats are deterministic and the intent log replays to the same state', () => {
    const run = () => {
      const s = new GameSession({
        ctx: freshCtx(5),
        map: loadMaps().get(MAP_ID)!,
        seed: 5,
        critOpId: CRIT,
        rosters: rosters(),
        seats: { p1: 'external', p2: 'external' },
      });
      playOut(s, 1234);
      return s;
    };
    const a = run();
    const b = run();
    expect(a.status).toBe('finished');
    expect(b.intents).toEqual(a.intents);
    expect(b.result).toEqual(a.result);

    const replayed = replayIntents(freshCtx(5), loadMaps().get(MAP_ID)!, 5, a.intents, { critOpId: CRIT });
    expect(replayed.phase).toBe('battleEnd');
    expect({ p1: replayed.teams.p1.vp, p2: replayed.teams.p2.vp }).toEqual(a.result.vp);
    expect(replayed.winner).toEqual(a.state.winner);
    expect(replayed.seq).toBe(a.state.seq);
  }, 120_000);

  it('rejects stale and unknown answers without changing state', () => {
    const s = new GameSession({
      ctx: freshCtx(3),
      map: loadMaps().get(MAP_ID)!,
      seed: 3,
      critOpId: CRIT,
      rosters: rosters(),
      seats: { p1: 'external', p2: 'external' },
    });
    const c = s.awaiting!;
    const before = s.state.seq;
    expect(s.choose(c.seq - 1, 'c0').ok).toBe(false);
    expect(s.choose(c.seq, 'c9999').ok).toBe(false);
    expect(s.state.seq).toBe(before);
    expect(s.choose(c.seq, 'c0').ok).toBe(true);
    expect(s.choose(c.seq, 'c0').ok).toBe(false); // already answered
  });

  it('observation describes both teams from the chooser seat', () => {
    const s = new GameSession({
      ctx: freshCtx(3),
      map: loadMaps().get(MAP_ID)!,
      seed: 3,
      critOpId: CRIT,
      rosters: rosters(),
      seats: { p1: 'external', p2: 'external' },
    });
    const who: PlayerId = s.awaiting!.player;
    const o = observe(s.ctx, s.state, who);
    expect(o.you).toBe(who);
    expect(o.teams.p1.teamId).toBe('angel-of-death');
    expect(o.teams.p2.teamId).toBe('kasrkin');
    expect(o.operatives.filter((x) => x.player === 'p1')).toHaveLength(6);
    expect(o.operatives.filter((x) => x.player === 'p2').length).toBeGreaterThanOrEqual(10);
    expect(o.markers.some((m) => m.kind === 'objective')).toBe(true);
    for (const op of o.operatives) expect(op.weapons.length).toBeGreaterThan(0);
  });

  it('hides the opponent\'s secret choices from the observation', () => {
    const s = new GameSession({
      ctx: freshCtx(4),
      map: loadMaps().get(MAP_ID)!,
      seed: 4,
      critOpId: CRIT,
      rosters: rosters(),
      seats: { p1: 'external', p2: 'elite' },
    });
    // By the first gambit both players have secretly picked a primary op.
    expect(s.state.log.some((e) => e.kind === 'decision' && e.player === 'p2' && e.text.startsWith('primaryOp'))).toBe(true);
    const o = observe(s.ctx, s.state, 'p1');
    expect(o.recent.some((e) => e.player === 'p2' && e.text.startsWith('primaryOp'))).toBe(false);
    expect(o.teams.p2.tacOpId).toBeNull();
    expect(o.teams.p1.tacOpId).toBe('tac.dominate');
    // Loadout, not every option on the datacard: an operative carries fewer weapons than its card lists.
    const sgt = o.operatives.find((x) => x.id === 'p1-0')!;
    const cardWeapons = s.ctx.datacards.get(s.state.operatives['p1-0']!.datacardId)!.weapons.length;
    expect(sgt.weapons.length).toBeLessThan(cardWeapons);
  });
});

describe('defaultRosterSpec', () => {
  it('resolves a valid default roster, with weapons, for every team', async () => {
    const { listTeams } = await import('../../src/headless/catalog.ts');
    for (const t of listTeams()) {
      // Throws if the printed default picks fail the team's own selection rules.
      const spec = defaultRosterSpec(teamById(t.id));
      expect(spec.operatives.length, t.id).toBeGreaterThan(0);
      // Some operatives (drones, familiars) carry nothing; every team has someone armed.
      expect(spec.operatives.some((o) => (o.weapons?.length ?? 0) > 0), t.id).toBe(true);
    }
  });
});
