# Headless runner

Play battles without the UI, with one or both seats driven from outside the process (an LLM
agent, a Python service, a script). The engine stays the single source of truth: an external
seat never submits a raw intent, it picks one of the engine's own pre-validated candidates.

```
pnpm headless                      # http://127.0.0.1:8787
KT_HEADLESS_HOST=0.0.0.0 pnpm headless   # accept LAN / Tailscale clients
python tools/headless/client.py --verbose   # reference client (stdlib only)
```

Code: `src/headless/` (`session.ts` game loop, `observe.ts` seat view, `server.ts` HTTP,
`catalog.ts` teams/maps/ops). Tests: `tests/headless/`.

## Seats

Each seat is `external` or a built-in AI difficulty (`recruit`, `veteran`, `elite`).

An **external** seat decides:

| `kind`       | when                                      | candidates                                   |
|--------------|-------------------------------------------|----------------------------------------------|
| `gambit`     | strategy phase, your gambit turn          | each usable gambit, `pass gambit`            |
| `activate`   | firefight, your turn to activate          | each ready operative × engage/conceal, ploys |
| `action`     | during your operative's activation        | every legal action with params, ploys, `end activation` |
| `counteract` | you may counteract                        | each eligible operative, `decline counteract` |
| `interrupt`  | an enemy activation triggers On Guard     | shoot/fight interrupts, `decline interrupt`  |

Reactive dice-level prompts (re-rolls, cover vs obscured, defence allocation, initiative cards,
secret primary op) are answered for the external seat by the built-in decision policy
(`src/ai/decide.ts`), because they need die-level payloads. Setup (roll-off, drop zone,
deployment) is automatic, exactly as in `playGame`.

## Endpoints

| method | path                     | body / query                      | returns |
|--------|--------------------------|-----------------------------------|---------|
| GET    | `/health`                |                                   | `{ ok, games }` |
| GET    | `/teams` `/maps` `/ops`  |                                   | catalog |
| POST   | `/games`                 | see below                         | `GameView` (201) |
| GET    | `/games`                 |                                   | list |
| GET    | `/games/:id`             | `?as=p1\|p2` adds that seat's `observation` | `GameView` |
| POST   | `/games/:id/choose`      | `{ seq, candidateId }`            | `GameView`; 409 if stale/unknown |
| GET    | `/games/:id/replay`      |                                   | `{ seed, mapId, critOpId, rosters, seats, intents[] }` |
| DELETE | `/games/:id`             |                                   | `{ deleted }` |

```jsonc
// POST /games
{
  "mapId": "volkus-1",            // default volkus-1
  "seed": 42,                     // optional; random if omitted (returned in the view)
  "critOpId": "crit.secure",      // default crit.secure
  "maxTurningPoints": 4,          // optional
  "p1": { "teamId": "angel-of-death", "seat": "external", "tacOpId": "tac.dominate" },
  "p2": { "teamId": "kasrkin", "seat": "elite", "equipment": [] }
}
```

Rosters are each team's printed default picks with their default loadouts.

## GameView

```jsonc
{
  "gameId": "…", "status": "awaiting" | "finished" | "error",
  "mapId": "volkus-1", "seed": 42, "critOpId": "crit.secure", "seats": { … },
  "result": { "winner": null, "vp": { "p1": 0, "p2": 0 }, "survivors": { … }, "turningPoints": 1, "intents": 41, "rejected": 0 },
  "awaiting": {                    // null when finished
    "seq": 57, "player": "p1", "kind": "action",
    "candidates": [
      { "id": "c0", "kind": "action", "label": "shoot p2-3 with Bolt rifle",
        "intent": { "t": "PerformAction", … }, "meta": { "shotKillProb": 0.41, "shotEffective": 2.3 } },
      { "id": "c7", "kind": "end", "label": "end activation", "intent": { … } }
    ],
    "observation": {
      "you": "p1", "turningPoint": 1, "maxTurningPoints": 4, "phase": "firefight", "step": null,
      "initiative": "p2", "critOpId": "crit.secure", "activeOperativeId": "p1-3",
      "teams": { "p1": { "teamId": "angel-of-death", "cp": 2, "vp": 0, "tacOpId": "tac.dominate" },
                 "p2": { "teamId": "kasrkin", "cp": 3, "vp": 0, "tacOpId": null } },
      "operatives": [ { "id": "p1-0", "letter": "A", "name": "Assault Intercessor Sergeant", "player": "p1",
                        "pos": { "x": 24.75, "y": 3.75 }, "z": 0, "wounds": 15, "maxWounds": 15,
                        "apl": 3, "move": 6, "save": 3, "order": "conceal", "ready": true, "onGuard": false,
                        "weapons": ["Heavy bolt pistol", "Chainsword"] } ],
      "incapacitated": [],
      "markers": [ { "id": "obj.p1", "kind": "objective", "pos": { "x": 18.19, "y": 3.77 }, "controller": null } ],
      "recent": [ { "seq": 52, "tp": 1, "player": "p2", "text": "B performs Shoot …" } ]
    }
  }
}
```

Coordinates are inches (x across, y down; z is height). `recent` holds log lines since this
seat last chose. Hidden information stays hidden: the opponent's tac op is `null` and the
opponent's resolved decisions (secret primary op, Flank, Envoy, …) are filtered out.

## Answering

`POST /games/:id/choose { "seq": 57, "candidateId": "c0" }`. The session dispatches that
intent, lets built-in seats and automatic prompts play on, and returns the next `GameView`.
`seq` must match the current choice; an old or unknown answer is a 409 and changes nothing.
Candidate ids (`c0`, `c1`, …) are only meaningful for the choice they came with.

## Determinism and replay

A battle is fully determined by `(seed, map, critOpId, rosters, intents)`. The replay endpoint
returns exactly that, and `replayIntents()` in `session.ts` rebuilds the final state from it
(the intent log carries loadouts too). With two built-in seats a session reproduces `playGame`
intent-for-intent; the tests hold both properties.

## Notes

- Games are in memory only; persist the replay payload if you want to keep one.
- Weapon loadouts: the reducer keeps none, so `SelectRoster` is followed by `applyLoadouts`
  (as `src/ui/flow/Setup.tsx` does). `playGame` now does the same, which is a no-op for its
  existing callers (their picks carry no weapons).
