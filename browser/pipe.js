// A blocking pipe over shared memory. Python runs to the end once called, so
// its worker can't take messages while it waits for a program or a file: the
// runner writes the answer here, a piece at a time, and the reader sleeps on it.

export const STATE = 0, LENGTH = 1, PROGRESS = 2, CANCEL = 3;
const PIECE = 4 << 20;

export function createPipe() {
  return { control: new SharedArrayBuffer(16), data: new SharedArrayBuffer(PIECE) };
}

// An answer: a JSON header, then its files' bytes.
export function writeAnswer(pipe, header, blobs) {
  const control = new Int32Array(pipe.control), data = new Uint8Array(pipe.data);
  const text = new TextEncoder().encode(JSON.stringify({ ...header, sizes: blobs.map((b) => b.length) }));
  const size = new Uint8Array(new Uint32Array([text.length]).buffer);
  let at = 0;
  const flush = () => {
    Atomics.store(control, LENGTH, at);
    Atomics.store(control, STATE, 1);
    Atomics.notify(control, STATE);
    while (Atomics.load(control, STATE) === 1) Atomics.wait(control, STATE, 1);
    at = 0;
  };
  for (const part of [size, text, ...blobs]) {
    for (let from = 0; from < part.length; ) {
      const n = Math.min(part.length - from, PIECE - at);
      data.set(part.subarray(from, from + n), at);
      at += n;
      from += n;
      if (at === PIECE) flush();
    }
  }
  if (at) flush();
}

export function readAnswer(pipe) {
  const control = new Int32Array(pipe.control), data = new Uint8Array(pipe.data);
  let have = 0, at = 0;
  const read = (n) => {
    const out = new Uint8Array(n);
    for (let done = 0; done < n; ) {
      if (at === have) {
        while (Atomics.load(control, STATE) !== 1) Atomics.wait(control, STATE, 0);
        have = Atomics.load(control, LENGTH);
        at = 0;
      }
      const k = Math.min(n - done, have - at);
      out.set(data.subarray(at, at + k), done);
      done += k;
      at += k;
      if (at === have) {
        Atomics.store(control, STATE, 0);
        Atomics.notify(control, STATE);
        at = have = 0;
      }
    }
    return out;
  };
  const length = new Uint32Array(read(4).buffer)[0];
  const header = JSON.parse(new TextDecoder().decode(read(length)));
  return { header, blobs: header.sizes.map(read) };
}
