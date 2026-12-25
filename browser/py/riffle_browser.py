"""Riffle's server code inside a browser (Pyodide): what it expects of an operating system, and its API as calls.

- subprocess: a native program runs as its WebAssembly build in another worker; a Python script runs here.
- threads: the runout report's thread becomes steps taken between the page's calls.
- files: app data lives in memory and is kept in the browser's storage; a stored solve is read back when looked for.
"""
from collections import deque
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import threading
import traceback
import types
from urllib.parse import parse_qs, urlparse

import riffle_bridge

ROOT = Path("/riffle")
DATA = Path("/data")
SOLVER = str(ROOT / "solver") + "/"
KEEP_BYTES = 600_000_000
THREADS = int(os.environ["SOLVER_THREADS"])

os.environ.update(SOLVER_DATA_DIR=str(DATA), SOLVER_ENGINE_DIR=str(ROOT / "solver"), SOLVER_KEEP="1000000", SOLVER_LOADED="3")
for folder in ("solves", "queries", "reports"):
    (DATA / folder).mkdir(parents=True, exist_ok=True)
Path("/tmp").mkdir(exist_ok=True)
sys.executable = "python"
if hasattr(os, "pread"):
    del os.pread  # upstream then hashes large files in order instead of with threads


class Stopped(BaseException):
    """The user stopped the solve. Not an Exception, so nothing falls back to another method."""


# ---------- programs ----------
def usage(peak=0, wall=0.0):
    return types.SimpleNamespace(ru_maxrss=peak // 1024, ru_utime=wall, ru_stime=0.0)


resource = types.ModuleType("resource")
resource.RUSAGE_SELF, resource.RUSAGE_CHILDREN = 0, -1
resource.getrusage = lambda who: usage(200_000_000)
sys.modules["resource"] = resource


def native(program, args, cwd, env, data):
    """One WebAssembly program. It sees its working directory and the files its arguments name."""
    probe = program in ("equity", "stats") or any(a.startswith("flop_nodes=") for a in args) and len(args) < 5
    threads = 1 if probe else int(env.get("OMP_NUM_THREADS") or THREADS)
    env = {k: str(v) for k, v in env.items() if k.startswith(("OMP_", "NLHE_")) or k in ("APP_LOCKS", "SOLVER_PROGRESS") and v}
    env["OMP_NUM_THREADS"] = str(threads)
    named = [os.path.normpath(os.path.join(cwd, a.split("=", 1)[-1])) for a in args if a and not a.startswith("save_")]
    for path in [p for p in named if p.endswith(".json") and _is_file(Path(p))]:
        # A config can name files too, some without their extension ("profile": "policy").
        values = json.loads(Path(path).read_text())
        for value in values.values() if isinstance(values, dict) else ():
            if isinstance(value, str) and 0 < len(value) < 200:
                named += [os.path.normpath(os.path.join(cwd, value + end)) for end in ("", ".json", ".bin")]
    if env.get("APP_LOCKS"):
        named.append(env["APP_LOCKS"])
    ask = dict(program=program, args=args, cwd=cwd, env=env, threads=threads, inputs=list(dict.fromkeys(named)),
               stdout="/tmp/.program.out", stderr="/tmp/.program.err", stdin=None)
    if data:
        ask["stdin"] = "/tmp/.program.in"
        Path(ask["stdin"]).write_bytes(data)
    done = json.loads(riffle_bridge.call(json.dumps(ask)))
    if done["status"] == -9:
        raise Stopped
    peak = done["heap"]
    if "iters=0" in args and not any(a.startswith("load_state=") for a in args):
        peak -= done["mapped"]  # a planner's probe: tables it reserved but did not use, as on Linux
    return done["status"], Path(ask["stdout"]).read_bytes(), Path(ask["stderr"]).read_bytes(), usage(max(peak, 0), done["wall"])


def python(argv, cwd, env):
    """A script of the solver, in this interpreter: its own arguments, environment, directory and fresh modules."""
    saved = dict(os.environ), os.getcwd(), sys.argv, list(sys.path), set(sys.modules)
    out, err, status = io.StringIO(), io.StringIO(), 0
    try:
        os.environ.clear()
        os.environ.update({k: str(v) for k, v in env.items()})
        os.chdir(cwd)
        sys.argv = argv
        sys.path.insert(0, str(Path(argv[0]).parent))
        with redirect_stdout(out), redirect_stderr(err):
            try:
                runpy.run_path(argv[0], run_name="__main__")
            except SystemExit as e:
                status = e.code if isinstance(e.code, int) else 0 if e.code is None else 1
                if isinstance(e.code, str):
                    print(e.code, file=sys.stderr)
            except Exception:
                traceback.print_exc()
                status = 1
    finally:
        os.environ.clear()
        os.environ.update(saved[0])
        os.chdir(saved[1])
        sys.argv, sys.path[:] = saved[2], saved[3]
        for name in set(sys.modules) - saved[4]:
            if (getattr(sys.modules[name], "__file__", None) or "").startswith(SOLVER):
                del sys.modules[name]
    return status, out.getvalue().encode(), err.getvalue().encode(), usage()


def execute(argv, cwd=None, env=None, data=None):
    argv = [str(a) for a in argv]
    cwd = str(cwd or os.getcwd())
    env = dict(os.environ if env is None else env)
    if argv[0] == sys.executable:
        return python(argv[1:], cwd, env)
    path = os.path.join(cwd, argv[0])
    with open(path) as f:  # FileNotFoundError, as from a real launch
        mark = f.read().split()
    if mark[0] != "riffle-wasm" or mark[1] == "none":
        raise OSError(f"{path} is not in this build")
    return native(mark[1], argv[1:], cwd, env, data)


class Popen:
    """What run.measure needs of a child: it has already ended, and wait4 gives its status and usage."""

    def __init__(self, args, cwd=None, env=None, stdout=None, stderr=None):
        self.args, self.pid, self.returncode = args, 1, None
        status, out, err, spent = execute(args, cwd, env)
        os.wait4 = lambda pid, options: (pid, status, spent)
        for stream, data in ((stdout, out), (stderr, err)):
            if hasattr(stream, "write"):
                stream.write(data.decode("utf8", "replace"))

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


def run(args, cwd=None, env=None, input=None, capture_output=False, text=False, check=False, timeout=None, stdout=None, stderr=None):
    status, out, err, _ = execute(args, cwd, env, input)
    if check and status:
        raise subprocess.CalledProcessError(status, args, out, err)
    if text:
        out, err = out.decode("utf8", "replace"), err.decode("utf8", "replace")
    return subprocess.CompletedProcess(args, status, out, err)


def check_output(args, **options):
    return run(args, check=True, **options).stdout


os.waitstatus_to_exitcode = lambda status: status
subprocess.Popen, subprocess.run, subprocess.check_output = Popen, run, check_output

# ---------- stored files ----------
stored = set(json.loads(riffle_bridge.stored))
seen = {}   # entry: its state when last saved or read
used = {}   # entry: when last looked for
clock = 0
_is_file = Path.is_file


def entry_of(path):
    parts = path.parts
    return "/".join(parts[2:4]) if len(parts) > 3 and parts[:2] == DATA.parts else None


def files_of(entry):
    path = DATA / entry
    return sorted(p for p in path.rglob("*") if _is_file(p)) if path.is_dir() else [path] if _is_file(path) else []


def state(files):
    return [(str(p), s.st_size, s.st_mtime_ns) for p in files for s in [p.stat()]]


def is_file(self, **options):
    global clock
    entry = entry_of(self)
    if entry:
        clock += 1
        used[entry] = clock
        if entry in stored and not (DATA / entry).exists():
            if json.loads(riffle_bridge.call(json.dumps(dict(load=entry))))["found"]:
                seen[entry] = state(files_of(entry))
            else:
                stored.discard(entry)
    return _is_file(self, **options)


Path.is_file = is_file


def entries():
    return [f"{folder}/{p.name}" for folder in ("solves", "queries", "reports") for p in (DATA / folder).iterdir()]


def unsaved():
    """Entries that changed, with their files: JSON [[entry, [path]]]. Unfinished solves are dropped."""
    out = []
    for entry in entries():
        files = files_of(entry)
        if entry.startswith("solves/") and not _is_file(DATA / entry / "app.json"):
            shutil.rmtree(DATA / entry, ignore_errors=True)
            continue
        now = state(files)
        if files and seen.get(entry) != now:
            seen[entry] = now
            stored.add(entry)
            out.append([entry, [str(p) for p in files]])
    return json.dumps(out)


def evict():
    """Keep the recently used in memory. The rest are read back from storage when looked for."""
    sizes = {e: sum(s for _, s, _ in state(files_of(e))) for e in entries()}
    total = sum(sizes.values())
    for entry in sorted(sizes, key=lambda e: used.get(e, 0)):
        if total <= KEEP_BYTES:
            break
        total -= sizes[entry]
        path = DATA / entry
        shutil.rmtree(path) if path.is_dir() else path.unlink()


# ---------- the app ----------
sys.path.insert(0, str(ROOT / "app"))
from server import app, report, solver  # noqa: E402

pending = deque()


class Later:
    """The report's thread: its cards are solved one at a time, between the page's calls."""

    def __init__(self, target, args, daemon=None):
        if target is not report.run:
            raise RuntimeError("Unexpected background work")
        self.args = args

    def start(self):
        pending.append(report.steps(*self.args))


report.threading = types.SimpleNamespace(Thread=Later, Lock=threading.Lock)


def step():
    """Solve one card of a report. False when there is none."""
    if not pending:
        return False
    try:
        next(pending[0])
    except (StopIteration, Stopped):
        pending.popleft()
    return True


MEMORY = ("mmap failed", "bad_alloc", "exceeds", "Out of memory", "out of memory", "large training tables", "grow memory", "Search tables need")


def plain(message):
    """Say what to do about memory; everything else is the solver's own message."""
    if any(m in message for m in MEMORY) or "is not in this build" in message or "nlhe_solve'" in message:
        return ("This spot needs more memory than this browser can give the solver. "
                "Use fewer bet sizes, a raise cap or narrower ranges, or a computer instead of a phone.")
    return message


def handle(method, url, body):
    """One API call: status, content type, bytes, file name."""
    where = urlparse(url)
    try:
        if method == "POST":
            data = json.loads(body)
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object")
            status, result = app.answer(lambda: app.post(where.path, data))
        else:
            status, result = app.answer(lambda: app.get(where.path, parse_qs(where.query)))
    except Stopped:
        status, result = 400, dict(error="Stopped.")
    except ValueError as e:
        status, result = 400, dict(error=str(e))
    if isinstance(result, tuple):
        kind, content, name = result
        return status, kind, content, name
    if status != 200:
        result["error"] = plain(result["error"])
    return status, "application/json", json.dumps(result).encode(), None
