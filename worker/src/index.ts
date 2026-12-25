// riffle-web: the Riffle poker solver as a web page. Everything is solved in
// the visitor's browser (WebAssembly); this Worker only serves files.
//
//   /                  the current version's page, its files under /v/<version>/
//   /next              the version being tried out, before it is current
//   /v/<version>/...   a version's files, from R2; they never change
//   /rt/<name>/...     large files shared by versions (Python, the flop model)
//   /__version/<slot>  the version in a slot, as text
//   everything else    the static assets (worker/public)

import { secured } from "./headers.ts";

export interface Env {
  ASSETS: Fetcher;
  BUCKET: R2Bucket;
  STATS?: AnalyticsEngineDataset;
}

export const VERSION_RE = /^[0-9a-f]{8}-[0-9a-f]{8}$/;
const FILE_RE = /^\/((?:v\/[0-9a-f]{8}-[0-9a-f]{8}|rt\/[a-z0-9][a-z0-9.-]*)(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+)$/;
const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json",
  wasm: "application/wasm",
  woff2: "font/woff2",
  zip: "application/zip",
};
const FOREVER = "public, max-age=31536000, immutable, no-transform";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return secured(await route(req, env, ctx));
    } catch (e) {
      console.error("unhandled", (e as Error)?.stack ?? e);
      return secured(text("Something went wrong.", 500));
    }
  },
} satisfies ExportedHandler<Env>;

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const path = new URL(req.url).pathname;
  if (path === "/" || path === "/next") return page(req, env, path === "/" ? "current" : "next");
  if (path === "/__version/current" || path === "/__version/next") return text(await versionIn(env, path.slice(11)));
  const file = FILE_RE.exec(path);
  if (file) return /\.(br|gz)$/.test(path) ? text("Not found", 404) : stored(req, env, ctx, file[1]);
  if (/^\/(v|rt|api)\//.test(path)) return text("Not found", 404);
  const asset = await env.ASSETS.fetch(req);
  return new Response(asset.body, asset);
}

function text(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

// R2's "current" and "next" each name a version: an upgrade or a rollback is
// writing one of them, without a deploy.
async function versionIn(env: Env, slot: string): Promise<string> {
  const v = ((await (await env.BUCKET.get(slot))?.text()) ?? "").trim();
  return VERSION_RE.test(v) ? v : "";
}

// The page of a version, its relative addresses pointing into the version.
async function page(req: Request, env: Env, slot: string): Promise<Response> {
  const version = await versionIn(env, slot);
  const obj = version ? await env.BUCKET.get(`v/${version}/index.html`) : null;
  if (!obj) return text("Nothing is published here yet.", 404);
  if (slot === "current") count(env, req);
  const head =
    `<base href="/v/${version}/">` +
    `<meta name="description" content="Riffle: a no-limit hold'em postflop solver that runs entirely in your browser. Strategies, equity and EV for flops, turns and rivers.">` +
    (slot === "next" ? `<meta name="robots" content="noindex">` : "") +
    `<link rel="manifest" href="/manifest.webmanifest">` +
    `<link rel="icon" href="/icons/icon.svg" type="image/svg+xml">` +
    `<link rel="apple-touch-icon" href="/icons/icon-192.png">`;
  const html = (await obj.text()).replace(/<head>/i, (tag) => tag + head);
  // no-transform: Cloudflare must not add scripts to the page (an analytics
  // beacon, which the CSP refuses). It then does not compress it either.
  const headers = new Headers({ "Content-Type": TYPES.html, "Cache-Control": "no-cache, no-transform", Vary: "Accept-Encoding", "X-Riffle-Version": version });
  if (!accepted(req).has("gzip")) return new Response(req.method === "HEAD" ? null : html, { headers });
  headers.set("Content-Encoding", "gzip");
  const body = req.method === "HEAD" ? null : new Blob([html]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Response(body, { headers, encodeBody: "manual" });
}

// What the browser itself accepts: Cloudflare rewrites the request's own header.
function accepted(req: Request): Set<string> {
  const cf = (req as { cf?: { clientAcceptEncoding?: string } }).cf;
  const accepts = new Set<string>();
  for (const part of (cf?.clientAcceptEncoding ?? req.headers.get("Accept-Encoding") ?? "").toLowerCase().split(",")) {
    const [name, ...params] = part.split(";").map((s) => s.trim());
    if (!params.some((p) => /^q=0(\.0*)?$/.test(p))) accepts.add(name);
  }
  return accepts;
}

export function encodingFor(req: Request): "br" | "gz" | "" {
  const accepts = accepted(req);
  return accepts.has("br") ? "br" : accepts.has("gzip") ? "gz" : "";
}

// A file from R2, through the edge cache, compressed ahead of time (the build
// leaves <file>.br and <file>.gz beside it where that helps). The cache holds
// the bytes as they are, one entry per encoding, so it never re-encodes them.
async function stored(req: Request, env: Env, ctx: ExecutionContext, key: string): Promise<Response> {
  const wanted = encodingFor(req);
  for (const encoding of wanted ? [wanted, ""] : [""]) {
    const name = encoding ? `${key}.${encoding}` : key;
    const cacheKey = new Request(new URL("/__r2/" + name, req.url).toString());
    let hit = await caches.default.match(cacheKey);
    if (!hit) {
      const obj = await env.BUCKET.get(name);
      if (!obj) continue;
      hit = new Response(obj.body, {
        headers: { "Content-Type": "application/octet-stream", "Content-Length": String(obj.size), "Cache-Control": FOREVER, ETag: obj.httpEtag },
      });
      ctx.waitUntil(caches.default.put(cacheKey, hit.clone()));
    }
    const headers = new Headers({
      "Content-Type": TYPES[key.slice(key.lastIndexOf(".") + 1)] ?? "application/octet-stream",
      "Cache-Control": FOREVER,
      Vary: "Accept-Encoding",
    });
    const size = hit.headers.get("Content-Length"), etag = hit.headers.get("ETag");
    if (size) headers.set("Content-Length", size);
    if (etag) headers.set("ETag", etag);
    if (encoding) headers.set("Content-Encoding", encoding === "gz" ? "gzip" : "br");
    if (req.method === "HEAD") { await hit.body?.cancel(); return new Response(null, { headers, encodeBody: "manual" }); }
    return new Response(hit.body, { headers, encodeBody: "manual" });
  }
  return text("Not found", 404);
}

// Page views by country; no addresses, nothing about the visitor.
function count(env: Env, req: Request) {
  try {
    const cf = (req as { cf?: { country?: string } }).cf;
    env.STATS?.writeDataPoint({ blobs: ["page", cf?.country ?? ""], indexes: ["page"] });
  } catch {
    // Statistics never break a request.
  }
}
