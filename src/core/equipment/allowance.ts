/**
 * How many equipment options a player may select, and what they may be.
 *
 * Core rules: up to four options from your faction equipment and the universal equipment,
 * each option once. Some operatives raise that: "You can select one additional equipment
 * option." (Deathwatch Watch Sergeant, Hearthkyn Salvager Lugger, Ratlings Fixer), and one
 * restricts the extra pick: "…but it must be an Ammo Cache or an equipment terrain feature"
 * (Spectre Squad Guide). Read from the selected operatives' datacard abilities, so a team
 * that gains such a rule in a later update needs no code.
 */
import type { EquipmentDef, GameContext } from '../context.ts';
import type { GameState, PlayerId } from '../types.ts';

export const BASE_EQUIPMENT_LIMIT = 4;

const EXTRA_OPTION = /select one additional equipment option/i;
const AMMO_OR_TERRAIN = /must be an? ammo cache or an equipment terrain feature/i;

export interface ExtraEquipmentSlot {
  /** The ability that grants it, e.g. `deathwatch.watch-sergeant.adaptable-armoury`. */
  ruleId: string;
  ruleName: string;
  /** The operative carrying the ability. */
  operativeName: string;
  /** Set when the extra option is restricted (what it may be, in words). */
  restriction?: string;
}

export interface EquipmentAllowance {
  max: number;
  extra: ExtraEquipmentSlot[];
}

/** Equipment that is a terrain feature on the killzone (barricades, ladders, …). */
const isTerrainEquipment = (def: EquipmentDef): boolean =>
  ((def as EquipmentDef & { items?: { kind: string }[] }).items ?? []).some((i) => i.kind === 'terrain');

const fitsRestriction = (slot: ExtraEquipmentSlot, def: EquipmentDef): boolean =>
  !slot.restriction || def.name.toLowerCase() === 'ammo cache' || isTerrainEquipment(def);

export function equipmentAllowance(ctx: GameContext, state: GameState, player: PlayerId): EquipmentAllowance {
  const extra: ExtraEquipmentSlot[] = [];
  for (const id of state.teams[player].operativeIds) {
    const op = state.operatives[id];
    const card = op ? ctx.datacards.get(op.datacardId) : undefined;
    if (!card) continue;
    for (const a of card.abilities) {
      if (!EXTRA_OPTION.test(a.text)) continue;
      extra.push({
        ruleId: a.id,
        ruleName: a.name,
        operativeName: card.name,
        ...(AMMO_OR_TERRAIN.test(a.text) ? { restriction: 'an Ammo Cache or an equipment terrain feature' } : {}),
      });
    }
  }
  return { max: BASE_EQUIPMENT_LIMIT + extra.length, extra };
}

/**
 * Why this selection is not allowed, or null. Checks the count against the allowance, that
 * each option is selected once and exists, and that restricted extra picks are satisfied.
 */
export function equipmentSelectionProblem(ctx: GameContext, state: GameState, player: PlayerId, ids: string[]): string | null {
  const allowance = equipmentAllowance(ctx, state, player);
  if (ids.length > allowance.max) {
    return allowance.extra.length === 0
      ? 'you can select up to four equipment options'
      : `you can select up to ${allowance.max} equipment options (${BASE_EQUIPMENT_LIMIT}, plus ${allowance.extra.map((e) => e.ruleName).join(', ')})`;
  }
  if (new Set(ids).size !== ids.length) return 'each equipment option can only be selected once per player';
  // Another team's faction equipment is not refused here: team rules own that (Inquisitorial
  // Agent filters a REQUISITIONED operative's former-faction equipment in onSelectEquipment),
  // and the loadout screen only lists the player's own.
  const defs: EquipmentDef[] = [];
  for (const id of ids) {
    const def = ctx.equipment.get(id);
    if (!def) return `unknown equipment '${id}'`;
    defs.push(def);
  }
  // Extra slots beyond the base four must each be filled by an option their restriction allows.
  const overflow = ids.length - BASE_EQUIPMENT_LIMIT;
  if (overflow > 0) {
    const used = allowance.extra.slice(0, overflow);
    for (const slot of used.filter((s) => s.restriction)) {
      if (!defs.some((d) => fitsRestriction(slot, d))) {
        return `${slot.ruleName}: the additional option must be ${slot.restriction}`;
      }
    }
  }
  return null;
}
