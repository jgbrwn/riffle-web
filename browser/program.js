// Runs one solver program (a WebAssembly module of engine/) to its end, like
// a process: arguments, environment, working directory, input files and
// standard input in; exit status, standard output and the files it wrote out.
// Used by engine.js in the browser and test/engine-cli.mjs in Node.

const PAGE = 65536;

function sharedMemory(limit) {
  // Phones refuse a large maximum even when little is used.
  for (let max = limit; ; max /= 2) {
    try {
      return new WebAssembly.Memory({ initial: (64 << 20) / PAGE, maximum: Math.floor(max / PAGE), shared: true });
    } catch (e) {
      if (max <= 256 << 20) throw e;
    }
  }
}

export async function runProgram(make, spec, onProgress) {
  const memory = sharedMemory(spec.maxMemory);
  const inputs = new Map();
  let exited;
  const exit = new Promise((r) => (exited = r));
  const crashes = [];
  const options = {
    threads: spec.threads,
    wasmMemory: memory,
    preRun: [(m) => Object.assign(m.ENV, spec.env)],
    onExit: exited,
    onAbort: (what) => { crashes.push(String(what)); exited(134); },
    print: () => {},
    printErr: (line) => crashes.push(line),
  };
  if (spec.module) {
    options.instantiateWasm = (imports, done) => {
      WebAssembly.instantiate(spec.module, imports).then((i) => done(i, spec.module), (e) => { crashes.push(String(e)); exited(134); });
      return {};
    };
  }
  const M = await make(options);
  const { FS } = M;
  for (const f of spec.files) {
    FS.mkdirTree(f.path.slice(0, f.path.lastIndexOf("/")) || "/");
    FS.writeFile(f.path, f.data, { canOwn: true });
    inputs.set(f.path, stamp(FS, f.path));
  }
  for (const dir of [spec.cwd, "/tmp", ...(spec.env.SOLVER_PROGRESS ? [spec.env.SOLVER_PROGRESS.replace(/\/[^/]*$/, "")] : [])]) FS.mkdirTree(dir);
  FS.chdir(spec.cwd);
  // The console devices are text, a character at a time; results are binary.
  FS.writeFile("/tmp/.in", spec.stdin || new Uint8Array(0));
  for (const fd of [0, 1, 2]) FS.close(FS.getStream(fd));
  for (const [fd, path, mode] of [[0, "/tmp/.in", "r"], [1, "/tmp/.out", "w"], [2, "/tmp/.err", "w"]]) {
    if (FS.open(path, mode).fd !== fd) throw new Error("standard streams");
  }
  let timer;
  if (spec.env.SOLVER_PROGRESS && onProgress) {
    timer = setInterval(() => {
      try {
        const n = parseInt(FS.readFile(spec.env.SOLVER_PROGRESS, { encoding: "utf8" }), 10);
        if (n > 0) onProgress(n);
      } catch { /* not written yet */ }
    }, 100);
  }
  let status;
  try {
    M.callMain(spec.args);
    status = await exit;
  } catch (e) {
    crashes.push(String(e));
    status = 134;
  }
  clearInterval(timer);
  const read = (p) => { try { return FS.readFile(p); } catch { return new Uint8Array(0); } };
  const out = { status, heap: memory.buffer.byteLength, mapped: 0, stdout: read("/tmp/.out"), stderr: read("/tmp/.err"), files: [] };
  if (crashes.length) out.stderr = new TextEncoder().encode(new TextDecoder().decode(out.stderr) + crashes.join("\n") + "\n");
  if (status === 134) return out;
  try { out.mapped = M._riffle_mapped_bytes() >>> 0; } catch { /* the runtime has exited */ }
  const walk = (dir) => {
    for (const name of FS.readdir(dir)) {
      if (name === "." || name === "..") continue;
      const path = (dir === "/" ? "" : dir) + "/" + name;
      if (FS.isDir(FS.stat(path).mode)) walk(path);
      else if (inputs.get(path) !== stamp(FS, path)) out.files.push({ path, data: FS.readFile(path) });
    }
  };
  if (spec.cwd !== "/") walk(spec.cwd);
  return out;
}

function stamp(FS, path) {
  const s = FS.stat(path);
  return s.size + ":" + s.mtime.getTime();
}
