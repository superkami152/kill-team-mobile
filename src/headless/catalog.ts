/**
 * Node-side loading of teams, maps and ops for the headless server. The browser app loads maps
 * through Vite's `import.meta.glob`; here they are read from `data/maps` on disk instead.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createGameContext } from '../core/game.ts';
import type { GameContext } from '../core/context.ts';
import { CRIT_OPS, TAC_OPS } from '../core/ops/index.ts';
import { SeededRng } from '../core/rng.ts';
import type { KillzoneMap } from '../core/types.ts';
import type { KtTeamModule } from '../teams/helpers.ts';
import { TEAM_MODULES } from '../teams/index.ts';
import { defaultRoster, validateRosterFor } from '../teams/selection.ts';
import type { RosterSpec } from '../ai/runner.ts';

let mapCache: Map<string, KillzoneMap> | undefined;

/** Every map under `<root>/data/maps/<killzone>/*.json`, keyed by id. */
export function loadMaps(root = process.cwd()): Map<string, KillzoneMap> {
  if (mapCache) return mapCache;
  const out = new Map<string, KillzoneMap>();
  const base = join(root, 'data/maps');
  for (const killzone of readdirSync(base).sort()) {
    let files: string[];
    try {
      files = readdirSync(join(base, killzone)).filter((f) => f.endsWith('.json')).sort();
    } catch {
      continue;
    }
    for (const file of files) {
      const map = JSON.parse(readFileSync(join(base, killzone, file), 'utf8')) as KillzoneMap;
      if (map?.id) out.set(map.id, map);
    }
  }
  mapCache = out;
  return out;
}

export function teamById(id: string): KtTeamModule {
  const m = TEAM_MODULES.get(id);
  if (!m) throw new Error(`unknown team '${id}'`);
  return m;
}

export function listTeams(): { id: string; name: string; archetypes: string[] }[] {
  return [...TEAM_MODULES.values()].map((m) => ({ id: m.id, name: m.data.name, archetypes: m.data.archetypes })).sort((a, b) => a.id.localeCompare(b.id));
}

export function listOps(): { crit: { id: string; name: string }[]; tac: { id: string; name: string; archetype?: string }[] } {
  return {
    crit: CRIT_OPS.map((o) => ({ id: o.id, name: o.name })),
    tac: TAC_OPS.map((o) => ({ id: o.id, name: o.name, ...(o.archetype ? { archetype: o.archetype } : {}) })),
  };
}

/** A context holding exactly the two teams in play (plus their faction equipment). */
export function contextFor(teams: KtTeamModule[], map: KillzoneMap, seed: number): GameContext {
  const unique = [...new Map(teams.map((t) => [t.id, t])).values()];
  const ctx = createGameContext({
    rng: new SeededRng(seed),
    datacards: unique.flatMap((t) => t.datacards),
    maps: [map],
    teams: unique,
  });
  for (const t of unique) for (const eq of t.equipmentDefs) ctx.equipment.set(eq.id, eq);
  return ctx;
}

/**
 * The team's default roster (the printed default picks and their first loadout options), with
 * weapons resolved the way the roster builder does. No equipment unless asked.
 */
export function defaultRosterSpec(team: KtTeamModule, opts: { tacOpId?: string; equipment?: string[] } = {}): RosterSpec {
  const picks = defaultRoster(team.data);
  const validation = validateRosterFor(team.data, picks);
  if (!validation.ok) throw new Error(`default roster for ${team.id} is invalid: ${validation.errors.join('; ')}`);
  return {
    teamId: team.id,
    operatives: picks.map((p, i) => {
      const loadoutId = p.loadoutIds?.[0] ?? p.loadoutId;
      return { datacardId: p.datacardId, ...(loadoutId ? { loadoutId } : {}), weapons: validation.weapons[i] ?? [] };
    }),
    ...(opts.equipment && opts.equipment.length > 0 ? { equipment: opts.equipment } : {}),
    ...(opts.tacOpId ? { tacOpId: opts.tacOpId } : {}),
  };
}
