/**
 * A team's printed default roster as a ready-to-dispatch `RosterSpec`: the default picks, their
 * first loadout options, and weapons resolved the way the roster builder does. Browser-safe
 * (no Node imports), shared by the headless server and the in-app AI autopilot.
 */
import type { RosterSpec } from '../ai/runner.ts';
import type { KtTeamModule } from './helpers.ts';
import { defaultRoster, validateRosterFor } from './selection.ts';

/** No equipment unless asked. */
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
