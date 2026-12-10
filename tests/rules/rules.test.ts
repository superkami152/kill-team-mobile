import { describe, expect, it } from 'vitest';
import coreData from '../../data/rules/core.json';
import { UNIVERSAL_WEAPON_RULES } from '../../src/core/weaponRules.ts';
import type { LogEntry } from '../../src/core/types.ts';
import { contextFor, defaultRosterSpec, listTeams, loadMaps, teamById } from '../../src/headless/catalog.ts';
import { GameSession } from '../../src/headless/session.ts';
import { buildRuleCatalog, CORE_PATTERNS } from '../../src/rules/catalog.ts';
import { explainLogEntry, humaniseLogText } from '../../src/rules/explain.ts';

const allTeamData = () => listTeams().map((t) => teamById(t.id).data);

function battle(p1: string, p2: string, seed: number, mapId = 'volkus-1') {
  const a = teamById(p1);
  const b = teamById(p2);
  const map = loadMaps().get(mapId)!;
  const s = new GameSession({
    ctx: contextFor([a, b], map, seed),
    map,
    seed,
    critOpId: 'crit.secure',
    rosters: { p1: defaultRosterSpec(a), p2: defaultRosterSpec(b) },
    seats: { p1: 'veteran', p2: 'veteran' },
  });
  return { s, cat: buildRuleCatalog([a.data, b.data], s.ctx) };
}

describe('rules catalogue', () => {
  it('core.json is well formed: patterns compile, links resolve, weapon rules complete', () => {
    const cat = buildRuleCatalog(allTeamData());
    expect(CORE_PATTERNS.length).toBeGreaterThan(30);
    for (const r of coreData.rules) {
      expect(r.id).toMatch(/^core\.[a-z-]+$/);
      expect(r.summary.length, r.id).toBeGreaterThan(40);
      for (const rel of (r as { related?: string[] }).related ?? []) expect(cat.get(rel), `${r.id} -> ${rel}`).toBeDefined();
    }
    for (const w of UNIVERSAL_WEAPON_RULES) expect(cat.get(`weapon.${w}`), w).toBeDefined();
  });

  it('holds every team rule, ploy, ability, unique action and equipment, verbatim', () => {
    const teams = allTeamData();
    const cat = buildRuleCatalog(teams);
    expect(teams.length).toBeGreaterThanOrEqual(40);
    for (const t of teams) {
      const ids = [
        ...t.factionRules.map((r) => r.id),
        ...t.strategyPloys.map((r) => r.id),
        ...t.firefightPloys.map((r) => r.id),
        ...t.equipment.map((r) => r.id),
        ...t.datacards.flatMap((c) => [...c.abilities.map((a) => a.id), ...c.uniqueActions.map((u) => u.id)]),
      ];
      for (const id of ids) {
        const r = cat.get(id);
        expect(r, `${t.id}: ${id}`).toBeDefined();
        expect(r!.wording).toBe('verbatim');
        expect(r!.text.length, id).toBeGreaterThan(0);
        expect(r!.source?.url).toBe(t.sourceUrl);
      }
    }
    // Ops and core actions are in too.
    for (const id of ['crit.secure', 'tac.dominate', 'op.initiative-cards', 'action.Reposition', 'action.Shoot', 'action.Charge']) {
      expect(cat.get(id), id).toBeDefined();
    }
  });

  it('marks rules the engine enforces vs reminders from live hook bindings', () => {
    const { cat } = battle('angel-of-death', 'kasrkin', 3);
    // Implemented through hooks whose ids differ from the rule id (aliases in enforcement.json).
    expect(cat.get('angel-of-death.rule.chapter-tactics')!.enforcement).toBe('engine');
    expect(cat.get('kasrkin.rule.skill-at-arms')!.enforcement).toBe('engine');
    // Implemented through a hook with the rule's own id.
    expect(cat.get('angel-of-death.sp.combat-doctrine')!.enforcement).toBe('engine');
    // A rule with no hook stays a reminder (the honest default).
    expect(cat.get('angel-of-death.space-marine-captain.heroic-leader')!.enforcement).toBe('reminder');
    // Without a battle context nothing is claimed as enforced except via the data lists.
    const offline = buildRuleCatalog([teamById('angel-of-death').data]);
    expect(offline.get('angel-of-death.sp.combat-doctrine')!.enforcement).toBe('reminder');
  });
});

describe('explaining the battle log', () => {
  const MATCHUPS: [string, string, number][] = [
    ['angel-of-death', 'kasrkin', 3],
    ['kasrkin', 'angel-of-death', 8],
    ['plague-marines', 'wrecka-krew', 5],
  ];

  for (const [p1, p2, seed] of MATCHUPS) {
    it(`explains nearly every meaningful line: ${p1} vs ${p2}`, () => {
      const { s, cat } = battle(p1, p2, seed);
      expect(s.status).toBe('finished');
      const meaningful = (e: LogEntry) => e.kind !== 'reject' && !/^p[12] wins the roll-off$/.test(e.text);
      const lines = s.state.log.filter(meaningful);
      const missed: string[] = [];
      for (const e of lines) {
        const refs = explainLogEntry(e, cat, s.ctx, s.state);
        for (const r of refs) expect(cat.get(r.id)).toBe(r);
        if (refs.length === 0) missed.push(`[${e.kind}] ${e.text}`);
      }
      const coverage = 1 - missed.length / lines.length;
      if (missed.length) console.log(`${p1} v ${p2}: ${(coverage * 100).toFixed(1)}% — unexplained:\n  ${[...new Set(missed)].slice(0, 25).join('\n  ')}`);
      expect(coverage).toBeGreaterThanOrEqual(0.95);
    }, 120_000);
  }

  it('points the obvious lines at the right rules', () => {
    const { s, cat } = battle('angel-of-death', 'kasrkin', 3);
    const ids = (text: string, kind: LogEntry['kind'] = 'system', data?: Record<string, unknown>) =>
      explainLogEntry({ seq: 1, tp: 1, kind, text, ...(data ? { data } : {}) }, cat, s.ctx, s.state).map((r) => r.id);
    expect(ids('A performs Reposition (3.0")', 'action', { action: 'Reposition', operativeId: 'p1-0' })).toContain('action.Reposition');
    expect(ids('Secure: objective markers secured — 1VP', 'score', { opId: 'crit.secure', vp: 1 })).toContain('crit.secure');
    expect(ids('Defence dice (3+): 2, 1 + 1 cover save', 'dice', { pool: 'defence', coverSaves: 1 })).toContain('core.cover');
    expect(ids('STRATEGIC GAMBIT: angel-of-death.sp.combat-doctrine', 'ploy')).toContain('angel-of-death.sp.combat-doctrine');
    expect(ids('Balanced: re-roll one of your attack dice', 'dice')).toContain('weapon.Balanced');
    expect(ids('reroll: Keep the dice as rolled', 'decision', { kind: 'reroll' })).toContain('core.rerolls');
    expect(ids('D is incapacitated', 'action')).toContain('core.damage');
  });

  it('humanises raw rule ids in log text', () => {
    const cat = buildRuleCatalog([teamById('kasrkin').data, teamById('angel-of-death').data]);
    expect(humaniseLogText('STRATEGIC GAMBIT: angel-of-death.sp.combat-doctrine', cat)).toBe('STRATEGIC GAMBIT: Combat Doctrine');
    expect(humaniseLogText('STRATEGIC GAMBIT: kasrkin.rule.skill-at-arms:light-em-up', cat)).toBe(
      'STRATEGIC GAMBIT: Skill at Arms: light em up',
    );
    expect(humaniseLogText('nothing to change', cat)).toBe('nothing to change');
  });
});
