// Offline use. A version's files and the shared runtime never change, so the
// copy kept here is used first; the page is fetched first, its last copy is
// for when there is no network.
const FILES = "riffle-files-v1", PAGES = "riffle-pages-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== FILES && name !== PAGES) await caches.delete(name);
    await self.clients.claim();
  })());
});

async function file(req) {
  const cache = await caches.open(FILES);
  const kept = await cache.match(req.url);
  if (kept) return kept;
  const r = await fetch(req);
  if (r.status === 200) cache.put(req.url, r.clone()).catch(() => {});
  return r;
}

// Once a new version is the page, the files of others go.
async function prune(version) {
  const cache = await caches.open(FILES);
  const site = await file(new Request(`/v/${version}/site.json`)).then((r) => r.json());
  const keep = [`/v/${version}/`, site.pyodide, site.forest];
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname;
    if (!keep.some((k) => path.startsWith(k))) await cache.delete(req);
  }
}

async function page(event) {
  const cache = await caches.open(PAGES);
  try {
    const r = await fetch(event.request);
    const version = r.headers.get("X-Riffle-Version");
    if (r.ok && version) {
      const old = await cache.match("/");
      await cache.put("/", r.clone());
      if (!old || old.headers.get("X-Riffle-Version") !== version) event.waitUntil(prune(version).catch(() => {}));
    }
    return r;
  } catch (e) {
    const kept = await cache.match("/");
    if (kept) return kept;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  if (/^\/(v|rt)\//.test(url.pathname)) event.respondWith(file(event.request));
  else if (url.pathname === "/") event.respondWith(page(event));
});
