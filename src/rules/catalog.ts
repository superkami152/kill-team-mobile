/**
 * Rules catalogue: one place that knows every rule the app can explain, where its text came
 * from, and whether the engine enforces it or only shows it as a reminder.
 *
 * Built entirely from data the app already ships, so a rules update flows in without code:
 *   - core concepts + universal weapon rules ... data/rules/core.json (plain-language summaries)
 *   - core and unique actions ................. ActionDef.sourceText (src/core/actions.ts, teams)
 *   - team rules, ploys, abilities, equipment .. data/teams/<team>.json (verbatim, scraped)
 *   - rare weapon rules ........................ registered by team modules (verbatim)
 *   - crit / tac / kill op, initiative cards ... data/ops/*.json (verbatim)
 *
 * UI-free and engine-read-only, so the app, the headless server and an LLM tutor share it.
 */
import coreData from '../../data/rules/core.json';
import enforcementData from '../../data/rules/enforcement.json';
import { allActions } from '../core/actions.ts';
import type { GameContext } from '../core/context.ts';
import { CRIT_OP_TEXT, INITIATIVE_CARD_TEXT, KILL_OP_TEXT, TAC_OP_TEXT, opText } from '../core/ops/text.ts';
import { rareWeaponRules } from '../core/weaponRules.ts';
import type { TeamData } from '../teams/data.ts';

export type RuleCategory =
  | 'core'
  | 'action'
  | 'weapon-rule'
  | 'faction-rule'
  | 'strategy-ploy'
  | 'firefight-ploy'
  | 'ability'
  | 'unique-action'
  | 'equipment'
  | 'crit-op'
  | 'tac-op'
  | 'kill-op'
  | 'initiative';

/**
 * - `engine`: the engine applies it automatically (a live hook, a core sequence, an action).
 * - `reminder`: shown to the players to apply themselves; no automatic effect was found.
 * - `summary`: an app-written explanation of a core concept (not a rule instance).
 */
export type Enforcement = 'engine' | 'reminder' | 'summary';

export interface RuleRef {
  id: string;
  title: string;
  category: RuleCategory;
  text: string;
  /** Verbatim printed text, or an app-written plain-language summary. */
  wording: 'verbatim' | 'summary';
  enforcement: Enforcement;
  teamId?: string;
  /** Where the text came from, for "check the source" links. */
  source?: { label: string; url?: string; version?: string };
  /** Other rules worth reading next. */
  related?: string[];
}

interface CoreRule {
  id: string;
  title: string;
  summary: string;
  patterns?: string[];
  decisionKinds?: string[];
  related?: string[];
}
interface CoreWeaponRule {
  id: string;
  title: string;
  summary: string;
}

const CORE = coreData as { version: string; rules: CoreRule[]; weaponRules: CoreWeaponRule[] };
const ENFORCEMENT = enforcementData as {
  aliases: Record<string, string[]>;
  engine: string[];
  reminder: string[];
};

export const CORE_RULES_VERSION = CORE.version;

/** Compiled log matchers for core concepts: data-driven, so new wording is a data edit. */
export const CORE_PATTERNS: { id: string; re: RegExp }[] = CORE.rules.flatMap((r) =>
  (r.patterns ?? []).map((p) => ({ id: r.id, re: new RegExp(p, 'i') })),
);
export const DECISION_KIND_RULES: Map<string, string> = new Map(
  CORE.rules.flatMap((r) => (r.decisionKinds ?? []).map((k) => [k, r.id] as [string, string])),
);

const clean = (s: string): string => s.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
const titleCase = (s: string): string =>
  s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase()) : s;

export class RuleCatalog {
  readonly rules = new Map<string, RuleRef>();
  /** Rule ids by lower-cased display name, for matching names that appear in log text. */
  readonly byName = new Map<string, string[]>();

  get(id: string): RuleRef | undefined {
    return this.rules.get(id);
  }

  add(rule: RuleRef): void {
    this.rules.set(rule.id, rule);
    const key = rule.title.toLowerCase();
    const list = this.byName.get(key) ?? [];
    if (!list.includes(rule.id)) list.push(rule.id);
    this.byName.set(key, list);
  }
}

/**
 * Build the catalogue for a battle (or for browsing, with no context). `ctx` supplies the
 * live hook bindings used to decide `engine` vs `reminder`; without it team rules default to
 * the hand-maintained lists in data/rules/enforcement.json, then to `reminder`.
 */
export function buildRuleCatalog(teams: TeamData[], ctx?: GameContext): RuleCatalog {
  const cat = new RuleCatalog();
  const coreSource = { label: 'App summary of the Kill Team core rules', version: CORE.version };

  for (const r of CORE.rules) {
    cat.add({
      id: r.id,
      title: r.title,
      category: 'core',
      text: r.summary,
      wording: 'summary',
      enforcement: 'summary',
      source: coreSource,
      ...(r.related ? { related: r.related } : {}),
    });
  }
  for (const w of CORE.weaponRules) {
    cat.add({
      id: `weapon.${w.id}`,
      title: w.title.replace(/ x\+?$/, ''),
      category: 'weapon-rule',
      text: w.summary,
      wording: 'summary',
      enforcement: 'engine',
      source: coreSource,
    });
  }
  for (const r of rareWeaponRules()) {
    cat.add({
      id: `weapon.${r.id}`,
      title: r.id,
      category: 'weapon-rule',
      text: clean(r.text),
      wording: 'verbatim',
      enforcement: 'engine',
      source: { label: `Rare weapon rule (${r.teams.join(', ')})` },
    });
  }

  for (const a of allActions()) {
    // Team unique actions are added below with their team; skip ids that look team-scoped.
    if (a.id.includes('.')) continue;
    cat.add({
      id: `action.${a.id}`,
      title: a.name,
      category: 'action',
      text: clean(a.sourceText),
      wording: 'verbatim',
      enforcement: 'engine',
      source: { label: 'Kill Team core rules (quoted in the engine)' },
      related: ['core.apl'],
    });
  }

  const bindingIds = ctx ? ctx.hooks.bindings().map((b) => b.id.replace(/\.(p1|p2)$/, '')) : [];
  const enforced = (id: string): Enforcement => {
    if (ENFORCEMENT.reminder.includes(id)) return 'reminder';
    if (ENFORCEMENT.engine.includes(id)) return 'engine';
    const prefixes = [id, ...(ENFORCEMENT.aliases[id] ?? [])];
    const hit = bindingIds.some((b) => prefixes.some((p) => b === p || b.startsWith(`${p}.`) || b.startsWith(`${p}:`)));
    return hit ? 'engine' : 'reminder';
  };

  for (const team of teams) {
    // `booksVersion` (the rules update the scrape reflects) is in the JSON but not on the type.
    const booksVersion = (team as TeamData & { booksVersion?: string }).booksVersion;
    const source = { label: `${team.name} rules`, url: team.sourceUrl, ...(booksVersion ? { version: booksVersion } : {}) };
    const addTeam = (id: string, name: string, text: string, category: RuleCategory, enforcement?: Enforcement) =>
      cat.add({
        id,
        title: titleCase(name),
        category,
        text: clean(text),
        wording: 'verbatim',
        enforcement: enforcement ?? enforced(id),
        teamId: team.id,
        source,
      });
    for (const r of team.factionRules) addTeam(r.id, r.name, r.text, 'faction-rule');
    for (const p of team.strategyPloys) addTeam(p.id, p.name, `${p.cp}CP — ${p.text}`, 'strategy-ploy');
    for (const p of team.firefightPloys) addTeam(p.id, p.name, `${p.cp}CP — ${p.text}`, 'firefight-ploy');
    for (const e of team.equipment) addTeam(e.id, e.name, e.text, 'equipment');
    for (const card of team.datacards) {
      for (const a of card.abilities) addTeam(a.id, a.name, a.text, 'ability');
      // Unique actions are registered as ActionDefs, so the engine performs them.
      for (const u of card.uniqueActions) addTeam(u.id, u.name, `${u.ap}AP: ${u.text}`, 'unique-action', 'engine');
    }
  }

  const opsSource = { label: 'Approved Ops card pack', version: 'Approved Ops 2025' };
  for (const op of CRIT_OP_TEXT) {
    cat.add({ id: op.id, title: op.name, category: 'crit-op', text: opText(op.id), wording: 'verbatim', enforcement: 'engine', source: opsSource });
  }
  for (const op of TAC_OP_TEXT) {
    cat.add({ id: op.id, title: op.name, category: 'tac-op', text: opText(op.id), wording: 'verbatim', enforcement: 'engine', source: opsSource });
  }
  const kill = KILL_OP_TEXT as { id: string; name: string; text: string };
  cat.add({ id: kill.id, title: kill.name, category: 'kill-op', text: clean(kill.text), wording: 'verbatim', enforcement: 'engine', source: opsSource });
  const init = INITIATIVE_CARD_TEXT as { rules: string; cards: { id: string; name: string; text: string }[] };
  cat.add({
    id: 'op.initiative-cards',
    title: 'Initiative cards',
    category: 'initiative',
    text: clean([init.rules, ...init.cards.map((c) => `${c.name.toUpperCase()}: ${c.text}`)].join('\n\n')),
    wording: 'verbatim',
    enforcement: 'engine',
    source: opsSource,
  });
  return cat;
}
