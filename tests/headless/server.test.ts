import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createHeadlessServer, type GameView } from '../../src/headless/server.ts';

const { server } = createHeadlessServer();
let base = '';

beforeAll(async () => {
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function call<T = unknown>(method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await fetch(base + path, {
    method,
    ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}),
  });
  return { status: res.status, json: (await res.json()) as T };
}

describe('headless HTTP server', () => {
  it('serves the catalog', async () => {
    expect((await call('GET', '/health')).json).toMatchObject({ ok: true });
    const teams = (await call<{ id: string }[]>('GET', '/teams')).json;
    expect(teams.map((t) => t.id)).toEqual(expect.arrayContaining(['angel-of-death', 'kasrkin']));
    const maps = (await call<{ id: string }[]>('GET', '/maps')).json;
    expect(maps.map((m) => m.id)).toContain('volkus-1');
    const ops = (await call<{ crit: { id: string }[] }>('GET', '/ops')).json;
    expect(ops.crit.map((o) => o.id)).toContain('crit.secure');
  });

  it('validates game creation', async () => {
    expect((await call('POST', '/games', { mapId: 'nope', p1: { teamId: 'kasrkin' }, p2: { teamId: 'kasrkin' } })).status).toBe(400);
    expect((await call('POST', '/games', { p1: { teamId: 'nope' }, p2: { teamId: 'kasrkin' } })).status).toBe(400);
    expect((await call('POST', '/games', { p1: { teamId: 'kasrkin', seat: 'god' }, p2: { teamId: 'kasrkin' } })).status).toBe(400);
    expect((await call('GET', '/games/missing')).status).toBe(404);
  });

  it('plays a full game: external AoD vs recruit Kasrkin', async () => {
    const created = await call<GameView>('POST', '/games', {
      mapId: 'volkus-1',
      seed: 21,
      critOpId: 'crit.secure',
      p1: { teamId: 'angel-of-death', seat: 'external', tacOpId: 'tac.dominate' },
      p2: { teamId: 'kasrkin', seat: 'recruit', tacOpId: 'tac.rout' },
    });
    expect(created.status).toBe(201);
    let v = created.json;
    expect(v.status).toBe('awaiting');
    expect(v.awaiting?.player).toBe('p1');
    expect(v.awaiting?.observation.you).toBe('p1');

    // Stale answer is a 409 and changes nothing.
    const stale = await call('POST', `/games/${v.gameId}/choose`, { seq: v.awaiting!.seq - 1, candidateId: 'c0' });
    expect(stale.status).toBe(409);

    let choices = 0;
    while (v.awaiting && choices < 3000) {
      // Always take the last candidate: never "end activation" first, so actions get used.
      const c = v.awaiting;
      const pick = c.candidates[Math.max(0, c.candidates.length - 1 - (choices % 3))]!;
      const r = await call<GameView>('POST', `/games/${v.gameId}/choose`, { seq: c.seq, candidateId: pick.id });
      expect(r.status).toBe(200);
      v = r.json;
      choices++;
    }
    expect(v.error).toBeUndefined();
    expect(v.status).toBe('finished');
    expect(v.result.rejected).toBe(0);
    expect(choices).toBeGreaterThan(20);

    const replay = await call<{ seed: number; intents: unknown[] }>('GET', `/games/${v.gameId}/replay`);
    expect(replay.json.seed).toBe(21);
    expect(replay.json.intents.length).toBe(v.result.intents);

    const asP2 = await call<GameView>('GET', `/games/${v.gameId}?as=p2`);
    expect(asP2.json.observation?.you).toBe('p2');

    expect((await call('DELETE', `/games/${v.gameId}`)).status).toBe(200);
    expect((await call('GET', `/games/${v.gameId}`)).status).toBe(404);
  }, 180_000);
});
