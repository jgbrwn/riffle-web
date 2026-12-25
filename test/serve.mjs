// Serves build/out as the Worker does (same page, same headers), without
// Cloudflare: for tests and for trying a build.   node test/serve.mjs [port]
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../worker/src/index.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const version = readFileSync(join(root, "build/version"), "utf8").trim();
const object = (data) => ({ body: data, size: data.length, httpEtag: `"${data.length}"`, text: async () => data.toString() });
const file = (base, key) => {
  const path = normalize(join(root, base, key));
  return path.startsWith(join(root, base)) && existsSync(path) && statSync(path).isFile() ? readFileSync(path) : null;
};
const env = {
  BUCKET: { get: async (key) => {
    if (key === "current" || key === "next") return object(Buffer.from(version));
    const data = file("build/out", key);
    return data && object(data);
  } },
  ASSETS: { fetch: async (req) => {
    const path = new URL(req.url).pathname, data = file("worker/public", path);
    const type = { js: "text/javascript", svg: "image/svg+xml", png: "image/png", webmanifest: "application/manifest+json", txt: "text/plain" }[path.split(".").pop()];
    return data ? new Response(data, { headers: { "Content-Type": type || "application/octet-stream" } }) : new Response("Not found", { status: 404 });
  } },
};
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };

const port = Number(process.argv[2] || 8787);
createServer(async (req, res) => {
  const r = await worker.fetch(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: { "Accept-Encoding": req.headers["accept-encoding"] || "" } }), env, { waitUntil() {} });
  const headers = Object.fromEntries(r.headers);
  // Plain http: Safari would otherwise upgrade the page's own files.
  headers["content-security-policy"] = headers["content-security-policy"].replace("; upgrade-insecure-requests", "");
  delete headers["strict-transport-security"];
  res.writeHead(r.status, headers);
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/  ${version}`));
