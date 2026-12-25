// Runs a WebAssembly solver program in Node as if it were the native one, so
// that upstream's own Python and tests can drive it (test/parity.sh).
//   node engine-cli.mjs <engine directory> <program> [arguments]
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { runProgram } from "../browser/program.js";

const [dir, program, ...args] = process.argv.slice(2);
const cwd = process.cwd();
const files = new Map();
const add = (p) => { if (!files.has(p) && existsSync(p) && statSync(p).isFile()) files.set(p, new Uint8Array(readFileSync(p))); };
for (const a of args) if (!a.startsWith("save_")) add(resolve(cwd, a.slice(a.indexOf("=") + 1)));
// A config can name files too, some without their extension (as in browser/py/riffle_browser.py).
for (const a of args.filter((a) => a.endsWith(".json") && existsSync(a))) {
  for (const v of Object.values(JSON.parse(readFileSync(a, "utf8")))) {
    if (typeof v === "string" && v && v.length < 200) for (const end of ["", ".json", ".bin"]) add(resolve(cwd, v + end));
  }
}
const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => /^(OMP_|NLHE_|APP_LOCKS$|SOLVER_PROGRESS$)/.test(k) && v));
if (env.APP_LOCKS) add(resolve(env.APP_LOCKS));
const threads = Number(env.OMP_NUM_THREADS) || 1;
env.OMP_NUM_THREADS = String(threads);
const make = (await import(pathToFileURL(resolve(dir, `${program}.mjs`)).href)).default;
const stdin = ["equity", "ev"].includes(program) ? new Uint8Array(readFileSync(0)) : null;
const out = await runProgram(make, { program, args, cwd, env, threads, stdin, maxMemory: 2 ** 32, files: [...files].map(([path, data]) => ({ path, data })) },
  (n) => { if (env.SOLVER_PROGRESS) writeFileSync(env.SOLVER_PROGRESS, n + "\n"); });
for (const f of out.files) { mkdirSync(dirname(f.path), { recursive: true }); writeFileSync(f.path, f.data); }
// A pipe takes a little at a time: wait for each to be taken before exiting.
const send = (stream, data) => new Promise((ok) => stream.write(data, ok));
await send(process.stdout, out.stdout);
await send(process.stderr, out.stderr);
process.exit(out.status);
