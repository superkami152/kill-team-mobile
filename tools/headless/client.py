#!/usr/bin/env python3
"""Reference client for the headless server (stdlib only).

Plays one seat with a trivial policy so the JSON contract is easy to see, and is the starting
point for an LLM agent: replace `pick()` with a call to your model.

    pnpm headless                                  # in another terminal
    python tools/headless/client.py                # AoD (you) vs elite Kasrkin on volkus-1
    python tools/headless/client.py --policy first --seed 7 --opponent veteran
"""
import argparse
import json
import random
import urllib.error
import urllib.request


def call(base, method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method, headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req) as res:
            return json.load(res)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"{method} {path} -> {e.code}: {e.read().decode()}")


def pick(choice, policy, rng):
    """Return a candidate id. `choice` = {seq, player, kind, candidates[], observation}."""
    cands = choice["candidates"]
    if policy == "first":
        return cands[0]["id"]
    if policy == "shooty":
        # Prefer the attack with the best kill chance, else anything that is not "end activation".
        attacks = [c for c in cands if c.get("meta", {}).get("shotKillProb") or c.get("meta", {}).get("fightKillProb")]
        if attacks:
            best = max(attacks, key=lambda c: max(c["meta"].get("shotKillProb", 0), c["meta"].get("fightKillProb", 0)))
            return best["id"]
        rest = [c for c in cands if c["kind"] != "end"]
        return rng.choice(rest or cands)["id"]
    return rng.choice(cands)["id"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default="http://127.0.0.1:8787")
    ap.add_argument("--team", default="angel-of-death")
    ap.add_argument("--opponent-team", default="kasrkin")
    ap.add_argument("--opponent", default="elite", choices=["recruit", "veteran", "elite"])
    ap.add_argument("--map", default="volkus-1")
    ap.add_argument("--seed", type=int)
    ap.add_argument("--policy", default="shooty", choices=["random", "first", "shooty"])
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()
    rng = random.Random(args.seed or 0)

    body = {
        "mapId": args.map,
        "critOpId": "crit.secure",
        "p1": {"teamId": args.team, "seat": "external"},
        "p2": {"teamId": args.opponent_team, "seat": args.opponent},
    }
    if args.seed is not None:
        body["seed"] = args.seed
    game = call(args.base, "POST", "/games", body)
    print(f"game {game['gameId']} seed {game['seed']}")

    choices = 0
    while game["awaiting"]:
        c = game["awaiting"]
        cid = pick(c, args.policy, rng)
        if args.verbose:
            obs = c["observation"]
            label = next(x["label"] for x in c["candidates"] if x["id"] == cid)
            print(f"TP{obs['turningPoint']} {c['kind']:<10} {len(c['candidates']):>2} options -> {label}")
        game = call(args.base, "POST", f"/games/{game['gameId']}/choose", {"seq": c["seq"], "candidateId": cid})
        choices += 1

    r = game["result"]
    print(f"{game['status']} after {choices} choices: winner {r['winner']}  VP {r['vp']}  survivors {r['survivors']}")
    if game.get("error"):
        print("error:", game["error"])


if __name__ == "__main__":
    main()
