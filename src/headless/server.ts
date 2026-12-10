/**
 * Headless HTTP server: plays battles in-process and exposes each external seat's decisions as
 * JSON, so an agent in any language (Hermes, a Python LLM loop, a test script) can play.
 *
 * No framework: node:http only. Games live in memory; `GET /games/:id/replay` returns the seed
 * and intent list, which is the durable record (replayIntents() restores it exactly).
 *
 *   GET    /health
 *   GET    /teams | /maps | /ops
 *   POST   /games                  { mapId, seed?, critOpId?, maxTurningPoints?, p1: SeatSpec, p2: SeatSpec }
 *   GET    /games                  list
 *   GET    /games/:id[?as=p1|p2]   view (+ observation for that seat)
 *   POST   /games/:id/choose       { seq, candidateId }
 *   GET    /games/:id/replay
 *   DELETE /games/:id
 *
 * SeatSpec = { teamId, seat: 'external' | 'recruit' | 'veteran' | 'elite', tacOpId?, equipment? }
 * See docs/HEADLESS.md for the full contract.
 */
import { randomInt, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { PlayerId } from '../core/types.ts';
import { contextFor, defaultRosterSpec, listOps, listTeams, loadMaps, teamById } from './catalog.ts';
import { observe, type Observation } from './observe.ts';
import { GameSession, type Choice, type SeatKind } from './session.ts';

const SEATS: SeatKind[] = ['external', 'recruit', 'veteran', 'elite'];
const PLAYERS: PlayerId[] = ['p1', 'p2'];
const MAX_BODY = 1 << 20;

interface SeatSpec {
  teamId: string;
  seat: SeatKind;
  tacOpId?: string;
  equipment?: string[];
}

interface Game {
  id: string;
  createdAt: string;
  mapId: string;
  seed: number;
  critOpId?: string;
  maxTurningPoints?: number;
  seats: Record<PlayerId, SeatSpec>;
  session: GameSession;
  /** Per seat: the state.seq at which it last chose, so `recent` only shows what is new. */
  lastSeen: Record<PlayerId, number>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface GameView {
  gameId: string;
  status: GameSession['status'];
  mapId: string;
  seed: number;
  critOpId: string | null;
  seats: Record<PlayerId, SeatSpec>;
  result: GameSession['result'];
  error?: string;
  awaiting: (Choice & { observation: Observation }) | null;
  /** Present when `?as=` asked for a seat's view while it is not that seat's turn. */
  observation?: Observation;
}

function view(game: Game, as?: PlayerId): GameView {
  const s = game.session;
  const choice = s.awaiting;
  const out: GameView = {
    gameId: game.id,
    status: s.status,
    mapId: game.mapId,
    seed: game.seed,
    critOpId: game.critOpId ?? null,
    seats: game.seats,
    result: s.result,
    ...(s.error ? { error: s.error } : {}),
    awaiting: choice
      ? { ...choice, observation: observe(s.ctx, s.state, choice.player, game.lastSeen[choice.player]) }
      : null,
  };
  if (as && (!choice || choice.player !== as)) out.observation = observe(s.ctx, s.state, as, game.lastSeen[as]);
  return out;
}

function parseSeat(raw: unknown, label: PlayerId): SeatSpec {
  if (!raw || typeof raw !== 'object') throw new HttpError(400, `${label}: expected { teamId, seat }`);
  const r = raw as Record<string, unknown>;
  if (typeof r['teamId'] !== 'string') throw new HttpError(400, `${label}.teamId must be a string`);
  const seat = (r['seat'] ?? 'external') as SeatKind;
  if (!SEATS.includes(seat)) throw new HttpError(400, `${label}.seat must be one of ${SEATS.join(', ')}`);
  try {
    teamById(r['teamId']);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
  return {
    teamId: r['teamId'],
    seat,
    ...(typeof r['tacOpId'] === 'string' ? { tacOpId: r['tacOpId'] } : {}),
    ...(Array.isArray(r['equipment']) ? { equipment: r['equipment'].map(String) } : {}),
  };
}

function createGame(body: Record<string, unknown>): Game {
  const maps = loadMaps();
  const mapId = typeof body['mapId'] === 'string' ? body['mapId'] : 'volkus-1';
  const map = maps.get(mapId);
  if (!map) throw new HttpError(400, `unknown map '${mapId}' (GET /maps)`);
  const seed = Number.isInteger(body['seed']) ? (body['seed'] as number) : randomInt(1, 2 ** 31 - 1);
  const critOpId = typeof body['critOpId'] === 'string' ? body['critOpId'] : 'crit.secure';
  const maxTurningPoints = Number.isInteger(body['maxTurningPoints']) ? (body['maxTurningPoints'] as number) : undefined;
  const seats = { p1: parseSeat(body['p1'], 'p1'), p2: parseSeat(body['p2'], 'p2') };
  const teams = { p1: teamById(seats.p1.teamId), p2: teamById(seats.p2.teamId) };
  const ctx = contextFor([teams.p1, teams.p2], map, seed);
  const rosterFor = (p: PlayerId) =>
    defaultRosterSpec(teams[p], {
      ...(seats[p].tacOpId ? { tacOpId: seats[p].tacOpId } : {}),
      ...(seats[p].equipment ? { equipment: seats[p].equipment } : {}),
    });
  const session = new GameSession({
    ctx,
    map,
    seed,
    critOpId,
    rosters: { p1: rosterFor('p1'), p2: rosterFor('p2') },
    seats: { p1: seats.p1.seat, p2: seats.p2.seat },
    ...(maxTurningPoints !== undefined ? { maxTurningPoints } : {}),
  });
  return {
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    mapId,
    seed,
    critOpId,
    ...(maxTurningPoints !== undefined ? { maxTurningPoints } : {}),
    seats,
    session,
    lastSeen: { p1: 0, p2: 0 },
  };
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'body too large');
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'body must be a JSON object');
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

export function createHeadlessServer(): { server: Server; games: Map<string, Game> } {
  const games = new Map<string, Game>();
  const gameOr404 = (id: string): Game => {
    const g = games.get(id);
    if (!g) throw new HttpError(404, `no game '${id}'`);
    return g;
  };

  const server = createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const parts = url.pathname.split('/').filter(Boolean);
        const method = req.method ?? 'GET';

        if (method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, games: games.size });
        if (method === 'GET' && url.pathname === '/teams') return send(res, 200, listTeams());
        if (method === 'GET' && url.pathname === '/ops') return send(res, 200, listOps());
        if (method === 'GET' && url.pathname === '/maps') {
          return send(
            res,
            200,
            [...loadMaps().values()].map((m) => ({ id: m.id, killzone: (m as { killzone?: string }).killzone ?? null })),
          );
        }

        if (parts[0] === 'games') {
          if (parts.length === 1 && method === 'POST') {
            const game = createGame(await readJson(req));
            games.set(game.id, game);
            return send(res, 201, view(game));
          }
          if (parts.length === 1 && method === 'GET') {
            return send(
              res,
              200,
              [...games.values()].map((g) => ({ gameId: g.id, createdAt: g.createdAt, status: g.session.status, seats: g.seats })),
            );
          }
          const game = gameOr404(parts[1] ?? '');
          if (parts.length === 2 && method === 'GET') {
            const as = url.searchParams.get('as');
            if (as !== null && !PLAYERS.includes(as as PlayerId)) throw new HttpError(400, 'as must be p1 or p2');
            return send(res, 200, view(game, (as as PlayerId | null) ?? undefined));
          }
          if (parts.length === 2 && method === 'DELETE') {
            games.delete(game.id);
            return send(res, 200, { deleted: game.id });
          }
          if (parts[2] === 'choose' && method === 'POST') {
            const body = await readJson(req);
            const seq = body['seq'];
            const candidateId = body['candidateId'];
            if (!Number.isInteger(seq) || typeof candidateId !== 'string') {
              throw new HttpError(400, 'expected { seq: number, candidateId: string }');
            }
            const player = game.session.awaiting?.player;
            const out = game.session.choose(seq as number, candidateId);
            if (!out.ok) throw new HttpError(409, out.error);
            if (player) game.lastSeen[player] = seq as number;
            return send(res, 200, view(game));
          }
          if (parts[2] === 'replay' && method === 'GET') {
            const s = game.session;
            return send(res, 200, {
              gameId: game.id,
              mapId: game.mapId,
              seed: game.seed,
              critOpId: game.critOpId ?? null,
              maxTurningPoints: game.maxTurningPoints ?? null,
              rosters: s.opts.rosters,
              seats: game.seats,
              intents: s.intents,
            });
          }
        }
        throw new HttpError(404, `no route ${method} ${url.pathname}`);
      } catch (e) {
        if (e instanceof HttpError) return send(res, e.status, { error: e.message });
        return send(res, 500, { error: (e as Error).message ?? String(e) });
      }
    })();
  });
  return { server, games };
}
