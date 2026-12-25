"""Does the WebAssembly engine give native Riffle's answers? Solves the same spots with both, through upstream's own
server code, for a fixed number of iterations, and compares the strategies.

    parity.py <native tree> <wasm tree> <work directory> [spot ...]
"""
import json
import os
from pathlib import Path
import subprocess
import sys

SRP, THREE, FOUR = "6max-250-BTN-srp", "6max-250-BTN-3bp", "6max-250-BTN-4bp"
# spot: preset, board, iterations, largest allowed difference (mean over hands; one action's share of the range).
# R315 deals its sampled cards with std::shuffle, which differs between C++ libraries: two native seeds are
# as far apart, so only its totals are compared, after enough iterations.
SPOTS = dict(river=(SRP, "AsKd7c2c9d", 200, 0.001, 0.001), turn=(FOUR, "AsKd7c2c", 100, 0.002, 0.002),
             paired=(THREE, "8h8d3s4c", 40, 0.002, 0.002), narrow=(FOUR, "AsKd7c", 30, 0.005, 0.005),
             wide=(THREE, "AsKd7c", 12, 0.02, 0.01), single=(SRP, "Ts7h4c", 400, 0.06, 0.04))

SOLVE = """
import json, sys
sys.path.insert(0, ".")
from server import presets, solver
from server.policy import Solve
preset, board, iterations = json.loads(sys.argv[1])
p = next(x for x in presets.load() if x["id"] == preset)
id, _ = solver.solve(dict(board=board, pot=p["pot"], stack=p["stack"], ranges=p["ranges"], iterations=iterations, fresh=True))
s = Solve(solver.directory(id))
v = s.view("")
judged = solver.judge(solver.directory(id))
print(json.dumps(dict(id=id, method=s.method["method"], wall=s.info["wall_s"], actions=[[a["label"], a["freq"], a["ev"] if "ev" in a else None] for a in v["actions"]],
                      hands={c["hand"]: c["strategy"] for c in v["combos"]}, pot=v["pot"], judged=judged)))
"""


def solve(tree, data, spot):
    env = dict(os.environ, SOLVER_DATA_DIR=str(data), SOLVER_THREADS=os.getenv("SOLVER_THREADS", str(min(4, os.cpu_count()))))
    r = subprocess.run([sys.executable, "-c", SOLVE, json.dumps(spot[:3])], cwd=Path(tree) / "app", env=env, capture_output=True, text=True)
    if r.returncode:
        raise SystemExit(f"{tree}: {r.stderr[-1500:]}")
    return json.loads(r.stdout.strip().splitlines()[-1])


def main():
    native, wasm, work, *names = sys.argv[1:]
    work = Path(work).resolve()
    bad = 0
    for name in names or SPOTS:
        spot = SPOTS[name]
        a, b = solve(native, Path(work) / "native", spot), solve(wasm, Path(work) / "wasm", spot)
        diffs = [abs(x - y) for h in a["hands"] for x, y in zip(a["hands"][h], b["hands"][h], strict=True)]
        mean, share = sum(diffs) / len(diffs), max(abs(x[1] - y[1]) for x, y in zip(a["actions"], b["actions"], strict=True))
        # EV of the actions really taken, in pots.
        ev = max([abs(x[2] - y[2]) / a["pot"] for x, y in zip(a["actions"], b["actions"]) if x[2] is not None and x[1] > 0.02] or [0])
        ok = (a["id"], a["method"], set(a["hands"])) == (b["id"], b["method"], set(b["hands"])) and mean <= spot[3] and share <= spot[4] and ev < 0.01
        ok = ok and (a["judged"] is None) == (b["judged"] is None) and "error" not in (b["judged"] or {})
        bad += not ok
        print(f"{'ok ' if ok else 'BAD'} {name:7} {a['method']:8} hands differ {mean:.5f}, actions {share:.5f}, EV {ev:.5f} pot; "
              f"native {a['wall']:.1f} s, WebAssembly {b['wall']:.1f} s", flush=True)
    sys.exit(1 if bad else 0)


main()
