"""The name of the version a build of an upstream commit makes: the commit, and a hash of everything here that goes
into it. Known before building, so a build that is already served can be skipped.

    version.py [commit]
"""
import hashlib
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parents[1]


def name(commit):
    ours = [*HERE.glob("patches/*.patch"), *HERE.glob("engine/*"), *HERE.glob("browser/*.*"), *HERE.glob("browser/py/*.py"),
            *(HERE / f for f in ("toolchain.lock", "scripts/assemble.py", "scripts/engine.sh", "scripts/version.py"))]
    h = hashlib.sha256()
    for p in sorted(ours):
        h.update(f"{p.relative_to(HERE)}\0".encode() + hashlib.sha256(p.read_bytes()).digest())
    return f"{commit[:8]}-{h.hexdigest()[:8]}"


if __name__ == "__main__":
    pin = dict(line.split("=", 1) for line in (HERE / "upstream.lock").read_text().splitlines() if "=" in line and line[0] != "#")
    print(name(sys.argv[1] if len(sys.argv) > 1 else pin["commit"]))
