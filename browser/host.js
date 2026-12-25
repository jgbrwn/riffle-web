// Riffle's own server code (Python, unchanged) in a worker, on Pyodide. The
// page's API calls come in as messages; browser/py/riffle_browser.py stands
// in for the parts of an operating system the code uses.
import { readAnswer, PROGRESS, CANCEL } from "./pipe.js";

let py, FS, app, port, control, site, forest;
const queue = [];
let working = false;

const bytes = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not load ${url} (${r.status})`);
  return new Uint8Array(await r.arrayBuffer());
};
const readable = (path) => { const a = FS.analyzePath(path); return a.exists && FS.isFile(a.object.mode); };

// Python's side of pipe.js: ask the runner, sleep until it has answered.
function call(pipe, text) {
  const q = JSON.parse(text);
  if (q.load) {
    port.postMessage({ load: q.load });
    const { header, blobs } = readAnswer(pipe);
    header.paths.forEach((p, i) => { FS.mkdirTree(p.slice(0, p.lastIndexOf("/"))); FS.writeFile(p, blobs[i]); });
    return JSON.stringify({ found: header.found });
  }
  const files = q.inputs.filter(readable).map((path) => ({ path, data: FS.readFile(path) }));
  const stdin = q.stdin ? FS.readFile(q.stdin) : null;
  port.postMessage({ run: { program: q.program, args: q.args, cwd: q.cwd, env: q.env, threads: q.threads, maxMemory: site.maxMemory, files, stdin } },
    [...files.map((f) => f.data.buffer), ...(stdin ? [stdin.buffer] : [])]);
  const { header, blobs } = readAnswer(pipe);
  FS.writeFile(q.stdout, blobs[0]);
  FS.writeFile(q.stderr, blobs[1]);
  header.paths.forEach((p, i) => { FS.mkdirTree(p.slice(0, p.lastIndexOf("/"))); FS.writeFile(p, blobs[i + 2]); });
  return JSON.stringify({ status: header.status, wall: header.wall, heap: header.heap, mapped: header.mapped });
}

async function start({ pipe, runner, base, memory, maxMemory, threads }) {
  site = await (await fetch(new URL("site.json", base))).json();
  site.maxMemory = maxMemory;
  control = new Int32Array(pipe.control);
  port = runner;
  const keys = new Promise((r) => { port.onmessage = ({ data }) => r(data.keys); });
  const bundle = bytes(new URL("riffle.zip", base));
  bundle.catch(() => {});
  const { loadPyodide } = await import(site.pyodide + "pyodide.mjs");
  py = await loadPyodide({ indexURL: new URL(site.pyodide, base).href, env: { HOME: "/home", SOLVER_THREADS: String(threads), SOLVER_MEMORY: String(memory) } });
  await py.loadPackage("numpy", { messageCallback: () => {} });
  FS = py.FS;
  py.unpackArchive(await bundle, "zip", { extractDir: "/riffle" });
  py.registerJsModule("riffle_bridge", { call: (text) => call(pipe, text), stored: JSON.stringify(await keys) });
  app = py.runPython("import sys; sys.path.insert(0, '/riffle/browser'); import riffle_browser; riffle_browser");
}

// The model that starts wide flops is the largest download: only when needed.
async function needForest(m) {
  if (forest || m.method !== "POST" || !/^\/api\/(solve|lock)$/.test(m.url)) return;
  if (m.url === "/api/solve" && (JSON.parse(m.body).board || "").length > 6) return;
  const data = await bytes(new URL(site.forest, self.location.href));
  FS.mkdirTree("/riffle/solver/forest");
  FS.writeFile("/riffle/solver/forest/tree.bin", data);
  forest = true;
}

function settle() {
  for (const [key, paths] of JSON.parse(app.unsaved())) {
    const files = paths.map((path) => ({ path, data: FS.readFile(path) }));
    port.postMessage({ save: key, files }, files.map((f) => f.data.buffer));
  }
  app.evict();
}

async function work() {
  if (working) return;
  working = true;
  await ready;
  for (;;) {
    const m = queue.shift();
    Atomics.store(control, CANCEL, 0);
    if (m) {
      try {
        await needForest(m);
        const r = app.handle(m.method, m.url, m.body || "");
        const [status, type, body, name] = r.toJs();
        r.destroy();
        const copy = body.slice();
        self.postMessage({ id: m.id, status, type, body: copy, name }, [copy.buffer]);
      } catch (e) {
        self.postMessage({ id: m.id, status: 500, type: "application/json", body: new TextEncoder().encode(JSON.stringify({ error: String((e && e.message) || e).trim().split("\n").pop() })) });
      }
      Atomics.store(control, PROGRESS, -1);
      if (m.method === "POST") settle();
    } else if (!app.step()) break;
    else settle();
    // Let the page's next calls in between two cards of a report.
    await new Promise((r) => setTimeout(r, 0));
  }
  working = false;
}

let ready;
self.onmessage = ({ data }) => {
  if (data.start) {
    ready = start(data.start);
    ready.then(() => self.postMessage({ ready: true }), (e) => self.postMessage({ broken: String((e && e.message) || e) }));
  } else {
    queue.push(data);
    work();
  }
};
