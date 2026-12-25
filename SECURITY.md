# Security

## Reporting

Please report vulnerabilities privately with GitHub's **Report a vulnerability** (Security → Advisories) on this
repository, not in public issues. Problems in Riffle itself belong upstream at https://github.com/rwt-9829/riffle.

## Design

- **Nothing about a visitor on the server.** No accounts, cookies, uploads or API: the Worker answers GET and HEAD with
  files, and removes any `Set-Cookie`. Solves and settings stay in the browser (IndexedDB, localStorage). Page views are
  counted by country only.
- **Every answer** carries a CSP that starts from `default-src 'none'`: scripts, workers, styles and connections from the
  site itself only, no inline script or style, no `eval` (`'wasm-unsafe-eval'` permits WebAssembly alone), no framing.
  Pages are cross-origin isolated (COOP `same-origin`, COEP `require-corp`, CORP `same-origin`), with HSTS and `nosniff`.
- **R2 keys** are built from an allowlist pattern (a version or runtime folder, plain names, no dot files), so a path
  cannot reach the slots or anything else in the bucket.
- **The engine** is C++ in WebAssembly: a memory error stays inside that worker's own memory, which ends with the solve.
- **Supply chain.** Upstream is pinned by commit, Pyodide by npm's integrity hash, NumPy by SHA-256, Emscripten by
  version, GitHub Actions by commit. Nothing is loaded from another origin at run time. A new version is compared with
  native Riffle and tested end to end before it is served; old versions stay in R2 for a rollback.
- **Secrets**: the site has none. The only credential is the deployer's Cloudflare API token, which stays on the
  deployer's machine: deploys are made by hand, and no repository or CI holds it.
