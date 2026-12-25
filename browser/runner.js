// Does what Python waits for (pipe.js): runs programs, each in its own
// worker, and reads stored solves. Cancelling ends the program's worker.
import { writeAnswer, PROGRESS, CANCEL } from "./pipe.js";
import * as store from "./store.js";

let pipe, control, current = null;
const modules = new Map();

function moduleOf(program) {
  if (!modules.has(program)) {
    const m = WebAssembly.compileStreaming(fetch(new URL(`engine/${program}.wasm`, import.meta.url)));
    m.catch(() => modules.delete(program));
    modules.set(program, m);
  }
  return modules.get(program);
}

const text = (s) => new TextEncoder().encode(s);
const failed = (status, why) => ({ status, heap: 0, mapped: 0, stdout: new Uint8Array(0), stderr: text(why), files: [] });

async function run(spec) {
  if (Atomics.load(control, CANCEL)) return failed(-9, "Stopped");
  let module;
  try {
    module = await moduleOf(spec.program);
  } catch (e) {
    return failed(1, "error: The solver could not be loaded. Check your connection and try again.");
  }
  return new Promise((finish) => {
    const worker = new Worker(new URL("engine.js", import.meta.url), { type: "module" });
    const end = (out) => {
      if (!current) return;
      current = null;
      worker.terminate();
      finish(out);
    };
    current = { stop: () => end(failed(-9, "Stopped")) };
    if (Atomics.load(control, CANCEL)) return current.stop();
    worker.onmessage = ({ data }) => {
      if (data.progress) Atomics.store(control, PROGRESS, data.progress);
      else end(data.out || failed(1, "error: " + data.failed));
    };
    worker.onerror = (e) => end(failed(1, "error: " + (e.message || "The solver stopped unexpectedly")));
    worker.postMessage({ ...spec, module }, [...spec.files.map((f) => f.data.buffer), ...(spec.stdin ? [spec.stdin.buffer] : [])]);
  });
}

async function serve({ data }) {
  if (data.run) {
    const t = performance.now();
    const out = await run(data.run);
    const { stdout, stderr, files, ...rest } = out;
    writeAnswer(pipe, { ...rest, wall: (performance.now() - t) / 1000, paths: files.map((f) => f.path) }, [stdout, stderr, ...files.map((f) => f.data)]);
  } else if (data.load) {
    let files = null;
    try { files = await store.load(data.load); } catch (e) { console.warn("storage:", e); }
    writeAnswer(pipe, { found: !!files, paths: (files || []).map((f) => f.path) }, (files || []).map((f) => f.data));
  } else if (data.save) {
    store.save(data.save, data.files).catch((e) => console.warn("storage:", e));
  }
}

self.onmessage = async ({ data }) => {
  if (data.start) {
    pipe = data.start.pipe;
    control = new Int32Array(pipe.control);
    const port = data.start.port;
    port.onmessage = serve;
    let keys = [];
    try { keys = await store.keys(); } catch (e) { console.warn("storage:", e); }
    port.postMessage({ keys });
  } else if (data.cancel) {
    current?.stop();
  } else if (data.warm) {
    for (const p of data.warm) moduleOf(p).catch(() => {});
  }
};
