# Rules updates: where each rule lives and how to change it

The tutorial layer ("Why?" in the battle log, and coach mode later) reads every rule from
data, so a rules update is mostly a data update. This is the checklist.

## Where rules live

| What | Source of truth | Shown in "Why?" as |
|---|---|---|
| Team rules, ploys, abilities, unique actions, equipment | `data/teams/<team>.json` (scraped: `pnpm teams:scrape`, `pnpm teams:normalise`) | verbatim, with the team's source link and books version |
| Mechanics of those rules | `src/teams/<team>/index.ts` hooks | "Applied by the app" when a live hook implements it |
| Core actions (Reposition, Shoot, Charge, ...) | `sourceText` in `src/core/actions.ts` | verbatim |
| Universal weapon rules, core concepts (cover, obscured, vantage, orders, ...) | `data/rules/core.json` | plain-language summary, with the file's `version` |
| Rare weapon rules | team modules (`registerRareWeaponRule`) | verbatim |
| Crit ops, tac ops, kill op, initiative cards | `data/ops/*.json` (text) + `src/core/ops/**` (mechanics) | verbatim |
| "Applied by the app" vs "Reminder" | live hook bindings, corrected by `data/rules/enforcement.json` | badge on each rule card |

Log lines are matched to rules by `src/rules/explain.ts`, from structured log data first and
then from `patterns` in `data/rules/core.json` and the names of rules in play.

## A team balance update (monthly / quarterly)

1. `pnpm teams:scrape --refresh` then `pnpm teams:normalise`; read the diff report.
2. Text and stat changes need nothing else. A changed MECHANIC needs its hook in
   `src/teams/<team>/index.ts` updated, with a test in `tests/teams/<team>.test.ts`.
3. If a rule moved between "implemented" and "not implemented", check its badge:
   `pnpm vitest run tests/rules` and adjust `data/rules/enforcement.json` if the binding check
   gets it wrong (aliases for hooks with different ids, or explicit `engine` / `reminder`).

## A new Approved Ops pack (e.g. Approved Ops 2026)

1. Card text into `data/ops/crit-ops.json`, `tac-ops.json`, `kill-op.json`,
   `initiative-cards.json` (keep ids stable for ops that carry over: Secure, Loot,
   Transmission). Update the `version` label in `src/rules/catalog.ts` (`opsSource`).
2. One module per new op in `src/core/ops/crit/` or `tac/`, registered in
   `src/core/ops/index.ts`, with tests (pattern: `tests/ops.test.ts`).
3. Maps: `tools/maps` extracts layouts from the card images (`pnpm maps:extract`); new
   killzones also need their terrain catalogue in `data/terrain/`.
4. New terrain types (e.g. Electrified, Obscuring): `TerrainType` in `src/core/types.ts`,
   the rule in `src/core/terrain.ts` / `visibility.ts`, and a summary + `patterns` entry in
   `data/rules/core.json`.

## A core rules change

1. Change the engine and its tests.
2. Update the matching summary in `data/rules/core.json` and bump its `version`.
3. If log wording changed, update the entry's `patterns`.

## Guard rails (run them after any update)

- `pnpm vitest run tests/rules` — every team rule is in the catalogue verbatim with its
  source; core summaries are well formed; every universal weapon rule has a summary; at
  least 95% of meaningful log lines in real games get an explanation (prints the misses).
- `pnpm vitest run tests/autopilot.test.ts tests/headless` — the AI still plays full games.
- `pnpm test` — everything.
