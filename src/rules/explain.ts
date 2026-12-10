/**
 * "Why did that happen?" — map a battle-log line to the rules behind it.
 *
 * The engine's 455 log call sites carry structured `data` (action id, weapon, op id, decision
 * kind, cover saves, Piercing) and the rule names they quote. This works from those, most
 * specific first, without touching the engine:
 *   1. structured fields: action, weapon profile rules, op id, decision kind, dice details;
 *   2. rule ids embedded in the text (ploys and gambits log their ids);
 *   3. names of the battle's own team rules, weapon rules and actions quoted in the text;
 *   4. the data-driven core patterns in data/rules/core.json.
 */
import type { GameContext } from '../core/context.ts';
import { weaponsOf } from '../core/state.ts';
import type { GameState, LogEntry } from '../core/types.ts';
import { CORE_PATTERNS, DECISION_KIND_RULES, type RuleCatalog, type RuleRef } from './catalog.ts';

const RULE_ID_IN_TEXT = /\b([a-z0-9-]+\.(?:sp|fp|rule|eq)\.[a-z0-9-]+)(?::[a-z0-9-]+)?/g;
const MAX_REFS = 6;

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Rule names worth matching in free text: long enough not to fire on common words. */
function nameMatchers(cat: RuleCatalog, teamIds: Set<string>): { id: string; re: RegExp }[] {
  const out: { id: string; re: RegExp }[] = [];
  for (const r of cat.rules.values()) {
    const inPlay = r.teamId ? teamIds.has(r.teamId) : r.category === 'weapon-rule' || r.category === 'action';
    if (!inPlay || r.title.length < 4) continue;
    out.push({ id: r.id, re: new RegExp(`(^|[^a-z])${escapeRe(r.title.toLowerCase())}([^a-z]|$)`, 'i') });
  }
  return out;
}

const matcherCache = new WeakMap<RuleCatalog, Map<string, { id: string; re: RegExp }[]>>();

function matchersFor(cat: RuleCatalog, state: GameState): { id: string; re: RegExp }[] {
  const teams = new Set([state.teams.p1.teamId, state.teams.p2.teamId].filter(Boolean));
  const key = [...teams].sort().join('|');
  let byKey = matcherCache.get(cat);
  if (!byKey) matcherCache.set(cat, (byKey = new Map()));
  let list = byKey.get(key);
  if (!list) byKey.set(key, (list = nameMatchers(cat, teams)));
  return list;
}

export function explainLogEntry(entry: LogEntry, cat: RuleCatalog, ctx: GameContext, state: GameState): RuleRef[] {
  const ids: string[] = [];
  const push = (id: string | undefined): void => {
    if (id && cat.get(id) && !ids.includes(id)) ids.push(id);
  };
  const data = (entry.data ?? {}) as Record<string, unknown>;
  const text = entry.text;

  // 1. Structured fields.
  if (typeof data['action'] === 'string') {
    push(`action.${data['action']}`);
    push(data['action']);
  }
  if (typeof data['opId'] === 'string') {
    const opId = data['opId'];
    push(opId === 'primary' ? 'core.primary-op' : opId);
    if (opId.startsWith('kill.')) push('kill.killOp');
  }
  if (typeof data['kind'] === 'string' && entry.kind === 'decision') push(DECISION_KIND_RULES.get(data['kind']));
  if (typeof data['weaponName'] === 'string' && typeof data['attackerId'] === 'string') {
    const op = state.operatives[data['attackerId']];
    const weapon = op ? weaponsOf(ctx, state, op).find((w) => w.name === data['weaponName']) : undefined;
    for (const profile of weapon?.profiles ?? []) {
      for (const rule of profile.rules ?? []) if (rule.id !== 'Range') push(`weapon.${rule.id}`);
    }
  }
  if (entry.kind === 'dice') {
    if (typeof data['coverSaves'] === 'number' && data['coverSaves'] > 0) push('core.cover');
    if (typeof data['piercing'] === 'number' && data['piercing'] > 0) push('weapon.Piercing');
    if (data['pool'] === 'defence') push('core.defence-dice');
  }

  // 2. Rule ids quoted in the text.
  for (const m of text.matchAll(RULE_ID_IN_TEXT)) push(m[1]);

  // 3. Rule names quoted in the text.
  for (const { id, re } of matchersFor(cat, state)) if (re.test(text)) push(id);

  // 4. Core concepts.
  for (const { id, re } of CORE_PATTERNS) if (re.test(text)) push(id);

  return ids.slice(0, MAX_REFS).map((id) => cat.get(id)!);
}

/** Replace raw rule ids in log text ("kasrkin.rule.skill-at-arms:light-em-up") with names. */
export function humaniseLogText(text: string, cat: RuleCatalog): string {
  return text.replace(RULE_ID_IN_TEXT, (whole: string, id: string) => {
    const rule = cat.get(id);
    if (!rule) return whole;
    const sub = whole.slice(id.length + 1);
    return sub ? `${rule.title}: ${sub.replace(/-/g, ' ')}` : rule.title;
  });
}

/**
 * Explain a refusal ("cannot Shoot with a Conceal order") or any free text, optionally with
 * the intent that was refused so its action or ploy leads the answer.
 */
export function explainText(
  text: string,
  cat: RuleCatalog,
  ctx: GameContext,
  state: GameState,
  intent?: { t: string; action?: string; ployId?: string },
): RuleRef[] {
  const lead = intent?.t === 'PerformAction' ? intent.action : intent?.t === 'UsePloy' ? intent.ployId : undefined;
  const refs = explainLogEntry({ seq: 0, tp: 0, kind: 'reject', text, ...(lead ? { data: { action: lead } } : {}) }, cat, ctx, state);
  if (intent?.ployId && cat.get(intent.ployId) && !refs.some((r) => r.id === intent.ployId)) refs.unshift(cat.get(intent.ployId)!);
  return refs;
}
