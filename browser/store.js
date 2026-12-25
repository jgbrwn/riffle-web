// Solves, kept in this browser (IndexedDB) so they survive a reload. An entry
// is a solve's folder, a report or a query. Least recently used go first when
// the share of the disk this site allows itself is full.

const ask = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const done = (t) => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error || new Error("The browser refused to store a solve")); });

let opening;
function open() {
  return (opening ||= (async () => {
    const r = indexedDB.open("riffle", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("files");
      r.result.createObjectStore("index");
    };
    const db = await ask(r);
    db.onversionchange = () => { db.close(); opening = null; };
    return db;
  })().catch((e) => { opening = null; throw e; }));
}

async function capacity() {
  const e = await navigator.storage?.estimate?.().catch(() => null);
  return Math.min(2e9, e?.quota ? e.quota * 0.3 : 5e8);
}

export async function keys() {
  const db = await open();
  return ask(db.transaction("index").objectStore("index").getAllKeys());
}

// Files are stored in pieces: browsers refuse very large records (a solved
// turn is 160 MB). A piece's key is [entry, number].
const PIECE = 16 << 20;
const pieces = (key) => IDBKeyRange.bound([key], [key, []]);

export async function load(key) {
  const db = await open();
  const t = db.transaction(["files", "index"], "readwrite");
  const store = t.objectStore("files"), index = t.objectStore("index");
  const files = new Map();
  const info = await ask(index.get(key));
  if (info) {
    for (let i = 0; i < info.pieces; i++) {
      const p = await ask(store.get([key, i]));
      if (!p) return null;
      if (!files.has(p.path)) files.set(p.path, new Uint8Array(p.size));
      files.get(p.path).set(p.data, p.at);
    }
    index.put({ ...info, used: Date.now() }, key);
  }
  await done(t);
  return info ? [...files].map(([path, data]) => ({ path, data })) : null;
}

export async function save(key, files) {
  const size = files.reduce((n, f) => n + f.data.length, 0);
  const limit = await capacity();
  if (size > limit) return;
  const db = await open();
  const t = db.transaction(["files", "index"], "readwrite");
  const index = t.objectStore("index"), store = t.objectStore("files");
  const [names, infos] = await Promise.all([ask(index.getAllKeys()), ask(index.getAll())]);
  const others = names.map((name, i) => ({ name, ...infos[i] })).filter((x) => x.name !== key).sort((a, b) => a.used - b.used);
  let total = size + others.reduce((n, x) => n + x.size, 0);
  for (const x of others) {
    if (total <= limit) break;
    index.delete(x.name);
    store.delete(pieces(x.name));
    total -= x.size;
  }
  store.delete(pieces(key));
  let n = 0;
  for (const { path, data } of files) {
    for (let at = 0; at === 0 || at < data.length; at += PIECE) {
      // One piece at a time, so that not all of them are copied at once.
      await ask(store.put({ path, at, size: data.length, data: data.slice(at, at + PIECE) }, [key, n++]));
    }
  }
  index.put({ size, pieces: n, used: Date.now() }, key);
  await done(t);
}
