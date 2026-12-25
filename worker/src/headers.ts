// Headers every response gets. The page must be cross-origin isolated
// (COOP + COEP) for SharedArrayBuffer, which the engine's threads share;
// everything it loads is our own origin's, so require-corp costs nothing.

export const CSP = [
  "default-src 'none'",
  // 'wasm-unsafe-eval' allows WebAssembly, not eval.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

export function secured(resp: Response): Response {
  const h = resp.headers;
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Embedder-Policy", "require-corp");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "no-referrer");
  h.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
  // On scripts too: a worker takes its policy from its own response.
  h.set("Content-Security-Policy", CSP);
  h.set("X-Frame-Options", "DENY");
  h.delete("Set-Cookie");
  return resp;
}
