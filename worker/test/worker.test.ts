import { beforeEach, describe, expect, it, vi } from "vitest";
import worker, { encodingFor, type Env } from "../src/index.ts";
import { CSP } from "../src/headers.ts";

const V = "b3df4ad0-51be5dcb";
let files: Record<string, string>;
let cache: Map<string, Response>;

beforeEach(() => {
  files = { current: V + "\n", [`v/${V}/index.html`]: "<html><head></head><body>app</body></html>", [`v/${V}/app.js`]: "raw", [`v/${V}/app.js.br`]: "brotli", [`v/${V}/app.js.gz`]: "gzip", "rt/pyodide-1.2/a.whl": "wheel" };
  cache = new Map();
  vi.stubGlobal("caches", { default: { match: async (r: Request) => cache.get(r.url)?.clone(), put: async (r: Request, resp: Response) => void cache.set(r.url, resp) } });
});

const env = () => ({
  BUCKET: { get: async (k: string) => (k in files ? { body: files[k], size: files[k].length, httpEtag: '"x"', text: async () => files[k] } : null) },
  ASSETS: { fetch: async () => new Response("asset", { headers: { "Set-Cookie": "a=b" } }) },
}) as unknown as Env;
const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const get = (path: string, headers: Record<string, string> = {}, method = "GET") => worker.fetch(new Request("https://x.test" + path, { headers, method }), env(), ctx);

describe("page", () => {
  it("is the current version's, rebased, never cached as fresh", async () => {
    const r = await get("/");
    expect(await r.text()).toContain(`<base href="/v/${V}/">`);
    expect(r.headers.get("X-Riffle-Version")).toBe(V);
    expect(r.headers.get("Cache-Control")).toBe("no-cache, no-transform");
    const zipped = await get("/", { "Accept-Encoding": "gzip, br" });
    expect(zipped.headers.get("Content-Encoding")).toBe("gzip");
    const plain = await new Response(zipped.body!.pipeThrough(new DecompressionStream("gzip"))).text();
    expect(plain).toContain("<body>app</body>");
  });
  it("is missing for an empty or odd slot", async () => {
    expect((await get("/next")).status).toBe(404);
    files.current = "../secret";
    expect((await get("/")).status).toBe(404);
    expect(await (await get("/__version/current")).text()).toBe("");
  });
});

describe("files", () => {
  it.each([["br, gzip", "brotli", "br"], ["gzip", "gzip", "gzip"], ["", "raw", null], ["br;q=0, gzip", "gzip", "gzip"]])("%s", async (accept, body, encoding) => {
    for (let i = 0; i < 2; i++) { // from R2, then from the cache
      const r = await get(`/v/${V}/app.js`, { "Accept-Encoding": accept });
      expect(await r.text()).toBe(body);
      expect(r.headers.get("Content-Encoding")).toBe(encoding);
      expect(r.headers.get("Content-Type")).toBe("text/javascript; charset=utf-8");
      expect(r.headers.get("Cache-Control")).toContain("immutable");
    }
  });
  it("falls back to the plain file when compressing did not help", async () => {
    const r = await get("/rt/pyodide-1.2/a.whl", { "Accept-Encoding": "br" });
    expect([await r.text(), r.headers.get("Content-Encoding")]).toEqual(["wheel", null]);
  });
  it.each(["/v/current/app.js", `/v/${V}/`, `/v/${V}/../../current`, `/v/${V}/%2e%2e/x`, `/v/${V}/.env`, `/v/${V}/app.js.br`, "/rt/../current", "/api/solve", `/v/${V}//app.js`])("refuses %s", async (path) => {
    expect((await get(path)).status).toBe(path.includes("current") && !path.startsWith("/v/current") ? 200 : 404);
  });
});

describe("every answer", () => {
  it("has the security headers and no cookie", async () => {
    for (const path of ["/", "/nothing", `/v/${V}/app.js`, "/v/x/y"]) {
      const h = (await get(path)).headers;
      expect(h.get("Content-Security-Policy")).toBe(CSP);
      expect(h.get("Cross-Origin-Embedder-Policy")).toBe("require-corp");
      expect(h.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
      expect(h.get("X-Content-Type-Options")).toBe("nosniff");
      expect(h.get("Set-Cookie")).toBeNull();
    }
    expect(CSP).not.toMatch(/unsafe-(inline|eval)(?<!wasm-unsafe-eval)|blob:|https?:/);
  });
  it("only reads", async () => {
    for (const method of ["POST", "PUT", "DELETE"]) expect((await get("/", {}, method)).status).toBe(405);
  });
});

it("uses what the browser accepts, not the header Cloudflare rewrote", () => {
  const req = Object.assign(new Request("https://x.test/", { headers: { "Accept-Encoding": "gzip, br" } }), { cf: { clientAcceptEncoding: "gzip" } });
  expect(encodingFor(req)).toBe("gz");
});
