"""Puts a version of the site together in build/out (called by build.sh).

v/<version>/   the page, upstream's and ours, the engine, upstream's Python in a zip
rt/<name>/     large files that rarely change, named by what they are: Pyodide, the flop model
"""
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys
from unittest import mock
import zipfile

from version import name as version_name

HERE = Path(__file__).resolve().parents[1]
commit, engine = sys.argv[1], HERE / sys.argv[2]
SRC, OUT = HERE / "build/src", HERE / "build/out"
lock = dict(line.strip().split("=", 1) for line in (HERE / "toolchain.lock").read_text().splitlines() if "=" in line and line[0] != "#")


def once(text, old, new):
    if text.count(old) != 1:
        raise SystemExit(f"Upstream's page changed: expected one {old!r}")
    return text.replace(old, new)


version = version_name(commit)
shutil.rmtree(OUT, ignore_errors=True)
site = OUT / "v" / version
site.mkdir(parents=True)

# ---------- runtime ----------
pyodide = HERE / "browser/node_modules/pyodide"
release = json.loads((pyodide / "package.json").read_text())["version"]
rt = OUT / f"rt/pyodide-{release}"
rt.mkdir(parents=True)
for name in ("pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip"):
    shutil.copyfile(pyodide / name, rt / name)
packages = json.loads((pyodide / "pyodide-lock.json").read_text())
numpy = packages["packages"]["numpy"]
if (numpy["file_name"], numpy["sha256"]) != (lock["numpy_wheel"], lock["numpy_sha256"]) or numpy["depends"]:
    raise SystemExit("toolchain.lock names another numpy than Pyodide")
packages["packages"] = dict(numpy=numpy)
(rt / "pyodide-lock.json").write_text(json.dumps(packages, sort_keys=True))
shutil.copyfile(HERE / "build" / lock["numpy_wheel"], rt / lock["numpy_wheel"])
model = SRC / "solver/forest/tree.bin"
forest = f"rt/forest-{hashlib.sha256(model.read_bytes()).hexdigest()[:12]}/tree.bin"
(OUT / forest).parent.mkdir(parents=True)
shutil.copyfile(model, OUT / forest)

# ---------- page ----------
web = SRC / "app/web"
for p in web.rglob("*"):
    if p.is_file():
        (site / p.relative_to(web)).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(p, site / p.relative_to(web))
for p in HERE.glob("browser/*.*"):
    if p.suffix in (".js", ".css"):
        shutil.copyfile(p, site / p.name)
html = (web / "index.html").read_text()
inline = re.findall(r"<script>(.*?)</script>", html, re.S)
if len(inline) != 1 or inline[0].strip() != (HERE / "browser/theme.js").read_text().strip():
    raise SystemExit("Upstream's inline script changed: update browser/theme.js")  # the page's CSP allows no inline script
html = once(html, f"<script>{inline[0]}</script>", '<link rel="stylesheet" href="browser.css">\n<script src="theme.js"></script>')
html = once(html, '<script src="app.js"></script>', '<script src="bridge.js"></script>\n<script src="app.js"></script>')
if re.search(r"\son[a-z]+=|\sstyle=|<style|javascript:", html):
    raise SystemExit("Upstream's page has inline code or styles, which the CSP refuses")
(site / "index.html").write_text(html)
(site / "site.json").write_text(json.dumps(dict(pyodide=f"/rt/pyodide-{release}/", forest=f"/{forest}", commit=commit)))
(site / "engine").mkdir()
for p in sorted([*engine.glob("*.wasm"), *engine.glob("*.mjs")]):
    shutil.copyfile(p, site / "engine" / p.name)

# ---------- upstream's Python ----------
# The presets answer is the same for everyone: made here, so the page opens before Python has started.
sys.path.insert(0, str(SRC / "app"))
sys.dont_write_bytecode = True
with mock.patch.dict(sys.modules, numpy=mock.MagicMock()):
    from server import app
    (site / "presets.json").write_text(json.dumps(app.get("/api/presets", {})))
files = {}
for p in [*SRC.glob("app/server/*.py"), *SRC.glob("solver/*.py"), *SRC.glob("solver/*.json")]:
    files[str(p.relative_to(SRC))] = p.read_bytes()
for p in HERE.glob("browser/py/*.py"):
    files["browser/" + p.name] = p.read_bytes()
for line in (engine / "markers").read_text().splitlines():
    place, mark = line.split(" ", 1)
    files[place] = (mark + "\n").encode()
with zipfile.ZipFile(site / "riffle.zip", "w", zipfile.ZIP_STORED) as z:  # compressed once, as a whole (compress.mjs)
    for name in sorted(files):
        z.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), files[name])
(HERE / "build/version").write_text(version + "\n")
