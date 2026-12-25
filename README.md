# riffle-web

**[Riffle](https://github.com/rwt-9829/riffle)**, the open-source no-limit hold'em postflop solver by rwt-9829, **in your
browser**, hosted on Cloudflare.

It is Riffle itself, not a rewrite: its C++ solvers compiled to WebAssembly (with threads and SIMD), its own Python
server code on [Pyodide](https://pyodide.org), its own page. Every solve runs on **your** device; the server only hands
out files. This repository is the part around it.

```
 Browser                                                Cloudflare (this repo's Worker)
 ├─ the page (upstream's) ── its /api/ calls            /              the page (current version)
 │     │                     answered in the browser    /v/<version>/  a version's files (R2, immutable)
 ├─ host.js    Riffle's Python server code (Pyodide)    /rt/<name>/    Python, the flop model (shared by versions)
 ├─ runner.js  starts programs, reads stored solves     /next          the version being tried out
 ├─ engine.js  one solver program, in threads
 ├─ IndexedDB  your solves
 └─ sw.js      offline use
```

## Many visitors, no accounts

Upstream is a local app for one person: one solve at a time, one folder of solves. Here each visitor's browser *is* that
one computer. There are no accounts, no cookies and no API on the server, so there is nothing of one visitor's that
another could see. Your solves and settings live in this browser until you clear its data; they do not follow you to
another device.

## What to expect

- The first visit downloads about 11 MB, and the first flop another 7 MB (Brotli). After that it works offline.
- Flops run at roughly 0.7 to 0.9 of the native speed, turns and rivers at about half to two thirds, on the same CPU.
- Memory is a browser's: at most 4 GB for the solver. The planner is given 3 GB on a computer and 0.6 GB on a phone and
  picks a smaller layout when a tree does not fit. Phones are best kept to rivers, turns and smaller flops.
- Works in current Chrome, Edge, Firefox and Safari (it needs shared memory, so not inside another site's frame).

## Build and test

Needs git, Python 3.12+, Node 24+, and the [Emscripten](https://emscripten.org) version in `toolchain.lock`.

```sh
scripts/build.sh                 # upstream.lock's commit + patches/ -> build/out
node test/serve.mjs              # http://localhost:8787/
(cd worker && npm ci && npx tsc && npx vitest run)
(cd test && npm ci && npx playwright install chromium && npx playwright test --project=desktop)
test/parity.sh                   # the same spots on native Riffle and on this build (needs g++ and numpy)
```

To run your own: [docs/DEPLOY.md](docs/DEPLOY.md).

## Layout

| Path | What |
|---|---|
| `upstream.lock`, `toolchain.lock` | The upstream commit served; exact versions and hashes of what the build downloads |
| `patches/` | Small changes to upstream (32-bit sizes, memory limits, a report without threads) |
| `engine/` | The stand-in for `g++` that upstream's build scripts are given, and what x86 Linux has that WebAssembly lacks |
| `browser/` | The runtime between the page and the engine |
| `worker/` | The Cloudflare Worker and the site's own static files |
| `scripts/` | Build, compress, upload |
| `test/` | End-to-end tests, and the comparison with native Riffle |

## Licence and thanks

GPL-3.0, as Riffle. Riffle is by [rwt-9829](https://github.com/rwt-9829/riffle), who takes donations (see its README);
please send them there. This project is independent of it. See [NOTICE](NOTICE).
