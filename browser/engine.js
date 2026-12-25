// A worker that runs one program and ends: its memory goes with it.
import { runProgram } from "./program.js";

self.onmessage = async ({ data: spec }) => {
  try {
    const make = (await import(`./engine/${spec.program}.mjs`)).default;
    const out = await runProgram(make, spec, (n) => self.postMessage({ progress: n }));
    self.postMessage({ out }, [out.stdout.buffer, out.stderr.buffer, ...out.files.map((f) => f.data.buffer)]);
  } catch (e) {
    self.postMessage({ failed: String((e && e.message) || e) });
  }
};
